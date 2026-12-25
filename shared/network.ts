import type { Address } from "viem";

export const CHAIN_ID = 97;
export const RPC_URLS = ["https://bsc-testnet-rpc.publicnode.com", "https://bsc-testnet-dataseed.bnbchain.org"];
export const SEPOLIA_RPC_URL = "https://ethereum-sepolia-rpc.publicnode.com";
export const EXPLORER_URL = "https://testnet.bscscan.com";
export const GAS_PRICE = 100_000_000n;

export const FLAP_PORTAL: Address = "0x000042108465206185A077Edc3F3fd2b49060000";
export const FLAP_TOKEN: Address = "0x7777c57ff7dc441c1715b2e36fa581c48B782222";
export const FLAP_GUARDIAN: Address = "0x00004d58290854c5E9880F4b5B1993c6Ad8b0000";
export const TEST_DOLLAR: Address = "0x190c989d5665a0e404b444b53cae9abcfb600157";

export type Deployment = {
  portal: Address;
  payment: Address;
  deployer: Address;
  factory: Address;
  faucet: Address;
};
