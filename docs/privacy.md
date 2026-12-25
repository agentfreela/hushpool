# How the secrecy works

This page explains what is encrypted, who holds which key, what an outsider can still work out, and what you have to trust. The contract is [HushAuction.sol](../contracts/HushAuction.sol).

## A bid is one encrypted number

The browser takes the dollars, rounds them down to a multiple of 0.000016, and writes the price level into the last four bits.

```
budget = floor(dollars × 1,000,000 / 16) × 16 + level        level is 0 to 15
```

That number is encrypted on the device and sent as a confidential transfer of the payment token. The transfer is the bid, and there is no second message.

Putting both answers in one number matters for two reasons.

- **The two halves cannot be separated.** An encrypted input is tied to the wallet that made it and to the contract that receives it. A price sent on the side would be tied to the payment token instead of the bidder, and anyone could copy it from the public queue and use it with their own money.
- **A wrong bid stays quiet.** A bid with no money behind it, or above the cap of one million dollars, counts as zero. The contract does not refuse it, because a refusal would tell everyone something about the balance.

## Who can open what

Every encrypted value carries a list of addresses that may decrypt it. These are all the lists an auction ever writes.

| Value | Auction contract | Bidder | Everyone |
|---|---|---|---|
| Money and price limit of a bid | computes with it | yes | no |
| Price limit alone | computes with it | no | no |
| Demand at each of the 16 prices | computes with it | no | no |
| Total raised | computes with it | yes | yes, after the end |
| Share filled at the final price | computes with it | no | no |
| Tokens won and money back | computes with it | yes | no |

"Computes with it" means the contract can add, compare and select encrypted values. It has no way to look at them. The only line that opens anything to the public is in `close()`, and it opens the total raised.

There is no owner, no pause and no upgrade. Whoever could change the code could also give themselves a key, so an auction is a fixed copy of code that everybody can read before bidding. The factory can point new auctions at a newer version, and that never touches one that exists.

## One number comes out

When bidding ends the contract works out this value without opening any bid.

```
raise = the highest, over the 16 prices, of min(demand at that price, dollars needed to sell everything at that price)
```

The price is that total divided by the tokens for sale, so publishing the price already says as much as the total does. If demand misses the lowest price, the number is zero. It does not say how much was missing.

Everything after that is arithmetic on encrypted values. Bids above the final price are filled. Bids exactly at it share what is left, in proportion to their money. Bids below it are returned.

## Winners and losers look the same

Anyone can press the button that pays a bid, and the money always goes to whoever placed it. The contract runs the same steps and sends the same two transfers for every bid. A winner receives encrypted tokens and an encrypted zero, a loser receives an encrypted zero and encrypted dollars, and from outside they cannot be told apart. A test compares the two and fails if they ever differ.

## What an outsider can still work out

- **Who and when.** Addresses, times and the number of bids are public. Hushpool hides how much, not who.
- **A ceiling on most bids.** Turning dollars into confidential dollars is a public deposit, and a wallet cannot bid more than it holds. On testnet everybody deposits the same $10,000, so the ceiling says nothing. With real money it helps to deposit a round amount ahead of time, larger than the bid.
- **A lot, when there are only one or two bidders.** With a single bid the total raised is that bid. The page warns while an auction has fewer than three.
- **The exact sum of the winners, when the total falls between two prices.** That happens when the winners fill the sale by themselves. It is a sum, and more winners hide each other better.
- **What you take out.** Tokens stay encrypted after the auction. Turning them into ordinary ones to trade shows that amount.

A bidder who named exactly the final price also learns which share of that price was filled. That is one more number than the public has, and it says nothing about any single bid.

## Showing a bid on purpose

`shareBid` lets the bidder open one bid to one address, for an accountant, a partner or an auditor. Nobody else can call it, and it cannot be taken back, because a value that was read cannot be unread.

## What you have to trust

- **Zama's key network.** The decryption key is split among independent operators, and a minimum number of them must work together to open a value. [Zama's documentation](https://docs.zama.org/protocol/protocol/overview/kms) gives 9 out of 13 as the example. If that many broke the rules together, they could open bids. They sign every public decryption, and the contract checks those signatures before it accepts the total.
- **Zama's coprocessor.** It does the arithmetic on encrypted values that the contract asks for.
- **The page you bid from.** It sees your bid before it is encrypted, like any wallet does. The page is static, its code is in [web](../web), and you can run your own copy.
- **BNB Chain and Flap** for keeping the order of events and for opening the pool.

If the key network stops answering, the price waits and nothing is lost. If an auction has not launched seven days after the end, anyone can open full refunds. Until the price is out, a refund sends the encrypted money back as it came and needs no decryption at all. In the short step between the price and the launch, it needs the one that was already asked for.

## Why not something simpler

- **Commit and reveal** needs every bidder to come back. Whoever is losing can stay away, and in the end every bid is public.
- **A trusted server** that collects bids works until the day it leaks, or until its owner takes a look.
- **A proof made on the device** can show that one bid is valid. It cannot add up the bids of people who do not trust each other, unless somebody sees them all.
