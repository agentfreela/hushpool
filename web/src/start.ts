import { parseUnits, type Address } from "viem";
import { createAuction } from "../../shared/auction.ts";
import { LEVELS } from "../../shared/model.ts";
import { ensureGas, useThrowaway, wallet } from "./chain.ts";
import { fill, h, icon, ladder } from "./dom.ts";
import { runFlow } from "./flow.ts";
import { createTank } from "./tank.ts";

const LENGTHS = [
  ["3 minutes, to try it now", 180],
  ["10 minutes", 600],
  ["1 hour", 3_600],
  ["1 day", 86_400],
  ["7 days", 604_800],
] as const;
const FLOORS = [3_000, 10_000, 50_000];

export function startView() {
  const draft = { name: "", symbol: "", seconds: 180, floor: 3_000, supply: 1_000_000 };
  const step = () => draft.floor / 3;
  const labels = () => ladder(Array.from({ length: LEVELS }, (_, i) => (2 * (draft.floor + step() * i)) / draft.supply));
  const preview = h("div", { class: "preview" });
  const form = h("div", { class: "card" });
  const drawPreview = () => {
    const tank = createTank(labels());
    tank.set({ open: false });
    fill(preview, tank.el, h("p", { class: "fine" }, "These are the 16 prices people can choose from."));
  };

  const choose = <T extends string | number>(name: string, options: readonly (readonly [string, T])[], value: T, on: (v: T) => void) =>
    h(
      "div",
      { class: "options", role: "radiogroup", "aria-label": name },
      options.map(([label, option]) =>
        h("label", {}, h("input", { type: "radio", name, checked: option === value, onchange: () => on(option) }), h("span", {}, label)),
      ),
    );

  const submit = async (event: Event) => {
    event.preventDefault();
    let auction: Address | undefined;
    const done = await runFlow(
      form,
      `Opening the ${draft.symbol} auction`,
      ["Getting your test wallet ready", "Creating the auction through the Flap portal"],
      async (at) => {
        const session = (wallet() ?? useThrowaway()).session;
        await ensureGas(600_000n);
        at(1);
        const created = await createAuction(session, {
          name: draft.name,
          symbol: draft.symbol,
          meta: "",
          totalSupply: parseUnits(String(draft.supply), 18),
          floorRaise: parseUnits(String(draft.floor), 6),
          raiseStep: parseUnits(String(step()), 6),
          biddingSeconds: BigInt(draft.seconds),
          taxBps: 100,
        });
        auction = created.auction;
      },
    );
    if (done && auction) location.hash = `#/auction/${auction}`;
    else draw();
  };

  const draw = () =>
    fill(
      form,
      h(
        "form",
        { onsubmit: submit },
        h("h1", {}, "Start an auction"),
        h("p", {}, "Half of the tokens go to the bidders. The other half goes into the pool with every dollar they pay."),
        h(
          "div",
          { class: "pair" },
          h("label", {}, "Token name", h("input", {
            required: true, maxLength: 32, value: draft.name, placeholder: "Moth", autocomplete: "off",
            oninput: (e: Event) => (draft.name = (e.target as HTMLInputElement).value.trim()),
          })),
          h("label", {}, "Symbol", h("input", {
            required: true, maxLength: 12, value: draft.symbol, placeholder: "MOTH", autocomplete: "off", pattern: "[A-Za-z0-9]+",
            oninput: (e: Event) => (draft.symbol = (e.target as HTMLInputElement).value.trim().toUpperCase()),
          })),
        ),
        h("fieldset", {}, h("legend", {}, "How long can people bid?"), choose("length", LENGTHS, draft.seconds, (v) => (draft.seconds = v))),
        h(
          "fieldset",
          {},
          h("legend", {}, "How much must it raise to launch?"),
          choose("floor", FLOORS.map((v) => [`$${v.toLocaleString("en-US")}`, v] as const), draft.floor, (v) => {
            draft.floor = v;
            drawPreview();
          }),
          h("p", { class: "fine" }, "If bids do not reach it, everyone gets all their money back."),
        ),
        h("button", { class: "go" }, "Open the auction", icon("arrow")),
        h("p", { class: "fine" }, "You get no free tokens. You earn a 1% fee on trades for 30 days, and nothing else."),
      ),
    );

  draw();
  drawPreview();
  return { el: h("main", { class: "split" }, preview, form), stop: () => {} };
}
