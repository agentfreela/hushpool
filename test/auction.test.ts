import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, zeroHash } from "viem";
import { MAX_BUDGET, UNIT, levelOf, raiseAt, sealBudget, settle } from "../shared/model.ts";
import { CONFIG, DAY, PHASE, defaults, deployAll } from "./setup.ts";

const SALE = defaults.totalSupply / 2n;
const SALE_UNITS = SALE / 10n ** 12n;
const RULES = { floorRaise: defaults.floorRaise, raiseStep: defaults.raiseStep, saleUnits: SALE_UNITS };

type Entry = [dollars: bigint, level: number];

async function play(entries: Entry[]) {
  const t = await deployAll();
  const auction = await t.createAuction();
  for (const [i, [dollars, level]] of entries.entries()) await t.bid(auction, t.people[i], dollars, level);
  const { raise } = await t.closeAndReveal(auction);
  const expected = settle(RULES, entries.map(([dollars, level]) => ({ budget: sealBudget(dollars, level) })));
  assert.equal(raise, expected.raise);
  if (raise > 0n) await t.launch(auction);
  const shares = await auction.read.shares();
  const got = [];
  for (const i of entries.keys()) {
    await t.sent(auction.write.claim([BigInt(i)]));
    const who = t.people[i].account.address;
    got.push({ tokens: raise > 0n ? await t.readBalance(shares, who) : 0n, refund: await t.readBalance(t.payment.address, who) });
  }
  assert.deepEqual(got, expected.outcomes);
  return { ...t, auction, raise, got };
}

describe("finding the price", () => {
  it("lands between two levels when the winners fill the sale on their own", async () => {
    const { raise, got } = await play([[2_500n, 9], [2_000n, 3], [1_000n, 0]]);
    assert.equal(raise, sealBudget(2_500n, 9) + sealBudget(2_000n, 3));
    assert.equal(got[0].refund, 0n);
    assert.equal(got[1].refund, 0n);
    assert.equal(got[2].tokens, 0n);
    assert.equal(got[2].refund, sealBudget(1_000n, 0));
  });

  it("shares what is left between equal bids, whoever came first", async () => {
    const { raise, got } = await play([[4_000n, 1], [1_000n, 5], [4_000n, 1]]);
    assert.equal(raise, raiseAt(RULES, 1));
    assert.deepEqual(got[0], got[2]);
    assert.equal(got[1].refund, 0n);
    const paid = sealBudget(4_000n, 1) - got[0].refund;
    assert.ok(paid >= 1_500n * UNIT - 20n && paid <= 1_500n * UNIT + UNIT / 10n);
  });

  it("stops at the top level when everybody wants more", async () => {
    const { raise } = await play([[20_000n, 15], [30_000n, 15], [5_000n, 14]]);
    assert.equal(raise, raiseAt(RULES, 15));
  });

  it("charges a single price, so a generous limit costs nothing extra", async () => {
    const { got } = await play([[1_500n, 15], [1_500n, 1], [1_000n, 1]]);
    assert.ok(got[0].tokens - got[1].tokens <= got[0].tokens / 65_000n);
    assert.equal(got[0].refund, 0n);
  });

  it("refunds everybody in full when demand misses the lowest level", async () => {
    const { auction, raise, got } = await play([[1_000n, 15], [1_999n, 4]]);
    assert.equal(raise, 0n);
    assert.equal(await auction.read.phase(), PHASE.Refunding);
    assert.deepEqual(got.map((g) => g.refund), [sealBudget(1_000n, 15), sealBudget(1_999n, 4)]);
  });

  it("clears exactly at the lowest level", async () => {
    const { raise } = await play([[3_000n, 0], [500n, 0]]);
    assert.equal(raise, defaults.floorRaise);
  });

  it("agrees with a plain-number model on random auctions and always stays solvent", async () => {
    let seed = 20261224;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let round = 0; round < 12; round++) {
      const entries: Entry[] = Array.from({ length: 2 + random(8) }, () => [
        BigInt(1 + random(round % 3 === 0 ? 12_000 : 3_000)),
        random(16),
      ]);
      const { auction, raise, got, readBalance, payment } = await play(entries);
      if (raise === 0n) continue;
      const shares = await auction.read.shares();
      const budgets = entries.map(([dollars, level]) => sealBudget(dollars, level));
      const sold = got.reduce((a, g) => a + g.tokens, 0n);
      const paid = got.reduce((a, g, i) => a + budgets[i] - g.refund, 0n);
      const dust = await readBalance(payment.address, auction.address);
      assert.ok(sold <= SALE_UNITS);
      assert.ok(paid >= raise);
      assert.equal(dust, paid - raise);
      assert.ok(dust <= budgets.reduce((a, b) => a + b, 0n) / 65_536n + BigInt(budgets.length) * 2n);
      assert.equal(await readBalance(shares, auction.address), SALE_UNITS - sold);
      for (const [i, g] of got.entries()) {
        const spent = budgets[i] - g.refund;
        if (g.tokens === 0n) continue;
        assert.ok(raiseAt(RULES, levelOf(budgets[i])) >= raise, "nobody pays above their limit");
        assert.ok(spent * SALE_UNITS <= (g.tokens + 1n) * raise + (budgets[i] * SALE_UNITS) / 32_768n + 2n * SALE_UNITS);
      }
    }
  });
});

