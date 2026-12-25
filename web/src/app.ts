import { isAddress } from "viem";
import { auctionView } from "./auction.ts";
import { disconnect, hasBrowserWallet, onWallet, restoreWallet, useBrowserWallet, useThrowaway, wallet } from "./chain.ts";
import { fill, h, short } from "./dom.ts";
import { homeView } from "./home.ts";
import { startView } from "./start.ts";

const app = document.querySelector("#app")!;
const chip = h("div", { class: "wallet" });
const outlet = h("div", { class: "outlet" });

function drawWallet() {
  const current = wallet();
  fill(
    chip,
    current
      ? h("details", {},
          h("summary", {}, h("i"), current.kind === "throwaway" ? "Test wallet" : "Your wallet", h("code", {}, short(current.address))),
          h("div", { class: "menu" },
            h("button", { type: "button", onclick: () => navigator.clipboard.writeText(current.address) }, "Copy the address"),
            current.kind === "throwaway" && hasBrowserWallet() && h("button", { type: "button", onclick: () => useBrowserWallet().catch(() => {}) }, "Use my own wallet"),
            current.kind === "browser" && h("button", { type: "button", onclick: useThrowaway }, "Use a test wallet"),
            h("button", { type: "button", onclick: disconnect }, "Disconnect"),
          ))
      : h("button", { class: "small", type: "button", onclick: () => (hasBrowserWallet() ? useBrowserWallet().catch(() => {}) : useThrowaway()) }, hasBrowserWallet() ? "Connect wallet" : "Get a test wallet"),
  );
}

const logo = () => {
  const link = h("a", { class: "logo", href: "#/", "aria-label": "Hushpool, home" });
  link.innerHTML = 'Hushp<svg viewBox="0 0 58 30" aria-hidden="true"><g fill="none" stroke-width="6.500"><circle cx="15" cy="15" r="11" stroke="currentColor"/><circle cx="43" cy="15" r="11" stroke="currentColor"/></g><circle cx="15" cy="15" r="3.500" fill="var(--buoy)"/><circle cx="43" cy="15" r="3.500" fill="var(--buoy)"/></svg>l';
  return link;
};

let view: { el: HTMLElement; stop: () => void } | undefined;
function route() {
  const [path, query] = location.hash.slice(1).split("?");
  if (path !== "" && !path.startsWith("/")) return document.getElementById(path)?.scrollIntoView({ behavior: "smooth" });
  const [, page, address] = path.split("/");
  view?.stop();
  const bid = new URLSearchParams(query).get("bid");
  view =
    page === "auction" && isAddress(address) ? auctionView(address, bid ? BigInt(bid) : undefined)
    : page === "start" ? startView()
    : homeView();
  fill(outlet, view.el);
  scrollTo(0, 0);
}

fill(
  app,
  h("header", { class: "top" }, logo(), h("nav", {}, h("a", { href: "#/" }, "Auctions"), h("a", { href: "#/start" }, "Start one"), h("a", { href: "/demo" }, "Demo")), h("span", { class: "net" }, "BNB testnet"), chip),
  outlet,
  h("footer", { class: "foot" },
    h("p", {}, "Test money only. Nothing here has real value."),
    h("nav", {}, h("a", { href: "/code/docs/privacy.md" }, "How the secrecy works"), h("a", { href: "/code/" }, "Source code")),
    h("p", {}, "Built by wyy agency for the BNB Privacy Hackathon."),
  ),
);
onWallet(drawWallet);
restoreWallet();
drawWallet();
addEventListener("hashchange", route);
route();
