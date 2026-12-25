import { createPublicClient, createWalletClient, fallback, http, isAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { GAS_PRICE, RPC_URLS } from "../shared/network.ts";
import { serveFilm, type Film } from "./film.ts";

type Statement = { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; run(): Promise<unknown> };
type Env = {
  ASSETS: { fetch(request: Request | URL): Promise<Response> };
  DB: { prepare(sql: string): Statement };
  GAS_KEY: Hex;
  FILM?: Film;
};

export const MOST_AT_ONCE = 12_000_000;
export const DAILY_GAS = 24_000_000;
const TRANSFER_GAS = 21_000n;

const transport = fallback(RPC_URLS.map((url) => http(url)));
const chain = createPublicClient({ chain: bscTestnet, transport });

const say = (status: number, text: string) => new Response(text, { status });

async function visitorOf(request: Request) {
  const source = `${request.headers.get("cf-connecting-ip")} ${new Date().toISOString().slice(0, 10)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest).slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function giveGas(request: Request, env: Env) {
  const body = (await request.json().catch(() => ({}))) as { address?: string; gas?: number };
  const { address, gas } = body;
  if (!address || !isAddress(address) || !Number.isInteger(gas) || gas! <= 0 || gas! > MOST_AT_ONCE) {
    return say(400, "This request does not look right.");
  }
  const wanted = BigInt(gas!) * GAS_PRICE - (await chain.getBalance({ address }));
  if (wanted <= 0n) return Response.json({ sent: "0" });

  const units = Number(wanted / GAS_PRICE) + 1;
  const visitor = await visitorOf(request);
  const row = await env.DB.prepare(
    "INSERT INTO gas (visitor, units) VALUES (?1, ?2) ON CONFLICT (visitor) DO UPDATE SET units = units + ?2 WHERE units + ?2 <= ?3 RETURNING units",
  )
    .bind(visitor, units, DAILY_GAS)
    .first<{ units: number }>();
  if (!row) return say(429, "You have used all the free test gas for today. You can go on with your own wallet and test BNB.");

  const account = privateKeyToAccount(env.GAS_KEY);
  if ((await chain.getBalance({ address: account.address })) < wanted + TRANSFER_GAS * GAS_PRICE) {
    return say(503, "The free test gas has run out for now. You can go on with your own wallet and test BNB.");
  }
  const wallet = createWalletClient({ account, chain: bscTestnet, transport });
  const hash = await wallet.sendTransaction({ to: address, value: wanted, gas: TRANSFER_GAS, gasPrice: GAS_PRICE });
  return Response.json({ sent: wanted.toString(), hash });
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/gas" && request.method === "POST") {
      return giveGas(request, env).catch((error) => {
        console.error(error);
        return say(502, "The test gas did not arrive. Try again in a moment.");
      });
    }
    if (pathname === "/demo.mp4" && env.FILM) return serveFilm(request, env.ASSETS, env.FILM);
    return env.ASSETS.fetch(request);
  },
};
