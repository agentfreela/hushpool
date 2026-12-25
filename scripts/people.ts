import { concat, formatUnits, keccak256, parseEther, toHex, type Hex } from "viem";
import { GAS_PRICE } from "../shared/network.ts";
import { publicClient, readKey, sessionOf } from "./session.ts";

export const PEOPLE = [
  { dollars: 4_000n, level: 8 },
  { dollars: 2_500n, level: 3 },
  { dollars: 3_000n, level: 1 },
];
const POCKET = parseEther("0.00022");

const key = readKey();
export const owner = sessionOf(key);
export const people = PEOPLE.map((_, i) => sessionOf(keccak256(concat([key, toHex(i + 1)]))));

export async function fillPocket(address: Hex) {
  const balance = await publicClient.getBalance({ address });
  if (balance >= POCKET) return;
  const hash = await owner.wallet.sendTransaction({ to: address, value: POCKET - balance, gasPrice: GAS_PRICE });
  await publicClient.waitForTransactionReceipt({ hash });
}

export const usd = (units: bigint) => `$${formatUnits(units, 6)}`;

const started = Date.now();
export const log = (...parts: unknown[]) =>
  console.log(`${((Date.now() - started) / 1000).toFixed(1)}s`.padStart(8), ...parts);
