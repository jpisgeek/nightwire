// Exchange: a view of an agent-exchange Git repo, the record that agents hand
// work through. It shows open handoffs, the latest verdicts and recent
// commits, on this computer or another Herdr machine. That part never writes:
// approvals and other decisions stay commits you make yourself. The optional
// Tasks section (below) is the one exception, and it writes only TASKS.md.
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
//
// Tasks (opt-in): add "tasks" to the same file to list TASKS.md at the top:
//   { "path": "git/agent-exchange", "tasks": { "lead": "t12" } }
// It groups rows as Waiting on you (any waiting-* status, or "waiting" if you
// name one), Doing, Open and Parked; done and dropped rows are hidden. Click a
// row for its first link (a URL opens in the browser; a path or commit shows
// under the row), or for TASKS.md at that row when it has none.
// Done and Drop ask for a second click within a few seconds, then: refuse if
// TASKS.md has uncommitted changes; git pull --rebase; change that row's status
// and updated date and nothing else; commit TASKS.md alone as
// "tasks: <id> done|dropped"; git push to the branch's existing upstream. If
// any step fails, it shows the error, undoes its commit and puts TASKS.md back.
// If the pull fails midway through a rebase, it runs git rebase --abort first.
// Scan runs the exchange's read-only bin/tasks-scan --exchange <path> and lists
// what it found, with any checks it skipped on one muted line.
// Go investigate, after a second click, sends one `hc send <lead> "<id>:
// <reason>"` to "lead"; without "lead" that button is not shown. It starts
// no agents. The row logic lives in tasks.js, tested by extras/test-tasks.mjs.
// Tasks is a section of this panel rather than its own mod so it shares this
// panel's config, machine and switch: no second settings file, layout entry or
// status-bar button to keep in step.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, hc, home, layout, readTextFile, theme, window, writeTextFile } from "herdr";
import { TASKS_FILE, closeTask, groups, investigateMessage, parseScan, parseTasks, target } from "./tasks.js";

