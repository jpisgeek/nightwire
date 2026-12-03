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

// Done or Drop, end to end. `io` does the work: git(args, { input, env })
// resolves to { code, stdout, stderr } in the exchange checkout, with `input`
// as stdin and `env` added to the environment; read() resolves to TASKS.md's
// text; write(text, expected) replaces it only if it still holds `expected`;
// exists(path) resolves to whether that path exists, and rejects if it cannot
// tell; remove(path) deletes a file.
// 1. refuse if TASKS.md has uncommitted changes, or if a rebase is already
//    in progress or the check for one fails (any rebase is left alone);
// 2. git pull --rebase; if it fails, abort the rebase that pull started;
// 3. read HEAD once, as `old`, and make the task commit with plumbing, without
//    touching HEAD or the shared index: the edited TASKS.md as a blob, a tree
//    that is old's tree with only TASKS.md replaced (built in a temporary
//    index inside the Git folder, then removed), and commit-tree on old. The
//    commit's id is the one commit-tree printed; HEAD is never reread for it;
// 4. attach it with update-ref HEAD <commit> <old>, a compare-and-swap: if
//    HEAD has moved, refuse with nothing changed;
// 5. write TASKS.md (only if it still holds what was read) and its index
//    entry; nothing else in the checkout or the index is touched;
// 6. push exactly that commit to the branch's upstream: <remote> <commit>:<ref>.
// On a failure after step 4, HEAD goes back to old with update-ref HEAD <old>
// <commit>, again a compare-and-swap; TASKS.md and its index entry are put
// back only if they still hold what this wrote. If HEAD is no longer the task
// commit, history and TASKS.md are left alone and the error says so.
// Resolves to the new commit's id.
export async function closeTask(io, id, status, date = today()) {
  const git = async (args, what, opts) => {
    const res = await Promise.resolve().then(() => io.git(args, opts)).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
    if (res?.code !== 0) throw new Error(`${what}: ${gitError(res ?? {}, what)}`);
    return String(res.stdout ?? "");
  };
  const out = (args, opts) => git(args, args[0], opts).then((s) => s.trim(), () => null);
  const dirty = await git(["status", "--porcelain", "--", TASKS_FILE], "git status");
  if (dirty.trim()) throw new Error(`${TASKS_FILE} has uncommitted changes; commit or discard them first`);
  // A rebase someone else started, perhaps with conflicts half resolved, is
  // theirs to finish or abort: refuse, and leave it exactly as it is. If the
  // check itself fails, rebasing() throws, so nothing is pulled either.
  const rebaseBefore = await rebasing(io);
  if (rebaseBefore !== false) throw new Error("A rebase is in progress in the exchange checkout; finish or abort it first");
  try {
    await git(["pull", "--rebase"], "git pull --rebase");
  } catch (err) {
    // A conflicting rebase stops midway, with conflict markers in the files and
    // HEAD detached. Abort it only if it is surely ours: the check before the
    // pull found no rebase, and one is there now. If either check is unsure,
    // leave the checkout as it is.
    const rebaseAfter = await rebasing(io).catch(() => null);
    if (rebaseBefore === false && rebaseAfter === true) await io.git(["rebase", "--abort"]).catch(() => null);
    throw err;
  }

  // HEAD, read once; the branch it is on and that branch's upstream.
  const old = (await git(["rev-parse", "--verify", "HEAD^{commit}"], "git rev-parse")).trim();
  const branch = (await git(["symbolic-ref", "-q", "HEAD"], "git symbolic-ref")).trim();
  const [remote, remoteRef] = (await git(["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)", branch], "git for-each-ref"))
    .replace(/\n$/, "").split("\0");
  if (!remote || !remoteRef) throw new Error(`${branch.replace(/^refs\/heads\//, "")} has no upstream branch to push to`);
  // TASKS.md's path from the top of the repository, its mode and blob in old.
  const full = (await git(["rev-parse", "--show-prefix"], "git rev-parse")).trim() + TASKS_FILE;
  const entry = /^(\d+) blob ([0-9a-f]+)\t/.exec(await git(["ls-tree", "--full-tree", old, "--", full], "git ls-tree"));
  if (!entry) throw new Error(`${TASKS_FILE} is not committed`);
  const [, mode, oldBlob] = entry;

  const before = await io.read();
  if (before == null) throw new Error(`No ${TASKS_FILE} in the exchange`);
  const after = setStatus(before, id, status, date); // throws before anything is written
  const hash = async (text, write) =>
    (await git(["hash-object", ...(write ? ["-w"] : []), "--stdin", `--path=${TASKS_FILE}`], "git hash-object", { input: text })).trim();
  // The commit is built on old's TASKS.md, so the file must hold just that.
  if ((await hash(before, false)) !== oldBlob) throw new Error(`${TASKS_FILE} differs from the last commit; nothing changed`);

  // The task commit, made without touching HEAD, the shared index or the files.
  const blob = await hash(after, true);
  const index = (await git(["rev-parse", "--path-format=absolute", "--git-path",
    `nightwire-tasks-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.index`], "git rev-parse")).trim();
  let tree;
  try {
    const env = { GIT_INDEX_FILE: index };
    await git(["read-tree", old], "git read-tree", { env });
    await git(["update-index", "--cacheinfo", `${mode},${blob},${full}`], "git update-index", { env });
    tree = (await git(["write-tree"], "git write-tree", { env })).trim();
  } finally {
    await Promise.resolve().then(() => io.remove(index)).catch(() => null);
  }
  const commit = (await git(["commit-tree", tree, "-p", old, "-m", `tasks: ${id} ${status}`], "git commit-tree")).trim();
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error("git commit-tree: printed no commit id");

  // Attach it, only if HEAD is still old.
  const attach = await Promise.resolve().then(() => io.git(["update-ref", "-m", `tasks: ${id} ${status}`, "HEAD", commit, old])).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
  if (attach?.code !== 0) throw new Error(`Could not attach the task commit (${gitError(attach ?? {}, "git update-ref")}); nothing changed`);

  let wroteFile = false, wroteIndex = false;
  try {
    await io.write(after, before);
    wroteFile = true;
    await git(["update-index", "--cacheinfo", `${mode},${blob},${full}`], "git update-index");
    wroteIndex = true;
    await git(["push", remote, `${commit}:${remoteRef}`], "git push");
    return commit;
  } catch (err) {
    // Undo only what this did. HEAD goes back to old only if it is still the
    // task commit; if not, a commit has landed on top of it: leave history,
    // the index and TASKS.md alone, and say so.
    const leftInPlace = (why) => new Error(`${err?.message ?? err}; the commit ${commit.slice(0, 7)} was left in place (${why})`, { cause: err });
    if ((await out(["update-ref", "-m", `tasks: undo ${id} ${status}`, "HEAD", old, commit])) == null) {
      const head = await out(["rev-parse", "--verify", "HEAD"]);
      throw leftInPlace(head === commit ? "could not move HEAD back to its parent" : "HEAD is no longer that commit");
    }
    // TASKS.md's index entry and file, each only if it still holds what this wrote.
    if (wroteIndex && (await out(["rev-parse", "--verify", "-q", `:${full}`])) === blob) {
      await out(["update-index", "--cacheinfo", `${mode},${oldBlob},${full}`]);
    }
    if (wroteFile) {
      const now = await Promise.resolve().then(() => io.read()).catch(() => null);
      if (now === after) await Promise.resolve().then(() => io.write(before, after)).catch(() => null);
    }
    throw err;
  }
}

// Whether a rebase is in progress in the checkout (rebase-merge, or
// rebase-apply, which git am also uses): true or false. Fails closed: if
// either check errors, or exists() answers anything but true or false, it
// throws rather than guess.
export async function rebasing(io) {
  const unsure = (why) => new Error(`Could not check for a rebase in progress (${why}); nothing changed`);
  for (const name of ["rebase-merge", "rebase-apply"]) {
    const res = await Promise.resolve()
      .then(() => io.git(["rev-parse", "--path-format=absolute", "--git-path", name]))
      .catch((e) => { throw unsure(String(e?.message ?? e)); });
    const path = String(res?.stdout ?? "").trim();
    if (res?.code !== 0 || !path) throw unsure(res ? gitError(res, "git rev-parse") : "git rev-parse gave no answer");
    const found = await Promise.resolve()
      .then(() => io.exists(path))
      .catch((e) => { throw unsure(String(e?.message ?? e)); });
    if (found === true) return true;
    if (found !== false) throw unsure(`no clear answer for ${name}`);
  }
  return false;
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
