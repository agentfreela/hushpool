import { isAddress, type Address, type Hex } from "viem";
import {
  PHASE,
  claim,
  drip,
  encryptBid,
  openReader,
  overview,
  readBids,
  sendBid,
  settle,
  shareBid,
  takeOut,
  type Overview,
  type Step,
} from "../../shared/auction.ts";
import { LEVELS, levelOf, raiseAt, sealBudget } from "../../shared/model.ts";
import { EXPLORER_URL } from "../../shared/network.ts";
import { chainTime, ensureGas, hasBrowserWallet, onWallet, reader, useBrowserWallet, useThrowaway, wallet } from "./chain.ts";
import { amount, duration, fill, h, icon, ladder, price, same, short, usd } from "./dom.ts";
import { runFlow } from "./flow.ts";
import { createTank } from "./tank.ts";

type Bid = Awaited<ReturnType<typeof readBids>>[number];
type Mine = Bid & { money?: bigint; level?: number; tokens?: bigint; back?: bigint };

const DRIP = 10_000_000_000n;
const GAS = { bid: 3_300_000n, settle: 10_800_000n, claim: 1_300_000n, takeOut: 900_000n, share: 150_000n };
const SETTLE_STEPS: Step[] = ["close", "decryptPrice", "reveal", "decryptRaise", "launch"];

const snapshot = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v));