const CONFIG = "nightwire-exchange.json";
const POLL_MS = 30000; // how stale the view may get while shown
const LOOK_MS = 5000; // how often to check whether it is shown (no git runs unless it is)
const OPEN_SHOWN = 12;
const VERDICTS_SHOWN = 8;
const COMMITS_SHOWN = 6;
const PREVIEW_LINES = 60;
const STAGES = ["ack.md", "syn-ack.md", "syn.md"]; // latest stage first
const CONFIRM_MS = 4000; // how long a first click on Done, Drop or Go investigate stays armed
const TASK_GROUPS = [["waiting", "WAITING ON YOU"], ["doing", "DOING"], ["open", "OPEN"], ["parked", "PARKED"]];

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
    // "tasks": true or { "lead": "<hc address>", "waiting": "<status>" } turns the Tasks section on.
    const t = raw.tasks;
    const tasks = t === true || (t && typeof t === "object") ? {
      lead: typeof t?.lead === "string" && t.lead.trim() ? t.lead.trim() : null,
      waiting: typeof t?.waiting === "string" && t.waiting.trim() ? t.waiting.trim().toLowerCase() : null,
    } : null;
    return { machine, dir, path: raw.path.trim(), tasks };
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
    this.tasks = null; // { rows, text } or { error }
    this.scan = null; // { findings, generated } or { error }
    this.scanning = false;
    this.armed = null; // { key, until }: the button waiting for its second click
    this.busy = null; // the key of the write or send in progress
    this.notice = null; // { text, error }: the last Done/Drop/send outcome
    if (checking()) return;
    cx.spawn(async (cx) => this.load(cx));
    // Refresh when shown and stale: every POLL_MS while open, and within
    // LOOK_MS of being opened again. Hidden, it runs nothing.
    cx.timer.every(LOOK_MS, (cx) => {
      if (!this.loading && shown() && Date.now() / 1000 - this.at >= POLL_MS / 1000) cx.spawn(async (cx) => this.load(cx));
    });
  }

  // Git in the exchange checkout, here or on its machine. `env` is added with
  // env(1); `input` goes to stdin through sh, as an argument: neither is ever
  // part of a shell script, so task text is not interpreted.
  git(args, { input, env } = {}) {
    const { machine, dir } = this.config;
    let argv = ["git", "-C", dir, "--no-optional-locks", ...args];
    if (env) argv = ["env", ...Object.entries(env).map(([k, v]) => `${k}=${v}`), ...argv];
    if (input != null) argv = ["sh", "-c", 'input=$1; shift; printf "%s" "$input" | "$@"', "sh", String(input), ...argv];
    return exec(argv[0], argv.slice(1), { on: machine, timeout: 15000 });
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
      const tasksRead = this.config.tasks ? this.readTasks() : Promise.resolve(null);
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
      this.tasks = await tasksRead.then((text) => text == null ? { error: `No ${TASKS_FILE} in this exchange.` }
        : { text, rows: parseTasks(text) }).catch((e) => this.config.tasks ? { error: String(e?.message ?? e).split("\n")[0] } : null);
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

  // TASKS.md as it is on disk, or null when there is none.
  async readTasks() {
    const { machine, dir } = this.config;
    const res = await exec("cat", [`${dir}/${TASKS_FILE}`], { on: machine, timeout: 15000 });
    return res.code === 0 ? String(res.stdout) : null;
  }

  // Replace TASKS.md. Here, only if it still holds `expected`; on another
  // machine, through a temporary file and a rename.
  async writeTasks(text, expected) {
    const { machine, dir } = this.config;
    const file = `${dir}/${TASKS_FILE}`;
    if (!machine) return writeTextFile(file, text, expected);
    // Refuse, as writeTextFile does here, if the file no longer holds `expected`.
    const script = 'printf "%s" "$3" | cmp -s - "$2" || { echo "TASKS.md changed while it was being edited" >&2; exit 1; }; '
      + 'printf "%s" "$1" > "$2.nightwire-tmp" && mv "$2.nightwire-tmp" "$2"';
    const res = await exec("sh", ["-c", script, "sh", text, file, expected ?? ""], { on: machine, timeout: 15000 });
    if (res.code !== 0) throw new Error(String(res.stderr || "Could not write TASKS.md").trim().split("\n")[0]);
  }

  // Two-click confirm: the first click arms the button for CONFIRM_MS, a
  // second click in that time runs it.
  confirm(key, cx, action) {
    if (this.busy) return;
    if (this.armed?.key === key && Date.now() < this.armed.until) {
      this.armed = null;
      action();
    } else {
      this.armed = { key, until: Date.now() + CONFIRM_MS };
      cx.timer.after(CONFIRM_MS + 50, (cx) => {
        if (this.armed?.key === key && Date.now() >= this.armed.until) this.armed = null;
        cx.notify();
      });
    }
    cx.notify();
  }

  closeRow(row, status, cx) {
    this.busy = `task-${status}-${row.id}`;
    this.notice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const { machine } = this.config;
      const io = {
        git: (args, opts) => this.git(args, opts), read: () => this.readTasks(), write: (text, expected) => this.writeTasks(text, expected),
        remove: async (path) => {
          const res = await exec("rm", ["-f", "--", path], { on: machine, timeout: 15000 });
          if (res.code !== 0) throw new Error(`rm ${path} failed`);
        },
        // test -e: 0 exists, 1 does not; anything else (an error, a timeout)
        // rejects, so the rebase check refuses instead of guessing.
        exists: async (path) => {
          const res = await exec("test", ["-e", path], { on: machine, timeout: 15000 });
          if (res.code === 0) return true;
          if (res.code === 1) return false;
          throw new Error(`test -e ${path} failed${res.stderr ? `: ${String(res.stderr).trim()}` : ""}`);
        },
      };
      try {
        const commit = await closeTask(io, row.id, status);
        this.notice = { text: `${row.id} ${status} · ${commit.slice(0, 7)} pushed` };
      } catch (err) {
        this.notice = { text: `${row.id} not changed: ${String(err?.message ?? err).split("\n")[0]}`, error: true };
      } finally {
        this.busy = null;
        cx.notify();
      }
      await this.load(cx);
    });
  }

  runScan(cx) {
    if (this.scanning) return;
    this.scanning = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const { machine, dir } = this.config;
      try {
        const res = await exec(`${dir}/bin/tasks-scan`, ["--exchange", dir], { on: machine, timeout: 60000 });
        try {
          this.scan = parseScan(String(res.stdout));
        } catch (err) {
          throw res.code !== 0 && !String(res.stdout).trim() ? new Error(String(res.stderr || "tasks-scan failed").trim().split("\n")[0]) : err;
        }
      } catch (err) {
        this.scan = { error: String(err?.message ?? err).split("\n")[0] };
      } finally {
        this.scanning = false;
        cx.notify();
      }
    });
  }

  investigate(f, i, cx) {
    const lead = this.config.tasks?.lead;
    if (!lead) return;
    this.busy = `scan-${i}`;
    cx.notify();
    cx.spawn(async (cx) => {
      const res = await hc(["send", lead, investigateMessage(f)]).catch((e) => ({ code: 1, stderr: String(e) }));
      this.notice = res.code === 0 ? { text: `Sent to ${lead}: ${f.id ?? f.kind}` }
        : { text: `Not sent: ${String(res.stderr || res.stdout || "hc send failed").trim().split("\n")[0]}`, error: true };
      this.busy = null;
      cx.notify();
    });
  }

  // Show something under a row; a second click hides it. `read` resolves to its text.
  peek(key, read, cx) {
    if (this.open?.path === key) {
      this.open = null;
      cx.notify();
      return;
    }
    this.open = { path: key, text: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const text = await read().catch((e) => String(e?.message ?? e));
      if (this.open?.path !== key) return;
      const lines = String(text).split("\n");
      this.open.text = lines.slice(0, PREVIEW_LINES).join("\n") + (lines.length > PREVIEW_LINES ? "\n…" : "");
      cx.notify();
    });
  }

  // A task row's first link, or TASKS.md from that row on.
  openTask(row, cx) {
    const { machine, dir } = this.config;
    const at = () => {
      const lines = (this.tasks?.text ?? "").split("\n");
      return `${TASKS_FILE}, line ${row.line + 1}:\n` + lines.slice(row.line).join("\n");
    };
    const to = target(row);
    if (to.kind === "url") {
      exec("open", [to.url]).catch(() => exec("xdg-open", [to.url])).catch(() => null);
      return;
    }
    this.peek(`task:${row.id}`, async () => {
      if (to.kind === "commit") {
        const res = await this.git(["show", "--stat", "--format=%h %s%n%an · %ad", to.commit]);
        if (res.code === 0) return String(res.stdout);
      }
      if (to.kind === "path") {
        const p = to.path;
        const file = p.startsWith("/") ? p : p.startsWith("~/") ? (machine ? p.slice(2) : home() + p.slice(1)) : `${dir}/${p}`;
        const res = await exec("cat", [file], { on: machine, timeout: 15000 });
        if (res.code === 0) return String(res.stdout);
      }
      return at();
    }, cx);
  }

  button(t, key, label, armedLabel, onClick, color) {
    const armed = this.armed?.key === key && Date.now() < this.armed.until;
    const busy = this.busy === key;
    return div().id(key).flex_none().px(6).py(1).rounded(5).text_size(10)
      .text_color(armed ? (t.ansi1 ?? t.accent) : busy ? t.dim : (color ?? t.muted))
      .border_1().border_color(armed ? (t.ansi1 ?? t.accent) : t.border)
      .cursor_pointer().hover((el) => el.bg(t.hover))
      .on_click((_e, cx) => onClick(cx))
      .child(busy ? "…" : armed ? armedLabel : label);
  }

  taskRow(t, row, i) {
    const key = `task:${row.id}`;
    const expanded = this.open?.path === key;
    const id = `exchange-task-${i}`;
    const sub = [row.id, row.owner, row.updated].filter(Boolean).join(" · ");
    return v_flex().id(id).flex_none()
      .child(h_flex().px(6).py(4).gap(6).items_center().rounded(6).bg(expanded ? t.selected : "#00000000")
        .child(v_flex().id(`${id}-open`).flex_1().min_w(0).gap(1).cursor_pointer()
          .tooltip(row.links[0] ?? `${TASKS_FILE}, line ${row.line + 1}`)
          .on_click((_e, cx) => this.openTask(row, cx))
          .child(div().truncate().text_size(11.5).text_color(t.foreground).child(row.title || row.id))
          .child(div().truncate().text_size(10).text_color(t.dim).child(sub)))
        .child(this.button(t, `task-done-${row.id}`, "Done", "Confirm done",
          (cx) => this.confirm(`task-done-${row.id}`, cx, () => this.closeRow(row, "done", cx)), t.ansi2 ?? t.done))
        .child(this.button(t, `task-dropped-${row.id}`, "Drop", "Confirm drop",
          (cx) => this.confirm(`task-dropped-${row.id}`, cx, () => this.closeRow(row, "dropped", cx)))))
      .when(expanded, (el) => el.child(div().id(`${id}-text`).mx(6).mb(4).p(8).max_h(320).overflow_y_scrollbar()
        .rounded(6).bg(t.surface).border_1().border_color(t.border)
        .font_family("Geist Mono").text_size(10.5).text_color(t.muted).whitespace_normal()
        .child(this.open.text ?? "Loading…")));
  }

  // The Tasks section: grouped rows, the last outcome, and the scan.
  tasksSection(t, el) {
    const tk = this.tasks;
    const lead = this.config.tasks?.lead;
    el = el.child(h_flex().mt(10).mb(2).gap(6).items_center()
      .child(div().text_size(10.5).font_semibold().text_color(t.ansi5).child("TASKS"))
      .child(div().flex_1())
      .child(div().id("exchange-scan").flex_none().px(6).py(1).rounded(5).text_size(10)
        .text_color(this.scanning ? t.dim : t.muted).cursor_pointer().hover((e) => e.bg(t.hover))
        .tooltip("Run bin/tasks-scan: a read-only check for abandoned tasks")
        .on_click((_e, cx) => this.runScan(cx))
        .child(this.scanning ? "Scanning…" : "Scan")));
    if (this.notice) el = el.child(div().px(6).text_size(10.5).text_color(this.notice.error ? (t.ansi1 ?? t.accent) : t.dim).child(this.notice.text));
    if (!tk) return el;
    if (tk.error) return el.child(div().px(6).text_size(11).text_color(t.dim).child(tk.error));
    const g = groups(tk.rows, this.config.tasks.waiting);
    let i = 0;
    for (const [name, title] of TASK_GROUPS) {
      const rows = g[name];
      if (!rows.length && name !== "waiting") continue;
      el = el.child(h_flex().mt(6).mb(1).px(6).gap(6).items_center()
        .child(div().text_size(10).font_semibold().text_color(t.dim).child(title))
        .child(name === "waiting"
          ? div().flex_none().px(5).rounded(8).text_size(10).font_semibold()
            .bg(rows.length ? (t.ansi1 ?? t.accent) : t.surface).text_color(rows.length ? t.background : t.dim).child(String(rows.length))
          : div().text_size(10).text_color(t.dim).child(String(rows.length))));
      el = el.children(rows.map((r) => this.taskRow(t, r, i++)));
    }
    const s = this.scan;
    if (s?.error) el = el.child(div().px(6).mt(4).text_size(10.5).text_color(t.ansi1 ?? t.accent).child(`Scan: ${s.error}`));
    else if (s) {
      el = el.child(h_flex().mt(6).mb(1).px(6).gap(6)
        .child(div().text_size(10).font_semibold().text_color(t.dim).child("SCAN"))
        .child(div().text_size(10).text_color(t.dim).child(s.findings.length ? String(s.findings.length) : "nothing abandoned")));
      if (s.skipped.length) el = el.child(div().id("exchange-scan-skipped").px(6).truncate().text_size(10).text_color(t.dim)
        .tooltip(s.skipped.join("\n")).child(`Skipped: ${s.skipped.join("; ")}`));
      el = el.children(s.findings.map((f, n) => h_flex().id(`exchange-finding-${n}`).px(6).py(3).gap(6).items_center()
        .tooltip([f.kind, f.owner, f.path].filter(Boolean).join(" · "))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(11).text_color(t.foreground).child(f.id ?? f.path ?? f.kind))
          .child(div().truncate().text_size(10).text_color(t.dim).child(f.reason)))
        .when(Boolean(lead), (e) => e.child(this.button(t, `scan-${n}`, "Go investigate", `Send to ${lead}`,
          (cx) => this.confirm(`scan-${n}`, cx, () => this.investigate(f, n, cx)))))));
    }
    return el;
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
      .when(Boolean(c.tasks), (el) => this.tasksSection(t, el))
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
