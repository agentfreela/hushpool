import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodePacked, keccak256, parseAbi, parseUnits, toBytes, type Hex } from "viem";
import { PHASE } from "../setup.ts";
import { BSC_TESTNET, deployOnFork } from "./setup.ts";

const OPENFOUR = parseAbi([
  "struct Metadata { bytes32 moduleId; string version; string name; string description; address author; uint16 feeShareBps; }",
  "struct Preset { uint256 id; string name; string description; string version; bool active; bool createEnabled; address validator; bytes32 tokenModuleId; bytes32 vaultModuleId; bytes32 curveModuleId; bytes32 tradeModuleId; bytes32 migrateModuleId; bytes32 tokenImplId; bytes32 customDataId; address author; }",
  "function owner() view returns (address)",
  "function getPreset(uint256 presetId) view returns (Preset)",
  "function upsertModule(bytes32 moduleKey, address implementation, uint8 kind, Metadata metadata, bool active)",
  "function upsertPreset(Preset preset)",
  "function setSigner(address signer)",
  "function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes proof) payable",
  "error CoreErrCurveRejected()",
]);
const BONDING_PRESET = 1778027615722n;
const SEALED_PRESET = 20261224n;
const idOf = (tag: string) => keccak256(toBytes(tag));

describe("on a copy of BNB testnet, with the live OpenFour core", () => {
  it("creates the token first, keeps it untouchable, then sells it in one trade and opens the pool", async () => {
    const t = await deployOnFork();
    const { openFourCore: core, openFourRegistry: registry, usd } = BSC_TESTNET;
    const read = { address: registry, abi: OPENFOUR } as const;
    const admin = await t.impersonate(await t.publicClient.readContract({ ...read, functionName: "owner" }));

    const curve = await t.viem.deployContract("SealedPriceCurve");
    const trade = await t.viem.deployContract("AuctionOnlyTrade");
    const validator = await t.viem.deployContract("SealedPresetValidator");
    const modules = [["module.curve.sealed_price", curve.address, 2], ["module.trade.auction_only", trade.address, 3]] as const;
    for (const [tag, implementation, kind] of modules) {
      const metadata = {
        moduleId: idOf(tag), version: "1.0.0", name: tag, description: "", author: t.owner.account.address, feeShareBps: 0,
      };
      await t.sent(admin.writeContract({ ...read, functionName: "upsertModule", args: [idOf(tag), implementation, kind, metadata, true] }));
    }
    const bonding = await t.publicClient.readContract({ ...read, functionName: "getPreset", args: [BONDING_PRESET] });
    const preset = {
      ...bonding, id: SEALED_PRESET, name: "Sealed price", validator: validator.address,
      curveModuleId: idOf(modules[0][0]), tradeModuleId: idOf(modules[1][0]),
    };
    await t.sent(admin.writeContract({ ...read, functionName: "upsertPreset", args: [preset] }));
    await t.sent(admin.writeContract({ address: core, abi: OPENFOUR, functionName: "setSigner", args: [t.owner.account.address] }));

    const factory = await t.viem.deployContract("OpenFourHushPoolFactory", [
      core, BSC_TESTNET.pancakeFactory, SEALED_PRESET, t.payment.address, t.deployer.address,
    ]);
    const config = { ...t.defaults, taxBps: 0 };
    const requestId = 1n;
    const address = await factory.read.predict([t.creator.account.address, requestId]);
    const validTimestamp = BigInt(await t.networkHelpers.time.latest()) + 3_600n;
    const request = { requestId, validTimestamp, tokenSalt: idOf("moth"), signature: "0x" as Hex };
    const args = await factory.read.createArgs([address, config, request, 0n]);
    const payload = encodePacked(
      ["string", "uint256", "address", "bytes32"], ["createOpenFourToken", 97n, address, keccak256(args)],
    );
    request.signature = await t.owner.signMessage({ message: { raw: keccak256(payload) } });
    await t.sent(factory.write.create([config, request], { account: t.creator.account }));

    const auction = await t.viem.getContractAt("OpenFourHushPool", address);
    const token = await auction.read.token();
    const sale = config.totalSupply / 2n;
    const tryToBuy = () =>
      t.publicClient.simulateContract({
        address: core, abi: OPENFOUR, functionName: "buy", args: [token, sale, parseUnits("5000", 18), 0n, "0x"],
        account: t.people[4].account,
      });
    await assert.rejects(tryToBuy(), /CoreErrCurveRejected/);

    for (const person of t.people.slice(0, 3)) await t.bidEverything(address, person);
    await t.networkHelpers.time.increaseTo((await auction.read.biddingEnds()) + 1n);
    await t.sent(auction.write.close());
    await t.acceptAnyDecryption();
    await t.sent(auction.write.reveal([parseUnits("5000", 6), "0x00"]));
    await t.sent(auction.write.launch(["0x00"]));

    const { phase, pool, shares } = await auction.read.overview();
    const price = await auction.read.saleQuote();
    assert.equal(phase, PHASE.Trading);
    assert.equal(price, (parseUnits("5000", 18) * 100n) / 101n);
    assert.equal(await t.balance(token, shares), sale);
    assert.equal(await t.balance(token, pool), sale);
    assert.ok(await t.liquidityIsBurned(pool));
    const near = (a: bigint, b: bigint) => assert.ok(a - b < 10n && b - a < 10n, `${a} is not ${b}`);
    near(await t.balance(usd, pool), (price * 98n) / 100n);
    near(await t.balance(usd, t.creator.account.address), price / 100n);
    assert.equal(await t.balance(usd, address), 0n);
    for (const id of [0n, 1n, 2n]) await t.sent(auction.write.claim([id]));
  });
});
