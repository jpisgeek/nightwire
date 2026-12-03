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
// could interleave with theirs. `io` does the work: git(args, { input, env })
// resolves to { code, stdout, stderr } in the exchange checkout, with `input`
// as stdin and `env` added to the environment; remove(path) deletes a file.
// 1. find the branch's upstream (remote and ref); refuse if HEAD is not on a
//    branch, as during a rebase, or the branch has no remote upstream;
// 2. git fetch that one ref into its remote-tracking ref; `base` is that
//    ref's commit, read by full name;
// 3. take TASKS.md from base, not from the working file, and change that one
//    row; refuse if the row is not there;
// 4. make the commit with plumbing: the edited text as a blob, a tree that is
//    base's tree with only TASKS.md replaced (built in a temporary index in
//    the Git folder, then removed), and commit-tree on base, which takes its
//    identity from Git's config;
// 5. push it with --force-with-lease=<ref>:<base>, a compare-and-swap on the
//    remote: if anyone pushed since the fetch, the remote refuses.
// Nothing is left to undo on a failure: the only leftovers are unreferenced
// objects. The checkout picks the commit up on its next pull. Resolves to
// the new commit's id.
export async function closeTask(io, id, status, date = today()) {
  const git = async (args, what, opts) => {
    const res = await Promise.resolve().then(() => io.git(args, opts)).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
    if (res?.code !== 0) throw Object.assign(new Error(`${what}: ${gitError(res ?? {}, what)}`), { res });
    return String(res.stdout ?? "");
  };

  // 1. The branch and its upstream.
  const branch = await git(["symbolic-ref", "-q", "HEAD"], "git symbolic-ref").then((s) => s.trim(), () => "");
  if (!branch) throw new Error("HEAD is not on a branch (is a rebase in progress?); finish it, then try again. Nothing changed");
  const [remote, remoteRef, tracking] = (await git(["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)", branch], "git for-each-ref"))
    .replace(/\n$/, "").split("\0");
  if (!remote || remote === "." || !remoteRef || !tracking?.startsWith("refs/remotes/")) {
    throw new Error(`${branch.replace(/^refs\/heads\//, "")} has no remote upstream branch to push to`);
  }

  // 2. The remote's tip, fresh.
  await git(["fetch", "--quiet", remote, `+${remoteRef}:${tracking}`], "git fetch");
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
    await git(["push", "--porcelain", `--force-with-lease=${remoteRef}:${base}`, remote, `${commit}:${remoteRef}`], "git push");
  } catch (err) {
    const said = `${err.res?.stdout ?? ""}\n${err.res?.stderr ?? ""}`;
    if (/stale info|fetch first|non-fast-forward/.test(said)) throw new Error(`${TASKS_FILE} changed on the remote; refresh and try again`, { cause: err });
    throw err;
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
