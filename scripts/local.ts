import { writeFileSync } from "node:fs";
import { network } from "hardhat";
import { deployAll } from "../test/setup.ts";

const server = await network.createServer("default", "127.0.0.1", 8545);
await server.listen();
const t = await deployAll("localhost");

const finished = await t.createAuction({ name: "Moth", symbol: "MOTH", biddingSeconds: 60n });
await t.bid(finished, t.people[0], 4_000n, 8);
await t.bid(finished, t.people[1], 2_500n, 3);
await t.bid(finished, t.people[2], 3_000n, 1);
await t.closeAndReveal(finished);
await t.launch(finished);

const open = await t.createAuction({ name: "Lantern", symbol: "LAMP", biddingSeconds: BigInt(process.env.SECONDS ?? 3_600) });
await t.bid(open, t.people[3], 1_800n, 9);
await t.bid(open, t.people[4], 5_000n, 5);
await t.bid(open, t.people[5], 700n, 12);
await t.publicClient.request({ method: "evm_setIntervalMining", params: [1_000] } as never);

const contracts = {
  portal: t.portal.address,
  payment: t.payment.address,
  deployer: t.deployer.address,
  factory: t.factory.address,
  faucet: t.faucet.address,
};
const { chain } = t.fhevm.client as { chain: unknown };
const config = { rpcUrl: "http://127.0.0.1:8545", chainId: 31337, fhevm: chain, contracts };
writeFileSync(
  new URL("../dist/local.json", import.meta.url),
  JSON.stringify(config, (_, value) => (typeof value === "bigint" ? Number(value) : value)),
);
console.log("Local chain ready. Open http://localhost:5173/?net=local", { finished: finished.address, open: open.address });
await server.afterClosed();
