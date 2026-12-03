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

// Done or Drop, end to end. `io` does the work: git(args) resolves to
// { code, stdout, stderr } in the exchange checkout; read() resolves to
// TASKS.md's text; write(text, expected) replaces it; exists(path) resolves
// to whether that path exists, and rejects if it cannot tell.
// 1. refuse if TASKS.md has uncommitted changes, or if a rebase is already
//    in progress or the check for one fails (any rebase is left alone);
// 2. git pull --rebase; if it fails, abort the rebase that pull started;
// 3. change that one row; commit only TASKS.md as "tasks: <id> <status>";
// 4. git push to the branch's existing upstream.
// On any failure the commit is undone (HEAD moved back to its own parent in
// one compare-and-swap, only if HEAD is still that commit, so commits made by
// others in between stay) and TASKS.md put back, if it still holds what this
// wrote (a write refused as stale leaves the other agent's edit alone), and
// the error is thrown. If HEAD is no longer that commit, history and TASKS.md
// are left alone and the error says so. Resolves to the new commit's id.
export async function closeTask(io, id, status, date = today()) {
  const git = async (args, what) => {
    const res = await io.git(args).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
    if (res.code !== 0) throw new Error(`${what}: ${gitError(res, what)}`);
    return String(res.stdout ?? "");
  };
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

  const before = await io.read();
  if (before == null) throw new Error(`No ${TASKS_FILE} in the exchange`);
  const after = setStatus(before, id, status, date); // throws before anything is written
  let commit = null;
  let wrote = false;
  try {
    await io.write(after, before);
    wrote = true;
    await git(["add", "--", TASKS_FILE], "git add");
    await git(["commit", "-m", `tasks: ${id} ${status}`, "--", TASKS_FILE], "git commit");
    commit = (await git(["rev-parse", "HEAD"], "git rev-parse")).trim();
    await git(["push"], "git push");
    return commit;
  } catch (err) {
    // Undo only what this did: its own commit, and TASKS.md.
    // If the write itself was refused (another agent changed TASKS.md since the
    // read), this wrote nothing, and the file holds that agent's edit: leave it.
    if (!wrote) throw err;
    if (commit) {
      // Move HEAD back to the commit's own parent, not to HEAD as it was
      // before: another agent may have committed in between, and that commit
      // stays. update-ref with the old value is a compare-and-swap: it moves
      // HEAD (its branch) only if HEAD is still our commit, and leaves the index
      // and files alone, as reset --soft would. If it refuses, or the parent
      // can't be found, leave the history and TASKS.md alone and say so.
      const out = async (args) => {
        const res = await io.git(args).catch(() => null);
        return res?.code === 0 ? String(res.stdout ?? "").trim() : null;
      };
      const short = commit.slice(0, 7);
      const leftInPlace = (why) => new Error(`${err?.message ?? err}; the commit ${short} was left in place (${why})`, { cause: err });
      const parent = await out(["rev-parse", "--verify", `${commit}^`]);
      if (!parent) throw leftInPlace("could not find its parent");
      if ((await out(["update-ref", "-m", `tasks: undo ${id} ${status}`, "HEAD", parent, commit])) == null) {
        const head = await out(["rev-parse", "--verify", "HEAD"]);
        throw leftInPlace(head === commit ? "could not move HEAD back to its parent" : "HEAD is no longer that commit");
      }
    }
    await io.git(["reset", "-q", "--", TASKS_FILE]).catch(() => null);
    // Put the file back only if it still holds what this wrote.
    const now = await Promise.resolve(io.read()).catch(() => null);
    if (now === after) await Promise.resolve(io.write(before, after)).catch(() => null);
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
