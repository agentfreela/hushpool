import type { createFhevmClient } from "@fhevm/sdk/viem";
import {
  encodeAbiParameters,
  parseEventLogs,
  zeroHash,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { auctionAbi, confidentialTokenAbi, configAbi, factoryAbi, faucetAbi, portalAbi } from "./abi.ts";
import { sealBudget } from "./model.ts";
import { FLAP_TOKEN, type Deployment } from "./network.ts";
import { findSalt } from "./salt.ts";

export const PHASE = { Bidding: 0, Revealing: 1, Funding: 2, Trading: 3, Refunding: 4 } as const;
export const GAS = {
  bid: 3_300_000n,
  close: 850_000n,
  reveal: 2_900_000n,
  launch: 8_000_000n,
  claim: 1_300_000n,
  takeOut: 900_000n,
  share: 150_000n,
};
export const gasToSettle = (phase: number) =>
  [GAS.close, GAS.reveal, GAS.launch].slice(phase).reduce((sum, gas) => sum + gas, 0n);

export type Fhevm = ReturnType<typeof createFhevmClient>;
export type Reader = { publicClient: PublicClient; fhevm: Fhevm; deployment: Deployment };
export type Session = Reader & {
  wallet: WalletClient<Transport, Chain, Account>;
  gasPrice: bigint;
  onSent?: (hash: Hex) => void;
};
export type Pair = { contractAddress: Address; encryptedValue: Hex };
export type Step = "close" | "decryptPrice" | "reveal" | "decryptRaise" | "launch";

export type Config = {
  name: string;
  symbol: string;
  meta: string;
  totalSupply: bigint;
  floorRaise: bigint;
  raiseStep: bigint;
  biddingSeconds: bigint;
  taxBps: number;
};

const NOT_READY = /not ready for decryption|readiness_check_timed_out/i;
const PATIENCE = 30 * 60_000;

type Call = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[] };

