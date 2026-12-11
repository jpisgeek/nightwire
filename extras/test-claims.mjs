// Tests for the Exchange panel's claim reading (mods/nightwire-exchange/claims.js):
// the `terminal` and `host` lines in syn-ack.md frontmatter, read through the
// same `git grep` the panel runs, in a real Git repo in a temporary folder.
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

same(claims.get(`${dir("lead-a", "20260101-live")}/syn-ack.md`), { terminal: "t3z", host: "my-studio" }, "reads terminal and host from the frontmatter only");
same(claims.get(`${dir("lead-b", "20260101-no-host")}/syn-ack.md`), { terminal: "t4", host: null }, "drops quotes; a missing host is null");
same(claims.get(`${dir("lead-c", "20260101-empty")}/syn-ack.md`), { terminal: "", host: "my-air" }, "an empty terminal is an empty string");
check(!claims.has(`${dir("lead-d", "20260101-older")}/syn-ack.md`), "an older claim without the lines has no entry");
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
  { terminal: "t8", host: null }, "CRLF line ends");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
