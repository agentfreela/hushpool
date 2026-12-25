import { network } from "hardhat";
import { parseAbi, zeroAddress, type Address, type Hex } from "viem";
import { defaults } from "../setup.ts";

export const BSC_TESTNET = {
  usd: "0x190c989d5665a0e404b444b53cae9abcfb600157",
  kmsVerifier: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB",
  flapPortal: "0x000042108465206185A077Edc3F3fd2b49060000",
  flapToken: "0x7777c57ff7dc441c1715b2e36fa581c48B782222",
  flapGuardian: "0x00004d58290854c5E9880F4b5B1993c6Ad8b0000",
  openFourCore: "0xd6DAC7815A3B007822E0829bcDB3f193041285Db",
  openFourRegistry: "0xE5014c0616e528B0ABF7CC120A58032c1FbE7060",
  pancakeFactory: "0x6725F303b657a9451d8BA641348b6761A6CC7a17",
} as const;

const DEAD = "0x000000000000000000000000000000000000dEaD";
const ALWAYS_TRUE = "0x600160005260206000f3";
const token = parseAbi([
  "function confidentialTransferAndCall(address, bytes32, bytes) returns (bytes32)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
]);

export async function deployOnFork() {
  const { viem, networkHelpers } = await network.create("bscTestnetFork");
  const publicClient = await viem.getPublicClient();
  const [owner, creator, ...people] = await viem.getWalletClients();
  const payment = await viem.deployContract("ConfidentialToken", [BSC_TESTNET.usd, "Confidential USD", "cUSD"]);
  const deployer = await viem.deployContract("ConfidentialTokenDeployer");
  const faucet = await viem.deployContract("TestDollarFaucet", [payment.address]);
  const sent = async (hash: Promise<Hex>) => publicClient.waitForTransactionReceipt({ hash: await hash });
  const balance = (asset: Address, account: Address) =>
    publicClient.readContract({ address: asset, abi: token, functionName: "balanceOf", args: [account] });

  async function liquidityIsBurned(pool: Address) {
    const total = await publicClient.readContract({ address: pool, abi: token, functionName: "totalSupply" });
    return total > 0n && total === (await balance(pool, DEAD)) + (await balance(pool, zeroAddress));
  }

  async function bidEverything(auction: Address, person: (typeof people)[number]) {
    await sent(faucet.write.drip({ account: person.account }));
    const everything = await publicClient.readContract({
      address: payment.address, abi: token, functionName: "confidentialBalanceOf", args: [person.account.address],
    });
    await sent(
      person.writeContract({
        address: payment.address, abi: token, functionName: "confidentialTransferAndCall", args: [auction, everything, "0x"],
      }),
    );
  }

  const acceptAnyDecryption = () => networkHelpers.setCode(BSC_TESTNET.kmsVerifier, ALWAYS_TRUE);

  async function impersonate(address: Address) {
    await networkHelpers.impersonateAccount(address);
    await networkHelpers.setBalance(address, 10n ** 18n);
    return viem.getWalletClient(address);
  }

  return {
    viem, networkHelpers, publicClient, owner, creator, people, payment, deployer, faucet,
    sent, balance, liquidityIsBurned, bidEverything, acceptAnyDecryption, impersonate, defaults,
  };
}
