// Exchange: a read-only view of an agent-exchange Git repo, the record that
// agents hand work through. It shows open handoffs, the latest verdicts and
// recent commits, on this computer or another Herdr machine. It never writes:
// approvals and other decisions stay commits you make yourself.
//
// Configure it in ~/.config/herdr-app/nightwire-exchange.json (not part of
// the Nightwire package):
//   { "machine": "my-studio", "path": "git/agent-exchange" }
// "machine" is a name from `hc machine ls`; leave it out for this computer.
// "path" is absolute, or from that machine's home ("~/" works too).
// Without that file the panel only explains this, and the status bar and the
// More menu leave the Exchange switch out.
//
// Layout it reads (directories appear on first use):
//   workspaces/<to>/in/from-<from>/<handoff>/syn.md | syn-ack.md | ack.md
//   workspaces/<id>/out/<project>/<file>   (verdicts: names with "verdict" or "review")
// A handoff is open with only syn.md, claimed with syn-ack.md, closed with ack.md.
// Files may start with frontmatter (from, to, id, status, verdict, ts).

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, home, layout, readTextFile, theme, window } from "herdr";

const CONFIG = "nightwire-exchange.json";
const POLL_MS = 30000; // how stale the view may get while shown
const LOOK_MS = 5000; // how often to check whether it is shown (no git runs unless it is)
const OPEN_SHOWN = 12;
const VERDICTS_SHOWN = 8;
const COMMITS_SHOWN = 6;
const PREVIEW_LINES = 60;
const STAGES = ["ack.md", "syn-ack.md", "syn.md"]; // latest stage first

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Only fetch while this panel is the one shown and the window is on screen.
function shown() {
  const root = layout();
  const panel = find(root, "panel");
  return Boolean(panel && !panel.hidden && find(root, "panel-body")?.active === "exchange" && window()?.visible);
}

async function readConfig() {
  const text = await readTextFile(appHome() + "/" + CONFIG).catch(() => null);
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (typeof raw?.path !== "string" || !raw.path.trim()) return { error: `"path" is missing in ${CONFIG}` };
    const machine = typeof raw.machine === "string" && raw.machine.trim() ? raw.machine.trim() : null;
    let dir = raw.path.trim();
    // A remote command starts in that machine's home, so "~/x" becomes "x" there.
    if (machine) dir = dir.startsWith("~/") ? dir.slice(2) : dir;
    else dir = dir.startsWith("~/") ? home() + dir.slice(1) : dir.startsWith("/") || /^[a-z]:[\\/]/i.test(dir) ? dir : `${home()}/${dir}`;
    return { machine, dir, path: raw.path.trim() };
  } catch {
    return { error: `${CONFIG} is not valid JSON` };
  }
}

