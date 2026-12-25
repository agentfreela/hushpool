import { readFileSync } from "node:fs";
import { createFhevmClient, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import { bscTestnet as fhevmBscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createPublicClient, createWalletClient, fallback, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import type { Session } from "../shared/auction.ts";
import { GAS_PRICE, RPC_URLS, SEPOLIA_RPC_URL, type Deployment } from "../shared/network.ts";

const DEPLOYMENT = new URL("../deployments/bsc-testnet.json", import.meta.url);

export const readKey = (): Hex => {
  const key = readFileSync(0, "utf8").trim();
  return key.startsWith("0x") ? (key as Hex) : `0x${key}`;
};

export const readDeployment = (): Deployment => JSON.parse(readFileSync(DEPLOYMENT, "utf8")).contracts;

const transport = fallback(RPC_URLS.map((url) => http(url, { retryCount: 5 })));
export const publicClient = createPublicClient({ chain: bscTestnet, transport, pollingInterval: 500 });

export const walletOf = (key: Hex) =>
  createWalletClient({ chain: bscTestnet, transport, account: privateKeyToAccount(key), pollingInterval: 500 });

setFhevmRuntimeConfig({});
export const fhevm = createFhevmClient({
  publicClient,
  chain: fhevmBscTestnet,
  options: {
    keyVerification: { chain: sepolia, client: createPublicClient({ transport: http(SEPOLIA_RPC_URL) }) },
  },
});

export const sessionOf = (key: Hex, deployment = readDeployment()): Session =>
  ({ publicClient, fhevm, deployment, wallet: walletOf(key), gasPrice: GAS_PRICE }) as unknown as Session;
