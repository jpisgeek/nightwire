// Tests for the Exchange panel's claim reading (mods/nightwire-exchange/claims.js):
// the `terminal`, `host` and `status` lines in syn-ack.md frontmatter, read
// through the same `git grep` the panel runs, in a real Git repo in a
// temporary folder, and the handoff state that the status gives.
// Usage: node extras/test-claims.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const C = await import(pathToFileURL(join(HERE, "../mods/nightwire-exchange/claims.js")).href);
const TMP = mkdtempSync(join(tmpdir(), "nightwire-claims-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));

let failures = 0;
const fail = (m) => { console.log(`FAIL: ${m}`); failures++; };
const pass = (m) => console.log(`ok:   ${m}`);
const check = (ok, m) => (ok ? pass(m) : fail(m));
const same = (a, b, m) => check(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)})`);

// Sample handoffs only: no real agents, terminals or machines.
const dir = (to, handoff) => `workspaces/${to}/in/from-op/${handoff}`;
const FILES = {
  [`${dir("lead-a", "20260101-live")}/syn-ack.md`]: "---\nfrom: lead-a\nstatus: claimed\nterminal: t3z\nhost: my-studio\n---\nterminal: t9 in the body does not count\n",
  [`${dir("lead-b", "20260101-no-host")}/syn-ack.md`]: "---\nfrom: lead-b\nterminal: \"t4\"\n---\n",
  [`${dir("lead-c", "20260101-empty")}/syn-ack.md`]: "---\nfrom: lead-c\nterminal:\nhost: my-air\n---\n",
  [`${dir("lead-d", "20260101-older")}/syn-ack.md`]: "---\nfrom: lead-d\nstatus: claimed\n---\nClaimed before the terminal line.\n",
  [`${dir("lead-e", "20260101-no-frontmatter")}/syn-ack.md`]: "Claimed.\n---\nterminal: t5\n---\n",
  [`${dir("lead-f", "20260101-review")}/syn.md`]: "---\nterminal: t6\n---\n",
  [`${dir("lead-g", "20260101-unclosed")}/syn-ack.md`]: "---\nterminal: t10\nhost: my-studio\n",
  "workspaces/lead-h/in/other/syn-ack.md": "---\nterminal: t11\n---\n",
  [`${dir("lead-i", "20260101-deeper")}/sub/syn-ack.md`]: "---\nterminal: t12\n---\n",
  [`${dir("lead-j", "20260101-done")}/syn-ack.md`]: "---\nfrom: lead-j\nstatus: done\nts: 2026-01-02T10:00Z\nterminal: t13\nhost: my-studio\n---\nDone. Receipt: workspaces/op/in/from-lead-j/20260101-done/syn.md\n",
  [`${dir("lead-k", "20260101-declined")}/syn-ack.md`]: "---\nfrom: lead-k\nstatus: \"Declined\"\n---\nOut of scope.\n",
  [`${dir("lead-l", "20260101-body-status")}/syn-ack.md`]: "---\nfrom: lead-l\nstatus: claimed\nterminal: t14\n---\nstatus: done in the body does not count\n",
  [`${dir("lead-m", "20260101-no-status")}/syn-ack.md`]: "---\nfrom: lead-m\nterminal: t15\n---\n",
  [`${dir("lead-o", "20260101-body-only-status")}/syn-ack.md`]: "---\nfrom: lead-o\nterminal: t17\n---\nstatus: done in the body only does not count\n",
  [`${dir("lead-n", "20260101-unknown")}/syn-ack.md`]: "---\nstatus: paused\nterminal: t16\n---\n",
  "workspaces/lead-a/out/20260101-review/r1-verdict.md": "verdict: PASS\nterminal: t7\n",
};

execFileSync("git", ["init", "-q", TMP]);
for (const [path, text] of Object.entries(FILES)) {
  mkdirSync(join(TMP, dirname(path)), { recursive: true });
  writeFileSync(join(TMP, path), text);
}
// The panel's own call (main.js load): untracked files count too.
const grep = spawnSync("git", ["-C", TMP, "grep", "--untracked", "-I", "-n", "-E", C.CLAIM_LINES, "--", C.CLAIM_FILES], { encoding: "utf8" });
check(grep.status === 0, "git grep finds the syn-ack.md lines");
const claims = C.parseClaims(grep.stdout);

same(claims.get(`${dir("lead-a", "20260101-live")}/syn-ack.md`), { terminal: "t3z", host: "my-studio", status: "claimed" }, "reads terminal, host and status from the frontmatter only");
same(claims.get(`${dir("lead-b", "20260101-no-host")}/syn-ack.md`), { terminal: "t4", host: null, status: null }, "drops quotes; a missing host or status is null");
same(claims.get(`${dir("lead-c", "20260101-empty")}/syn-ack.md`), { terminal: "", host: "my-air", status: null }, "an empty terminal is an empty string");
same(claims.get(`${dir("lead-d", "20260101-older")}/syn-ack.md`), { terminal: null, host: null, status: "claimed" }, "an older claim with only a status has a status and no terminal");
same(claims.get(`${dir("lead-j", "20260101-done")}/syn-ack.md`), { terminal: "t13", host: "my-studio", status: "done" }, "reads status: done");
same(claims.get(`${dir("lead-k", "20260101-declined")}/syn-ack.md`), { terminal: null, host: null, status: "declined" }, "drops quotes from status and makes it lowercase");
same(claims.get(`${dir("lead-l", "20260101-body-status")}/syn-ack.md`)?.status, "claimed", "a status line in the body does not count");
check(!claims.has(`${dir("lead-e", "20260101-no-frontmatter")}/syn-ack.md`), "a file without frontmatter on line 1 has no entry");
check(!claims.has(`${dir("lead-g", "20260101-unclosed")}/syn-ack.md`), "frontmatter without a closing --- has no entry");
const read = new Set(grep.stdout.split("\n").filter(Boolean).map((l) => l.split(":")[0]));
same([...read].sort(), Object.keys(FILES).filter((p) => /^workspaces\/[^/]+\/in\/from-[^/]+\/[^/]+\/syn-ack\.md$/.test(p)).sort(),
  "grep reads only in/from-<from>/<handoff>/syn-ack.md (not syn.md, out/, other or deeper paths)");

same(C.leadLabel({ terminal: "t3z", host: "my-studio" }), "t3z on my-studio", "label with a host");
same(C.leadLabel({ terminal: "t4", host: null }), "t4", "label without a host");
same(C.leadLabel({ terminal: "", host: "my-air" }), "no terminal", "label for an empty terminal");
same(C.leadLabel({ terminal: null, host: "my-air" }), null, "no label without a terminal key");
same(C.leadLabel(undefined), null, "no label without a claim");

// A Windows checkout can have CRLF line ends.
same(C.parseClaims("w/in/x/syn-ack.md:1:---\r\nw/in/x/syn-ack.md:4:terminal: t8\r\nw/in/x/syn-ack.md:6:---\r\n").get("w/in/x/syn-ack.md"),
  { terminal: "t8", host: null, status: null }, "CRLF line ends");
same(C.parseClaims("w/in/x/syn-ack.md:1:---\r\nw/in/x/syn-ack.md:3:status: done\r\nw/in/x/syn-ack.md:6:---\r\n").get("w/in/x/syn-ack.md")?.status,
  "done", "CRLF line ends on a status line");

// The grep result: exit 1 is no claims; other failures throw.
const throws = (f) => { try { f(); return false; } catch { return true; } };
const EMPTY = join(TMP, "empty");
execFileSync("git", ["init", "-q", EMPTY]);
const none = spawnSync("git", ["-C", EMPTY, "grep", "--untracked", "-I", "-n", "-E", C.CLAIM_LINES, "--", C.CLAIM_FILES], { encoding: "utf8" });
same([none.status, C.claimsText({ code: none.status, stdout: none.stdout, stderr: none.stderr })], [1, ""], "the panel's git grep in an exchange with no syn-ack.md exits 1: no claims, no error");
check(!throws(() => C.claimsText({ code: 1, stdout: "", stderr: "warning: could not open directory 'workspaces/'" })), "exit 1 with a warning is still no claims");
const broken = spawnSync("git", ["-C", join(TMP, "missing"), "grep", "-n", "-E", C.CLAIM_LINES, "--", C.CLAIM_FILES], { encoding: "utf8" });
check(broken.status !== 0 && broken.status !== 1 && throws(() => C.claimsText({ code: broken.status, stdout: broken.stdout, stderr: broken.stderr })),
  `a Git error (exit ${broken.status}) throws`);
check(throws(() => C.claimsText({ code: -1, stdout: "", stderr: "" })), "a timeout or other failure throws");
same(C.claimsText({ code: 0, stdout: "a:1:---\n" }), "a:1:---\n", "exit 0 gives the output");

// Handoff state: ack.md, or a syn-ack.md with status done, closes it.
// Status declined is its own state until ack.md.
const stages = (...names) => new Set(names);
const claimOf = (lead, handoff) => claims.get(`${dir(lead, handoff)}/syn-ack.md`);
const S = ["syn.md", "syn-ack.md"];
same(C.handoffState(stages("syn.md"), undefined), "open", "only syn.md: open");
same(C.handoffState(stages(...S), claimOf("lead-a", "20260101-live")), "claimed", "status claimed: claimed");
same(C.handoffState(stages(...S), claimOf("lead-j", "20260101-done")), "closed", "status done: closed, without ack.md");
same(C.handoffState(stages(...S), claimOf("lead-k", "20260101-declined")), "declined", "status declined without ack.md: declined, not closed");
same(C.handoffState(stages(...S, "ack.md"), claimOf("lead-k", "20260101-declined")), "closed", "status declined with ack.md: closed");
same(C.handoffState(stages(...S), claimOf("lead-l", "20260101-body-status")), "claimed", "status done only in the body: claimed");
same(C.handoffState(stages(...S), claimOf("lead-m", "20260101-no-status")), "claimed", "no status line: claimed");
same(C.handoffState(stages(...S), claimOf("lead-o", "20260101-body-only-status")), "claimed", "status done only in the body, none in the frontmatter: claimed");
same(C.handoffState(stages(...S), claimOf("lead-n", "20260101-unknown")), "claimed", "an unknown status: claimed");
same(C.handoffState(stages(...S), claimOf("lead-e", "20260101-no-frontmatter")), "claimed", "syn-ack.md without frontmatter: claimed");
same(C.handoffState(stages(...S), undefined), "claimed", "syn-ack.md with no claim lines read: claimed");
same(C.handoffState(stages(...S, "ack.md"), claimOf("lead-a", "20260101-live")), "closed", "ack.md: closed, whatever the status");
same(C.handoffState(stages("syn.md", "ack.md"), undefined), "closed", "ack.md without syn-ack.md: closed");
same(C.handoffState(stages("syn.md"), { status: "done" }), "open", "a status without syn-ack.md in the folder does not count");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
