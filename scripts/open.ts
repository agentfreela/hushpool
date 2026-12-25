import { parseUnits } from "viem";
import { createAuction, drip, encryptBid, sendBid } from "../shared/auction.ts";
import { PEOPLE, fillPocket, log, owner, people } from "./people.ts";

const [seconds = "240", name = "Moth", symbol = "MOTH"] = process.argv.slice(2);

const { auction, receipt } = await createAuction(owner, {
  name,
  symbol,
  meta: "",
  totalSupply: parseUnits("1000000", 18),
  floorRaise: parseUnits("3000", 6),
  raiseStep: parseUnits("1000", 6),
  biddingSeconds: BigInt(seconds),
  taxBps: 100,
});
log("auction", auction, receipt.gasUsed, "gas", receipt.transactionHash);

for (const [i, person] of people.entries()) {
  const { dollars, level } = PEOPLE[i];
  await fillPocket(person.wallet.account.address);
  await drip(person);
  const bid = await sendBid(person, auction, await encryptBid(person, dollars, level));
  log("bid", i + 1, "from", person.wallet.account.address, bid.gasUsed, "gas", bid.transactionHash);
}
process.exit(0);