function ago(seconds) {
  if (!seconds) return "";
  const s = Math.max(0, Date.now() / 1000 - seconds);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// `git log --name-only` with a record separator: commits, and when each path last changed.
function parseLog(text) {
  const commits = [];
  const touched = new Map();
  for (const record of text.split("\x1e").slice(1)) {
    const [head, ...rest] = record.split("\n");
    const [hash, ct, author, ...subject] = head.split("\t");
    const time = Number(ct) || 0;
    commits.push({ hash, time, author, subject: subject.join("\t") });
    for (const path of rest.map((l) => l.trim()).filter(Boolean)) {
      if (!touched.has(path)) touched.set(path, time);
    }
  }
  return { commits, touched };
}

function parseHandoffs(files, touched) {
  const handoffs = new Map();
  for (const path of files) {
    const parts = path.split("/");
    if (parts.length !== 6 || parts[0] !== "workspaces" || parts[2] !== "in" || !parts[3].startsWith("from-")) continue;
    if (!STAGES.includes(parts[5])) continue;
    const dir = parts.slice(0, 5).join("/");
    const h = handoffs.get(dir) ?? { dir, to: parts[1], from: parts[3].slice(5), name: parts[4], stages: new Set(), time: 0 };
    h.stages.add(parts[5]);
    h.time = Math.max(h.time, touched.get(path) ?? 0);
    handoffs.set(dir, h);
  }
  const list = [...handoffs.values()].map((h) => ({
    ...h,
    state: h.stages.has("ack.md") ? "closed" : h.stages.has("syn-ack.md") ? "claimed" : "open",
    latest: `${h.dir}/${STAGES.find((s) => h.stages.has(s))}`,
  }));
  const open = list.filter((h) => h.state !== "closed")
    .sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
  return { open, closed: list.length - open.length };
}

// Verdict and review files under out/, newest first. `git grep -m1` adds the
// frontmatter verdict line, or the first line that says PASS or FAIL.
const VERDICT_FILE = /^workspaces\/[^/]+\/out\/.+(verdict|review)[^/]*$/i;
function parseVerdicts(files, grepText, touched) {
  const said = new Map();
  for (const line of grepText.split("\n")) {
    const m = /^HEAD:(.+?):\d+:(.*)$/.exec(line);
    if (m) said.set(m[1], m[2].replace(/^verdict:\s*/i, "").trim());
  }
  return files.filter((path) => VERDICT_FILE.test(path)).map((path) => {
    const parts = path.split("/");
    const text = said.get(path) ?? "";
    const kind = /\bFAIL/.test(text) ? "fail" : /\bPASS/.test(text) ? "pass" : "note";
    // Name it by its path under out/<project>/, so ".../r2/review.md" doesn't read as just "review".
    const file = parts.slice(4).join("/").replace(/\.md$/, "");
    return { path, who: parts[1], project: parts[3], file, said: text, kind, time: touched.get(path) ?? 0 };
  }).sort((a, b) => b.time - a.time || b.file.localeCompare(a.file)).slice(0, VERDICTS_SHOWN);
}

export default class Exchange extends View {
  init(_props, cx) {
    this.config = undefined; // undefined: not read yet; null: no config file
    this.data = null;
    this.error = null;
    this.loading = false;
    this.at = 0;
    this.open = null; // { path, text }
    if (checking()) return;
    cx.spawn(async (cx) => this.load(cx));
    // Refresh when shown and stale: every POLL_MS while open, and within
    // LOOK_MS of being opened again. Hidden, it runs nothing.
    cx.timer.every(LOOK_MS, (cx) => {
      if (!this.loading && shown() && Date.now() / 1000 - this.at >= POLL_MS / 1000) cx.spawn(async (cx) => this.load(cx));
    });
  }

  git(args) {
    const { machine, dir } = this.config;
    return exec("git", ["-C", dir, ...args], { on: machine, timeout: 15000 });
  }

  async load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    try {
      this.config = await readConfig();
      if (!this.config || this.config.error) {
        this.data = null;
        return;
      }
      const [files, log, verdicts] = await Promise.all([
        this.git(["ls-files", "--", "workspaces"]),
        this.git(["log", "-n", "40", "--name-only", "--format=%x1e%h%x09%ct%x09%an%x09%s"]),
        this.git(["grep", "-I", "-n", "-m", "1", "-E", "^verdict:|PASS|FAIL", "HEAD", "--",
          "workspaces/*/out/*verdict*", "workspaces/*/out/*review*"]),
      ]);
      if (files.code !== 0) throw new Error(String(files.stderr || "git ls-files failed").trim().split("\n")[0]);
      const { commits, touched } = parseLog(log.code === 0 ? String(log.stdout) : "");
      const tracked = String(files.stdout).split("\n").filter(Boolean);
      const handoffs = parseHandoffs(tracked, touched);
      // grep exits 1 when nothing matches: no verdict lines, not an error.
      const found = parseVerdicts(tracked, verdicts.code === 0 ? String(verdicts.stdout) : "", touched);
      this.data = { ...handoffs, verdicts: found, commits: commits.slice(0, COMMITS_SHOWN) };
      this.error = null;
      this.at = Date.now() / 1000;
    } catch (err) {
      this.error = String(err?.message ?? err).split("\n")[0];
    } finally {
      this.loading = false;
      cx.notify();
    }
  }

  // Show the committed text of one file under its row; a second click hides it.
  toggle(path, cx) {
    if (this.open?.path === path) {
      this.open = null;
      cx.notify();
      return;
    }
    this.open = { path, text: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const res = await this.git(["show", `HEAD:${path}`]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (this.open?.path !== path) return;
      const lines = String(res.code === 0 ? res.stdout : res.stderr || "Could not read it").split("\n");
      this.open.text = lines.slice(0, PREVIEW_LINES).join("\n") + (lines.length > PREVIEW_LINES ? "\n…" : "");
      cx.notify();
    });
  }

  section(t, title, count) {
    return h_flex().mt(10).mb(2).gap(6).items_center()
      .child(div().text_size(10.5).font_semibold().text_color(t.ansi5).child(title))
      .when(count != null, (el) => el.child(div().text_size(10).text_color(t.dim).child(String(count))));
  }

  row(t, id, path, main, sub, right, rightColor) {
    const expanded = this.open?.path === path;
    return v_flex().id(id).flex_none()
      .child(h_flex().id(`${id}-row`).px(6).py(4).gap(8).items_center().rounded(6)
        .bg(expanded ? t.selected : "#00000000").cursor_pointer().hover((el) => el.bg(t.hover))
        .tooltip(path)
        .on_click((_e, cx) => this.toggle(path, cx))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(11.5).text_color(t.foreground).child(main))
          .child(div().truncate().text_size(10).text_color(t.dim).child(sub)))
        .when(Boolean(right), (el) => el.child(div().flex_none().max_w(120).truncate().text_size(10)
          .text_color(rightColor ?? t.dim).child(right))))
      .when(expanded, (el) => el.child(div().id(`${id}-text`).mx(6).mb(4).p(8).max_h(320).overflow_y_scrollbar()
        .rounded(6).bg(t.surface).border_1().border_color(t.border)
        .font_family("Geist Mono").text_size(10.5).text_color(t.muted).whitespace_normal()
        .child(this.open.text ?? "Loading…")));
  }

  hint(t, text) {
    return v_flex().gap(8).text_size(11.5).text_color(t.muted)
      .child(div().child(text))
      .child(div().p(8).rounded(6).bg(t.surface).font_family("Geist Mono").text_size(10.5).text_color(t.dim)
        .child(`${appHome()}/${CONFIG}\n{ "machine": "my-studio", "path": "git/agent-exchange" }`));
  }

  render() {
    const t = theme();
    const c = this.config;
    const where = c && !c.error ? `${c.machine ?? "this computer"} · ${c.path}` : "";
    const header = h_flex().h(28).flex_none().gap(8).items_center()
      .child(div().text_size(11).font_semibold().text_color(t.foreground).child("Exchange"))
      .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.dim).child(where))
      .when(Boolean(this.at), (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(ago(this.at))))
      .child(div().id("exchange-refresh").flex_none().px(7).py(2).rounded(6).text_size(10.5)
        .text_color(this.loading ? t.dim : t.muted).cursor_pointer().hover((el) => el.bg(t.hover))
        .on_click((_e, cx) => cx.spawn(async (cx) => this.load(cx)))
        .child(this.loading ? "Loading…" : "Refresh"));
    const view = v_flex().size_full().gap(4).child(header);
    if (c === undefined) return view;
    if (c === null) return view.child(this.hint(t, "Point this panel at an agent-exchange repo by creating:"));
    if (c.error) return view.child(this.hint(t, c.error + ". Expected:"));
    if (this.error) view.child(div().text_size(11).text_color(t.ansi1 ?? t.accent).child(this.error));
    const d = this.data;
    if (!d) return view;
    const stateColor = { open: t.accent, claimed: t.working };
    const kindColor = { pass: t.ansi2 ?? t.done, fail: t.ansi1 ?? t.accent, note: t.dim };
    return view.child(v_flex().id("exchange-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .child(this.section(t, "OPEN HANDOFFS", `${d.open.length} open · ${d.closed} closed`))
      .when(d.open.length === 0, (el) => el.child(div().px(6).text_size(11).text_color(t.dim).child("Nothing waiting.")))
      .children(d.open.slice(0, OPEN_SHOWN).map((h, i) => this.row(t, `exchange-handoff-${i}`, h.latest,
        h.name, `${h.from} → ${h.to}${h.time ? ` · ${ago(h.time)}` : ""}`, h.state, stateColor[h.state])))
      .child(this.section(t, "VERDICTS", null))
      .when(d.verdicts.length === 0, (el) => el.child(div().px(6).text_size(11).text_color(t.dim).child("No verdict files.")))
      .children(d.verdicts.map((v, i) => this.row(t, `exchange-verdict-${i}`, v.path,
        v.file, `${v.who} · ${v.project}${v.time ? ` · ${ago(v.time)}` : ""}`,
        v.said, kindColor[v.kind])))
      .child(this.section(t, "RECENT COMMITS", null))
      .children(d.commits.map((m, i) => h_flex().id(`exchange-commit-${i}`).px(6).py(3).gap(8).items_center()
        .tooltip(`${m.hash} · ${m.author}\n${m.subject}`)
        .child(div().flex_none().font_family("Geist Mono").text_size(10).text_color(t.dim).child(m.hash))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(m.subject))
        .child(div().flex_none().text_size(10).text_color(t.dim).child(ago(m.time))))));
  }
}