describe("keeping bids sealed", () => {
  it("lets the bidder read their bid and nobody else", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [alice, bob] = t.people;
    await t.bid(auction, alice, 4_000n, 7);
    const [bidder, , budget] = await auction.read.bidAt([0n]);
    assert.equal(bidder.toLowerCase(), alice.account.address.toLowerCase());
    assert.equal(await t.decryptAs(alice, auction.address, budget), sealBudget(4_000n, 7));
    for (const other of [bob, t.creator, t.owner, t.guardian]) {
      await assert.rejects(t.decryptAs(other, auction.address, budget), /not authorized/i);
    }
    await assert.rejects(t.fhevm.helpers.decryptPublicUint64({ euint64: budget }));
  });

  it("decrypts one number per auction and nothing else, before or after it ends", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const receipts = [];
    receipts.push(await t.bid(auction, t.people[0], 3_000n, 2), await t.bid(auction, t.people[1], 9_000n, 2));
    const { closing, revealing } = await t.closeAndReveal(auction);
    receipts.push(closing, revealing, await t.launch(auction));
    receipts.push(await t.sent(auction.write.claim([0n])), await t.sent(auction.write.claim([1n])));
    const { sealedRaise, unwrapId } = await auction.read.overview();
    const opened = new Set<string>();
    const handles = new Set(receipts.flatMap((r) => r.logs.flatMap((l) => l.data.slice(2).match(/.{64}/g) ?? [])));
    for (const handle of handles) {
      const value = await t.fhevm.helpers.decryptPublicUint64({ euint64: `0x${handle}` }).catch(() => undefined);
      if (value !== undefined) opened.add(`0x${handle}`);
    }
    assert.deepEqual(opened, new Set([sealedRaise, unwrapId]));
    assert.equal(await t.fhevm.helpers.decryptPublicUint64({ euint64: unwrapId }), await auction.read.raise());
  });

  it("pays winners and losers through the same steps", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 5_000n, 8);
    await t.bid(auction, t.people[1], 1_000n, 0);
    await t.closeAndReveal(auction);
    await t.launch(auction);
    const shape = async (id: bigint) => {
      const receipt = await t.sent(auction.write.claim([id]));
      return receipt.logs.map((l) => `${l.address}:${l.topics[0]}:${l.data.length}`);
    };
    assert.deepEqual(await shape(0n), await shape(1n));
  });

  it("shows bidders their own result", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [alice, bob] = t.people;
    await t.bid(auction, alice, 6_000n, 2);
    await t.closeAndReveal(auction);
    await t.launch(auction);
    await t.sent(auction.write.claim([0n], { account: bob.account }));
    const [, claimed, budget, tokensOut, refundOut] = await auction.read.bidAt([0n]);
    assert.ok(claimed);
    const tokens = await t.decryptAs(alice, auction.address, tokensOut);
    const refund = await t.decryptAs(alice, auction.address, refundOut);
    const expected = settle(RULES, [{ budget: await t.decryptAs(alice, auction.address, budget) }]);
    assert.deepEqual({ tokens, refund }, expected.outcomes[0]);
    await assert.rejects(t.decryptAs(bob, auction.address, tokensOut), /not authorized/i);
  });
});

