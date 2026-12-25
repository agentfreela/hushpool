import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { publicClient, readDeployment } from "./session.ts";

type Artifact = { deployedBytecode: Hex; immutableReferences?: Record<string, { start: number; length: number }[]> };

const contracts = readDeployment();
const DEPLOYED: [string, Address][] = [
  ["ConfidentialToken.sol/ConfidentialToken", contracts.payment],
  ["ConfidentialToken.sol/ConfidentialTokenDeployer", contracts.deployer],
  ["flap/FlapHushPoolFactory.sol/FlapHushPoolFactory", contracts.factory],
  ["testnet/TestDollarFaucet.sol/TestDollarFaucet", contracts.faucet],
];

function withoutImmutables(code: Hex, { immutableReferences = {} }: Artifact) {
  const bytes = Buffer.from(code.slice(2), "hex");
  for (const { start, length } of Object.values(immutableReferences).flat()) bytes.fill(0, start, start + length);
  return bytes.toString("hex");
}

async function check(path: string, address: Address) {
  const artifact = JSON.parse(readFileSync(new URL(`../artifacts/contracts/${path}.json`, import.meta.url), "utf8")) as Artifact;
  const live = (await publicClient.getCode({ address })) ?? "0x";
  const same = withoutImmutables(live, artifact) === withoutImmutables(artifact.deployedBytecode, artifact);
  console.log(same ? "same code " : "DIFFERENT ", path.split("/").at(-1), address);
  if (!same) process.exitCode = 1;
}

for (const [path, address] of DEPLOYED) await check(path, address);
const implementation = await publicClient.readContract({
  address: contracts.factory,
  abi: [{ type: "function", name: "implementation", inputs: [], outputs: [{ type: "address" }], stateMutability: "view" }],
  functionName: "implementation",
});
await check("flap/FlapHushPool.sol/FlapHushPool", implementation);
