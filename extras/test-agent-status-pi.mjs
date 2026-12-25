// Tests that the agent panels show a Pi agent as they show a Claude Code agent.
// The panels read Herdr's program table and status words, not agent names, so
// the same records with app "pi" and app "claude-code" must give the same
// words. Loads the mod files unchanged, with stand-ins for the herdr, gpui-kit
// and gpui-base imports, and records the text each panel draws.
// Usage: node extras/test-agent-status-pi.mjs
import { register } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

let failures = 0;
const fail = (m) => { console.log(`FAIL: ${m}`); failures++; };
const pass = (m) => console.log(`ok:   ${m}`);
const check = (ok, m) => (ok ? pass(m) : fail(m));

// ---- Element stand-in: every method returns the element. Text children,
// tooltips, picture paths and style calls (colors and sizes) are recorded.
function element(tag, src) {
  const node = { tag, src, kids: [], tips: [], calls: [] };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key === "__node") return target;
      if (key === "then") return undefined;
      if (key === "child") return (c) => { add(target, c); return proxy; };
      if (key === "children") return (cs) => { for (const c of cs ?? []) add(target, c); return proxy; };
      if (key === "when") return (cond, fn) => (cond ? fn(proxy) : proxy);
      if (key === "tooltip") return (s) => { target.tips.push(String(s)); return proxy; };
      return (...args) => {
        const plain = args.filter((a) => typeof a === "string" || typeof a === "number");
        if (plain.length) target.calls.push(`${String(key)}(${plain.join(",")})`);
        return proxy;
      };
    },
  });
  return proxy;
}
function add(node, c) {
  if (c === null || c === undefined || c === false) return;
  node.kids.push(typeof c === "object" && c.__node ? c.__node : String(c));
}
// Everything the panel draws, in order: text children as they are; tooltips,
// svg and image paths and style calls with a prefix.
function texts(node, out = []) {
  if (typeof node === "string") { out.push(node); return out; }
  if (!node) return out;
  if (node.src) out.push(`${node.tag}:${node.src}`);
  for (const tip of node.tips) out.push(`tip:${tip}`);
  for (const call of node.calls) out.push(`style:${call}`);
  for (const k of node.kids) texts(k, out);
  return out;
}

// ---- herdr stand-in: reads the current fixture.
let F = null;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const theme = new Proxy({}, { get: (_t, k) => (typeof k === "string" ? `#${k}` : undefined) });
const shared = new Map();
const herdr = {
  agents: () => F.agents,
  terminals: () => F.terminals,
  panes: () => F.panes,
  spaces: () => F.spaces,
  focused: () => null,
  machines: () => [{ name: null, layout: "ready" }],
  props: () => F.props ?? {},
  theme: () => theme,
  layout: () => ({ id: "root", children: [] }),
  window: () => ({ platform: "linux" }),
  home: () => "/home/user",
  updates: () => null,
  settings: () => ({}),
  shared: (k) => shared.get(k),
  setShared: (k, v) => shared.set(k, v),
  nextCommand: () => new Promise(() => {}),
  run: () => null,
  setAgentOrder: () => null,
  openOverlay: () => null,
  closeOverlay: () => null,
};
class View {}
const gpuiKit = { View, div: () => element("div"), svg: (p) => element("svg", p), image: (p) => element("image", p) };
const gpuiBase = { v_flex: () => element("div"), h_flex: () => element("div") };
globalThis.__nightwireStub = { herdr, "gpui-kit": gpuiKit, "gpui-base": gpuiBase };

// The loader hook runs in its own thread: it only maps the bare names to
// modules that re-export the stand-ins above from the main thread's global.
const exportsOf = Object.fromEntries(Object.entries(globalThis.__nightwireStub).map(([k, v]) => [k, Object.keys(v)]));
const hooks = `
const names = ${JSON.stringify(exportsOf)};
export async function resolve(spec, ctx, next) {
  if (Object.hasOwn(names, spec)) return { url: "nightwire-stub:" + spec, shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith("nightwire-stub:")) return next(url, ctx);
  const spec = url.slice("nightwire-stub:".length);
  const lines = names[spec].map((n) => "export const " + n + " = globalThis.__nightwireStub[" + JSON.stringify(spec) + "][" + JSON.stringify(n) + "];");
  return { format: "module", source: lines.join("\\n"), shortCircuit: true };
}`;
register("data:text/javascript," + encodeURIComponent(hooks));