describe("showing a bid on purpose", () => {
  it("opens one bid to one address, and only when its owner asks", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [alice, bob, accountant] = t.people;
    await t.bid(auction, alice, 6_000n, 2);
    await t.bid(auction, bob, 1_000n, 2);
    const viewer = accountant.account.address;
    await t.viem.assertions.revertWithCustomError(auction.write.shareBid([0n, viewer]), auction, "OnlyBidder");
    await t.sent(auction.write.shareBid([0n, viewer], { account: alice.account }));
    const [, , budget] = await auction.read.bidAt([0n]);
    const [, , other] = await auction.read.bidAt([1n]);
    assert.equal(await t.decryptAs(accountant, auction.address, budget), sealBudget(6_000n, 2));
    await assert.rejects(t.decryptAs(accountant, auction.address, other), /not authorized/i);

    await t.closeAndReveal(auction);
    await t.launch(auction);
    await t.sent(auction.write.claim([0n]));
    const [, , , tokensOut, refundOut] = await auction.read.bidAt([0n]);
    await assert.rejects(t.decryptAs(accountant, auction.address, tokensOut), /not authorized/i);
    await t.sent(auction.write.shareBid([0n, viewer], { account: alice.account }));
    assert.equal(await t.decryptAs(accountant, auction.address, tokensOut), await t.decryptAs(alice, auction.address, tokensOut));
    assert.equal(await t.decryptAs(accountant, auction.address, refundOut), await t.decryptAs(alice, auction.address, refundOut));
  });
});

describe("handling bids that are not what they claim", () => {
  it("returns a budget above the cap and does not count it", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [whale, bob] = t.people;
    await t.fund(whale, MAX_BUDGET + 1n);
    await t.sendBudget(auction, whale, MAX_BUDGET + 1n);
    assert.equal(await t.readBalance(t.payment.address, whale.account.address), MAX_BUDGET + 1n);
    await t.bid(auction, bob, 3_500n, 0);
    const { raise } = await t.closeAndReveal(auction);
    assert.equal(raise, defaults.floorRaise);
  });

  it("accepts a budget at the cap", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.fund(t.people[0], MAX_BUDGET);
    await t.sendBudget(auction, t.people[0], MAX_BUDGET);
    const { raise } = await t.closeAndReveal(auction);
    assert.equal(raise, raiseAt(RULES, 15));
  });

  it("counts a bid without money behind it as zero", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [liar, bob] = t.people;
    await t.fund(liar, 10n * UNIT);
    await t.sendBudget(auction, liar, sealBudget(500_000n, 15));
    await t.bid(auction, bob, 3_200n, 0);
    const { raise } = await t.closeAndReveal(auction);
    assert.equal(raise, defaults.floorRaise);
    await t.launch(auction);
    await t.sent(auction.write.claim([0n]));
    assert.equal(await t.readBalance(t.payment.address, liar.account.address), 10n * UNIT);
    assert.equal(await t.readBalance(await auction.read.shares(), liar.account.address), 0n);
  });

  it("takes several bids from the same person", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const [alice] = t.people;
    await t.bid(auction, alice, 3_000n, 0);
    await t.bid(auction, alice, 2_000n, 6);
    const { raise } = await t.closeAndReveal(auction);
    assert.equal(raise, defaults.floorRaise);
    assert.equal(await auction.read.bidCount(), 2n);
  });
});

