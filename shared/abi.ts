import { parseAbi } from "viem";

export const auctionAbi = parseAbi([
  "struct Overview { uint8 phase; address creator; uint64 biddingEnds; uint64 floorRaise; uint64 raiseStep; uint16 taxBps; uint256 totalSupply; uint256 bidCount; bytes32 sealedRaise; uint64 raise; bytes32 unwrapId; address token; address pool; address shares; string name; string symbol; string meta; }",
  "function overview() view returns (Overview)",
  "function bidAt(uint256 id) view returns (address bidder, bool claimed, bytes32 budget, bytes32 tokensOut, bytes32 refundOut)",
  "function close()",
  "function reveal(uint64 raise, bytes proof)",
  "function launch(bytes32 salt, bytes unwrapProof)",
  "function claim(uint256 id)",
  "function rescue(bytes unwrapProof)",
  "function shareBid(uint256 id, address viewer)",
  "error WrongPhase()",
  "error BiddingIsOver()",
  "error TooEarly()",
  "error AlreadyClaimed()",
  "error OnlyBidder()",
]);

export const factoryAbi = parseAbi([
  "function latestAuctions(uint256 limit) view returns (address[])",
  "function auctionCount() view returns (uint256)",
  "event AuctionCreated(address indexed auction, address indexed creator)",
]);

export const portalAbi = parseAbi([
  "function newLauncher(address launcherFactory, bytes data) payable returns (address launcher)",
]);

export const faucetAbi = parseAbi(["function drip()"]);

export const confidentialTokenAbi = parseAbi([
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function unwrap(address from, address to, bytes32 amount) returns (bytes32)",
  "function finalizeUnwrap(bytes32 unwrapRequestId, uint64 amount, bytes decryptionProof)",
  "event UnwrapRequested(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 amount)",
]);

export const configAbi = [
  {
    type: "tuple",
    components: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "meta", type: "string" },
      { name: "totalSupply", type: "uint256" },
      { name: "floorRaise", type: "uint256" },
      { name: "raiseStep", type: "uint256" },
      { name: "biddingSeconds", type: "uint256" },
      { name: "taxBps", type: "uint16" },
    ],
  },
] as const;
