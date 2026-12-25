import { bscTestnet as sealedBscTestnet, sepolia } from "@fhevm/sdk/chains";
import { createFhevmClient, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  fallback,
  http,
  toHex,
  type Address,
  type EIP1193Provider,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import testnet from "../../deployments/bsc-testnet.json" with { type: "json" };
import type { Fhevm, Reader, Session } from "../../shared/auction.ts";
import { GAS_PRICE, RPC_URLS, SEPOLIA_RPC_URL, type Deployment } from "../../shared/network.ts";

type Local = { rpcUrl: string; chainId: number; fhevm: typeof sealedBscTestnet; contracts: Deployment };

const THROWAWAY = "hushpool.throwaway";
const isLocal = new URLSearchParams(location.search).get("net") === "local";
const local: Local | undefined = isLocal ? await (await fetch("/local.json")).json() : undefined;

export const chain = local
  ? defineChain({
      id: local.chainId,
      name: "Local chain",
      nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
      rpcUrls: { default: { http: [local.rpcUrl] } },
    })
  : bscTestnet;
const transport = fallback((local ? [local.rpcUrl] : RPC_URLS).map((url) => http(url, { retryCount: 4 })));
const gasPrice = local ? 2_000_000_000n : GAS_PRICE;

export const publicClient = createPublicClient({
  chain,
  transport,
  pollingInterval: local ? 100 : 700,
  batch: { multicall: !local },
});

let skew = 0;
export const chainTime = () => Date.now() / 1000 + skew;
void publicClient.getBlock().then(({ timestamp }) => {
  const difference = Number(timestamp) - Date.now() / 1000;
  if (Math.abs(difference) > 10) skew = difference;
});

setFhevmRuntimeConfig({
  locateFile: (file) => new URL(`/wasm/${file}`, location.href),
  singleThread: !crossOriginIsolated,
});

const fhevm = local
  ? (await import("@fhevm/sdk/viem/cleartext")).createFhevmCleartextClient({ publicClient, chain: local.fhevm })
  : createFhevmClient({
      publicClient,
      chain: sealedBscTestnet,
      options: {
        keyVerification: { chain: sepolia, client: createPublicClient({ transport: http(SEPOLIA_RPC_URL) }) },
      },
    });

export const reader = {
  publicClient,
  fhevm: fhevm as unknown as Fhevm,
  deployment: local?.contracts ?? (testnet.contracts as Deployment),
} as unknown as Reader;

export type Wallet = { kind: "throwaway" | "browser"; address: Address; session: Session };

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

let current: Wallet | undefined;
const listeners = new Set<() => void>();

export const wallet = () => current;
export const hasBrowserWallet = () => window.ethereum !== undefined;

export function onWallet(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function use(next: Wallet | undefined) {
  current = next;
  listeners.forEach((listener) => listener());
  return next;
}

let announce: (hash: Hex) => void = () => {};
export const onSent = (listener: typeof announce) => (announce = listener);

const session = (client: unknown) =>
  ({ ...reader, gasPrice, wallet: client, onSent: (hash) => announce(hash) }) as Session;

export function useThrowaway() {
  const key = (localStorage.getItem(THROWAWAY) as Hex | null) ?? generatePrivateKey();
  localStorage.setItem(THROWAWAY, key);
  const account = privateKeyToAccount(key);
  const client = createWalletClient({ account, chain, transport, pollingInterval: local ? 100 : 700 });
  return use({ kind: "throwaway", address: account.address, session: session(client) })!;
}

export async function useBrowserWallet() {
  const provider = window.ethereum!;
  const plain = createWalletClient({ chain, transport: custom(provider) });
  const [address] = await plain.requestAddresses();
  if ((await plain.getChainId()) !== chain.id) {
    await plain.switchChain({ id: chain.id }).catch(() => plain.addChain({ chain }));
  }
  const client = createWalletClient({ account: address, chain, transport: custom(provider) });
  return use({ kind: "browser", address, session: session(client) })!;
}

export const disconnect = () => use(undefined);

export function restoreWallet() {
  if (localStorage.getItem(THROWAWAY)) useThrowaway();
}

window.ethereum?.on?.("accountsChanged", () => {
  if (current?.kind === "browser") void useBrowserWallet().catch(disconnect);
});

export async function ensureGas(gas: bigint) {
  const address = current!.address;
  const balance = await publicClient.getBalance({ address });
  if (balance >= gas * gasPrice) return;
  if (local) {
    await publicClient.request({ method: "hardhat_setBalance", params: [address, toHex(10n ** 19n)] } as never);
    return;
  }
  const response = await fetch("/api/gas", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address, gas: Number(gas) }),
  });
  if (!response.ok) throw new Error((await response.text()) || "The test gas did not arrive. Try again in a moment.");
  for (let i = 0; i < 40; i++) {
    if ((await publicClient.getBalance({ address })) > balance) return;
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  throw new Error("The test gas has not arrived yet. Try again in a moment.");
}