export function auctionView(address: Address, sharedBid?: bigint) {
  const el = h("main", { class: "auction" }, h("p", { class: "loading" }, "Looking at the auction…"));
  const clear = new Map<Hex, bigint>();
  const draft = { dollars: 1_000, level: 6 };
  let o: Overview | undefined;
  let bids: Bid[] = [];
  let world = false;
  let again = false;
  let busy = false;
  let purse = 0n;
  let read: Awaited<ReturnType<typeof openReader>> | undefined;
  let drawn = "";
  let listed = "";
  let shared = "";
  let picked: (level: number) => void = () => {};
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const status = h("div", { class: "status" });
  const card = h("section", { class: "card" });
  const table = h("section", { class: "record" });
  const toggle = h(
    "div",
    { class: "toggle", role: "group", "aria-label": "Whose view" },
    ([["Your view", false], ["Public view", true]] as const).map(([label, value]) =>
      h("button", { type: "button", "aria-pressed": String(value === world), onclick: () => ((world = value), draw()) }, icon(value ? "people" : "eye"), label),
    ),
  );

  const ended = () => chainTime() >= Number(o!.biddingEnds) + 2;
  const live = () => o!.phase === PHASE.Bidding && !ended();
  const settled = () => o!.phase === PHASE.Trading || o!.phase === PHASE.Refunding;
  const priceOf = (raise: bigint) => (2 * Number(raise) * 1e12) / Number(o!.totalSupply);
  const prices = () => ladder(Array.from({ length: LEVELS }, (_, i) => priceOf(raiseAt({ ...o!, saleUnits: 0n }, i))));
  const priceAt = (level: number) => prices()[level];
  const clearing = () => Number((o!.raise - o!.floorRaise) / o!.raiseStep);
  const exactLevel = () => Number(o!.raise - o!.floorRaise) / Number(o!.raiseStep);
  const me = () => wallet()?.address;
  const seen = (handle: Hex) => (/^0x0+$/.test(handle) ? undefined : clear.get(handle));
  const isMine = (bid: Bid) => same(bid.bidder, me()) || bid.id === sharedBid;

  const mine = (): Mine[] =>
    bids.filter(isMine).map((bid) => {
      const budget = seen(bid.budget);
      return {
        ...bid,
        money: budget === undefined ? undefined : budget - BigInt(levelOf(budget)),
        level: budget === undefined ? undefined : levelOf(budget),
        tokens: seen(bid.tokensOut),
        back: seen(bid.refundOut),
      };
    });

  const unread = () => mine().filter((bid) => bid.money === undefined || (bid.claimed && bid.back === undefined));

  let tank = createTank(Array.from({ length: LEVELS }, () => ""));

  async function load() {
    const next = await overview(reader, address);
    const changed = !o || next.phase !== o.phase || next.bidCount !== o.bidCount;
    o = next;
    if (changed || bids.some((bid) => !bid.claimed && settled())) bids = await readBids(reader, address, next.bidCount);
  }

  async function poll() {
    try {
      await load();
      if (!stopped) draw();
    } catch (error) {
      console.error(error);
      if (!o) fill(el, h("p", { class: "loading" }, "This auction did not load. Check the address and your connection."));
    }
    if (!stopped) timer = setTimeout(poll, 4_000);
  }

  async function unseal() {
    const session = wallet()!.session;
    const contracts = [address, reader.deployment.payment, ...(o!.phase === PHASE.Trading ? [o!.shares] : [])];
    read ??= await openReader(session, contracts);
    const handles = mine().flatMap((bid) => [bid.budget, ...(bid.claimed ? [bid.tokensOut, bid.refundOut] : [])]);
    const missing = handles.filter((handle) => !/^0x0+$/.test(handle) && !clear.has(handle));
    if (missing.length === 0) return;
    const values = await read(missing.map((encryptedValue) => ({ contractAddress: address, encryptedValue })));
    missing.forEach((handle, i) => clear.set(handle, values[i]));
  }

  let quiet: Promise<void> | undefined;
  function unsealQuietly() {
    if (quiet || wallet()?.kind !== "throwaway" || unread().length === 0) return;
    quiet = unseal()
      .then(draw)
      .catch((error) => console.warn(error))
      .finally(() => setTimeout(() => (quiet = undefined), 15_000));
  }

  async function flow(title: string, labels: string[], work: (at: (index: number) => void) => Promise<unknown>) {
    busy = true;
    const ok = await runFlow(card, title, labels, work);
    busy = false;
    drawn = "";
    await load().catch(() => {});
    draw();
    return ok;
  }

  const placeBid = () => {
    const budget = sealBudget(BigInt(draft.dollars), draft.level);
    return flow(
      "Sealing your bid",
      ["Getting your test wallet ready", "Adding 10,000 sealed test dollars", "Encrypting your bid on this device", "Sending the sealed bid"],
      async (at) => {
        const { session } = wallet() ?? useThrowaway();
        await ensureGas(GAS.bid);
        at(1);
        if (purse < budget) {
          await drip(session);
          purse += DRIP;
        }
        at(2);
        const sealed = await encryptBid(session, BigInt(draft.dollars), draft.level);
        at(3);
        const known = new Set(bids.map((bid) => bid.id));
        await sendBid(session, address, sealed);
        purse -= budget;
        again = false;
        for (let i = 0; i < 20; i++) {
          bids = await readBids(reader, address, (await overview(reader, address)).bidCount);
          const added = bids.find((bid) => !known.has(bid.id) && same(bid.bidder, me()));
          if (added) return clear.set(added.budget, budget);
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
      },
    );
  };

  const findPrice = () =>
    flow(
      "Finding the price",
      ["Adding up the sealed bids", "Decrypting one number, the total", "Writing the price on the chain", "Unlocking the money raised", "Opening the pool"],
      async (at) => {
        const { session } = wallet() ?? useThrowaway();
        await ensureGas(GAS.settle);
        await settle(session, address, (step) => at(SETTLE_STEPS.indexOf(step)));
      },
    );

  const collect = (ids: bigint[]) =>
    flow("Collecting", ["Getting your test wallet ready", "Paying out, still sealed", "Reading your result"], async (at) => {
      const { session } = wallet() ?? useThrowaway();
      await ensureGas(GAS.claim * BigInt(ids.length));
      at(1);
      for (const id of ids) await claim(session, address, id);
      at(2);
      bids = await readBids(reader, address, o!.bidCount);
      await unseal();
    });

  const withdraw = () =>
    flow("Taking your tokens out", ["Asking the sealed token to release them", "Decrypting the amount", "Sending them to your wallet"], async (at) => {
      const { session } = wallet()!;
      await ensureGas(GAS.takeOut);
      await takeOut(session, o!.shares, (step) => at(step === "decrypt" ? 1 : 2));
    });

  function bidCard() {
    const priceOut = h("output", {}, priceAt(draft.level));
    const range = h("input", {
      type: "range", min: 0, max: LEVELS - 1, value: draft.level, "aria-label": "Highest price you would pay",
      oninput: () => pick(Number(range.value)),
    });
    const money = h("input", {
      inputMode: "numeric", value: draft.dollars.toLocaleString("en-US"), "aria-label": "Dollars to put in",
      oninput: () => {
        draft.dollars = Math.min(9_999, Number(money.value.replace(/\D/g, "")));
        money.value = draft.dollars.toLocaleString("en-US");
        update();
      },
    });
    const note = h("p", { class: "note" });
    const update = () => {
      const bottom = raiseAt({ ...o!, saleUnits: 0n }, draft.level);
      const tokens = (BigInt(draft.dollars) * 1_000_000n * o!.totalSupply) / (2n * bottom * 10n ** 12n);
      priceOut.textContent = priceAt(draft.level);
      fill(note, `At ${priceAt(draft.level)} or less, $${draft.dollars.toLocaleString("en-US")} buys at least ${amount(tokens)} ${o!.symbol}. You always pay the final price, never more.`);
      showTank();
    };
    const pick = (level: number) => {
      draft.level = level;
      range.value = String(level);
      update();
    };
    picked = pick;
    fill(
      card,
      h(
        "form",
        { onsubmit: (event: Event) => { event.preventDefault(); if (draft.dollars > 0) void placeBid(); } },
        h("h2", {}, "Place a sealed bid"),
        h(
          "label",
          {},
          "How much do you want to put in?",
          h("span", { class: "money" }, h("i", {}, "$"), money),
          h("span", { class: "quick" }, [500, 1_000, 2_500, 5_000].map((value) =>
            h("button", { type: "button", onclick: () => { draft.dollars = value; money.value = value.toLocaleString("en-US"); update(); } }, `$${value.toLocaleString("en-US")}`),
          )),
        ),
        h("label", {}, `What is the most you would pay for one ${o!.symbol}?`, h("span", { class: "limit" }, priceOut, range)),
        note,
        h("button", { class: "go" }, icon("lock"), "Seal my bid"),
        !wallet() && h("p", { class: "fine" }, "Nothing to install. We make a throwaway test wallet in this browser and fill it with test money. ",
          hasBrowserWallet() && h("button", { class: "link", type: "button", onclick: () => useBrowserWallet().catch(() => {}) }, "Use my own wallet")),
        wallet() && h("p", { class: "fine" }, "Both answers are encrypted on this device before anything is sent. A bid is final."),
      ),
    );
    update();
  }

  function sealedCard(own: Mine[]) {
    fill(
      card,
      h("h2", {}, own.length === 1 ? "Your bid is sealed" : "Your bids are sealed"),
      h("ul", { class: "yours" }, own.map((bid) =>
        h("li", {}, bid.money === undefined ? `Bid ${bid.id + 1n} is locked. Open it below with your wallet.` : `You put in ${usd(bid.money)} and pay ${priceAt(bid.level!)} at most.`),
      )),
      h("p", {}, "Nobody else can read that, not even the person who opened the auction. When the time is up, come back here to find the price."),
      h("button", { class: "go", type: "button", onclick: () => ((world = true), draw()) }, icon("people"), "See what the public sees"),
      h("p", {}, h("button", { class: "plain", type: "button", onclick: () => ((again = true), draw()) }, "Place another bid")),
    );
  }

  function worldCard() {
    const sample = bids.at(-1)?.budget;
    fill(
      card,
      h("h2", {}, "What the public gets"),
      h("p", {}, o!.bidCount === 0n ? "Nothing yet. Once somebody bids, all the public can see is that a bid arrived." : "That a bid arrived, and which wallet sent it. The money and the highest price are locked together in one number."),
      sample && h("code", { class: "cipher" }, sample),
      sample && h("p", { class: "fine" }, "That is the latest bid, exactly as it sits on the chain. Neither this site nor the person who opened the auction can read it."),
    );
  }

  function endedCard() {
    fill(
      card,
      h("h2", {}, "Bidding is over"),
      h("p", {}, "The contract can now find the price. It adds up the sealed bids and decrypts one number. No bid is opened."),
      h("button", { class: "go", type: "button", onclick: findPrice }, "Find the price"),
      h("p", { class: "fine" }, "Anyone can press this. The result is the same whoever does it."),
    );
  }

  function verdict(bid: Mine) {
    if (bid.money === undefined || bid.level === undefined) return "Your bid is still sealed.";
    if (o!.phase === PHASE.Refunding) return `Your ${usd(bid.money)} comes back in full.`;
    if (bid.claimed && bid.tokens !== undefined && bid.back !== undefined) {
      if (bid.tokens === 0n) return `You asked for ${priceAt(bid.level)} or less, so all ${usd(bid.back)} came back.`;
      return `You got ${amount(bid.tokens)} ${o!.symbol}${bid.back > 10_000n ? ` and ${usd(bid.back)} back` : ""}.`;
    }
    if (bid.level > clearing()) return `You won. ${usd(bid.money)} buys ${amount((bid.money * (o!.totalSupply / (2n * 10n ** 12n))) / o!.raise)} ${o!.symbol}.`;
    if (bid.level === clearing() && exactLevel() === clearing()) return "You bid exactly the final price, so you share what was left at that price.";
    return `The price went above your ${priceAt(bid.level)}, so your ${usd(bid.money)} comes back.`;
  }

  function resultCard() {
    const yours = mine().filter((bid) => same(bid.bidder, me()));
    const due = yours.filter((bid) => !bid.claimed).map((bid) => bid.id);
    const tokens = yours.reduce((sum, bid) => sum + (bid.tokens ?? 0n), 0n);
    const traded = o!.phase === PHASE.Trading;
    fill(
      card,
      h("h2", {}, traded ? `Everyone who won pays ${price(priceOf(o!.raise))}` : "No launch this time"),
      h("p", {}, traded
        ? `${usd(o!.raise)} raised. All of it is in the pool, next to ${amount(o!.totalSupply / (2n * 10n ** 12n))} ${o!.symbol}, so trading opened at the same price.`
        : `The bids did not add up to ${usd(o!.floorRaise)}, so everyone gets all their money back.`),
      yours.length > 0 && h("ul", { class: "yours" }, yours.map((bid) => h("li", {}, verdict(bid)))),
      due.length > 0 && h("button", { class: "go", type: "button", onclick: () => collect(due) }, traded ? "Collect" : "Get my money back"),
      due.length === 0 && tokens > 0n && h("button", { class: "go", type: "button", onclick: withdraw }, "Take my tokens out to trade"),
      due.length === 0 && tokens > 0n && h("p", { class: "fine" }, "They are sealed until you do. Taking them out shows the amount to everyone."),
      traded && h("a", { class: "more", href: `https://testnet.flap.sh/bnb-testnet/${o!.token}`, target: "_blank", rel: "noopener" }, `See ${o!.symbol} on Flap`, icon("out")),
    );
  }

  const sealed = (handle: Hex, length = 6) =>
    h("span", { class: "sealed", title: handle }, icon("lock"), `${handle.slice(0, length)}…${handle.slice(-4)}`);
  const none = () => h("span", { class: "none" }, "nothing yet");

  function drawTable() {
    const known = new Map(mine().map((bid) => [bid.id, bid]));
    const cell = (value: string | undefined, handle: Hex) =>
      !world && value !== undefined ? h("mark", {}, value) : /^0x0+$/.test(handle) ? none() : sealed(handle);
    const canRead = !world && wallet() !== undefined && unread().length > 0;
    const key = snapshot([world, me(), live(), canRead, shared, mine(), bids]);
    if (key === listed) return;
    listed = key;
    fill(
      table,
      h("header", {}, h("h2", {}, "Every bid in this auction"), toggle),
      bids.length === 0
        ? h("p", { class: "fine" }, live() ? "No bids yet. Yours can be the first." : "Nobody bid.")
        : h("div", { class: "scroll" }, h("table", {},
            h("thead", {}, h("tr", {}, ["Bid", "From", "Money in", "Highest price", "Tokens won", "Money back"].map((t) => h("th", { scope: "col" }, t)))),
            h("tbody", {}, [...bids].reverse().map((bid) => {
              const own = known.get(bid.id);
              return h("tr", { class: !world && own ? "own" : "" },
                h("td", {}, String(bid.id + 1n)),
                h("td", {}, !world && same(bid.bidder, me()) ? "You" : h("code", {}, short(bid.bidder))),
                world || own?.money === undefined
                  ? h("td", { colSpan: 2 }, sealed(bid.budget, 22))
                  : [h("td", {}, h("mark", {}, usd(own.money))), h("td", {}, h("mark", {}, priceAt(own.level!)))],
                h("td", {}, cell(own?.tokens === undefined ? undefined : amount(own.tokens), bid.tokensOut)),
                h("td", {}, cell(own?.back === undefined ? undefined : usd(own.back), bid.refundOut)),
              );
            })),
          )),
      canRead && h("p", { class: "after" }, h("button", { class: "small", type: "button", onclick: () => flow("Opening your own bids", ["Reading them with your key"], unseal) }, icon("eye"), "Show me my bids"), " Only your wallet can do this."),
      !world && known.size > 0 && !canRead && shareRow([...known.values()].filter((bid) => same(bid.bidder, me()))),
      live() && bids.length > 0 && bids.length < 3 && h("p", { class: "fine" }, "With only one or two bidders, the final total can hint at what they bid. More bidders hide each other."),
    );
  }

  function shareRow(own: Mine[]) {
    if (own.length === 0) return null;
    const target = h("input", { placeholder: "0x address", "aria-label": "Address that may see your bid", spellcheck: false, autocomplete: "off" });
    const bid = own.at(-1)!;
    return h("details", { class: "share", open: shared !== "" },
      h("summary", {}, "Show a bid to one person"),
      h("form", {
        onsubmit: (event: Event) => {
          event.preventDefault();
          const viewer = target.value.trim();
          if (!isAddress(viewer)) return target.setCustomValidity("That is not an address"), target.reportValidity();
          void flow("Sharing one bid", [`Letting ${short(viewer)} read bid ${bid.id + 1n}`], async () => {
            await ensureGas(GAS.share);
            await shareBid(wallet()!.session, address, bid.id, viewer);
            shared = `${location.origin}${location.pathname}${location.search}#/auction/${address}?bid=${bid.id}`;
          });
        },
        oninput: () => target.setCustomValidity(""),
      }, target, h("button", { class: "small" }, `Share bid ${bid.id + 1n}`)),
      shared
        ? h("p", {}, "Done. Send them ", h("a", { href: shared }, "this link"), ". It opens for their wallet and for nobody else.")
        : h("p", { class: "fine" }, "Useful for an accountant or a partner. Only that wallet will be able to read it. This cannot be taken back."),
    );
  }

  const phaseName = () =>
    live() ? "Bidding is open" : o!.phase === PHASE.Trading ? "Pool open" : o!.phase === PHASE.Refunding ? "Refunding" : "Price pending";

  function drawStatus() {
    fill(
      status,
      h("div", {}, h("h1", {}, o!.symbol), h("p", {}, o!.name)),
      h("dl", {},
        h("div", {}, h("dt", {}, "Status"), h("dd", { class: live() ? "live" : "" }, phaseName())),
        live() && h("div", {}, h("dt", {}, "Closes in"), h("dd", { class: "clock" }, duration(Number(o!.biddingEnds) - chainTime()))),
        o!.phase === PHASE.Trading && h("div", {}, h("dt", {}, "Price"), h("dd", {}, price(priceOf(o!.raise)))),
        h("div", {}, h("dt", {}, "Sealed bids"), h("dd", {}, String(o!.bidCount))),
        h("div", {}, h("dt", {}, "Tokens for sale"), h("dd", {}, amount(o!.totalSupply / (2n * 10n ** 12n)))),
      ),
    );
  }

  function showTank() {
    const own = mine().filter((bid) => bid.level !== undefined);
    const near = o!.phase === PHASE.Trading && own.length > 0 && Math.abs(own.at(-1)!.level! - exactLevel()) < 1.3;
    const marker =
      world || near ? undefined
      : live() && !busy && (again || own.length === 0) ? { level: draft.level, label: `Your limit, ${priceAt(draft.level)}` }
      : own.length > 0 ? { level: own.at(-1)!.level!, label: `Your limit, ${priceAt(own.at(-1)!.level!)}` }
      : undefined;
    tank.set({
      open: settled(),
      level: o!.phase === PHASE.Trading ? exactLevel() : undefined,
      line: o!.phase === PHASE.Trading ? `Everyone pays ${price(priceOf(o!.raise))}` : undefined,
      mine: marker,
    });
  }

  function layout() {
    tank = createTank(prices(), (level) => live() && !world && !busy && picked(level));
    const link = (label: string, value: Address) =>
      !/^0x0+$/.test(value) && h("a", { href: `${EXPLORER_URL}/address/${value}`, target: "_blank", rel: "noopener" }, label, h("code", {}, short(value)));
    fill(
      el,
      status,
      h("div", { class: "stage" },
        h("figure", { class: "gauge" }, tank.el, h("figcaption", {}, `Price of one ${o!.symbol}. The water stops at the final price.`)),
        card),
      table,
      h("nav", { class: "contracts", "aria-label": "Contracts" }, link("Auction", address), link("Token", o!.token), link("Pool", o!.pool), link("Sealed token", o!.shares)),
    );
  }

  let shape = "";
  function draw() {
    if (!o || stopped) return;
    const nextShape = [o.phase, o.token].join();
    if (nextShape !== shape) {
      shape = nextShape;
      layout();
    }
    toggle.querySelectorAll("button").forEach((button, i) => button.setAttribute("aria-pressed", String((i === 1) === world)));
    drawStatus();
    showTank();
    drawTable();
    if (!busy) {
      const key = [o.phase, ended(), world, me(), again, world && bids.length, snapshot(mine())].join();
      if (key !== drawn) {
        drawn = key;
        if (world && !settled()) worldCard();
        else if (live() && !again && mine().some((bid) => same(bid.bidder, me()))) sealedCard(mine().filter((bid) => same(bid.bidder, me())));
        else if (live()) bidCard();
        else if (settled()) resultCard();
        else endedCard();
      }
    }
    unsealQuietly();
  }

  const clock = setInterval(() => {
    if (!o || stopped) return;
    const text = status.querySelector(".clock");
    if (text && !ended()) text.textContent = duration(Number(o.biddingEnds) - chainTime());
    else if (text) draw();
  }, 500);
  const forget = onWallet(() => {
    read = undefined;
    purse = 0n;
    draw();
  });
  void poll();

  return {
    el,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(clock);
      forget();
    },
  };
}
