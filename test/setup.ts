import { network } from "hardhat";
import { encodeAbiParameters, parseAbiParameters, zeroHash, type Address, type Hex } from "viem";
import { sealBudget } from "../shared/model.ts";

export const PHASE = { Bidding: 0, Revealing: 1, Funding: 2, Trading: 3, Refunding: 4 } as const;
export const DAY = 86_400;

export const CONFIG = parseAbiParameters(
  "(string name, string symbol, string meta, uint256 totalSupply, uint256 floorRaise, uint256 raiseStep, uint256 biddingSeconds, uint16 taxBps)",
);

export const defaults = {
  name: "Moth",
  symbol: "MOTH",
  meta: "",
  totalSupply: 1_000_000n * 10n ** 18n,
  floorRaise: 3_000n * 10n ** 6n,
  raiseStep: 1_000n * 10n ** 6n,
  biddingSeconds: 3_600n,
  taxBps: 100,
};

export async function deployAll(name?: string) {
  const { viem, fhevm, networkHelpers } = await network.create(name);
  const publicClient = await viem.getPublicClient();
  const wallets = await viem.getWalletClients();
  const [owner, guardian, creator, ...people] = wallets;

  const dollar = await viem.deployContract("MockDollar");
  const portal = await viem.deployContract("MockPortal", [dollar.address]);
  const payment = await viem.deployContract("ConfidentialToken", [dollar.address, "Confidential USD", "cUSD"]);
  const deployer = await viem.deployContract("ConfidentialTokenDeployer");
  const factory = await viem.deployContract("FlapHushPoolFactory", [
    portal.address,
    payment.address,
    deployer.address,
    guardian.account.address,
  ]);
  const faucet = await viem.deployContract("TestDollarFaucet", [payment.address]);

  const sent = async (hash: Promise<Hex>) => publicClient.waitForTransactionReceipt({ hash: await hash });

  async function createAuction(overrides: Partial<typeof defaults> = {}) {
    const data = encodeAbiParameters(CONFIG, [{ ...defaults, ...overrides }]);
    await sent(portal.write.newLauncher([factory.address, data], { account: creator.account }));
    const [address] = await factory.read.latestAuctions([1n]);
    return viem.getContractAt("FlapHushPool", address);
  }
  type Auction = Awaited<ReturnType<typeof createAuction>>;
  type Person = (typeof wallets)[number];

  async function fund(person: Person, units: bigint) {
    const amount = units * 10n ** 12n;
    await sent(dollar.write.mint([person.account.address, amount]));
    await sent(dollar.write.approve([payment.address, amount], { account: person.account }));
    await sent(payment.write.wrap([person.account.address, amount], { account: person.account }));
  }

  async function sendBudget(auction: Auction, person: Person, budget: bigint) {
    const { externalEuint64, inputProof } = await fhevm.helpers.encryptUint64({
      value: budget,
      contractAddress: payment.address,
      userAddress: person.account.address,
    });
    return sent(
      payment.write.confidentialTransferAndCall([auction.address, externalEuint64, inputProof, "0x"], {
        account: person.account,
      }),
    );
  }

  async function bid(auction: Auction, person: Person, dollars: bigint, level: number) {
    const budget = sealBudget(dollars, level);
    await fund(person, budget);
    return sendBudget(auction, person, budget);
  }

  const endBidding = async (auction: Auction) =>
    networkHelpers.time.increaseTo((await auction.read.biddingEnds()) + 1n);

  async function closeAndReveal(auction: Auction) {
    await endBidding(auction);
    const closing = await sent(auction.write.close());
    if ((await auction.read.phase()) === PHASE.Refunding) return { raise: 0n, closing, revealing: closing };
    const { sealedRaise } = await auction.read.overview();
    const { clearValue, checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint64WithSignatures({
      euint64: sealedRaise,
    });
    const revealing = await sent(auction.write.reveal([clearValue, checkSignaturesArgs.decryptionProof]));
    return { raise: clearValue, closing, revealing };
  }

  async function unwrapProof(auction: Auction) {
    const { unwrapId } = await auction.read.overview();
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicUint64WithSignatures({ euint64: unwrapId });
    return checkSignaturesArgs.decryptionProof;
  }

  const launch = async (auction: Auction) => sent(auction.write.launch([zeroHash, await unwrapProof(auction)]));

  const readBalance = async (asset: Address, account: Address) => {
    const token = await viem.getContractAt("ConfidentialToken", asset);
    const handle = await token.read.confidentialBalanceOf([account]);
    return handle === zeroHash ? 0n : fhevm.cleartextDb.readUint64({ euint64: handle });
  };

  const decryptAs = async (person: Person, contract: Address, handle: Hex) => {
    await networkHelpers.mine();
    return fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: contract,
      userAddress: person.account.address,
    });
  };

  return {
    viem, fhevm, networkHelpers, publicClient, owner, guardian, creator, people,
    dollar, portal, payment, deployer, factory, faucet,
    sent, createAuction, fund, sendBudget, bid, endBidding, closeAndReveal, unwrapProof, launch, readBalance, decryptAs,
  };
}
