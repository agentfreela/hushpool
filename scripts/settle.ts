import { formatEther, formatUnits, isAddress } from "viem";
import { PHASE, claim, openReader, overview, readBids, settle } from "../shared/auction.ts";
import { sealBudget, settle as settleInTheClear } from "../shared/model.ts";
import { PEOPLE, log, owner, people, usd } from "./people.ts";
import { publicClient } from "./session.ts";

const auction = process.argv[2];
if (!isAddress(auction)) throw new Error("Usage: node scripts/settle.ts <auction>");

const wait = Number((await overview(owner, auction)).biddingEnds) + 5 - Date.now() / 1000;
if (wait > 0) {
  log("bidding is open for", Math.ceil(wait), "more seconds");
  await new Promise((resolve) => setTimeout(resolve, wait * 1000));
}

const { overview: o, receipts } = await settle(owner, auction, (step) => log(step));
for (const [step, receipt] of Object.entries(receipts)) log(step, receipt.gasUsed, "gas", receipt.transactionHash);
log("raised", usd(o.raise), "token", o.token, "pool", o.pool);

for (const bid of await readBids(owner, auction, o.bidCount)) {
  if (bid.claimed) continue;
  const receipt = await claim(owner, auction, bid.id);
  log("paid out bid", bid.id + 1n, receipt.gasUsed, "gas", receipt.transactionHash);
}

const bids = await readBids(owner, auction, o.bidCount);
const ours = people.map((person) => person.wallet.account.address);
const onlyOurs = bids.length === ours.length && bids.every((bid, i) => bid.bidder === ours[i]);
if (onlyOurs && o.phase === PHASE.Trading) {
  const sale = { ...o, saleUnits: o.totalSupply / 2n / 10n ** 12n };
  const expected = settleInTheClear(sale, PEOPLE.map(({ dollars, level }) => ({ budget: sealBudget(dollars, level) })));
  if (expected.raise !== o.raise) throw new Error(`Expected a raise of ${usd(expected.raise)}`);
  for (const [i, person] of people.entries()) {
    const read = await openReader(person, [auction]);
    const [tokens, refund] = await read([
      { contractAddress: auction, encryptedValue: bids[i].tokensOut },
      { contractAddress: auction, encryptedValue: bids[i].refundOut },
    ]);
    log("bidder", i + 1, "reads", formatUnits(tokens, 6), o.symbol, "and", usd(refund), "back");
    const model = expected.outcomes[i];
    if (tokens !== model.tokens || refund !== model.refund) {
      throw new Error(`Expected ${formatUnits(model.tokens, 6)} and ${usd(model.refund)}`);
    }
  }
  log("every number matches the same auction worked out in the clear");
}
log("left", formatEther(await publicClient.getBalance({ address: owner.wallet.account.address })), "tBNB");
process.exit(0);
