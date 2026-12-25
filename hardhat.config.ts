import fhevmPlugin from "@fhevm/hardhat-plugin-v3";
import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";
import { RPC_URLS } from "./shared/network.ts";

export default defineConfig({
  plugins: [hardhatToolboxViem, fhevmPlugin],
  solidity: {
    version: "0.8.27",
    settings: { evmVersion: "cancun", viaIR: true, optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    bscTestnetFork: {
      type: "edr-simulated",
      chainType: "generic",
      chainId: 97,
      forking: { url: RPC_URLS[0] },
    },
  },
});
