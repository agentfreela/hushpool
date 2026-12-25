import { bytesToHex, concatHex, hexToBytes, keccak256, type Address, type Hex } from "viem";

const SUFFIX = "7777";

export const cloneInitCodeHash = (implementation: Address): Hex =>
  keccak256(
    concatHex(["0x3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, "0x5af43d82803e903d91602b57fd5bf3"]),
  );

export function findSalt(portal: Address, implementation: Address, start = crypto.getRandomValues(new Uint8Array(32))) {
  const input = hexToBytes(concatHex(["0xff", portal, bytesToHex(start), cloneInitCodeHash(implementation)]));
  const counter = new DataView(input.buffer, 21 + 28, 4);
  for (let i = counter.getUint32(0); ; i = (i + 1) >>> 0) {
    counter.setUint32(0, i);
    const hash = keccak256(input);
    if (hash.endsWith(SUFFIX)) return { salt: bytesToHex(input.subarray(21, 53)), token: `0x${hash.slice(26)}` as Address };
  }
}
