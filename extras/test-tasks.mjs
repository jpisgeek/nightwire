// Tests for the Exchange panel's Tasks logic (mods/nightwire-exchange/tasks.js):
// reading TASKS.md, the one-row edit, and Done/Drop against real Git repos in
// a temporary folder, including the failure paths.
// Usage: node extras/test-tasks.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const T = await import(pathToFileURL(join(HERE, "../mods/nightwire-exchange/tasks.js")).href);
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
// closeTask writes to the remote only; every test also checks that the
// checkout's HEAD, branch, index, files and any rebase are byte-identical.
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
// sh for checks: a failing command reads as "", so the check fails rather than crashing the run.
const shq = (cwd, ...args) => { try { return sh(cwd, ...args); } catch { return ""; } };
function clone(dir, name) {
  const other = join(TMP, name);
  execFileSync("git", ["clone", "-q", `${dir}.git`, other], { stdio: "ignore" });
  sh(other, "config", "user.name", "Other"); sh(other, "config", "user.email", "other@example.invalid");
  sh(other, "config", "commit.gpgsign", "false");
  return other;
}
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
// read, write and exists are the interface older versions of closeTask used,
// so these tests also run against them; the current one needs git and remove.
const io = (dir) => ({
  git: async (args, { input, env } = {}) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", input, env: env ? { ...process.env, ...env } : process.env });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  },
  remove: async (path) => rmSync(path, { force: true }),
  read: async () => readFileSync(join(dir, "TASKS.md"), "utf8"),
  write: async (text, expected) => {
    if (readFileSync(join(dir, "TASKS.md"), "utf8") !== expected) throw new Error("stale");
    writeFileSync(join(dir, "TASKS.md"), text);
  },
  exists: async (path) => existsSync(path),
});
// closeTask where it should succeed: a throw is a failed check, not a crash.
const closes = (io, ...args) => T.closeTask(io, ...args).catch((e) => { fail(`closes without an error (${String(e?.message ?? e)})`); return null; });
const tip = (dir) => sh(`${dir}.git`, "rev-parse", "main").trim();
const leftovers = (dir) => readdirSync(join(dir, ".git")).filter((f) => f.startsWith("nightwire-tasks-"));
const rejectPushes = (dir) => {
  sh(`${dir}.git`, "config", "receive.denyCurrentBranch", "refuse");
  writeFileSync(join(`${dir}.git`, "hooks", "pre-receive"), "#!/bin/sh\necho rejected by test >&2\nexit 1\n", { mode: 0o755 });
};
// The checkout as closeTask must leave it. No git status here: it can
// refresh the index.
function local(dir) {
  const read = (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p)).toString("base64") : "-");
  const gitDir = join(dir, ".git");
  const rebase = ["rebase-merge", "rebase-apply"].map((d) => existsSync(join(gitDir, d)) ? `${d}:${readdirSync(join(gitDir, d)).sort().join(",")}` : "").join("|");
  const sym = spawnSync("git", ["symbolic-ref", "-q", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim() || "detached";
  return [sh(dir, "rev-parse", "HEAD").trim(), sym, sh(dir, "rev-parse", "refs/heads/main").trim(),
    readFileSync(join(gitDir, "index")).toString("base64"), read("TASKS.md"), read("other.md"), read("new.md"), rebase,
    existsSync(join(gitDir, "FETCH_HEAD")) ? readFileSync(join(gitDir, "FETCH_HEAD")).toString("base64") : "no FETCH_HEAD"].join("\n");
}

{ // success: one commit on the remote, only that row; the checkout untouched, even with local edits
  const dir = repo("ok");
  writeFileSync(join(dir, "TASKS.md"), SAMPLE + "| open | t-7 | agent-c | 2026-01-07 | Local, uncommitted | |\n");
  writeFileSync(join(dir, "other.md"), "edited by an agent\n");
  writeFileSync(join(dir, "new.md"), "an agent's uncommitted work\n");
  const start = tip(dir), before = local(dir);
  const commit = await closes(io(dir), "t-2", "done", "2026-02-02");
  check(local(dir) === before, "the checkout's HEAD, branch, index and files are byte-identical");
  check(tip(dir) === commit && shq(`${dir}.git`, "rev-parse", "main^").trim() === start, "the remote has the commit, on its old tip");
  check(shq(`${dir}.git`, "log", "-1", "--format=%s", "main").trim() === "tasks: t-2 done", "commits 'tasks: <id> done'");
  check(shq(`${dir}.git`, "diff", "--name-only", "main^", "main").trim() === "TASKS.md", "the commit changes TASKS.md only");
  check(shq(`${dir}.git`, "show", "main:TASKS.md") === T.setStatus(SAMPLE, "t-2", "done", "2026-02-02"), "only that row changes, from the remote's TASKS.md, not the local edit");
  check(shq(`${dir}.git`, "log", "-1", "--format=%an <%ae>|%cn <%ce>", "main").trim() === "Test <test@example.invalid>|Test <test@example.invalid>", "the commit takes its identity from Git's config");
  check(leftovers(dir).length === 0, "the temporary index is removed");
}
{ // builds on the remote's tip: a change pushed elsewhere is kept, and the checkout still is not pulled
  const dir = repo("remotetip");
  const other = clone(dir, "remotetip-other");
  writeFileSync(join(other, "TASKS.md"), SAMPLE.replace("| parked | t-4 | agent-a | 2026-01-04 |", "| parked | t-4 | agent-a | 2026-01-09 |"));
  sh(other, "commit", "-q", "-am", "tasks: t-4 parked"); sh(other, "push", "-q");
  const before = local(dir);
  await closes(io(dir), "t-1", "dropped", "2026-02-02");
  const text = shq(`${dir}.git`, "show", "main:TASKS.md");
  check(text.includes("2026-01-09") && text.includes("| dropped | t-1 |"), "the commit is made on the fetched remote tip");
  check(local(dir) === before, "the checkout is not pulled or changed");
}
{ // someone pushes between the fetch and the push: refused, remote and checkout unchanged
  const dir = repo("raced");
  const other = clone(dir, "raced-other");
  const base = io(dir);
  let theirs = null;
  const racing = { ...base, git: async (args, opts) => {
    if (args[0] === "push" && !theirs) {
      writeFileSync(join(other, "other.md"), "pushed by another agent\n");
      sh(other, "commit", "-q", "-am", "another agent's push"); sh(other, "push", "-q");
      theirs = sh(other, "rev-parse", "HEAD").trim();
    }
    return base.git(args, opts);
  } };
  const before = local(dir);
  await throws(() => T.closeTask(racing, "t-2", "done", "2026-02-02"), /TASKS\.md changed on the remote; refresh and try again/, "a push since the fetch is refused");
  check(theirs && tip(dir) === theirs, "the remote holds only the other push");
  check(local(dir) === before, "the checkout is unchanged");
}
{ // Codex's case: an ordinary git add and commit in the checkout at any point during the action
  const run = async (name, at) => {
    const dir = repo(name);
    const start = sh(dir, "rev-parse", "HEAD").trim(), remoteStart = tip(dir);
    const base = io(dir);
    let n = 0, theirs = null;
    const racing = { ...base, git: async (args, opts) => {
      if (n++ === at) {
        writeFileSync(join(dir, "other.md"), "committed by another agent\n");
        sh(dir, "add", "other.md"); sh(dir, "commit", "-q", "-m", "another agent's commit");
        theirs = sh(dir, "rev-parse", "HEAD").trim();
      }
      return base.git(args, opts);
    } };
    const commit = await T.closeTask(racing, "t-2", "done", "2026-02-02").catch((e) => String(e?.message ?? e));
    return { dir, start, remoteStart, theirs, commit, calls: n };
  };
  const { calls } = await run("codex-count", -1);
  const bad = [];
  for (let at = 0; at < calls; at++) {
    const r = await run(`codex-${at}`, at);
    const ok = /^[0-9a-f]{40}$/.test(r.commit) && tip(r.dir) === r.commit
      && shq(`${r.dir}.git`, "rev-parse", "main^").trim() === r.remoteStart
      && shq(`${r.dir}.git`, "diff", "--name-only", "main^", "main").trim() === "TASKS.md"
      && shq(r.dir, "rev-parse", "HEAD").trim() === r.theirs && shq(r.dir, "rev-parse", "HEAD^").trim() === r.start
      && shq(r.dir, "diff", "--name-only", "HEAD^", "HEAD").trim() === "other.md"
      && readFileSync(join(r.dir, "TASKS.md"), "utf8") === SAMPLE
      && shq(r.dir, "status", "--porcelain").trim() === "";
    if (!ok) bad.push(`${at}: ${String(r.commit).slice(0, 80)}`);
  }
  check(calls > 5 && bad.length === 0, `a local commit at each of ${calls} points leaves the pushed commit as just the row change and the agent's commit untouched${bad.length ? ` (failed at ${bad.join("; ")})` : ""}`);
}
for (const [name, args] of [["rebase-merge", ["rebase", "main"]], ["rebase-apply", ["rebase", "--apply", "main"]]]) {
  // A rebase in progress in the checkout: HEAD is not on a branch, so Done refuses; the rebase is left exactly as it was
  const dir = repo(`mid-${name}`);
  sh(dir, "checkout", "-q", "-b", "side");
  writeFileSync(join(dir, "other.md"), "side\n"); sh(dir, "commit", "-q", "-am", "side edit");
  sh(dir, "checkout", "-q", "main");
  writeFileSync(join(dir, "other.md"), "main\n"); sh(dir, "commit", "-q", "-am", "main edit");
  sh(dir, "checkout", "-q", "side");
  check(spawnSync("git", args, { cwd: dir }).status !== 0 && existsSync(join(dir, ".git", name)), `setup: the rebase stops on a conflict in other.md, with ${name}`);
  writeFileSync(join(dir, "other.md"), "side\nmain\n<<<<<<< still resolving\n");
  const before = local(dir), remote = tip(dir);
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /not on a branch.*rebase/, `refuses while a rebase is in progress (${name})`);
  check(local(dir) === before && tip(dir) === remote, `the rebase, HEAD, the partly resolved file and the remote are exactly as they were (${name})`);
}
{ // the row is not on the remote (only in a local, unpushed commit): refused, nothing pushed
  const dir = repo("norow");
  writeFileSync(join(dir, "TASKS.md"), SAMPLE.replace("| done | t-5 |", "| open | t-8 | agent-c | 2026-01-08 | Local only | |\n| done | t-5 |"));
  sh(dir, "commit", "-q", "-am", "tasks: t-8 (not pushed)");
  const before = local(dir), remote = tip(dir);
  await throws(() => T.closeTask(io(dir), "t-8", "done", "2026-02-02"), /No row t-8 .*on the remote/, "refuses a row that is not on the remote");
  check(tip(dir) === remote && local(dir) === before, "nothing is pushed and the checkout is unchanged");
}
{ // the push is refused by the remote: error shown, remote and checkout unchanged
  const dir = repo("pushfail");
  rejectPushes(dir);
  const before = local(dir), remote = tip(dir);
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /git push/, "a failed push is reported");
  check(tip(dir) === remote && local(dir) === before, "after a failed push the remote and the checkout are unchanged");
  check(leftovers(dir).length === 0, "after a failed push no temporary index is left");
}
{ // the fetch fails (remote gone): nothing changed
  const dir = repo("fetchfail");
  rmSync(`${dir}.git`, { recursive: true, force: true });
  const before = local(dir);
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /git fetch/, "a failed fetch is reported");
  check(local(dir) === before, "after a failed fetch the checkout is unchanged");
}
{ // commit-tree fails (injected; it runs no hooks): nothing pushed or changed
  const dir = repo("commitfail");
  const base = io(dir);
  const failing = { ...base, git: async (args, opts) => args[0] === "commit-tree" ? { code: 128, stdout: "", stderr: "fatal: test failure" } : base.git(args, opts) };
  const before = local(dir), remote = tip(dir);
  await throws(() => T.closeTask(failing, "t-2", "done", "2026-02-02"), /git commit-tree/, "a failed commit is reported");
  check(tip(dir) === remote && local(dir) === before && leftovers(dir).length === 0, "after a failed commit nothing is pushed, changed or left behind");
}
{ // a branch with no upstream: refused
  const dir = repo("noupstream");
  sh(dir, "checkout", "-q", "-b", "solo");
  const before = local(dir);
  await throws(() => T.closeTask(io(dir), "t-2", "done", "2026-02-02"), /no remote upstream/, "refuses a branch with no upstream");
  check(local(dir) === before, "and changes nothing");
}

