// Tests for the Exchange panel's Tasks logic (mods/nightwire-exchange/tasks.js):
// reading TASKS.md, the one-row edit, and Done/Drop against real Git repos in
// a temporary folder, including the failure paths.
// Usage: node extras/test-tasks.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const T = await import(join(HERE, "../mods/nightwire-exchange/tasks.js"));
const TMP = mkdtempSync(join(tmpdir(), "nightwire-tasks-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));

let failures = 0;
const fail = (m) => { console.log(`FAIL: ${m}`); failures++; };
const pass = (m) => console.log(`ok:   ${m}`);
const check = (ok, m) => (ok ? pass(m) : fail(m));
async function throws(fn, pattern, m) {
  try { await fn(); fail(`${m} (did not throw)`); } catch (e) {
    check(pattern.test(String(e?.message ?? e)), `${m} (${String(e?.message ?? e)})`);
  }
}

// Sample rows only: no real tasks, names or machines.
const SAMPLE = [
  "# Tasks",
  "",
  "Intro text | with a pipe that is not a table.",
  "",
  "| status | id | owner | updated | title | links |",
  "|--------|----|-------|---------|-------|-------|",
  "| open | t-1 | agent-a | 2026-01-01 | First \\| with pipe | https://example.com/x, notes/a.md |",
  "| doing   | t-2 | agent-b | 2026-01-02 | Second |  |",
  "| waiting-you | t-3 | you | 2026-01-03 | Third | abc1234 |",
  "| parked | t-4 | agent-a | 2026-01-04 | Fourth | workspaces/x/out/y.md |",
  "| done | t-5 | agent-a | 2026-01-05 | Fifth | |",
  "| dropped | t-6 | agent-a | 2026-01-06 | Sixth | |",
  "",
  "Trailing text.",
  "",
].join("\n");

// --- parsing ---
const rows = T.parseTasks(SAMPLE);
check(rows.length === 6, "parses six rows and skips header, rule and prose");
check(rows[0].title === "First | with pipe", "unescapes \\| in a title");
check(rows[0].links.join(",") === "https://example.com/x,notes/a.md", "splits links on commas");
check(rows[1].status === "doing" && rows[1].links.length === 0, "trims cells; empty links are none");
check(rows[0].line === 6, "records each row's line");
const g = T.groups(rows, null);
check(g.waiting.length === 1 && g.doing.length === 1 && g.open.length === 1 && g.parked.length === 1, "groups by status");
check(![...g.waiting, ...g.doing, ...g.open, ...g.parked].some((r) => r.status === "done" || r.status === "dropped"), "hides done and dropped");
check(T.groups(rows, "waiting-someone").waiting.length === 0, "a named waiting status matches only itself");
check(T.target(rows[0]).kind === "url", "first link: URL");
check(T.target(rows[1]).kind === "row", "no link: TASKS.md at the row");
check(T.target(rows[2]).kind === "commit", "first link: commit");
check(T.target(rows[3]).kind === "path", "first link: path");
check(T.parseTasks("| a | b |\n|---|---|\n| x | y |\n").length === 0, "ignores tables with another header");

// --- the one-row edit ---
const edited = T.setStatus(SAMPLE, "t-2", "done", "2026-02-02");
const a = SAMPLE.split("\n"), b = edited.split("\n");
check(a.length === b.length && a.every((l, i) => i === 7 || l === b[i]), "other lines are byte-identical");
check(b[7] === "| done   | t-2 | agent-b | 2026-02-02 | Second |  |", `edits only status and updated (${b[7]})`);
const piped = T.setStatus(SAMPLE, "t-1", "dropped", "2026-02-02").split("\n")[6];
check(piped === "| dropped | t-1 | agent-a | 2026-02-02 | First \\| with pipe | https://example.com/x, notes/a.md |", "keeps an escaped pipe in the title");
const crlf = SAMPLE.replace(/\n/g, "\r\n");
check(T.setStatus(crlf, "t-2", "done", "2026-02-02").split("\r\n")[7].endsWith("|  |"), "keeps CRLF line endings");
await throws(() => T.setStatus(SAMPLE, "t-9", "done", "2026-02-02"), /No row t-9/, "refuses an unknown id");
await throws(() => T.setStatus(SAMPLE, "t-5", "dropped", "2026-02-02"), /already done/, "refuses a closed row");
await throws(() => T.setStatus(SAMPLE.replace("| done |", "| open | t-1 | x | 2026-01-01 | Dup | |\n| done |"), "t-1", "done", "2026-02-02"), /2 rows/, "refuses a duplicated id");
await throws(() => T.setStatus(SAMPLE, "t-1", "open", "2026-02-02"), /Not a closing status/, "only done or dropped");

// --- scan output ---
const scan = T.parseScan(JSON.stringify({ generated: "2026-01-01T00:00:00Z", findings: [{ kind: "stale-row", id: "t-1", owner: "agent-a", reason: "Not updated in 4 days.", path: null }] }));
check(scan.findings.length === 1 && T.investigateMessage(scan.findings[0]) === "t-1: Not updated in 4 days.", "parses scan findings and the investigate message");
check(T.investigateMessage({ kind: "lease-without-row", id: null, path: "x.lease.json", reason: "No row." }) === "x.lease.json: No row.", "a finding without a row names its path");
check(scan.skipped.length === 0, "no skipped list: none skipped");
check(T.parseScan('{"findings":[],"skipped":["owner-gone: hc ls failed"]}').skipped.join() === "owner-gone: hc ls failed", "reads skipped checks");
check(T.gitError({ stderr: "From x\n * branch main\nerror: could not apply abc\nhint: x", stdout: "CONFLICT (content): y" }, "p") === "error: could not apply abc", "shows the first error: line");
check(T.gitError({ stderr: "From x\n", stdout: "Auto-merging TASKS.md\nCONFLICT (content): Merge conflict in TASKS.md\n" }, "p") === "CONFLICT (content): Merge conflict in TASKS.md", "or a CONFLICT line");
check(T.gitError({ stderr: "first\nlast line\n\n", stdout: "" }, "p") === "last line", "else the last non-empty line");
await throws(() => T.parseScan('{"error":"no TASKS.md"}'), /no TASKS.md/, "a scan error is shown");
await throws(() => T.parseScan("not json"), /did not print JSON/, "scan output that is not JSON");

// --- Done/Drop against real repos: a bare remote and a checkout ---
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
function repo(name) {
  const dir = join(TMP, name);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", `${dir}.git`]);
  execFileSync("git", ["clone", "-q", `${dir}.git`, dir], { stdio: "ignore" });
  sh(dir, "config", "user.name", "Test"); sh(dir, "config", "user.email", "test@example.invalid");
  sh(dir, "config", "commit.gpgsign", "false");
  sh(dir, "checkout", "-q", "-b", "main");
  writeFileSync(join(dir, "TASKS.md"), SAMPLE);
  writeFileSync(join(dir, "other.md"), "keep\n");
  sh(dir, "add", "."); sh(dir, "commit", "-q", "-m", "init"); sh(dir, "push", "-q", "-u", "origin", "main");
  return dir;
}
const io = (dir) => ({
  git: async (args, { input, env } = {}) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", input, env: env ? { ...process.env, ...env } : process.env });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  },
  read: async () => readFileSync(join(dir, "TASKS.md"), "utf8"),
  write: async (text, expected) => {
    if (readFileSync(join(dir, "TASKS.md"), "utf8") !== expected) throw new Error("stale");
    writeFileSync(join(dir, "TASKS.md"), text);
  },
  exists: async (path) => existsSync(path),
  remove: async (path) => rmSync(path, { force: true }),
});
const leftovers = (dir) => readdirSync(join(dir, ".git")).filter((f) => f.startsWith("nightwire-tasks-"));
const rejectPushes = (dir) => {
  sh(`${dir}.git`, "config", "receive.denyCurrentBranch", "refuse");
  writeFileSync(join(`${dir}.git`, "hooks", "pre-receive"), "#!/bin/sh\necho rejected by test >&2\nexit 1\n", { mode: 0o755 });
};
const commitOther = (dir, text) => {
  writeFileSync(join(dir, "other.md"), text);
  sh(dir, "commit", "-q", "-m", "another agent's commit", "--", "other.md");
  return sh(dir, "rev-parse", "HEAD").trim();
};

{ // success: one commit, pushed, only that row changed
  const dir = repo("ok");
  writeFileSync(join(dir, "new.md"), "an agent's uncommitted work\n");
  const start = sh(dir, "rev-parse", "HEAD").trim();
  const commit = await T.closeTask(io(dir), "t-2", "done", "2026-02-02");
  const remote = sh(`${dir}.git`, "log", "-1", "--format=%H %s", "main").trim();
  check(remote === `${commit} tasks: t-2 done`, "commits 'tasks: <id> done' and pushes it");
  check(sh(dir, "rev-parse", "HEAD").trim() === commit && sh(dir, "rev-parse", "HEAD^").trim() === start, "HEAD is the task commit, on the old HEAD");
  check(sh(dir, "show", "--name-only", "--format=", "HEAD").trim() === "TASKS.md", "the commit holds TASKS.md only");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === T.setStatus(SAMPLE, "t-2", "done", "2026-02-02"), "the file holds the one-row edit");
  check(sh(dir, "status", "--porcelain").trim() === "?? new.md", "TASKS.md is clean in the index; other files are left alone");
  check(sh(dir, "rev-parse", "origin/main").trim() === commit, "the upstream's tracking branch is the task commit");
  check(sh(dir, "log", "-1", "--format=%an <%ae>|%cn <%ce>").trim() === "Test <test@example.invalid>|Test <test@example.invalid>", "the commit takes its identity from Git's config");
  check(leftovers(dir).length === 0, "the temporary index is removed");
}
{ // pulls with rebase first: a change on the remote is kept
  const dir = repo("rebase");
  const other = join(TMP, "rebase-other");
  execFileSync("git", ["clone", "-q", `${dir}.git`, other], { stdio: "ignore" });
  sh(other, "config", "user.name", "Test"); sh(other, "config", "user.email", "test@example.invalid");
  writeFileSync(join(other, "TASKS.md"), SAMPLE.replace("| parked | t-4 | agent-a | 2026-01-04 |", "| parked | t-4 | agent-a | 2026-01-09 |"));
  sh(other, "commit", "-q", "-am", "tasks: t-4 parked"); sh(other, "push", "-q");
  await T.closeTask(io(dir), "t-1", "dropped", "2026-02-02");
  const text = readFileSync(join(dir, "TASKS.md"), "utf8");
  check(text.includes("2026-01-09") && text.includes("| dropped | t-1 |"), "pulls with rebase before the edit");
}
{ // push fails: TASKS.md restored, commit undone, error thrown
  const dir = repo("pushfail");
  writeFileSync(join(dir, "new.md"), "an agent's uncommitted work\n");
  rejectPushes(dir);
  const head = sh(dir, "rev-parse", "HEAD").trim();
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /git push/, "a failed push is reported");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE, "after a failed push TASKS.md is unchanged");
  check(sh(dir, "rev-parse", "HEAD").trim() === head, "after a failed push the commit is undone");
  check(sh(dir, "status", "--porcelain", "--", "TASKS.md").trim() === "", "after a failed push TASKS.md is clean in Git");
  check(readFileSync(join(dir, "new.md"), "utf8") === "an agent's uncommitted work\n", "other files are left alone");
  check(leftovers(dir).length === 0, "after a failed push no temporary index is left");
}
{ // HEAD moves after it is read and before the task commit is attached: refused, nothing changed, nothing pushed
  const dir = repo("between");
  const start = sh(dir, "rev-parse", "HEAD").trim();
  const base = io(dir);
  let theirs = null;
  const ran = [];
  const racing = { ...base,
    git: async (args, opts) => { ran.push(args[0]); return base.git(args, opts); },
    read: async () => { if (!theirs) theirs = commitOther(dir, "committed by another agent\n"); return base.read(); },
  };
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /Could not attach the task commit.*nothing changed/, "when HEAD moves before the attach, it is refused");
  check(!ran.includes("push"), "nothing is pushed");
  check(sh(dir, "rev-parse", "HEAD").trim() === theirs && sh(dir, "rev-parse", "HEAD^").trim() === start, "the other agent's commit is HEAD, on the old HEAD; no task commit is on the branch");
  check(sh(dir, "show", "HEAD:other.md") === "committed by another agent\n" && sh(dir, "status", "--porcelain").trim() === "", "its file is committed, not just staged, and the checkout is clean");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE, "TASKS.md is as it was");
}
{ // Codex's case: another agent commits right after the task commit is attached, then the push fails
  const dir = repo("afterattach");
  rejectPushes(dir);
  const base = io(dir);
  let theirs = null;
  const racing = { ...base, git: async (args, opts) => {
    const res = await base.git(args, opts);
    if (!theirs && sh(dir, "log", "-1", "--format=%s").trim() === "tasks: t-2 done") theirs = commitOther(dir, "committed right after the task commit\n");
    return res;
  } };
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /git push.*left in place \(HEAD is no longer that commit\)/, "a commit right after the attach, then a failed push: the task commit is left in place and the error says so");
  check(theirs && sh(dir, "rev-parse", "HEAD").trim() === theirs && sh(dir, "log", "-1", "--format=%s", "HEAD^").trim() === "tasks: t-2 done", "the other agent's commit survives, on top of the task commit");
  check(sh(dir, "show", "HEAD:other.md") === "committed right after the task commit\n", "its file is committed");
  check(sh(dir, "status", "--porcelain").trim() === "", "nothing is left staged and TASKS.md is not dirty");
}
{ // another agent commits on top of the task commit, then the push fails: history and TASKS.md left alone, error says so
  const dir = repo("ontop");
  rejectPushes(dir);
  const base = io(dir);
  let theirs = null;
  const racing = { ...base, git: async (args, opts) => {
    if (args[0] === "push" && !theirs) theirs = commitOther(dir, "committed on top by another agent\n");
    return base.git(args, opts);
  } };
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /git push.*left in place \(HEAD is no longer that commit\)/, "when HEAD is no longer the task commit, the error says it was left in place");
  check(sh(dir, "rev-parse", "HEAD").trim() === theirs && sh(dir, "log", "-1", "--format=%s", "HEAD^").trim() === "tasks: t-2 done", "both commits stay in history");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === T.setStatus(SAMPLE, "t-2", "done", "2026-02-02") && sh(dir, "status", "--porcelain").trim() === "", "TASKS.md is not reverted under the newer commit; the checkout is clean");
}
{ // HEAD changes just before the rollback's swap: update-ref refuses, history and TASKS.md left alone
  const dir = repo("swap");
  rejectPushes(dir);
  const base = io(dir);
  let theirs = null, swaps = 0, swapped = null;
  const racing = { ...base, git: async (args, opts) => {
    const rollback = args[0] === "update-ref" && ++swaps === 2;
    if (rollback) theirs = commitOther(dir, "committed just before the swap\n");
    const res = await base.git(args, opts);
    if (rollback) swapped = res.code === 0;
    return res;
  } };
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /git push.*left in place \(HEAD is no longer that commit\)/, "when HEAD changes just before the swap, update-ref refuses and the error says so");
  check(theirs && swapped === false, "the compare-and-swap ran and refused");
  check(sh(dir, "rev-parse", "HEAD").trim() === theirs && sh(dir, "log", "-1", "--format=%s", "HEAD^").trim() === "tasks: t-2 done", "both commits stay in history");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === T.setStatus(SAMPLE, "t-2", "done", "2026-02-02") && sh(dir, "status", "--porcelain").trim() === "", "TASKS.md is left alone; the checkout is clean");
}
{ // uncommitted changes to TASKS.md: refused, nothing touched
  const dir = repo("dirty");
  const local = SAMPLE + "| open | t-7 | agent-c | 2026-01-07 | Local | |\n";
  writeFileSync(join(dir, "TASKS.md"), local);
  const head = sh(dir, "rev-parse", "HEAD").trim();
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /uncommitted changes/, "refuses when TASKS.md has uncommitted changes");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === local && sh(dir, "rev-parse", "HEAD").trim() === head, "the refused write changes nothing");
}
{ // another tracked file has unstaged edits: pull --rebase refuses, nothing written, that file untouched
  const dir = repo("otherdirty");
  writeFileSync(join(dir, "other.md"), "edited by an agent\n");
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /git pull --rebase/, "refuses when other tracked files have unstaged edits");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE && readFileSync(join(dir, "other.md"), "utf8") === "edited by an agent\n", "both files are left as they were");
}
{ // pull --rebase conflicts: rebase aborted, HEAD and TASKS.md as before the click
  const dir = repo("conflict");
  const other = join(TMP, "conflict-other");
  execFileSync("git", ["clone", "-q", `${dir}.git`, other], { stdio: "ignore" });
  sh(other, "config", "user.name", "Test"); sh(other, "config", "user.email", "test@example.invalid");
  writeFileSync(join(other, "TASKS.md"), SAMPLE.replace("| doing   | t-2 | agent-b | 2026-01-02 | Second |", "| parked | t-2 | agent-b | 2026-01-08 | Second |"));
  sh(other, "commit", "-q", "-am", "tasks: t-2 parked"); sh(other, "push", "-q");
  const local = SAMPLE.replace("| doing   | t-2 | agent-b | 2026-01-02 | Second |", "| doing   | t-2 | agent-b | 2026-01-07 | Second, renamed |");
  writeFileSync(join(dir, "TASKS.md"), local);
  sh(dir, "commit", "-q", "-am", "tasks: t-2 renamed (not pushed)");
  const head = sh(dir, "rev-parse", "HEAD").trim();
  await throws(() => T.closeTask(io(dir), "t-1", "done", "2026-02-02"), /git pull --rebase: (error:|fatal:|CONFLICT)/, "a conflicting pull shows its error line");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === local, "after a conflicting pull TASKS.md is byte-identical");
  check(sh(dir, "rev-parse", "HEAD").trim() === head && sh(dir, "symbolic-ref", "--short", "HEAD").trim() === "main", "after a conflicting pull HEAD is unchanged, on its branch");
  const gitDir = join(dir, ".git");
  check(!existsSync(join(gitDir, "rebase-merge")) && !existsSync(join(gitDir, "rebase-apply")), "no rebase is left in progress");
  check(sh(dir, "status", "--porcelain").trim() === "", "the checkout is clean, so the next click is not refused");
}
{ // pull fails (remote gone): nothing written
  const dir = repo("pullfail");
  rmSync(`${dir}.git`, { recursive: true, force: true });
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /git pull --rebase/, "a failed pull is reported");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE, "after a failed pull TASKS.md is unchanged");
}
{ // commit fails (a hook refuses): file and index restored
  // commit-tree runs no hooks, so the failure is injected.
  const dir = repo("commitfail");
  const base = io(dir);
  const head = sh(dir, "rev-parse", "HEAD").trim();
  const failing = { ...base, git: async (args, opts) => args[0] === "commit-tree" ? { code: 128, stdout: "", stderr: "fatal: test failure" } : base.git(args, opts) };
  await throws(() => T.closeTask(failing, "t-2", "done", "2026-02-02"), /git commit-tree/, "a failed commit is reported");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE && sh(dir, "status", "--porcelain").trim() === "" && sh(dir, "rev-parse", "HEAD").trim() === head, "after a failed commit TASKS.md, the index and HEAD are unchanged");
  check(leftovers(dir).length === 0, "after a failed commit no temporary index is left");
}
{ // another agent edits TASKS.md between the read and the write: the stale write is refused, their edit kept
  const dir = repo("stale");
  const theirs = SAMPLE.replace("| parked | t-4 | agent-a | 2026-01-04 |", "| parked | t-4 | agent-a | 2026-01-10 |");
  const base = io(dir);
  const racing = { ...base, write: async (text, expected) => { writeFileSync(join(dir, "TASKS.md"), theirs); return base.write(text, expected); } };
  const head = sh(dir, "rev-parse", "HEAD").trim();
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /stale/, "a stale write is reported");
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === theirs, "after a stale write TASKS.md holds the other agent's edit, byte for byte");
  check(sh(dir, "rev-parse", "HEAD").trim() === head, "after a stale write nothing is committed");
}
{ // a rebase already in progress, conflict partly resolved: refused, rebase state, HEAD and file untouched
  const dir = repo("midrebase");
  sh(dir, "checkout", "-q", "-b", "side");
  writeFileSync(join(dir, "other.md"), "side\n"); sh(dir, "commit", "-q", "-am", "side edit");
  sh(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "other.md"), "main\n"); sh(dir, "commit", "-q", "-am", "main edit");
  sh(dir, "checkout", "-q", "side");
  check(spawnSync("git", ["rebase", "main"], { cwd: dir }).status !== 0, "setup: the rebase stops on a conflict in other.md");
  const partial = "side\nmain\n<<<<<<< still resolving\n";
  writeFileSync(join(dir, "other.md"), partial);
  const gitDir = join(dir, ".git");
  const state = () => [
    existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply")),
    sh(dir, "rev-parse", "HEAD").trim(),
    readFileSync(join(dir, "other.md"), "utf8"),
    sh(dir, "status", "--porcelain"),
    readFileSync(join(dir, "TASKS.md"), "utf8"),
  ].join("\0");
  const before = state();
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /rebase is in progress/, "refuses while a rebase is in progress");
  check(state() === before, "the rebase, HEAD, the partly resolved file and TASKS.md are exactly as they were");
}
{ // a rebase-apply in progress (rebase --apply stopped on a conflict, as git am would): refused, untouched
  const dir = repo("midapply");
  sh(dir, "checkout", "-q", "-b", "side");
  writeFileSync(join(dir, "other.md"), "side\n"); sh(dir, "commit", "-q", "-am", "side edit");
  sh(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "other.md"), "main\n"); sh(dir, "commit", "-q", "-am", "main edit");
  sh(dir, "checkout", "-q", "side");
  const gitDir = join(dir, ".git");
  check(spawnSync("git", ["rebase", "--apply", "main"], { cwd: dir }).status !== 0 && existsSync(join(gitDir, "rebase-apply")), "setup: rebase --apply stops on a conflict, with rebase-apply");
  writeFileSync(join(dir, "other.md"), "side\nmain\n<<<<<<< still resolving\n");
  const state = () => [
    existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply")),
    sh(dir, "rev-parse", "HEAD").trim(),
    readFileSync(join(dir, "other.md"), "utf8"),
    sh(dir, "status", "--porcelain"),
    readFileSync(join(dir, "TASKS.md"), "utf8"),
  ].join("\0");
  const before = state();
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /rebase is in progress/, "refuses while a rebase-apply is in progress");
  check(state() === before, "the rebase-apply, HEAD, the partly resolved file and TASKS.md are exactly as they were");
}
for (const [name, broken] of [ // the rebase check itself fails: refused, nothing pulled or written
  ["rev-parse fails", (base, ran) => ({ ...base, git: async (args, opts) => { ran.push(args[0]); return args.includes("--git-path") ? { code: 128, stdout: "", stderr: "fatal: test failure" } : base.git(args, opts); } })],
  ["exists errors", (base, ran) => ({ ...base, git: async (args, opts) => { ran.push(args[0]); return base.git(args, opts); }, exists: async () => { throw new Error("timed out"); } })],
  ["exists unclear", (base, ran) => ({ ...base, git: async (args, opts) => { ran.push(args[0]); return base.git(args, opts); }, exists: async () => undefined })],
]) {
  const dir = repo(`checkfail-${name.replace(/ /g, "-")}`);
  const head = sh(dir, "rev-parse", "HEAD").trim();
  const ran = [];
  await throws(() => T.closeTask(broken(io(dir), ran), "t-2", "done", "2026-02-02"), /Could not check for a rebase/, `refuses when the rebase check fails (${name})`);
  check(!ran.includes("pull") && !ran.includes("rebase"), `no pull or rebase is run (${name})`);
  check(readFileSync(join(dir, "TASKS.md"), "utf8") === SAMPLE && sh(dir, "rev-parse", "HEAD").trim() === head && sh(dir, "status", "--porcelain").trim() === "", `nothing is touched (${name})`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