// ---- Fixtures. Sample names only.
const PROGRAMS = {
  pi: { app: "pi", program: { key: "pi", name: "Pi", icon: "icons/pi.svg", tint: false, tile: null, color: null, shell: false, agent: true } },
  claude: { app: "claude-code", program: { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, tile: null, color: null, shell: false, agent: true } },
};
// One agent in a pane with this status, and one helper it started (no pane).
// agents() and panes() carry only Herdr's four words; terminals() has the
// plain word, so error shows there and as blocked in agents() and panes().
const CASES = [
  { id: "idle", word: "idle" },
  { id: "working", word: "working" },
  { id: "done", word: "done" },
  { id: "blocked (auth)", word: "blocked", report: { state: "blocked", kind: "auth" } },
  { id: "error", word: "error", shown: "blocked", report: { state: "error" } },
  { id: "finished", finished: true },
];
const NOW = Date.now();
function fixture(kind, c, paneName) {
  const { app, program } = PROGRAMS[kind];
  const shown = c.finished ? null : (c.shown ?? c.word);
  const tab = { id: "tab-1", index: 1, name: "1", named: false, active: true, status: shown, panes: 1, zoomed: false, settled: false, settled_at: null, changed_at: null, working_since: null };
  const space = { id: "space-1", index: 1, name: "sample-repo", named: false, folder: "", machine: null, branch: "main", active: true, status: shown, tabs: [tab] };
  const lead = {
    address: "t1", argv: [kind], name: paneName ?? null, template: null, parent: null, labels: {},
    state: c.finished ? "finished" : "live", exit_code: c.finished ? 0 : null,
    status: c.finished ? null : c.word, report: c.report ?? null, status_ms: NOW, app, program,
  };
  const helper = c.finished ? [] : [{
    address: "t2", argv: [kind], name: null, template: null, parent: "t1", labels: { role: "worker" },
    state: "live", status: c.word, report: c.report ?? null, status_ms: NOW, app, program,
  }];
  const pane = {
    pane: "p1", terminal: "t1", tab: tab.id, title: "", name: paneName ?? null, cwd: "/home/user/sample-repo", branch: "main",
    status: shown, app, program, focused: false, zoomed: false, movable: false, scroll: null, program_background: null,
  };
  const agents = c.finished ? [] : [{
    address: "t1", pane: "p1", space: space.id, space_name: space.name, tab: tab.id, tab_index: 1, tab_name: tab.name,
    status: shown, since: NOW, app, program, title: "", pane_name: paneName ?? null, seq: 1, pinned: false, focused: false,
  }];
  return { agents, terminals: [lead, ...helper], panes: [pane], spaces: [space] };
}

// ---- Panels. Each entry: file, the props it needs, and how to draw it.
const MODS = [
  { name: "nightwire-agent-list", props: {} },
  { name: "nightwire-fleet", props: {} },
  { name: "nightwire-pane", props: { pane: "p1", terminal: "t1" } },
  { name: "nightwire-sidebar", props: {} },
];
const cx = { timer: { every() {} }, spawn() {}, notify() {} };

async function draw(mod, f) {
  F = { ...f, props: mod.props };
  store.clear();
  shared.clear();
  const view = new mod.Cls();
  view.init?.(mod.props, cx);
  return texts(view.render(cx).__node);
}

const loaded = [];
for (const mod of MODS) {
  try {
    mod.Cls = (await import(pathToFileURL(join(HERE, `../mods/${mod.name}/main.js`)).href)).default;
    loaded.push(mod);
    pass(`${mod.name} loads with the stand-ins`);
  } catch (e) {
    fail(`${mod.name} does not load: ${e.message}`);
  }
}

// Claude's output with its program and app swapped for Pi's must equal Pi's output.
const asPi = (list) => list.map((s) => s.replaceAll("icons/claude.svg", "icons/pi.svg").replaceAll("Claude Code", "Pi"));
const hasText = (list, s) => list.includes(s);

const expectWord = {
  // How each panel shows each status (words only; glyphs are the same svg or dot for both).
  "nightwire-agent-list": { "blocked (auth)": "Needs you", error: "Needs you", working: "svg:mods/workspace-chrome/spinner.svg" },
  "nightwire-fleet": { idle: "idle", working: "working", done: "done", "blocked (auth)": "Needs you · <1 min", error: "Needs you", finished: "Shell" },
  "nightwire-pane": { "blocked (auth)": "Needs you", error: "Needs you", working: "svg:mods/workspace-chrome/spinner.svg" },
  // The sidebar's session row shows status only as a dot in the status color.
  "nightwire-sidebar": { idle: "style:bg(#idle)", working: "style:bg(#working)", done: "style:bg(#done)", "blocked (auth)": "style:bg(#blocked)", error: "style:bg(#blocked)" },
};

for (const mod of loaded) {
  for (const c of CASES) {
    for (const paneName of [null, "my-helper"]) {
      const label = `${mod.name} ${c.id}${paneName ? " (named terminal)" : ""}`;
      let pi, claude;
      try {
        pi = await draw(mod, fixture("pi", c, paneName));
        claude = await draw(mod, fixture("claude", c, paneName));
      } catch (e) {
        fail(`${label}: render failed: ${e.stack?.split("\n").slice(0, 3).join(" | ")}`);
        continue;
      }
      const same = JSON.stringify(pi) === JSON.stringify(asPi(claude));
      check(same, `${label}: Pi shows the same as Claude Code`);
      if (!same) console.log(`  pi:     ${JSON.stringify(pi)}\n  claude: ${JSON.stringify(asPi(claude))}`);
      if (mod.name === "nightwire-agent-list") {
        // Rows name the space; the program shows as its icon, and a helper by program name.
        if (!c.finished) {
          check(hasText(pi, "image:icons/pi.svg"), `${label}: the Pi icon shows`);
          check(hasText(pi, "Pi"), `${label}: the helper shows as Pi`);
        }
      } else if (mod.name === "nightwire-sidebar") {
        // A session row names its tab ("1" here), not the program or terminal.
        check(hasText(pi, "1"), `${label}: the session row shows`);
      } else {
        const who = paneName ?? "Pi";
        check(hasText(pi, who), `${label}: ${who} shows`);
      }
      const want = expectWord[mod.name]?.[c.id];
      if (want) check(hasText(pi, want), `${label}: the status shows as ${JSON.stringify(want)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