describe("running the auction", () => {
  it("opens the pool with every dollar raised, at the auction price", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_400n, 4);
    const { raise } = await t.closeAndReveal(auction);
    await t.launch(auction);
    const { phase, token, pool, shares } = await auction.read.overview();
    assert.equal(phase, PHASE.Trading);
    assert.equal(await t.portal.read.lastPoolQuote(), raise * 10n ** 12n);
    assert.equal(await t.portal.read.lastPoolToken(), SALE);
    assert.equal(await t.dollar.read.balanceOf([pool]), raise * 10n ** 12n);
    const coin = await t.viem.getContractAt("MockLaunchedToken", token);
    assert.equal(await coin.read.balanceOf([shares]), SALE);
    assert.equal(await coin.read.balanceOf([auction.address]), 0n);
  });

  it("keeps to its schedule", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_000n, 4);
    await t.viem.assertions.revertWithCustomError(auction.write.close(), auction, "TooEarly");
    await t.viem.assertions.revertWithCustomError(auction.write.reveal([1n, "0x"]), auction, "WrongPhase");
    await t.viem.assertions.revertWithCustomError(auction.write.launch([zeroHash, "0x"]), auction, "WrongPhase");
    await t.viem.assertions.revertWithCustomError(auction.write.claim([0n]), auction, "WrongPhase");
    await t.endBidding(auction);
    await t.fund(t.people[1], 100n * UNIT);
    await assert.rejects(t.sendBudget(auction, t.people[1], 100n * UNIT));
    await t.sent(auction.write.close());
    await t.viem.assertions.revertWithCustomError(auction.write.close(), auction, "WrongPhase");
  });

  it("refuses a raise the network did not sign", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_000n, 4);
    await t.endBidding(auction);
    await t.sent(auction.write.close());
    const { sealedRaise } = await auction.read.overview();
    const { clearValue, checkSignaturesArgs } = await t.fhevm.helpers.decryptPublicUint64WithSignatures({
      euint64: sealedRaise,
    });
    await assert.rejects(auction.write.reveal([clearValue + 1n, checkSignaturesArgs.decryptionProof]));
    await assert.rejects(auction.write.reveal([0n, checkSignaturesArgs.decryptionProof]));
    await t.sent(auction.write.reveal([clearValue, checkSignaturesArgs.decryptionProof]));
  });

  it("still launches when somebody else finalizes the unwrap first", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_000n, 4);
    const { raise } = await t.closeAndReveal(auction);
    const { unwrapId } = await auction.read.overview();
    await t.sent(
      t.payment.write.finalizeUnwrap([unwrapId, raise, await t.unwrapProof(auction)], { account: t.people[3].account }),
    );
    await t.sent(auction.write.launch([zeroHash, "0x"]));
    assert.equal(await auction.read.phase(), PHASE.Trading);
  });

  it("pays each bid once", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_000n, 4);
    await t.closeAndReveal(auction);
    await t.launch(auction);
    await t.sent(auction.write.claim([0n]));
    await t.viem.assertions.revertWithCustomError(auction.write.claim([0n]), auction, "AlreadyClaimed");
  });

  it("opens refunds straight away when nobody came", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.endBidding(auction);
    await t.sent(auction.write.close());
    assert.equal(await auction.read.phase(), PHASE.Refunding);
  });

  it("listens only to the payment token and the portal", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const { address } = t.people[0].account;
    await t.viem.assertions.revertWithCustomError(
      auction.write.onConfidentialTransferReceived([address, address, zeroHash, "0x"]), auction, "OnlyPaymentToken",
    );
    await t.viem.assertions.revertWithCustomError(
      auction.write.initializeDistribution([address, SALE, "0x", zeroHash]), auction, "OnlyPortal",
    );
  });
});

describe("getting money back when a launch never happens", () => {
  const stuck = async (stage: "bidding" | "revealing" | "funding" | "unwrapped") => {
    const t = await deployAll();
    const auction = await t.createAuction();
    await t.bid(auction, t.people[0], 4_000n, 4);
    await t.bid(auction, t.people[1], 7_000n, 4);
    if (stage === "bidding" || stage === "revealing") await t.endBidding(auction);
    if (stage === "revealing") await t.sent(auction.write.close());
    if (stage === "funding" || stage === "unwrapped") {
      await t.closeAndReveal(auction);
      await t.portal.write.setPaused([true]);
      await t.viem.assertions.revertWithCustomError(
        auction.write.launch([zeroHash, await t.unwrapProof(auction)]), t.portal, "Paused",
      );
    }
    const proof = stage === "funding" || stage === "unwrapped" ? await t.unwrapProof(auction) : "0x";
    if (stage === "unwrapped") {
      const { unwrapId, raise } = await auction.read.overview();
      await t.sent(t.payment.write.finalizeUnwrap([unwrapId, raise, proof]));
    }
    await t.viem.assertions.revertWithCustomError(auction.write.rescue([proof]), auction, "TooEarly");
    await t.networkHelpers.time.increase(7 * DAY + 60);
    await t.sent(auction.write.rescue([stage === "unwrapped" ? "0x" : proof]));
    for (const [i, dollars] of [4_000n, 7_000n].entries()) {
      await t.sent(auction.write.claim([BigInt(i)]));
      assert.equal(await t.readBalance(t.payment.address, t.people[i].account.address), sealBudget(dollars, 4));
    }
    assert.equal(await t.readBalance(t.payment.address, auction.address), 0n);
    await t.viem.assertions.revertWithCustomError(auction.write.rescue(["0x"]), auction, "WrongPhase");
  };

  for (const stage of ["bidding", "revealing", "funding", "unwrapped"] as const) {
    it(`returns every bid in full from the ${stage} stage`, () => stuck(stage));
  }
});

