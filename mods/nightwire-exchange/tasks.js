// The Exchange panel's Tasks section, without the UI: reading TASKS.md, the
// one-row edit behind Done and Drop, and the Git steps around it. Nothing here
// imports from Herdr, so extras/test-tasks.mjs runs it under Node.
//
// TASKS.md holds Markdown tables with this header, one row per task:
//   | status | id | owner | updated | title | links |
// status: open, doing, waiting-<name>, parked, done or dropped. updated: a UTC
// date, YYYY-MM-DD. links: comma-separated. "\|" is a pipe inside a cell.

export const TASKS_FILE = "TASKS.md";
export const HEADER = ["status", "id", "owner", "updated", "title", "links"];
export const CLOSED = ["done", "dropped"];
export const NET_MS = 60000; // how long fetch, push and ls-remote may take

// Cells of one table line, with where each sits in the line (between the
// pipes, whitespace included), so a cell can be replaced in place.
export function cells(line) {
  const out = [];
  const body = line.replace(/\r$/, "");
  let start = body.indexOf("|");
  if (start < 0) return out;
  for (let i = start + 1; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") { i++; continue; }
    if (body[i] === "|") {
      out.push({ from: start + 1, to: i, text: body.slice(start + 1, i).trim() });
      start = i;
    }
  }
  return out;
}

const unescape = (s) => s.replace(/\\\|/g, "|");
const isHeader = (cs) => cs.length === HEADER.length && cs.every((c, i) => c.text.toLowerCase() === HEADER[i]);
const isRule = (cs) => cs.length > 0 && cs.every((c) => /^:?-{3,}:?$/.test(c.text));

// Every task row in the file, in order. `line` is 0-based.
export function parseTasks(text) {
  const lines = text.split("\n");
  const rows = [];
  let inTable = false;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (!line.trim().startsWith("|")) { inTable = false; continue; }
    const cs = cells(line);
    if (isHeader(cs)) { inTable = true; continue; }
    if (!inTable || isRule(cs) || cs.length < HEADER.length) continue;
    const [status, id, owner, updated, title, links] = cs.map((c) => c.text);
    if (!id) continue;
    rows.push({
      line: n, status: status.toLowerCase(), id, owner, updated,
      title: unescape(title),
      links: unescape(links).split(",").map((l) => l.trim()).filter(Boolean),
    });
  }
  return rows;
}

// Which section a row shows under, or null for hidden (done, dropped, unknown).
// `waiting` is the status meaning "waiting on you"; by default any waiting-*.
export function group(status, waiting) {
  if (waiting ? status === waiting : status.startsWith("waiting-")) return "waiting";
  if (status === "doing" || status === "open" || status === "parked") return status;
  return null;
}

export function groups(rows, waiting) {
  const out = { waiting: [], doing: [], open: [], parked: [] };
  for (const r of rows) {
    const g = group(r.status, waiting);
    if (g) out[g].push(r);
  }
  return out;
}

