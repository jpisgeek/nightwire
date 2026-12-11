// The lead of a claimed handoff, without the UI. A lead claims a brief by
// writing syn-ack.md beside it, with `terminal: <hc address>` and
// `host: <hostname>` in its frontmatter, so others can check it with
// `hc get` and reach it with `hc send`. Nothing here imports from Herdr, so
// extras/test-claims.mjs runs it under Node.

export const CLAIM_LINES = "^(---|terminal:|host:)";
// Only workspaces/<to>/in/from-<from>/<handoff>/syn-ack.md: with glob magic,
// `*` stops at `/`.
export const CLAIM_FILES = ":(glob)workspaces/*/in/from-*/*/syn-ack.md";

// `git grep -n -E CLAIM_LINES` output -> Map(path -> { terminal, host }).
// Only frontmatter counts: lines between a `---` on line 1 and the next
// `---`. Without that closing `---` there is no frontmatter, so no entry.
// A key that is there but empty gives "", a missing key null.
export function parseClaims(grepText) {
  const files = new Map();
  for (const line of String(grepText).split(/\r?\n/)) {
    const m = /^(.+?):(\d+):(.*)$/.exec(line);
    if (!m) continue;
    const [, path, n, text] = m;
    const f = files.get(path) ?? { fences: 0, terminal: null, host: null };
    files.set(path, f);
    if (/^---\s*$/.test(text)) {
      // A file without a `---` on line 1 has no frontmatter.
      f.fences = f.fences === 0 && n !== "1" ? 2 : f.fences + 1;
      continue;
    }
    if (f.fences !== 1) continue;
    const kv = /^(terminal|host):\s*(.*?)\s*$/.exec(text);
    if (kv && f[kv[1]] === null) f[kv[1]] = kv[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  const claims = new Map();
  for (const [path, f] of files) {
    if (f.fences >= 2 && (f.terminal !== null || f.host !== null)) claims.set(path, { terminal: f.terminal, host: f.host });
  }
  return claims;
}

// What a claimed row shows about its lead: "t3z on my-studio", "t3z", or
// "no terminal" when the key is there but empty. Nothing for an older claim
// without the key.
export function leadLabel(claim) {
  if (!claim || claim.terminal === null) return null;
  if (!claim.terminal) return "no terminal";
  return claim.host ? `${claim.terminal} on ${claim.host}` : claim.terminal;
}