describe("creating auctions", () => {
  it("only answers to the Flap portal", async () => {
    const t = await deployAll();
    const data = encodeAbiParameters(CONFIG, [defaults]);
    await t.viem.assertions.revertWithCustomError(
      t.factory.write.newLauncher([t.creator.account.address, data]), t.factory, "OnlyPortal",
    );
  });

  it("describes its settings in the order it decodes them", async () => {
    const t = await deployAll();
    const schema = await t.factory.read.launcherDataSchema();
    const fields = (CONFIG[0] as { components: readonly { name: string; type: string }[] }).components;
    assert.deepEqual(schema.fields.map((f) => [f.name, f.fieldType]), fields.map((f) => [f.name, f.type]));
    assert.equal(await t.factory.read.factorySpecVersion(), "lf-v1");
  });

  it("publishes a description Flap can parse", async () => {
    const t = await deployAll();
    const auction = await t.createAuction({ name: 'Quo"te\\', symbol: "Q" });
    const text = JSON.parse(await auction.read.description());
    assert.deepEqual(Object.keys(text), [
      "v", "name", "symbol", "quoteToken", "targetRaise", "poolTokenRatio", "titleZh", "titleEn", "summaryZh", "summaryEn",
    ]);
    assert.equal(text.name, 'Quo"te\\');
    assert.equal(text.quoteToken, t.dollar.address.toLowerCase());
    assert.equal(text.targetRaise, "3000000000000000000000");
  });

  it("refuses settings that could not launch", async () => {
    const t = await deployAll();
    const bad: Partial<typeof defaults>[] = [
      { name: "" }, { symbol: "THIRTEENCHARS" }, { totalSupply: 0n }, { totalSupply: 3n * 10n ** 12n },
      { floorRaise: 0n }, { raiseStep: 0n }, { raiseStep: 10n ** 15n }, { biddingSeconds: 10n },
      { biddingSeconds: 31n * 86_400n }, { taxBps: 1001 }, { floorRaise: 1_499n * UNIT },
    ];
    for (const overrides of bad) await assert.rejects(t.createAuction(overrides), JSON.stringify(Object.keys(overrides)));
    await t.createAuction({ floorRaise: 1_500n * UNIT });
  });

  it("never changes an auction that already exists", async () => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const before = await t.publicClient.getCode({ address: auction.address });
    await t.viem.assertions.revertWithCustomError(
      t.factory.write.upgradeVaultImplementation([t.dollar.address]), t.factory, "OnlyGuardian",
    );
    await t.sent(t.factory.write.upgradeVaultImplementation([t.dollar.address], { account: t.guardian.account }));
    assert.equal(await t.publicClient.getCode({ address: auction.address }), before);
    await assert.rejects(t.createAuction());
  });
});

describe("staying inside the network limits", () => {
  it("costs the same however many people bid", async (ctx) => {
    const t = await deployAll();
    const auction = await t.createAuction();
    const cost = async (label: string, receipt: { transactionHash: `0x${string}`; gasUsed: bigint }) => {
      const { globalHCU, maxHCUDepth } = await t.fhevm.computeTransactionHCU(receipt.transactionHash);
      ctx.diagnostic(`${label.padEnd(12)} gas ${receipt.gasUsed}  HCU ${globalHCU}  depth ${maxHCUDepth}`);
      assert.ok(globalHCU < 20_000_000 && maxHCUDepth < 5_000_000, label);
      return globalHCU;
    };
    await t.sent(t.faucet.write.drip({ account: t.people[0].account }));
    assert.equal(await t.readBalance(t.payment.address, t.people[0].account.address), 10_000n * UNIT);
    await cost("first bid", await t.sendBudget(auction, t.people[0], sealBudget(9_000n, 3)));
    const second = await cost("second bid", await t.bid(auction, t.people[1], 9_000n, 3));
    for (let i = 2; i < 7; i++) await t.bid(auction, t.people[i], 100n, i);
    const eighth = await cost("eighth bid", await t.bid(auction, t.people[7], 9_000n, 3));
    assert.equal(second, eighth);
    const { closing, revealing } = await t.closeAndReveal(auction);
    await cost("close", closing);
    await cost("reveal", revealing);
    await cost("launch", await t.launch(auction));
    await cost("claim", await t.sent(auction.write.claim([0n])));
  });
});
