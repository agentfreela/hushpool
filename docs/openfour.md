# The path to OpenFour and Four.meme

OpenFour is the launch engine of Four.meme. It builds a launch out of modules, one for the token, one for the vault, one for the price curve, one for who may trade and one for opening the pool. Hushpool adds a new kind of launch to it, where the price stays sealed until everybody has had a turn.

The code is in [contracts/openfour](../contracts/openfour) and the full run is in [test/fork/openfour.test.ts](../test/fork/openfour.test.ts).

## What is new and what is reused

| Slot | Module | From |
|---|---|---|
| Token | the standard OpenFour token | OpenFour, unchanged |
| Vault | the standard OpenFour vault | OpenFour, unchanged |
| Curve | `SealedPriceCurve` | this repository |
| Trade | `AuctionOnlyTrade` | this repository |
| Migration | the PancakeSwap migration of the Bonding V1 preset | OpenFour, unchanged |
| Validator | `SealedPresetValidator` | this repository |

Both new modules take a single setting, the address of the auction, and describe it through `moduleEncodeSchema()`. OpenFour's own tools can build the form from that.

## How a launch goes

1. The creator calls `OpenFourHushPoolFactory.create`. One transaction creates the auction and its token. The whole supply goes into the OpenFour vault, so the meme has an address from the first minute.
2. While people bid, the curve answers "The price is still sealed" and the trade policy accepts one buyer only, the auction. Nobody can trade early.
3. Bidding ends, the contract finds the price on encrypted bids, and one number is decrypted.
4. The auction buys the whole sale in one trade. That sells the vault out, and OpenFour opens the PancakeSwap pool by itself with the money raised and the other half of the supply. The liquidity is burned.
5. Winners and losers collect in the same way, still sealed.

OpenFour asks its own server to sign every token creation. That signature is needed in step 1, before the first bid. Once money is in, no outside party can stop a launch.

## Fees

We measured these on the copy of BNB testnet with the Bonding V1 fee settings.

- OpenFour charges 1% on top of the purchase. The auction leaves room for it, so winners pay the price they saw.
- It charges 2% of the money when the pool opens. That makes the pool open 2% under the auction price. On Flap the two are equal.
- Half of that second fee goes to whoever created the token. The token is created by the auction, so the auction passes it on to the creator.

## What was tested and how

The test runs on a local copy of BNB testnet, with the OpenFour contracts that are deployed there. Three things had to be simulated, and each one is a single line in the test.

- We act as the owner of the OpenFour registry to add the modules and the preset. On a public network only the OpenFour team can do that.
- We replace the OpenFour signer with a key of our own.
- We tell the copy to accept any decryption proof, because Zama's network cannot sign for a copy.

The public testnet does not have this path yet, for the first reason. The auction itself is the same code that runs there today with Flap.

## What it would take to go live

1. Send the two modules, the validator and the preset to the OpenFour team for review. Their guide asks for the code, tests, purpose, settings, tag, version and expected composition, and all of it is in this folder.
2. After approval, OpenFour registers `module.curve.sealed_price`, `module.trade.auction_only` and the preset.
3. Deploy `OpenFourHushPoolFactory` with the new preset number.
4. The creation page asks OpenFour for a signature before the auction starts, as Four.meme already does for every token.
