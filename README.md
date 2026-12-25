# Hushpool

**Sealed bids. One price. Open pool.**

Hushpool launches a token on BNB Chain without showing anyone's hand. People send encrypted bids, and the contract finds one fair price without opening any of them. Every dollar raised goes straight into the trading pool with the other half of the supply, so trading opens at the price the winners paid.

- **Try it** at [hushpool.wyyagency.workers.dev](https://hushpool.wyyagency.workers.dev). It runs on BNB testnet with free test money. You need no wallet and no coins, and a bid takes about half a minute.
- **Read the design** in [How the secrecy works](docs/privacy.md) and [The path to OpenFour and Four.meme](docs/openfour.md).

![One auction, as the bidder sees it and as the public sees it](docs/images/views.png)

## Why it exists

On an open launch every order is public before it goes through. Bots read it, buy first and sell back higher. The people a new project most wants to reach are the ones who pay for that, and the price on the first day says more about speed than about what the token is worth.

Hushpool is for a team that wants a fair first day, and for buyers who would rather not announce what they are about to do.

The usual answer is commit and reveal, and it has three holes. Bidders must come back to open their bids. Whoever is losing can simply stay away. And in the end every bid is public anyway. With encrypted contracts nobody has to come back, nobody can walk away, and losing bids stay closed forever.

## How it works

1. **Seal your bid.** You say how much you put in and the most you would pay. Your browser turns both answers into one encrypted number and sends it with the money, in a single transfer.
2. **One price comes out.** When time is up, anyone can press the button. The contract adds up the sealed bids, finds where demand meets supply and has one number decrypted, the total raised. The price follows from it.
3. **The pool opens.** Winners all pay that price. The dollars and the other half of the tokens open a pool on PancakeSwap in one transaction, and the liquidity is burned, so nobody can pull it out. There are no free tokens, not even for the creator.

If the bids do not reach the lowest price, everybody gets all their money back.

### An example with three bids

One million tokens, half of them for sale, and 16 prices from $0.006 to $0.036.

| Bid | Puts in | Pays at most | Receives | Gets back |
|---|---|---|---|---|
| 1 | $4,000 | $0.022 | 333,333 tokens | nothing |
| 2 | $2,500 | $0.012 | 166,664 tokens | $500 |
| 3 | $3,000 | $0.008 | nothing | $3,000 |

The final price is $0.012 and the total is $6,000. Bid 1 was ready to pay more and still pays $0.012. Bid 2 named exactly the final price, so it takes what is left at that price. The public learns the price and the total, and nothing in this table except that three bids arrived.

## Who sees what

| | The bidder | Everyone else |
|---|---|---|
| That a bid arrived, when, and from which address | yes | yes |
| How much money is in it | yes | no |
| The highest price it accepts | yes | no |
| What it won and what came back | yes | no |
| The final price and the total raised | yes | yes |

Everyone else means everyone, the person who opened the auction, the people who run this site and the ones who run the network included. A bidder can show one bid to one address on purpose, for an accountant or a partner.

An auction decrypts one number in its whole life. It has no owner, no pause and no upgrade.

### Limits

- Hushpool hides how much, not who. Addresses and times are public.
- With one or two bidders the total can give a bid away. The page warns while there are fewer than three.
- Turning dollars into confidential dollars is a public deposit, and so is taking tokens out to trade.
- A bid is final. There is no cancel button, because cancelling would say something about the bid.
- Zama's key network must be up for the price to come out. If it is slow, the auction waits and nothing is lost. Seven days after the end, anyone can open full refunds.

[How the secrecy works](docs/privacy.md) has the full list, with what an outsider can still work out and what you have to trust.

## The contracts

| Contract | Job |
|---|---|
| [HushAuction.sol](contracts/HushAuction.sol) | The auction. Takes sealed bids, finds the price, pays everybody, opens refunds |
| [ConfidentialToken.sol](contracts/ConfidentialToken.sol) | Wraps an ordinary token into one with encrypted balances, following ERC-7984 |
| [FlapHushPool.sol](contracts/flap/FlapHushPool.sol) | The auction as a Flap launcher |
| [FlapHushPoolFactory.sol](contracts/flap/FlapHushPoolFactory.sol) | Creates auctions through the Flap portal |
| [OpenFourHushPool.sol](contracts/openfour/OpenFourHushPool.sol) | The auction with a token born on OpenFour |
| [SealedModules.sol](contracts/openfour/SealedModules.sol) | Two OpenFour modules and their validator |

One auction core serves both launchpads, and nothing about the secrecy changes between them.

### On Flap

The auction is a Flap launcher. It is created with `Portal.newLauncher`, and Flap can build the creation form from the settings the factory describes. When the price is out, the auction calls `Portal.launchTaxTokenV2` with all the money raised and receives the half that was sold through `initializeDistribution`. Flap creates the token, opens the pool and burns the liquidity in that same transaction. The creator earns a 1% fee on trades for 30 days.

This runs on the live Flap portal on BNB testnet.

### On OpenFour

The token is born on OpenFour, the launch engine of Four.meme, before the first bid. A new curve answers "The price is still sealed" and a new trade policy accepts one buyer, the auction. After the price is out the auction buys the whole sale in one trade, and OpenFour opens the pool by itself.

This runs in the test suite, against the real OpenFour contracts on a copy of BNB testnet. New modules are added by the OpenFour team after a review, and [the path to OpenFour](docs/openfour.md) says what we would send them.

## What is real and what is simulated

| Part | Status |
|---|---|
| Encryption, sealed arithmetic and decryption | Real, on Zama's testnet network |
| Auctions, tokens and pools launched through Flap | Real, on BNB testnet |
| Dollars | Test money. Anyone can mint it, and it has no value |
| The three sample bidders in the first auctions | Ours, made by the scripts in this repository |
| Gas for visitors | A gift of test BNB from our server, with a daily limit |
| Launch through OpenFour | Simulated on a local copy of BNB testnet, with the real OpenFour contracts |
| Tests in `npm test` | Local, with stand-ins for Flap and for the encryption network |

## Run it yourself

You need Node 22.23.4 or newer.

```
git clone https://hushpool.wyyagency.workers.dev/hushpool.git
cd hushpool
npm ci --ignore-scripts
npm test
```

| Command | What it does |
|---|---|
| `npm test` | 40 tests of the auction and the OpenFour modules, in under a minute |
| `npm run test:fork` | Two whole launches on a copy of BNB testnet, against the real Flap and OpenFour contracts, in about five minutes |
| `npm run check` | Compares the contracts on BNB testnet with this code, byte by byte |
| `npm run build`, then `npm run serve` | The site, at http://localhost:5173 |
| `npm run local` | A private chain with two sample auctions, while `serve` is running. Open http://localhost:5173/?net=local |

The scripts that run a whole auction on testnet are in [scripts](scripts). They read a testnet key from standard input and never store it.

```
echo $KEY | node scripts/open.ts 240 Moth MOTH
echo $KEY | node scripts/settle.ts 0xYourAuction
```

`settle.ts` waits for the end, finds the price, launches, pays every bid, and then compares each result with the same auction worked out in the clear.

## On BNB testnet

| Contract | Address |
|---|---|
| Flap launcher factory | [0x39450bdc56ae359f1ed34f1a87a9ed46f512ce0b](https://testnet.bscscan.com/address/0x39450bdc56ae359f1ed34f1a87a9ed46f512ce0b) |
| Confidential test dollar | [0x847c37162194ae14926dc326222e8d3fbebe8cd0](https://testnet.bscscan.com/address/0x847c37162194ae14926dc326222e8d3fbebe8cd0) |
| Confidential token deployer | [0x0ef3b1184720489ccc2291d8dc9aff39b45ebc45](https://testnet.bscscan.com/address/0x0ef3b1184720489ccc2291d8dc9aff39b45ebc45) |
| Test dollar faucet | [0xce4bc5a57e3b200ed05ede94e9526aa70216d6ac](https://testnet.bscscan.com/address/0xce4bc5a57e3b200ed05ede94e9526aa70216d6ac) |

## What it costs

| Step | Gas | Encrypted work, out of 20 million per transaction |
|---|---|---|
| Open an auction | 0.5 million | none |
| Place a bid | 2.5 million | 5.8 million |
| Add up the bids | 0.8 million | 5.8 million |
| Write the price | 2.4 million | 8.8 million |
| Launch and open the pool | 6.9 million | 0.2 million |
| Pay one bid | 1.2 million | 4.8 million |

At the 0.05 gwei we pay on testnet, a bid costs 0.000126 BNB. Nothing in the contract loops over the bids, so the eighth bid costs the same as the second, and so would the millionth.

On mainnet Zama also charges for each encrypted input it checks and each value it decrypts. Its [litepaper](https://docs.zama.org/protocol/zama-protocol-litepaper) lists from $0.005 to $0.50 per input and from $0.001 to $0.10 per decryption, depending on volume. Hushpool keeps both counts low. A bid is one input, and a whole auction needs two public decryptions however many people take part.

## Misuse, and where it stands

- **A creator can bid in their own auction** from another wallet and push the price up. They pay real money for it at that same price, and the money stays in the pool for good. Buyers are safest naming a limit they believe in, because they never pay more than that.
- **One buyer can win most of a sale unseen.** The amounts are sealed, so nobody can tell. A limit per person can be checked on encrypted values, and it is the next thing we would add.
- **Hiding money.** Addresses stay public and each bid can be opened to an auditor, so this is a poor place to hide. The confidential dollar is the standard ERC-7984 wrapper, with nothing added.
- **Bad projects.** A fair price does not make a token good. Launching stays open to anyone, like on Flap itself.

## What comes next

1. **An outside audit** of the auction core.
2. **Flap on mainnet.** Flap reviews and enables each launcher factory there. Zama already runs on BNB mainnet, and the contracts pick its addresses by chain, so the code does not change.
3. **OpenFour review** of the two modules.
4. **A sealed limit per person**, so one wallet cannot take the whole sale.

## Who made it

[wyy agency](https://wyy.com.br), a studio that does design, web and software. Everything in this repository was written in December 2026 for the BNB Privacy Hackathon, on top of the open source below.

| Used | For | License |
|---|---|---|
| [Zama FHEVM](https://docs.zama.org/protocol) | Encrypted values in Solidity and in the browser | BSD-3-Clause-Clear |
| [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts) and [Confidential Contracts](https://docs.openzeppelin.com/confidential-contracts) | Tokens, clones, safety checks | MIT |
| [Hardhat](https://hardhat.org) and [viem](https://viem.sh) | Building, testing and talking to the chain | MIT |
| [OpenFour interfaces](https://github.com/four-meme-community/openfour-docs) | The shapes our modules follow | MIT |
| [Flap documentation](https://docs.flap.sh) | The portal interface, written from the public documentation | |
| [Overpass](https://github.com/RedHatOfficial/Overpass) | The typeface | SIL OFL 1.1 |

Hushpool is under the [MIT license](LICENSE). Zama's libraries are free for prototypes and research, and Zama says that apps built on its protocol, like this one, need no extra license to go commercial.