{ // FETCH_HEAD, which another agent's pull reads, is left alone (and is part of local() above)
  const dir = repo("fetchhead");
  writeFileSync(join(dir, ".git", "FETCH_HEAD"), "0000000000000000000000000000000000000000\t\tbranch 'x' of elsewhere\n");
  const before = local(dir);
  await closes(io(dir), "t-2", "done", "2026-02-02");
  check(local(dir) === before, "an existing FETCH_HEAD is byte-identical afterwards");
  const fresh = repo("fetchhead-none");
  await closes(io(fresh), "t-2", "done", "2026-02-02");
  check(!existsSync(join(fresh, ".git", "FETCH_HEAD")), "and none is created");
}
{ // a push that lands and then fails to report (a timeout): reported as pushed
  const dir = repo("landed");
  const base = io(dir);
  const timing = { ...base, git: async (args, opts) => {
    const r = await base.git(args, opts);
    return args[0] === "push" ? { code: 1, stdout: "", stderr: "exec: timed out after 60000 ms" } : r;
  } };
  const before = local(dir);
  const commit = await closes(timing, "t-2", "done", "2026-02-02");
  check(commit && tip(dir) === commit && local(dir) === before, "a push that landed before a timeout is reported as pushed");
}
{ // a push that fails without landing, then ls-remote works: failed, nothing changed
  const dir = repo("notlanded");
  const base = io(dir);
  const timing = { ...base, git: async (args, opts) => args[0] === "push" ? { code: 1, stdout: "", stderr: "exec: timed out after 60000 ms" } : base.git(args, opts) };
  const remote = tip(dir);
  // ... and when someone else pushed since, it can't say, so it says to refresh
  const other = clone(dir, "notlanded-other");
  const moving = { ...base, git: async (args, opts) => {
    if (args[0] === "ls-remote") { writeFileSync(join(other, "other.md"), "moved\n"); sh(other, "commit", "-q", "-am", "moved"); sh(other, "push", "-q"); }
    return timing.git(args, opts);
  } };
  await throws(() => T.closeTask(moving, "t-2", "done", "2026-02-02"), /the remote has moved on since, so refresh to see whether it landed/, "a remote that moved since says to refresh, not that nothing changed");
  const moved = tip(dir);
  await throws(() => T.closeTask(timing, "t-2", "done", "2026-02-02"), /git push: exec: timed out.*the remote does not have it, so nothing changed/, "a push that did not land is reported as failed");
  check(remote !== moved && tip(dir) === moved, "and the remote is unchanged");
  // ... and when ls-remote fails too, it says it could not tell
  const blind = { ...base, git: async (args, opts) => ["push", "ls-remote"].includes(args[0]) ? { code: 1, stdout: "", stderr: "fatal: unreachable" } : base.git(args, opts) };
  await throws(() => T.closeTask(blind, "t-2", "done", "2026-02-02"), /could not check whether it reached the remote/, "a push it cannot confirm says so");
}
{ // a symbolic-ref failure other than a detached HEAD is shown as itself
  const dir = repo("symref");
  const base = io(dir);
  const broken = { ...base, git: async (args, opts) => args[0] === "symbolic-ref" ? { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" } : base.git(args, opts) };
  const before = local(dir), remote = tip(dir);
  const msg = await T.closeTask(broken, "t-2", "done", "2026-02-02").then(() => "", (e) => String(e?.message ?? e));
  check(/git symbolic-ref: fatal: not a git repository/.test(msg) && !/not on a branch/.test(msg), `a failed branch check shows Git's error (${msg})`);
  check(local(dir) === before && tip(dir) === remote, "and changes nothing");
}

// --- opening a URL ---
const op = (p, u) => JSON.stringify(T.opener(p, u));
check(op("windows", "https://example.com/a") === JSON.stringify({ command: "explorer.exe", args: ["https://example.com/a"] }), "Windows opens a URL with explorer.exe");
check(op("macos", "http://example.com/") === JSON.stringify({ command: "open", args: ["http://example.com/"] }), "macOS with open");
check(op("linux", "https://example.com/") === JSON.stringify({ command: "xdg-open", args: ["https://example.com/"] }), "Linux with xdg-open");
check(["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "ms-settings:", "\\\\server\\share", "C:\\x.exe", "notes/a.md", ""].every((u) => T.opener("windows", u) === null), "only http and https links open");
check(T.opener("windows", "https://x.example/a,b/,../evil.exe;x").args[0] === "https://x.example/a%2Cb/%2C../evil.exe%3Bx", "for explorer.exe, commas and semicolons are percent-encoded");
check(T.opener("macos", "https://x.example/a,b").args[0] === "https://x.example/a,b", "elsewhere they stay");
check(T.opener("windows", 'https://example.com/a b"&c|d^e') !== null && !/[ "]/.test(T.opener("windows", 'https://example.com/a b"&c|d^e').args[0]), "the URL is normalized: no spaces or quotes");

// --- Git's shell: environment and stdin as arguments, never as script ---
const gitShell = (() => { const r = spawnSync("git", ["var", "GIT_SHELL_PATH"], { encoding: "utf8" }); return (r.status === 0 && r.stdout.trim()) || "sh"; })();
const viaShell = (argv, opts) => spawnSync(gitShell, T.shellArgs(argv, opts), { encoding: "utf8", maxBuffer: 64 << 20 });
// Windows caps a whole command line at 32,767 characters, so there, as in the
// panel on this computer, a large text goes through a file instead.
const WIN = process.platform === "win32";
let fileN = 0;
const feed = (opts) => {
  if (!WIN || opts?.input == null || opts.input.length <= 30000) return opts;
  const f = join(TMP, `input-${fileN++}`);
  writeFileSync(f, opts.input);
  const { input, ...rest } = opts;
  return { ...rest, inputFile: f };
};
const nasty = "line 1\n$HOME `id` $(id) \"q\" 'q' \\ %s %d -n -e\r\n\u00e9\u4e2d\ud83d\ude00\n";
const echoIn = ["git", "hash-object", "--stdin", "--no-filters"];
const blobOf = (text) => spawnSync("git", ["hash-object", "--stdin", "--no-filters"], { input: text, encoding: "utf8" }).stdout.trim();
check(viaShell(echoIn, { input: nasty }).stdout.trim() === blobOf(nasty), `stdin text reaches the command byte for byte (${gitShell})`);
check(viaShell(echoIn, { input: "" }).stdout.trim() === blobOf(""), "empty stdin text is empty, not missing");
const big = Array.from({ length: 6000 }, (_, i) => `| open | big-${i} | agent | 2026-01-01 | a row with \u00e9 and \ud83d\ude00 | |`).join("\n") + "\n";
check(Buffer.byteLength(big) > 300 * 1024 && T.chunks(big).length > 1 && T.chunks(big).every((c) => Buffer.byteLength(c) <= 64 * 1024), "a large text splits into arguments of at most 64 KiB");
check(T.chunks(big).join("") === big && T.chunks("a\ud83d\ude00".repeat(T.CHUNK)).every((c) => !/[\ud800-\udbff]$/.test(c)), "chunks rejoin exactly and never split a character");
const bigRes = viaShell(echoIn, feed({ input: big }));
check(bigRes.status === 0 && bigRes.stdout.trim() === blobOf(big), `stdin text over 300 KiB arrives whole${WIN ? " (from a file on Windows)" : ""}${bigRes.status ? ` (${bigRes.stderr.trim()})` : ""}`);
const envRes = viaShell(["git", "var", "GIT_AUTHOR_IDENT"], { env: { GIT_AUTHOR_NAME: "A $(id) `b`", GIT_AUTHOR_EMAIL: "a@example.invalid" } });
check(envRes.stdout.startsWith("A $(id) `b` <a@example.invalid>"), "environment values are passed as they are");
check(viaShell(["git", "rev-parse", "--verify", "no-such-ref"], {}).status !== 0, "the command's exit status comes back");
check(T.shellArgs(["a*", "b"], { env: { X: "1" }, input: "x?" }).slice(3).every((a) => a.startsWith(" ")), "every argument after the script holds a space, so Windows quotes it");
const argEcho = viaShell(["printf", "[%s]", " lead", "it's", "a[1]*?", "", "-n", "  two"], { env: { V: " v" } });
check(argEcho.stdout === "[ lead][it's][a[1]*?][][-n][  two]", `arguments arrive exactly, leading spaces included (${argEcho.stdout})`);
const inFile = join(TMP, "input-file");
writeFileSync(inFile, nasty);
const fileRes = viaShell(echoIn, { inputFile: inFile });
check(fileRes.stdout.trim() === blobOf(nasty) && !existsSync(inFile), "stdin from a file, which is then removed");
writeFileSync(inFile, "x");
check(viaShell(["git", "rev-parse", "--verify", "no-such-ref"], { inputFile: inFile }).status !== 0 && !existsSync(inFile), "the file is removed when the command fails too");
await throws(() => T.shellArgs(["true"], { env: { "A;B": "x" } }), /Not an environment variable name/, "refuses a bad variable name");
{ // Done end to end through Git's shell, as the panel runs it, with a TASKS.md over 128 KiB
  const dir = repo("viashell");
  const large = SAMPLE.replace("| Sixth | |\n", `| Sixth | |\n${big}`);
  writeFileSync(join(dir, "TASKS.md"), large); sh(dir, "commit", "-q", "-am", "large"); sh(dir, "push", "-q");
  const shellIo = { git: async (args, opts = {}) => {
    const r = spawnSync(gitShell, T.shellArgs(["git", ...args], feed(opts)), { cwd: dir, encoding: "utf8", maxBuffer: 64 << 20 });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr || String(r.error ?? "") };
  }, remove: async (path) => { spawnSync(gitShell, T.shellArgs(["rm", "-f", "--", path]), { cwd: dir }); } };
  const before = local(dir);
  const commit = await closes(shellIo, "big-4321", "done", "2026-02-02");
  check(commit && tip(dir) === commit && shq(`${dir}.git`, "show", "main:TASKS.md") === T.setStatus(large, "big-4321", "done", "2026-02-02"), `Done through Git's shell with a ${Math.round(Buffer.byteLength(large) / 1024)} KiB TASKS.md`);
  check(local(dir) === before && leftovers(dir).length === 0, "the checkout is untouched and the temporary index removed");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
