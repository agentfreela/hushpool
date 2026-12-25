import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { formatEther, type Abi, type Address, type Hex } from "viem";
import { FLAP_GUARDIAN, FLAP_PORTAL, GAS_PRICE, TEST_DOLLAR } from "../shared/network.ts";
import { publicClient, readKey, walletOf } from "./session.ts";

const OUTPUT = new URL("../deployments/bsc-testnet.json", import.meta.url);
const SOURCES = {
  ConfidentialToken: "ConfidentialToken.sol",
  ConfidentialTokenDeployer: "ConfidentialToken.sol",
  FlapHushPoolFactory: "flap/FlapHushPoolFactory.sol",
  TestDollarFaucet: "testnet/TestDollarFaucet.sol",
} as const;

const wallet = walletOf(readKey());
let nonce = await publicClient.getTransactionCount({ address: wallet.account.address });
let startBlock = 0n;

async function deploy(name: keyof typeof SOURCES, args: readonly unknown[] = []): Promise<Address> {
  const file = new URL(`../artifacts/contracts/${SOURCES[name]}/${name}.json`, import.meta.url);
  const { abi, bytecode } = JSON.parse(readFileSync(file, "utf8")) as { abi: Abi; bytecode: Hex };
  const hash = await wallet.deployContract({ abi, bytecode, args, gasPrice: GAS_PRICE, nonce: nonce++ });
  const { contractAddress, gasUsed, blockNumber, status } = await publicClient.waitForTransactionReceipt({ hash });
  if (status !== "success" || !contractAddress) throw new Error(`${name} failed in ${hash}`);
  startBlock ||= blockNumber;
  console.log(name, contractAddress, `${gasUsed} gas`, hash);
  return contractAddress;
}

const payment = await deploy("ConfidentialToken", [TEST_DOLLAR, "Confidential USD", "cUSD"]);
const deployer = await deploy("ConfidentialTokenDeployer");
const factory = await deploy("FlapHushPoolFactory", [FLAP_PORTAL, payment, deployer, FLAP_GUARDIAN]);
const faucet = await deploy("TestDollarFaucet", [payment]);

mkdirSync(new URL(".", OUTPUT), { recursive: true });
const contracts = { portal: FLAP_PORTAL, payment, deployer, factory, faucet };
writeFileSync(OUTPUT, `${JSON.stringify({ chainId: 97, startBlock: Number(startBlock), contracts }, null, 2)}\n`);
console.log("left", formatEther(await publicClient.getBalance({ address: wallet.account.address })), "tBNB");
