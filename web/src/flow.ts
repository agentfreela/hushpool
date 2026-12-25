import { BaseError } from "viem";
import { EXPLORER_URL } from "../../shared/network.ts";
import { onSent } from "./chain.ts";
import { fill, h, icon } from "./dom.ts";

const KNOWN: [RegExp, string][] = [
  [/rejected|denied/i, "You closed the wallet window. Nothing was sent."],
  [/not ready for decryption|readiness_check|timed? ?out/i, "The key network is slower than usual right now. Nothing is lost, and you can try again in a minute."],
  [/BiddingIsOver/, "Bidding ended before your bid arrived. Your money stayed in your wallet."],
  [/TooEarly/, "Bidding is still open."],
  [/WrongPhase/, "Somebody else just did this step. The page will catch up in a moment."],
  [/AlreadyClaimed/, "This bid was already paid out."],
  [/insufficient funds|exceeds the balance/i, "This wallet is out of test gas."],
  [/fetch|network|HTTP request failed/i, "The connection dropped. Check your internet and try again."],
];

export function explain(error: unknown) {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const known = KNOWN.find(([pattern]) => pattern.test(text));
  if (known) return known[1];
  if (error instanceof BaseError) return error.shortMessage;
  return error instanceof Error ? error.message : text;
}

export type Advance = (index: number) => void;

export async function runFlow(host: HTMLElement, title: string, labels: string[], work: (at: Advance) => Promise<unknown>) {
  const items = labels.map((label) => h("li", {}, h("span", { class: "dot" }), h("span", { class: "what" }, label), h("time")));
  const patience = h("p", { class: "fine", hidden: true }, "This is slower than usual, because the key network is busy. You can leave this page and come back later. Nothing is lost.");
  const footer = h("div", { class: "flow-end" });
  fill(host, h("div", { class: "flow", role: "status" }, h("h2", {}, title), h("ol", {}, items), patience, footer));

  for (;;) {
    let active = 0;
    let since = Date.now();
    const at: Advance = (index) => {
      active = index;
      since = Date.now();
      patience.hidden = true;
      items.forEach((item, i) => {
        item.className = i < index ? "done" : i === index ? "now" : "";
        if (i < index) fill(item.firstElementChild!, icon("check"));
      });
    };
    at(0);
    onSent((hash) => {
      const done = items[active];
      done.lastElementChild!.replaceWith(h("a", { href: `${EXPLORER_URL}/tx/${hash}`, target: "_blank", rel: "noopener" }, "proof"));
    });
    const clock = setInterval(() => {
      const seconds = Math.floor((Date.now() - since) / 1000);
      const label = items[active]?.lastElementChild;
      if (seconds > 1 && label instanceof HTMLTimeElement) label.textContent = `${seconds}s`;
      patience.hidden = seconds < 75;
    }, 500);
    try {
      await work(at);
      clearInterval(clock);
      at(items.length);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return true;
    } catch (error) {
      clearInterval(clock);
      console.error(error);
      patience.hidden = true;
      items[active].className = "failed";
      const again = await new Promise<boolean>((resolve) => {
        fill(
          footer,
          h("p", { class: "problem", role: "alert" }, explain(error)),
          h("button", { class: "go", type: "button", onclick: () => resolve(true) }, "Try again"),
          h("button", { class: "plain", type: "button", onclick: () => resolve(false) }, "Back"),
        );
      });
      fill(footer);
      if (!again) return false;
    }
  }
}