export async function send(s: Session, call: Call) {
  const hash = await s.wallet.writeContract({ ...call, gasPrice: s.gasPrice } as never);
  const receipt = await s.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${call.functionName} failed in ${hash}`);
  s.onSent?.(hash);
  return receipt;
}

export const overview = (s: Reader, auction: Address) =>
  s.publicClient.readContract({ address: auction, abi: auctionAbi, functionName: "overview" });

export type Overview = Awaited<ReturnType<typeof overview>>;

export async function overviewAfter(s: Reader, auction: Address, phase: number, tries = 40): Promise<Overview> {
  const o = await overview(s, auction);
  if (o.phase !== phase || tries === 0) return o;
  await new Promise((resolve) => setTimeout(resolve, 750));
  return overviewAfter(s, auction, phase, tries - 1);
}

export async function createAuction(s: Session, config: Config) {
  const data = encodeAbiParameters(configAbi, [config]);
  const receipt = await send(s, {
    address: s.deployment.portal,
    abi: portalAbi,
    functionName: "newLauncher",
    args: [s.deployment.factory, data],
  });
  const [created] = parseEventLogs({ abi: factoryAbi, eventName: "AuctionCreated", logs: receipt.logs });
  return { auction: created.args.auction, receipt };
}

export const drip = (s: Session) =>
  send(s, { address: s.deployment.faucet, abi: faucetAbi, functionName: "drip" });

export const encryptBid = (s: Session, dollars: bigint, level: number) =>
  s.fhevm.encryptValue({
    value: { type: "uint64", value: sealBudget(dollars, level) },
    contractAddress: s.deployment.payment,
    userAddress: s.wallet.account.address,
  });

export const sendBid = (s: Session, auction: Address, bid: Awaited<ReturnType<typeof encryptBid>>) =>
  send(s, {
    address: s.deployment.payment,
    abi: confidentialTokenAbi,
    functionName: "confidentialTransferAndCall",
    args: [auction, bid.encryptedValue, bid.inputProof, "0x"],
  });

async function whenReady<T>(ask: () => Promise<T>, deadline = Date.now() + PATIENCE): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (!NOT_READY.test(String(error)) || Date.now() > deadline) throw error;
    return whenReady(ask, deadline);
  }
}

export async function decryptPublic(s: Reader, handle: Hex) {
  const { clearValues, checkSignaturesArgs } = await whenReady(() =>
    s.fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [handle] }),
  );
  return { value: BigInt(clearValues[0].value as bigint), proof: checkSignaturesArgs.decryptionProof };
}

export async function settle(s: Session, auction: Address, onStep: (step: Step) => void = () => {}) {
  const receipts: Partial<Record<Step, Awaited<ReturnType<typeof send>>>> = {};
  const call = async (step: Step, functionName: string, args: readonly unknown[] = []) => {
    onStep(step);
    receipts[step] = await send(s, { address: auction, abi: auctionAbi, functionName, args });
  };
  let o = await overview(s, auction);
  if (o.phase === PHASE.Bidding) {
    await call("close", "close");
    o = await overviewAfter(s, auction, PHASE.Bidding);
  }
  if (o.phase === PHASE.Revealing) {
    onStep("decryptPrice");
    const { value, proof } = await decryptPublic(s, o.sealedRaise);
    await call("reveal", "reveal", [value, proof]);
    o = await overviewAfter(s, auction, PHASE.Revealing);
  }
  if (o.phase === PHASE.Funding) {
    onStep("decryptRaise");
    const { proof } = await decryptPublic(s, o.unwrapId);
    const { salt } = findSalt(s.deployment.portal, FLAP_TOKEN);
    await call("launch", "launch", [salt, proof]);
    o = await overviewAfter(s, auction, PHASE.Funding);
  }
  return { overview: o, receipts };
}

export const claim = (s: Session, auction: Address, id: bigint) =>
  send(s, { address: auction, abi: auctionAbi, functionName: "claim", args: [id] });

export async function readBids(s: Reader, auction: Address, count: bigint) {
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));
  const rows = await Promise.all(
    ids.map((id) =>
      s.publicClient.readContract({ address: auction, abi: auctionAbi, functionName: "bidAt", args: [id] }),
    ),
  );
  return rows.map(([bidder, claimed, budget, tokensOut, refundOut], i) => ({
    id: ids[i],
    bidder,
    claimed,
    budget,
    tokensOut,
    refundOut,
  }));
}

export async function openReader(s: Session, contractAddresses: Address[]) {
  const { account } = s.wallet;
  const transportKeyPair = await s.fhevm.generateTransportKeyPair();
  const signedPermit = await s.fhevm.signDecryptionPermit({
    contractAddresses,
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 86_400,
    signerAddress: account.address,
    signer: account.type === "local" ? account : s.wallet,
    transportKeyPair,
  });
  return async (pairs: Pair[]) => {
    const sealed = pairs.filter((pair) => pair.encryptedValue !== zeroHash);
    if (sealed.length === 0) return pairs.map(() => 0n);
    const values = await whenReady(() =>
      s.fhevm.decryptValuesFromPairs({ pairs: sealed, transportKeyPair, signedPermit }),
    );
    const clear = new Map(sealed.map((pair, i) => [pair.encryptedValue, BigInt(values[i].value as bigint)]));
    return pairs.map((pair) => clear.get(pair.encryptedValue) ?? 0n);
  };
}

export const balanceHandle = (s: Reader, asset: Address, owner: Address) =>
  s.publicClient.readContract({
    address: asset,
    abi: confidentialTokenAbi,
    functionName: "confidentialBalanceOf",
    args: [owner],
  });

export async function takeOut(s: Session, asset: Address, onStep: (step: "decrypt" | "finish") => void = () => {}) {
  const me = s.wallet.account.address;
  const everything = await balanceHandle(s, asset, me);
  const abi = confidentialTokenAbi;
  const receipt = await send(s, { address: asset, abi, functionName: "unwrap", args: [me, me, everything] });
  const [request] = parseEventLogs({ abi, eventName: "UnwrapRequested", logs: receipt.logs });
  onStep("decrypt");
  const { value, proof } = await decryptPublic(s, request.args.unwrapRequestId);
  onStep("finish");
  await send(s, {
    address: asset,
    abi,
    functionName: "finalizeUnwrap",
    args: [request.args.unwrapRequestId, value, proof],
  });
  return value;
}

export const shareBid = (s: Session, auction: Address, id: bigint, viewer: Address) =>
  send(s, { address: auction, abi: auctionAbi, functionName: "shareBid", args: [id, viewer] });
