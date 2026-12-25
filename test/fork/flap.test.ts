import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeAbiParameters, parseUnits } from "viem";
import { GAS, gasToSettle } from "../../shared/auction.ts";
import { findSalt } from "../../shared/salt.ts";
import { MOST_AT_ONCE } from "../../web/worker.ts";
import { CONFIG, PHASE } from "../setup.ts";
import { BSC_TESTNET, deployOnFork } from "./setup.ts";

const PLUGIN_ESTIMATE_PERCENTAGE = 120n;

describe("on a copy of BNB testnet, with the live Flap portal", () => {
  it("runs from the first bid to the last claim", async () => {
    const t = await deployOnFork();
    const fits = async (gift: bigint, estimate: Promise<bigint>) => {
      const needed = ((await estimate) * 100n) / PLUGIN_ESTIMATE_PERCENTAGE;
      assert.ok(needed <= gift, `needs ${needed} and a visitor gets ${gift}`);
    };
    assert.ok(gasToSettle(PHASE.Bidding) <= MOST_AT_ONCE);
    const factory = await t.viem.deployContract("FlapHushPoolFactory", [
      BSC_TESTNET.flapPortal, t.payment.address, t.deployer.address, BSC_TESTNET.flapGuardian,
    ]);
    const portal = await t.viem.getContractAt("IFlapPortal", BSC_TESTNET.flapPortal);
    await t.sent(
      portal.write.newLauncher([factory.address, encodeAbiParameters(CONFIG, [t.defaults])], { account: t.creator.account }),
    );
    const [address] = await factory.read.latestAuctions([1n]);
    const auction = await t.viem.getContractAt("FlapHushPool", address);
    assert.equal((await auction.read.creator()).toLowerCase(), t.creator.account.address);

    for (const person of t.people.slice(0, 3)) await t.bidEverything(address, person);
    await t.networkHelpers.time.increaseTo((await auction.read.biddingEnds()) + 1n);
    await fits(GAS.close, auction.estimateGas.close());
    await t.sent(auction.write.close());
    await t.acceptAnyDecryption();
    await fits(GAS.reveal, auction.estimateGas.reveal([parseUnits("5000", 6), "0x00"]));
    await t.sent(auction.write.reveal([parseUnits("5000", 6), "0x00"]));

    const expected = findSalt(BSC_TESTNET.flapPortal, BSC_TESTNET.flapToken);
    await fits(GAS.launch, auction.estimateGas.launch([expected.salt, "0x00"]));
    await t.sent(auction.write.launch([expected.salt, "0x00"]));
    const { phase, token, pool, shares } = await auction.read.overview();
    assert.equal(phase, PHASE.Trading);
    assert.equal(token.toLowerCase(), expected.token);
    assert.equal(await t.balance(BSC_TESTNET.usd, pool), parseUnits("5000", 18));
    assert.equal(await t.balance(token, pool), t.defaults.totalSupply / 2n);
    assert.equal(await t.balance(token, shares), t.defaults.totalSupply / 2n);
    assert.ok(await t.liquidityIsBurned(pool));
    for (const id of [0n, 1n, 2n]) {
      await fits(GAS.claim, auction.estimateGas.claim([id]));
      await t.sent(auction.write.claim([id]));
    }
  });
});
