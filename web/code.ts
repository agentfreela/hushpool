import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = `${root}dist`;
const bare = `${dist}/hushpool.git`;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

const BINARY = new Set([".png", ".jpg", ".woff", ".ico"]);
const KEYWORDS =
  "abstract|address|as|async|await|bool|bytes|bytes32|calldata|case|catch|class|const|constant|constructor|contract|default|else|emit|enum|error|euint8|euint64|ebool|event|export|external|false|finally|for|from|function|if|immutable|import|indexed|interface|internal|is|let|mapping|memory|modifier|new|of|override|payable|pragma|private|public|pure|return|returns|revert|satisfies|storage|string|struct|throw|true|try|type|typeof|uint8|uint16|uint56|uint64|uint256|undefined|unchecked|using|var|view|virtual|void|while";
const TOKENS = new RegExp(
  [
    String.raw`(\/\/.*|\/\*[\s\S]*?\*\/)`,
    String.raw`("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\`(?:\\.|[^\`\\])*\`)`,
    String.raw`\b(0x[0-9a-fA-F]+|\d[\d_]*(?:\.\d+)?(?:e\d+)?n?)\b`,
    String.raw`\b(${KEYWORDS})\b`,
  ].join("|"),
  "g",
);
const KINDS = ["remark", "text", "digit", "word"];

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function paint(source: string) {
  let html = "";
  let last = 0;
  for (const match of source.matchAll(TOKENS)) {
    const kind = KINDS[match.slice(1).findIndex((group) => group !== undefined)];
    const token = match[0].split("\n").map((part) => `<b class="${kind}">${escape(part)}</b>`).join("\n");
    html += escape(source.slice(last, match.index)) + token;
    last = match.index + match[0].length;
  }
  return html + escape(source.slice(last));
}

const listing = (source: string) =>
  `<pre class="listing"><code>${paint(source.replace(/\n$/, "")).split("\n").map((line) => `<span>${line}\n</span>`).join("")}</code></pre>`;

function inline(text: string) {
  const codes: string[] = [];
  return escape(text.replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`))
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escape(codes[Number(i)])}</code>`);
}

const cells = (row: string) => row.replace(/^\||\|$/g, "").split("|").map((cell) => inline(cell.trim()));
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/ /g, "-");

function markdown(source: string) {
  const lines = source.split("\n");
  const html: string[] = [];
  const take = (keep: (line: string) => boolean) => {
    const taken: string[] = [];
    while (lines.length > 0 && keep(lines[0])) taken.push(lines.shift()!);
    return taken;
  };
  while (lines.length > 0) {
    const [line] = lines;
    const heading = line.match(/^(#{1,4}) (.*)/);
    if (line.trim() === "") lines.shift();
    else if (line.startsWith("```")) {
      lines.shift();
      const code = take((next) => !next.startsWith("```")).join("\n");
      lines.shift();
      html.push(`<pre><code>${escape(code)}</code></pre>`);
    } else if (heading) {
      lines.shift();
      const size = heading[1].length;
      html.push(`<h${size} id="${slug(heading[2])}">${inline(heading[2])}</h${size}>`);
    } else if (line.startsWith("|")) {
      const [head, , ...rows] = take((next) => next.startsWith("|")).map(cells);
      const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("");
      html.push(`<div class="scroll"><table><thead><tr>${head.map((cell) => `<th>${cell}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`);
    } else if (/^(-|\d+\.) /.test(line)) {
      const tag = line.startsWith("-") ? "ul" : "ol";
      const items = take((next) => next.trim() !== "").join("\n").split(/\n(?=(?:-|\d+\.) )/);
      html.push(`<${tag}>${items.map((item) => `<li>${inline(item.replace(/^(-|\d+\.) /, "").replace(/\s*\n\s*/g, " "))}</li>`).join("")}</${tag}>`);
    } else html.push(`<p>${inline(take((next) => next.trim() !== "" && !next.startsWith("```")).join(" "))}</p>`);
  }
  return html.join("\n");
}

type Folder = { [name: string]: Folder | string };
const files = git("ls-files").trim().split("\n");
const tree: Folder = {};
for (const file of files) {
  const parts = file.split("/");
  const folder = parts.slice(0, -1).reduce((at, name) => (at[name] ??= {}) as Folder, tree);
  folder[parts.at(-1)!] = file;
}

const branch = (folder: Folder, here: string): string => {
  const entries = Object.entries(folder).sort(([a, x], [b, y]) => Number(typeof x === "string") - Number(typeof y === "string") || a.localeCompare(b));
  return `<ul>${entries
    .map(([name, item]) =>
      typeof item === "string"
        ? `<li><a href="/code/${item}"${item === here ? ' aria-current="page"' : ""}>${escape(name)}</a></li>`
        : `<li><details open><summary>${escape(name)}</summary>${branch(item, here)}</details></li>`,
    )
    .join("")}</ul>`;
};

const page = (file: string, body: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${file === "README.md" ? "Hushpool, the source code" : `${escape(file)} in Hushpool`}</title>
    <meta name="theme-color" content="#f3f6f3" />
    <link rel="icon" href="/icon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/style.css" />
    <link rel="stylesheet" href="/code.css" />
  </head>
  <body>
    <div id="app">
      <header class="top"><a class="home" href="/">Hushpool</a><nav><a href="/">Open the app</a><a href="/code/">Read me</a></nav><a class="small" href="/hushpool.zip">Download</a></header>
      <main class="source">
        <aside><p>git clone https://<wbr />hushpool.wyyagency.<wbr />workers.dev/<wbr />hushpool.git</p><details open><summary>Files</summary>${branch(tree, file)}</details><script>if (innerWidth < 861) document.querySelector("aside details").open = false;</script></aside>
        <article>${body}</article>
      </main>
    </div>
  </body>
</html>
`;

rmSync(`${dist}/code`, { recursive: true, force: true });
cpSync(`${root}web/code.css`, `${dist}/code.css`);
for (const file of files) {
  const target = `${dist}/code/${file}`;
  mkdirSync(dirname(target), { recursive: true });
  if (BINARY.has(extname(file))) {
    cpSync(`${root}${file}`, target);
    continue;
  }
  const source = readFileSync(`${root}${file}`, "utf8");
  const body = file.endsWith(".md") ? `<div class="prose">${markdown(source)}</div>` : `<h1 class="path">${escape(file)}</h1>${listing(source)}`;
  writeFileSync(`${target}.html`, page(file, body));
  if (file === "README.md") writeFileSync(`${dist}/code/index.html`, page(file, body));
}

git("archive", "--format=zip", "--prefix=hushpool/", "-o", `${dist}/hushpool.zip`, "HEAD");
rmSync(bare, { recursive: true, force: true });
git("clone", "--quiet", "--bare", "--no-hardlinks", ".", bare);
for (const command of [["repack", "-adq"], ["config", "--remove-section", "remote.origin"], ["update-server-info"]]) git("-C", bare, ...command);
rmSync(`${bare}/hooks`, { recursive: true, force: true });
console.log(files.length, "files at /code/");
