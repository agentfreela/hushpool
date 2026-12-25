import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const out = here("../dist");
const wasm = here("../node_modules/@fhevm/sdk/wasm");

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/wasm`, { recursive: true });
cpSync(here("public"), out, { recursive: true });
cpSync(here("index.html"), `${out}/index.html`);
cpSync(here("style.css"), `${out}/style.css`);
for (const version of readdirSync(`${wasm}/tfhe`).filter((name) => name.startsWith("v"))) {
  cpSync(`${wasm}/tfhe/${version}/tfhe_bg.wasm`, `${out}/wasm/tfhe_bg.${version}.wasm`);
  cpSync(`${wasm}/tfhe/${version}/tfhe-worker.mjs`, `${out}/wasm/tfhe-worker.${version}.mjs`);
}
for (const version of readdirSync(`${wasm}/tkms`).filter((name) => name.startsWith("v"))) {
  cpSync(`${wasm}/tkms/${version}/kms_lib_bg.wasm`, `${out}/wasm/kms_lib_bg.${version}.wasm`);
}

const shared = {
  bundle: true,
  format: "esm",
  target: "es2022",
  minify: true,
  legalComments: "none",
  external: ["node:*"],
  logLevel: "warning",
} satisfies BuildOptions;

await build({ ...shared, entryPoints: [here("src/app.ts")], outdir: out, splitting: true, chunkNames: "js/[name]-[hash]" });
await build({ ...shared, entryPoints: [here("worker.ts")], outfile: here("../dist-worker/worker.js") });
