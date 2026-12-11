// The lead of a claimed handoff, without the UI. A lead claims a brief by
// writing syn-ack.md beside it, with `terminal: <hc address>` and
// `host: <hostname>` in its frontmatter, so others can check it with
// `hc get` and reach it with `hc send`. Its `status` says whether the
// handoff is still claimed: a lead closes its side with `status: done`, or
// refuses with `status: declined`, and the operator then writes ack.md.
// Nothing here imports from Herdr, so extras/test-claims.mjs runs it under
// Node.

export const CLAIM_LINES = "^(---|terminal:|host:|status:)";
// Only workspaces/<to>/in/from-<from>/<handoff>/syn-ack.md: with glob magic,
// `*` stops at `/`.
export const CLAIM_FILES = ":(glob)workspaces/*/in/from-*/*/syn-ack.md";

// `git grep -n -E CLAIM_LINES` output -> Map(path -> { terminal, host, status }).
// Only frontmatter counts: lines between a `---` on line 1 and the next
// `---`. Without that closing `---` there is no frontmatter, so no entry.
// A key that is there but empty gives "", a missing key null. The status is
// lowercase.
export function parseClaims(grepText) {
  const files = new Map();
  for (const line of String(grepText).split(/\r?\n/)) {
    const m = /^(.+?):(\d+):(.*)$/.exec(line);
    if (!m) continue;
    const [, path, n, text] = m;
    const f = files.get(path) ?? { fences: 0, terminal: null, host: null, status: null };
    files.set(path, f);
    if (/^---\s*$/.test(text)) {
      // A file without a `---` on line 1 has no frontmatter.
      f.fences = f.fences === 0 && n !== "1" ? 2 : f.fences + 1;
      continue;
    }
    if (f.fences !== 1) continue;
    const kv = /^(terminal|host|status):\s*(.*?)\s*$/.exec(text);
    if (kv && f[kv[1]] === null) f[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  const claims = new Map();
  for (const [path, f] of files) {
    if (f.fences < 2 || (f.terminal === null && f.host === null && f.status === null)) continue;
    claims.set(path, { terminal: f.terminal, host: f.host, status: f.status === null ? null : f.status.toLowerCase() });
  }
  return claims;
}

// The claims `git grep` result as text. Exit 1 means no syn-ack.md has
// these lines (Git may still print a warning): no claims, not an error.
// Any other exit (Git errors are 128) or a timeout throws, so the panel
// shows the error and does not show a done handoff as claimed.
export function claimsText(res) {
  if (res?.code === 0) return String(res.stdout ?? "");
  if (res?.code === 1) return "";
  throw new Error(String(res?.stderr || "git grep for syn-ack.md failed").trim().split("\n")[0]);
}

// A handoff's state from the files in its folder (a Set of names) and the
// claim parsed from its syn-ack.md, as the exchange's AGENTS.md says:
// "closed" with ack.md, or with a syn-ack.md whose status is done;
// "declined" with a syn-ack.md whose status is declined, until the sender
// writes ack.md; "claimed" with any other syn-ack.md (no status, claimed,
// or a word the panel does not know); "open" with only syn.md.
export function handoffState(stages, claim) {
  if (stages.has("ack.md")) return "closed";
  if (!stages.has("syn-ack.md")) return "open";
  if (claim?.status === "done") return "closed";
  return claim?.status === "declined" ? "declined" : "claimed";
}

// What a claimed or declined row shows about its lead: "t3z on my-studio", "t3z", or
// "no terminal" when the key is there but empty. Nothing for an older claim
// without the key.
export function leadLabel(claim) {
  if (!claim || claim.terminal === null) return null;
  if (!claim.terminal) return "no terminal";
  return claim.host ? `${claim.terminal} on ${claim.host}` : claim.terminal;
}
