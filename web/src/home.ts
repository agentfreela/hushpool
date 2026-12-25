import type { Address } from "viem";
import { factoryAbi } from "../../shared/abi.ts";
import { PHASE, overview, type Overview } from "../../shared/auction.ts";
import { LEVELS } from "../../shared/model.ts";
import { chainTime, reader } from "./chain.ts";
import { duration, fill, h, icon, ladder, price } from "./dom.ts";
import { createTank } from "./tank.ts";

const EXAMPLE = ladder(Array.from({ length: LEVELS }, (_, level) => 0.006 + 0.002 * level));

const SECRETS = [
  ["That you placed a bid", true, true],
  ["How much you put in", true, false],
  ["The highest price you accept", true, false],
  ["What you won and what came back", true, false],
  ["The final price and the total raised", true, true],
] as const;

const STEPS = [
  ["Seal your bid", "Say how much you put in and the most you would pay. Your browser encrypts both before anything leaves your device."],
  ["One price comes out", "When time is up the contract adds up the sealed bids without opening them. A single number is decrypted, and it gives the price."],
  ["The pool opens", "Winners all pay that price. The money and the other half of the tokens go straight into a trading pool, so trading starts at the same price."],
] as const;

function ticket(address: Address, o: Overview) {
  const left = Number(o.biddingEnds) - chainTime();
  const live = o.phase === PHASE.Bidding && left > 0;
  const raised = (2 * Number(o.raise) * 1e12) / Number(o.totalSupply);
  const state = live ? `Closes in ${duration(left)}` : o.phase === PHASE.Trading ? `Everyone paid ${price(raised)}` : o.phase === PHASE.Refunding ? "Money returned" : "Price pending";
  return h(
    "a",
    { class: `ticket ${live ? "live" : ""}`, href: `#/auction/${address}` },
    h("strong", {}, o.symbol),
    h("span", {}, o.name),
    h("em", {}, state),
    h("small", {}, `${o.bidCount} sealed ${o.bidCount === 1n ? "bid" : "bids"}`),
  );
}

export function homeView() {
  const tank = createTank(EXAMPLE);
  const caption = h("figcaption", {});
  const open = h("div", { class: "tickets" }, h("p", { class: "fine" }, "Looking for auctions…"));
  const past = h("div", { class: "tickets" });
  const enter = h("a", { class: "go", href: "#auctions" }, "Place a sealed bid", icon("arrow"));

  const scenes: [number, () => void][] = [
    [3200, () => { tank.set({ open: false, mine: { level: 11, label: "Your limit, only you see it" } }); caption.textContent = "While bidding is open, nobody can look inside."; }],
    [5200, () => { tank.set({ open: true, level: 6, line: "Everyone pays $0.018", mine: { level: 11, label: "Your limit was $0.028" } }); caption.textContent = "You offered up to $0.028. You pay $0.018, like every winner."; }],
  ];
  let scene = 0;
  let timer: ReturnType<typeof setTimeout>;
  const play = () => {
    const [wait, show] = scenes[scene++ % scenes.length];
    show();
    timer = setTimeout(play, wait);
  };
  play();

  void (async () => {
    const { publicClient, deployment } = reader;
    const addresses = await publicClient.readContract({ address: deployment.factory, abi: factoryAbi, functionName: "latestAuctions", args: [24n] });
    const all = await Promise.all(addresses.map(async (address) => ({ address, o: await overview(reader, address) })));
    const live = all.filter(({ o }) => o.phase === PHASE.Bidding && Number(o.biddingEnds) > chainTime());
    const done = all.filter((item) => !live.includes(item));
    if (live.length > 0) enter.href = `#/auction/${live.at(-1)!.address}`;
    fill(open, live.map(({ address, o }) => ticket(address, o)), h("a", { class: "ticket new", href: "#/start" }, h("strong", {}, "Yours"), h("span", {}, "Open an auction in a minute"), h("em", {}, "Start one", icon("arrow"))));
    fill(past, done.map(({ address, o }) => ticket(address, o)));
  })().catch((error) => {
    console.error(error);
    fill(open, h("p", { class: "fine" }, "The list did not load. Check your connection and refresh the page."));
  });

  const el = h(
    "main",
    { class: "home" },
    h("section", { class: "hero" },
      h("div", {},
        h("h1", {}, "Sealed bids.", h("br"), "One price.", h("br"), "Open pool."),
        h("p", { class: "lead" }, "Launch a token without showing anyone’s hand. Bids stay encrypted from start to finish, one fair price comes out, and every dollar raised opens the trading pool."),
        h("p", { class: "actions" }, enter, h("a", { class: "plain", href: "#/start" }, "Start an auction")),
        h("p", { class: "fine" }, "Runs on BNB testnet with free test money. No wallet needed to try."),
      ),
      h("figure", { class: "gauge" }, tank.el, caption),
    ),
    h("section", { class: "steps", id: "how" }, STEPS.map(([title, text]) => h("article", {}, h("h2", {}, title), h("p", {}, text)))),
    h("section", { class: "secrets" },
      h("div", {}, h("h2", {}, "Who sees what"), h("p", {}, "On an open launch your order is public before it goes through, so bots buy ahead of you and you pay more. Here there is nothing to read, and being first wins nothing.")),
      h("table", {},
        h("thead", {}, h("tr", {}, h("td"), h("th", { scope: "col" }, "You"), h("th", { scope: "col" }, "Everyone else"))),
        h("tbody", {}, SECRETS.map(([what, ...who]) => h("tr", {}, h("th", { scope: "row" }, what), who.map((sees) => h("td", { class: sees ? "sees" : "blind" }, icon(sees ? "eye" : "lock"), sees ? "Can see" : "Sealed"))))),
      ),
    ),
    h("section", { id: "auctions" }, h("h2", {}, "Open now"), open),
    h("section", {}, h("h2", {}, "Finished"), past),
  );
  return { el, stop: () => clearTimeout(timer) };
}
