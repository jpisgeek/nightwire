// Exchange: a read-only view of an agent-exchange Git repo, the record that
// agents hand work through. It shows open handoffs, the latest verdicts and
// recent commits, on this computer or another Herdr machine. It never writes:
// approvals and other decisions stay commits you make yourself.
//
// It reads the working tree, not just commits: files an agent wrote but has
// not committed yet are listed too, marked "uncommitted", with their count in
// the header. It also says whether the branch has an upstream and how far it
// is ahead or behind, as of the last fetch. It never fetches or pushes.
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
//
// Commands, all on the configured machine: git (ls-files, status, log, grep,
// show), plus stat for the times of uncommitted files and cat to show one.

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

// `git status --porcelain=v1 -z -b -uall`: a branch header, then one entry per
// changed path. Renames carry the old path as an extra entry.
function parseStatus(text) {
  const branch = { name: null, upstream: null, ahead: 0, behind: 0, gone: false };
  const changed = new Map(); // path -> "untracked" | "modified" | "deleted"
  const entries = text.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    if (e.startsWith("## ")) {
      const m = /^## (.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(e);
      if (m) {
        branch.name = m[1];
        branch.upstream = m[2] ?? null;
        branch.ahead = Number(/ahead (\d+)/.exec(m[3] ?? "")?.[1] ?? 0);
        branch.behind = Number(/behind (\d+)/.exec(m[3] ?? "")?.[1] ?? 0);
        branch.gone = /gone/.test(m[3] ?? "");
      }
      continue;
    }
    const xy = e.slice(0, 2);
    if (xy[0] === "R" || xy[0] === "C") i++;
    changed.set(e.slice(3), xy === "??" ? "untracked" : xy.includes("D") ? "deleted" : "modified");
  }
  return { branch, changed };
}

// Committed files, minus deletions, plus untracked ones: what an agent sees on disk.
function onDisk(tracked, changed) {
  const files = tracked.filter((p) => changed.get(p) !== "deleted");
  for (const [p, kind] of changed) if (kind === "untracked") files.push(p);
  return files;
}