// What clicking a row opens: its first link as a URL, a commit, or a path;
// with no link, TASKS.md at that row.
export function target(row) {
  const link = row.links[0];
  if (!link) return { kind: "row" };
  if (/^https?:\/\//i.test(link)) return { kind: "url", url: link };
  if (/^[0-9a-f]{7,40}$/i.test(link)) return { kind: "commit", commit: link };
  if (link.includes("/") || /\.\w{1,5}$/.test(link)) return { kind: "path", path: link };
  return { kind: "row" };
}

// The program and arguments that open an http(s) URL in the browser on this
// platform ("macos", "windows", "linux"), or null for any other link. The URL
// goes as one argument, normalized so it holds no spaces or quotes. Windows
// uses explorer.exe, never cmd.exe, so no link text reaches a command shell;
// explorer.exe reads commas (and semicolons) as separators, so those are
// percent-encoded for it.
export function opener(platform, link) {
  let url;
  try { url = new URL(String(link)); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (platform === "windows") return { command: "explorer.exe", args: [url.href.replace(/,/g, "%2C").replace(/;/g, "%3B")] };
  if (platform === "macos") return { command: "open", args: [url.href] };
  return { command: "xdg-open", args: [url.href] };
}

// Running a command through Git's own POSIX shell (`git var GIT_SHELL_PATH`),
// for what Herdr's exec can't do itself: set environment variables and feed
// stdin. On Windows that shell ships with Git for Windows, so nothing needs
// Git's usr\bin on PATH; the script appends /usr/bin and /bin to PATH for
// the commands it runs (rm, cat, stat), which on Windows are Git's own.
// Nothing given is ever part of the script: names, values and text are
// arguments. Each argument after the script starts with a space, which the
// script strips: on Windows a program quotes an argument only when it holds
// a space, and Git's shell (MSYS2) would otherwise expand * ? [ and read '
// as a quote in an unquoted one. stdin comes from one of:
//   inputFile: a file, read and then removed by the shell;
//   input: text, passed as arguments of at most CHUNK characters each and
//     printed in order, since Linux refuses any single argument over 128 KiB.
// Returns the arguments for the shell.
export const CHUNK = 16384; // code points: at most 64 KiB in UTF-8
const SHELL_SCRIPT = [
  'PATH="$PATH:/usr/bin:/bin"',
  'for a do shift; set -- "$@" "${a# }"; done',
  'nv=$1; shift',
  'while [ "$nv" -gt 0 ]; do export "$1"; shift; nv=$((nv - 1)); done',
  'mode=$1; shift',
  'case $mode in',
  '  none) exec "$@" ;;',
  '  file) f=$1; shift; "$@" < "$f"; s=$?; rm -f -- "$f"; exit "$s" ;;',
  '  text) nc=$1; shift',
  '    emit() { n=$1; shift; while [ "$n" -gt 0 ]; do printf "%s" "$1"; shift; n=$((n - 1)); done; }',
  '    emit "$nc" "$@" | { while [ "$nc" -gt 0 ]; do shift; nc=$((nc - 1)); done; exec "$@"; } ;;',
  'esac',
].join("\n");
export function chunks(text) {
  const points = Array.from(String(text));
  const out = [];
  for (let i = 0; i < points.length; i += CHUNK) out.push(points.slice(i, i + CHUNK).join(""));
  return out;
}
export function shellArgs(argv, { env, input, inputFile } = {}) {
  const vars = Object.entries(env ?? {}).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Not an environment variable name: ${k}`);
    return `${k}=${v}`;
  });
  const feed = inputFile != null ? ["file", String(inputFile)]
    : input != null ? ["text", ...(() => { const c = chunks(input); return [String(c.length), ...c]; })()]
    : ["none"];
  return ["-c", SHELL_SCRIPT, "nightwire", ...[String(vars.length), ...vars, ...feed, ...argv].map((a) => ` ${a}`)];
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);

// TASKS.md with one row's status and updated date changed. Every other line,
// and the rest of that line, stays byte for byte. Throws if the id isn't
// exactly one row, or the row is already closed.
export function setStatus(text, id, status, date) {
  if (!CLOSED.includes(status)) throw new Error(`Not a closing status: ${status}`);
  const rows = parseTasks(text).filter((r) => r.id === id);
  if (rows.length !== 1) throw new Error(rows.length ? `${id} is on ${rows.length} rows` : `No row ${id} in ${TASKS_FILE}`);
  const row = rows[0];
  if (CLOSED.includes(row.status)) throw new Error(`${id} is already ${row.status}`);
  const lines = text.split("\n");
  const line = lines[row.line];
  const cs = cells(line);
  const put = (s, c, value) => {
    const raw = s.slice(c.from, c.to);
    const lead = raw.length - raw.trimStart().length;
    const inner = raw.slice(lead, lead + c.text.length);
    return s.slice(0, c.from) + raw.slice(0, lead) + value + raw.slice(lead + inner.length) + s.slice(c.to);
  };
  // Right to left, so the status cell's position still holds.
  lines[row.line] = put(put(line, cs[3], date), cs[0], status);
  return lines.join("\n");
}

// The line of a failed Git command worth showing: the first that starts with
// error:, fatal: or CONFLICT (stderr, then stdout), else the last non-empty one.
export function gitError(res, what) {
  const lines = `${res.stderr ?? ""}\n${res.stdout ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /^(error:|fatal:|CONFLICT)/.test(l)) ?? lines.filter((l) => l).at(-1) ?? `${what} failed`;
}

// Done or Drop, end to end, against the remote only: the shared checkout's
// HEAD, index, working files, any rebase in progress and its local branch are
// never changed. Other agents commit in that checkout too, so any local step
// could interleave with theirs. `io` does the work: git(args, { input, env,
// timeout }) resolves to { code, stdout, stderr } in the exchange checkout,
// with `input` as stdin, `env` added to the environment and `timeout` in
// milliseconds; remove(path) deletes a file.
// 1. find the branch's upstream (remote and ref); refuse if HEAD is not on a
//    branch, as during a rebase, or the branch has no remote upstream;
// 2. git fetch that one ref into its remote-tracking ref, without writing
//    FETCH_HEAD, which other agents' pulls in this checkout read; `base` is
//    that ref's commit, read by full name;
// 3. take TASKS.md from base, not from the working file, and change that one
//    row; refuse if the row is not there;
// 4. make the commit with plumbing: the edited text as a blob, a tree that is
//    base's tree with only TASKS.md replaced (built in a temporary index in
//    the Git folder, then removed), and commit-tree on base, which takes its
//    identity from Git's config;
// 5. push it with --force-with-lease=<ref>:<base>, a compare-and-swap on the
//    remote: if anyone pushed since the fetch, the remote refuses. Any other
//    failure (a timeout, say) may come after the push landed, so ask the
//    remote with ls-remote: at the commit is a success; still at base, it
//    failed and nothing changed; anywhere else, refresh to see.
// Nothing is left to undo on a failure: the only leftovers are unreferenced
// objects. The checkout picks the commit up on its next pull. Resolves to
// the new commit's id.
export async function closeTask(io, id, status, date = today()) {
  const git = async (args, what, opts) => {
    const res = await Promise.resolve().then(() => io.git(args, opts)).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
    if (res?.code !== 0) throw Object.assign(new Error(`${what}: ${gitError(res ?? {}, what)}`), { res });
    return String(res.stdout ?? "");
  };

  // 1. The branch and its upstream. symbolic-ref -q exits 1, silently, only
  // when HEAD is detached; any other failure is shown as itself.
  const branch = await git(["symbolic-ref", "-q", "HEAD"], "git symbolic-ref").then((s) => s.trim(), (e) => {
    if (e.res?.code === 1 && !String(e.res.stderr ?? "").trim()) return "";
    throw new Error(`${e.message}; nothing changed`);
  });
  if (!branch) throw new Error("HEAD is not on a branch (is a rebase in progress?); finish it, then try again. Nothing changed");
  const [remote, remoteRef, tracking] = (await git(["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)", branch], "git for-each-ref"))
    .replace(/\n$/, "").split("\0");
  if (!remote || remote === "." || !remoteRef || !tracking?.startsWith("refs/remotes/")) {
    throw new Error(`${branch.replace(/^refs\/heads\//, "")} has no remote upstream branch to push to`);
  }

  // 2. The remote's tip, fresh.
  await git(["fetch", "--quiet", "--no-write-fetch-head", remote, `+${remoteRef}:${tracking}`], "git fetch", { timeout: NET_MS });
  const base = (await git(["rev-parse", "--verify", "--end-of-options", `${tracking}^{commit}`], "git rev-parse")).trim();

  // 3. TASKS.md as it is in base, with the one row changed.
  const full = (await git(["rev-parse", "--show-prefix"], "git rev-parse")).trim() + TASKS_FILE;
  const entry = /^(\d+) blob ([0-9a-f]+)\t/.exec(await git(["ls-tree", "--full-tree", base, "--", full], "git ls-tree"));
  if (!entry) throw new Error(`No ${TASKS_FILE} on the remote; nothing changed`);
  const [, mode, baseBlob] = entry;
  const before = await git(["cat-file", "blob", baseBlob], "git cat-file");
  let after;
  try { after = setStatus(before, id, status, date); } catch (e) { throw new Error(`${e.message} (on the remote); nothing changed`); }

  // 4. The commit, made without touching HEAD, the shared index or the files.
  const blob = (await git(["hash-object", "-w", "--stdin", "--no-filters"], "git hash-object", { input: after })).trim();
  const index = (await git(["rev-parse", "--path-format=absolute", "--git-path",
    `nightwire-tasks-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.index`], "git rev-parse")).trim();
  let tree;
  try {
    const env = { GIT_INDEX_FILE: index };
    await git(["read-tree", base], "git read-tree", { env });
    await git(["update-index", "--cacheinfo", `${mode},${blob},${full}`], "git update-index", { env });
    tree = (await git(["write-tree"], "git write-tree", { env })).trim();
  } finally {
    await Promise.resolve().then(() => io.remove(index)).catch(() => null);
  }
  const commit = (await git(["commit-tree", tree, "-p", base, "-m", `tasks: ${id} ${status}`], "git commit-tree")).trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error("git commit-tree: printed no commit id");

  // 5. Push exactly that commit, only if the remote is still at base.
  try {
    await git(["push", "--porcelain", `--force-with-lease=${remoteRef}:${base}`, remote, `${commit}:${remoteRef}`], "git push", { timeout: NET_MS });
  } catch (err) {
    const said = `${err.res?.stdout ?? ""}\n${err.res?.stderr ?? ""}`;
    if (/stale info|fetch first|non-fast-forward/.test(said)) throw new Error(`${TASKS_FILE} changed on the remote; refresh and try again`, { cause: err });
    // The push may have landed before the failure: the remote says.
    const now = await git(["ls-remote", "--", remote, remoteRef], "git ls-remote", { timeout: NET_MS }).then(
      (out) => out.split("\n").map((l) => l.split("\t")).find(([, ref]) => ref?.trim() === remoteRef)?.[0]?.trim() ?? "",
      () => null);
    if (now === commit) return commit;
    if (now === base) throw new Error(`${err.message}; the remote does not have it, so nothing changed`, { cause: err });
    if (now === null) throw new Error(`${err.message}; could not check whether it reached the remote, so refresh before trying again`, { cause: err });
    throw new Error(`${err.message}; the remote has moved on since, so refresh to see whether it landed before trying again`, { cause: err });
  }
  return commit;
}


// `bin/tasks-scan` output: { generated, findings: [{ kind, id, owner, reason, path }],
// skipped: ["<check>: <why>"] } or { error }.
export function parseScan(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error("tasks-scan did not print JSON"); }
  if (raw?.error) throw new Error(String(raw.error));
  if (!Array.isArray(raw?.findings)) throw new Error("tasks-scan printed no findings list");
  return {
    generated: raw.generated ?? null,
    skipped: Array.isArray(raw.skipped) ? raw.skipped.map((x) => String(x)).filter(Boolean) : [],
    findings: raw.findings.map((f) => ({
      kind: String(f?.kind ?? ""), id: f?.id ?? null, owner: f?.owner ?? null,
      reason: String(f?.reason ?? ""), path: f?.path ?? null,
    })),
  };
}

// The one message Go investigate sends to the lead.
export const investigateMessage = (f) => `${f.id ?? f.path ?? f.kind}: ${f.reason}`;
