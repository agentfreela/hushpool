import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { decodeErrorResult, encodeAbiParameters, keccak256, parseEther, toBytes, zeroAddress, zeroHash, type Address } from "viem";

const SALE = parseEther("500000");
const PRICE = parseEther("5000");

async function setup() {
  const { viem } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [, core, token, stranger] = (await viem.getWalletClients()).map((w) => w.account.address);
  const auction = await viem.deployContract("MockSealedSale");
  const params = encodeAbiParameters([{ type: "address" }], [auction.address]);
  async function clone<N extends "SealedPriceCurve" | "AuctionOnlyTrade">(name: N) {
    const implementation = await viem.deployContract(name as string);
    await publicClient.waitForTransactionReceipt({ hash: await auction.write.clone([implementation.address]) });
    const [{ args }] = await auction.getEvents.Cloned();
    return { implementation, instance: await viem.getContractAt(name, args.instance as Address) };
  }
  const tokenParams = {
    requestId: 1n, name: "Moth", symbol: "MOTH", maxSupply: 2n * SALE, saleAmount: SALE, raiseAmount: 1n,
    quoteAsset: core, tokenUri: "", tokenParams: "0x", tokenSalt: zeroHash,
  } as const;
  return { viem, core, token, stranger, auction, params, clone, tokenParams };
}

describe("the sealed price curve", () => {
  const started = async () => {
    const t = await setup();
    const { instance: curve, implementation } = await t.clone("SealedPriceCurve");
    await curve.write.init([t.token, t.core, t.tokenParams, t.params, "1.0.0"]);
    const quote = (over: object = {}) =>
      curve.read.evaluate([{
        token: t.token, trader: t.auction.address, amount: SALE, isBuy: true, remainingForSale: SALE, totalRaised: 0n,
        timestamp: 0n, proof: "0x", ...over,
      }]);
    return { ...t, curve, implementation, quote };
  };

  it("has no price while the auction is sealed", async () => {
    const { curve, quote, token } = await started();
    assert.deepEqual(await quote(), { executable: false, quoteAmount: 0n, adjustedAmount: 0n, reason: "The price is still sealed" });
    assert.equal(await curve.read.getInitialPrice(), 0n);
    assert.deepEqual(await curve.read.evaluateReverse([token, true, PRICE, SALE, 0n, 0n]), [0n, 0n]);
  });

  it("sells everything at once for what the auction raised", async () => {
    const { auction, curve, quote, token } = await started();
    await auction.write.setSaleQuote([PRICE]);
    assert.deepEqual(await quote(), { executable: true, quoteAmount: PRICE, adjustedAmount: 0n, reason: "" });
    assert.deepEqual(await curve.read.evaluateReverse([token, true, PRICE, SALE, 0n, 0n]), [SALE, PRICE]);
    assert.deepEqual(await curve.read.evaluateReverse([token, true, PRICE - 1n, SALE, 0n, 0n]), [0n, 0n]);
    assert.equal(await curve.read.getLastPrice([token, 0n, PRICE]), parseEther("0.01"));
    assert.equal((await curve.read.getLiquiditySnapshot([token, SALE, 0n])).lastPrice, parseEther("0.01"));
    for (const refused of [{ amount: SALE - 1n }, { remainingForSale: SALE - 1n }, { isBuy: false }]) {
      assert.equal((await quote(refused)).executable, false);
    }
  });

  it("belongs to one token and starts once", async () => {
    const { viem, core, curve, implementation, params, quote, stranger, token, tokenParams } = await started();
    await viem.assertions.revertWithCustomError(quote({ token: stranger }), curve, "WrongToken");
    await assert.rejects(curve.write.init([token, core, tokenParams, params, "1.0.0"]));
    await assert.rejects(implementation.write.init([token, core, tokenParams, params, "1.0.0"]));
    const tag = "module.curve.sealed_price";
    assert.deepEqual(await curve.read.descriptor(), [keccak256(toBytes(tag)).slice(0, 18), tag, "1.0.0"]);
    assert.equal(await curve.read.getInitParams(), params);
  });

  it("refuses to start without an auction or a sale", async () => {
    const t = await setup();
    const { instance } = await t.clone("SealedPriceCurve");
    const nobody = encodeAbiParameters([{ type: "address" }], [zeroAddress]);
    await assert.rejects(instance.write.init([t.token, t.core, t.tokenParams, nobody, ""]));
    await assert.rejects(instance.write.init([t.token, t.core, { ...t.tokenParams, saleAmount: 0n }, t.params, ""]));
  });

  it("tells the launch form about its one setting", async () => {
    const { curve, params } = await started();
    const schema = await curve.read.moduleEncodeSchema();
    assert.deepEqual(schema.params.map((p) => [p.name, p.abiType]), [["auction", "address"]]);
    assert.equal(params.length, 2 + 64 * schema.params.length);
  });
});

describe("the auction-only trade policy", () => {
  it("lets the auction buy and turns everybody else away with a reason", async () => {
    const t = await setup();
    const { instance: trade } = await t.clone("AuctionOnlyTrade");
    await trade.write.init([t.token, t.core, t.params, "1.0.0"]);
    const ask = (over: object = {}) =>
      trade.read.evaluate([{
        token: t.token, trader: t.auction.address, amount: SALE, isBuy: true, timestamp: 0n, blockNumber: 0n,
        remainingForSale: SALE, totalRaised: 0n, curveQuote: PRICE, proof: "0x", ...over,
      }]);
    const allowed = await ask();
    assert.ok(allowed.allowed && allowed.maxAmount >= SALE && allowed.revertData === "0x" && allowed.fees.length === 0);
    for (const refused of [{ trader: t.stranger }, { isBuy: false }]) {
      const answer = await ask(refused);
      assert.equal(answer.allowed, false);
      assert.equal(decodeErrorResult({ abi: trade.abi, data: answer.revertData }).errorName, "OnlyTheAuctionTrades");
    }
    await t.viem.assertions.revertWithCustomError(ask({ token: t.stranger }), trade, "WrongToken");
  });
});

describe("the preset validator", () => {
  it("accepts one auction that sells half of the supply and nothing else", async () => {
    const t = await setup();
    const validator = await t.viem.deployContract("SealedPresetValidator");
    const good = {
      name: "Moth", symbol: "MOTH", tokenUri: "", maxSupply: 2n * SALE, saleAmount: SALE, raiseAmount: 1n,
      quoteAsset: t.core, tokenSalt: zeroHash, tokenParams: "0x", vaultParams: "0x", curveParams: t.params,
      tradeParams: t.params, migrateParams: "0x", customDataParams: "0x",
    } as const;
    await validator.read.validate([1n, good]);
    const other = encodeAbiParameters([{ type: "address" }], [t.stranger]);
    await t.viem.assertions.revertWithCustomError(validator.read.validate([1n, { ...good, tradeParams: other }]), validator, "DifferentAuctions");
    await t.viem.assertions.revertWithCustomError(validator.read.validate([1n, { ...good, saleAmount: SALE + 1n }]), validator, "HalfMustBeSold");
  });
});