function parseHandoffs(files, touched, changed) {
  const handoffs = new Map();
  for (const path of files) {
    const parts = path.split("/");
    if (parts.length !== 6 || parts[0] !== "workspaces" || parts[2] !== "in" || !parts[3].startsWith("from-")) continue;
    if (!STAGES.includes(parts[5])) continue;
    const dir = parts.slice(0, 5).join("/");
    const h = handoffs.get(dir) ?? { dir, to: parts[1], from: parts[3].slice(5), name: parts[4], stages: new Set(), time: 0, uncommitted: false };
    h.stages.add(parts[5]);
    h.time = Math.max(h.time, touched.get(path) ?? 0);
    if (changed.has(path)) h.uncommitted = true;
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

// Verdict and review files under out/, newest first. `git grep -m1` on the
// working tree adds the frontmatter verdict line, or the first line that says
// PASS or FAIL.
const VERDICT_FILE = /^workspaces\/[^/]+\/out\/.+(verdict|review)[^/]*$/i;
function parseVerdicts(files, grepText, touched, changed) {
  const said = new Map();
  for (const line of grepText.split("\n")) {
    const m = /^(.+?):\d+:(.*)$/.exec(line);
    // Drop a frontmatter key or Markdown heading/emphasis so the verdict itself shows.
    if (m) said.set(m[1], m[2].replace(/^verdict:\s*/i, "").replace(/^[#>*_\s-]+/, "").trim());
  }
  return files.filter((path) => VERDICT_FILE.test(path)).map((path) => {
    const parts = path.split("/");
    const text = said.get(path) ?? "";
    const kind = /\bFAIL/.test(text) ? "fail" : /\bPASS/.test(text) ? "pass" : "note";
    // Name it by its path under out/<project>/, so ".../r2/review.md" doesn't read as just "review".
    const file = parts.slice(4).join("/").replace(/\.md$/, "");
    return { path, who: parts[1], project: parts[3], file, said: text, kind, time: touched.get(path) ?? 0, uncommitted: changed.has(path) };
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
    return exec("git", ["-C", dir, "--no-optional-locks", ...args], { on: machine, timeout: 15000 });
  }

  // Modification times of uncommitted files (Git has none for them). GNU stat
  // first, then BSD/macOS; whichever answers is remembered.
  async mtimes(paths) {
    const { machine, dir } = this.config;
    const times = new Map();
    if (!paths.length) return times;
    const full = paths.map((p) => `${dir}/${p}`);
    const flavors = this.statFlavor ? [this.statFlavor] : [["-c", "%Y %n"], ["-f", "%m %N"]];
    for (const flavor of flavors) {
      const res = await exec("stat", [...flavor, ...full], { on: machine, timeout: 15000 }).catch(() => null);
      const out = String(res?.stdout ?? "");
      if (!out.trim()) continue;
      this.statFlavor = flavor;
      for (const line of out.split("\n")) {
        const m = /^(\d+) (.+)$/.exec(line);
        if (m && m[2].startsWith(`${dir}/`)) times.set(m[2].slice(dir.length + 1), Number(m[1]));
      }
      break;
    }
    return times;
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
      const [files, status, log, verdicts] = await Promise.all([
        this.git(["ls-files", "--", "workspaces"]),
        this.git(["status", "--porcelain=v1", "-z", "-b", "-uall", "--", "workspaces"]),
        this.git(["log", "-n", "40", "--name-only", "--format=%x1e%h%x09%ct%x09%an%x09%s"]),
        this.git(["grep", "--untracked", "-I", "-n", "-m", "1", "-E", "^verdict:|PASS|FAIL", "--",
          "workspaces/*/out/*verdict*", "workspaces/*/out/*review*"]),
      ]);
      if (files.code !== 0) throw new Error(String(files.stderr || "git ls-files failed").trim().split("\n")[0]);
      if (status.code !== 0) throw new Error(String(status.stderr || "git status failed").trim().split("\n")[0]);
      const { commits, touched } = parseLog(log.code === 0 ? String(log.stdout) : "");
      const { branch, changed } = parseStatus(String(status.stdout));
      const present = [...changed].filter(([, kind]) => kind !== "deleted").map(([p]) => p);
      for (const [p, time] of await this.mtimes(present)) touched.set(p, time);
      const all = onDisk(String(files.stdout).split("\n").filter(Boolean), changed);
      const handoffs = parseHandoffs(all, touched, changed);
      // grep exits 1 when nothing matches: no verdict lines, not an error.
      const found = parseVerdicts(all, verdicts.code === 0 ? String(verdicts.stdout) : "", touched, changed);
      this.data = { ...handoffs, verdicts: found, commits: commits.slice(0, COMMITS_SHOWN), branch, changed };
      this.error = null;
      this.at = Date.now() / 1000;
    } catch (err) {
      this.error = String(err?.message ?? err).split("\n")[0];
    } finally {
      this.loading = false;
      cx.notify();
    }
  }

  // Show one file under its row, as it is on disk; a second click hides it.
  toggle(path, cx) {
    if (this.open?.path === path) {
      this.open = null;
      cx.notify();
      return;
    }
    this.open = { path, text: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const { machine, dir } = this.config;
      const read = this.data?.changed?.has(path)
        ? exec("cat", [`${dir}/${path}`], { on: machine, timeout: 15000 })
        : this.git(["show", `HEAD:${path}`]);
      const res = await read.catch((e) => ({ code: 1, stderr: String(e) }));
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

  row(t, id, path, main, sub, right, rightColor, flag) {
    const expanded = this.open?.path === path;
    return v_flex().id(id).flex_none()
      .child(h_flex().id(`${id}-row`).px(6).py(4).gap(8).items_center().rounded(6)
        .bg(expanded ? t.selected : "#00000000").cursor_pointer().hover((el) => el.bg(t.hover))
        .tooltip(path)
        .on_click((_e, cx) => this.toggle(path, cx))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(11.5).text_color(t.foreground).child(main))
          .child(h_flex().min_w(0).gap(4)
            .child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(sub))
            .when(Boolean(flag), (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi3 ?? t.working).child(flag)))))
        .when(Boolean(right), (el) => el.child(div().flex_none().max_w(120).truncate().text_size(10)
          .text_color(rightColor ?? t.dim).child(right))))
      .when(expanded, (el) => el.child(div().id(`${id}-text`).mx(6).mb(4).p(8).max_h(320).overflow_y_scrollbar()
        .rounded(6).bg(t.surface).border_1().border_color(t.border)
        .font_family("Geist Mono").text_size(10.5).text_color(t.muted).whitespace_normal()
        .child(this.open.text ?? "Loading…")));
  }

  // One line under the header: uncommitted files, and the branch against its upstream.
  strip(t, d) {
    const b = d.branch;
    const uncommitted = d.changed.size;
    const where = this.config.machine ?? "this computer";
    let sync, syncTip, syncColor = t.dim;
    if (!b.upstream) {
      sync = "local only";
      syncTip = `No upstream branch: this record exists only on ${where}.`;
    } else if (b.gone) {
      sync = `${b.upstream} is gone`;
      syncTip = `The upstream branch ${b.upstream} no longer exists on the remote.`;
      syncColor = t.ansi1 ?? t.accent;
    } else if (!b.ahead && !b.behind) {
      sync = `in sync with ${b.upstream}`;
      syncTip = `As of the last fetch. The panel never fetches or pushes.`;
    } else {
      sync = [b.ahead && `↑${b.ahead} unpushed`, b.behind && `↓${b.behind} behind`].filter(Boolean).join(" · ") + ` ${b.upstream}`;
      syncTip = `As of the last fetch. The panel never fetches or pushes.`;
      syncColor = t.working;
    }
    return h_flex().flex_none().gap(8).items_center().text_size(10)
      .when(uncommitted > 0, (el) => el.child(div().id("exchange-uncommitted").flex_none().text_color(t.ansi3 ?? t.working)
        .tooltip("Written in the working tree but not committed yet. Listed below and marked. Until it is committed, it is not part of the record.")
        .child(`${uncommitted} uncommitted`)))
      .child(div().id("exchange-sync").flex_none().text_color(syncColor).tooltip(syncTip).child(sync));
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
    return view.child(this.strip(t, d)).child(v_flex().id("exchange-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .child(this.section(t, "OPEN HANDOFFS", `${d.open.length} open · ${d.closed} closed`))
      .when(d.open.length === 0, (el) => el.child(div().px(6).text_size(11).text_color(t.dim).child("Nothing waiting.")))
      .children(d.open.slice(0, OPEN_SHOWN).map((h, i) => this.row(t, `exchange-handoff-${i}`, h.latest,
        h.name, `${h.from} → ${h.to}${h.time ? ` · ${ago(h.time)}` : ""}`, h.state, stateColor[h.state],
        h.uncommitted ? "uncommitted" : null)))
      .child(this.section(t, "VERDICTS", null))
      .when(d.verdicts.length === 0, (el) => el.child(div().px(6).text_size(11).text_color(t.dim).child("No verdict files.")))
      .children(d.verdicts.map((v, i) => this.row(t, `exchange-verdict-${i}`, v.path,
        v.file, `${v.who} · ${v.project}${v.time ? ` · ${ago(v.time)}` : ""}`,
        v.said, kindColor[v.kind], v.uncommitted ? "uncommitted" : null)))
      .child(this.section(t, "RECENT COMMITS", null))
      .children(d.commits.map((m, i) => h_flex().id(`exchange-commit-${i}`).px(6).py(3).gap(8).items_center()
        .tooltip(`${m.hash} · ${m.author}\n${m.subject}`)
        .child(div().flex_none().font_family("Geist Mono").text_size(10).text_color(t.dim).child(m.hash))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(m.subject))
        .child(div().flex_none().text_size(10).text_color(t.dim).child(ago(m.time))))));
  }
}
