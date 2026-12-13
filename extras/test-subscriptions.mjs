// Tests for the subscription chip's logic (mods/nightwire-status/subscriptions.js):
// CodexBar output to the cache, every unknown rule, the thresholds, routing,
// validUntil, and what the chip shows. Times in text are local, so this runs
// in UTC.
// Usage: node extras/test-subscriptions.mjs
//        node extras/test-subscriptions.mjs --write-expected   (rewrites the expected fixture)
process.env.TZ = "UTC";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, chmodSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const S = await import(pathToFileURL(join(HERE, "../mods/nightwire-status/subscriptions.js")).href);
const FIX = join(HERE, "fixtures/subscriptions");
const RAW = readFileSync(join(FIX, "codexbar-0.85.0-both.json"), "utf8");
const EXPECTED = join(FIX, "expected-both.json");
const RAW_ERR = readFileSync(join(FIX, "codexbar-0.85.0-claude-error.json"), "utf8");
const EXPECTED_ERR = join(FIX, "expected-claude-error.json");
const NOW = Date.parse("2026-12-08T17:12:00Z");
const SETTINGS = S.mergeSettings(JSON.stringify({ producer: "nightwire" }));

let failures = 0;
const outputs = [];
const fail = (m) => { console.log(`FAIL: ${m}`); failures++; };
const pass = (m) => console.log(`ok:   ${m}`);
const check = (ok, m) => (ok ? pass(m) : fail(m));
const eq = (a, b, m) => (isDeepStrictEqual(a, b) ? pass(m) : fail(`${m}\n  got:  ${JSON.stringify(a)}\n  want: ${JSON.stringify(b)}`));
const keep = (x) => { outputs.push(JSON.stringify(x)); return x; };

const fixture = () => JSON.parse(RAW);
const build = (data, { settings = SETTINGS, now = NOW, run } = {}) =>
  keep(S.buildCache({ run: run ?? { stdout: JSON.stringify(data) }, settings, now, host: null, codexbarVersion: S.parseVersion("CodexBar 0.85.0") }));
const tool = (cache, name) => cache.tools.find((t) => t.tool === name);
const withRules = (rules) => S.mergeSettings(JSON.stringify({ producer: "nightwire", rules }));
// Set one Claude slot's usedPercent (primary = five_hour, secondary = seven_day).
function claudeUsed(primary, secondary, codex = 11) {
  const d = fixture();
  const c = d.find((p) => p.provider === "claude").usage;
  c.primary.usedPercent = primary;
  c.secondary.usedPercent = secondary;
  d.find((p) => p.provider === "codex").usage.secondary.usedPercent = codex;
  return d;
}

// --- Fixture to the expected cache ---
const cache = build(fixture());
if (process.argv.includes("--write-expected")) writeFileSync(EXPECTED, JSON.stringify(cache, null, 2) + "\n");
eq(cache, JSON.parse(readFileSync(EXPECTED, "utf8")), "fixture gives expected-both.json (now 2026-12-08T17:12:00Z, default rules, TZ=UTC)");
check(cache.tools.map((t) => t.tool).join() === "claude,codex", "tools in fixed order claude, codex");
check(tool(cache, "claude").headroomPercent === 41 && tool(cache, "claude").bindingWindow === "five_hour", "Claude 41% free, bound by five_hour");
check(tool(cache, "codex").headroomPercent === 89 && tool(cache, "codex").windows[0].id === "seven_day", "Codex 89% free; its 7-day window came from the secondary slot");
check(cache.routing.summary === "Send new work to Codex. Claude has 41% free until its Session resets at 18:29.", "summary text");
check(cache.routing.roles.lead.why === "Codex 89% free; Claude 41% free, Session resets 18:29", "lead why text");
check(cache.codexbarVersion === "0.85.0" && S.parseVersion("garbage") === null, "codexbarVersion from --version, null when unreadable");
check(!("account" in tool(cache, "claude")), "no account without rules.accounts");
const acc = build(fixture(), { settings: S.mergeSettings(JSON.stringify({ producer: "nightwire", rules: { accounts: { claude: "label-a" } } })) });
check(tool(acc, "claude").account === "label-a" && !("account" in tool(acc, "codex")) && !("accounts" in acc.rules), "account only where rules.accounts names it, and never in rules");

// --- Each unknown rule ---
const unknownCase = (label, cacheOf, name, errPattern) => {
  const t = tool(cacheOf, name);
  check(t.state === "unknown" && t.headroomPercent === null && t.bindingWindow === null && errPattern.test(String(t.error)), `unknown: ${label} (${t.error})`);
};
unknownCase("tool missing", build(fixture().filter((p) => p.provider !== "codex")), "codex", /^missing from CodexBar output$/);
const err = build(null, { run: { error: S.runError({ result: { code: 2, stdout: "secret", stderr: "boom" }, elapsedMs: 10, timeoutMs: 60000 }) } });
unknownCase("CodexBar error (claude)", err, "claude", /^codexbar exit 2$/);
unknownCase("CodexBar error (codex)", err, "codex", /^codexbar exit 2$/);
check(!JSON.stringify(err).includes("secret") && !JSON.stringify(err).includes("boom"), "a failed run keeps none of CodexBar's output");
unknownCase("timeout", build(null, { run: { error: S.runError({ rejected: true, elapsedMs: 60000, timeoutMs: 60000 }) } }), "claude", /^codexbar timeout$/);
check(S.runError({ result: { code: 0, stdout: "" }, elapsedMs: 60001, timeoutMs: 60000 }) === "codexbar timeout", "a run that used the whole timeout is a timeout even if it returned");
check(S.runError({ rejected: true, elapsedMs: 5, timeoutMs: 60000 }) === "codexbar failed to start", "a run that failed to start");
check(S.runError({ result: { code: 0, stdout: "[]" }, elapsedMs: 5, timeoutMs: 60000 }) === null, "a good run has no error");
unknownCase("parse error", build(null, { run: { stdout: "not json {" } }), "codex", /^codexbar output not JSON$/);
unknownCase("parse error (not an array)", build(null, { run: { stdout: "{}" } }), "claude", /^codexbar output not an array$/);
{ const d = fixture(); delete d.find((p) => p.provider === "claude").usage.updatedAt;
  unknownCase("missing updatedAt", build(d), "claude", /^no updatedAt$/); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.primary = null;
  unknownCase("expected window missing", build(d), "claude", /missing window five_hour/); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.secondary.usedPercent = null;
  unknownCase("null usedPercent", build(d), "claude", /usedPercent for seven_day/); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.primary.resetsAt = "2026-12-08T17:00:00Z";
  unknownCase("expired resetsAt", build(d), "claude", /^five_hour reset passed$/); }
{ const d = fixture(); d.find((p) => p.provider === "codex").usage.primary = { usedPercent: 5, windowMinutes: 10080, resetsAt: "2026-12-10T16:32:18Z" };
  unknownCase("duplicate window id", build(d), "codex", /^duplicate window$/); }
unknownCase("observedAt older than staleAfterSeconds", build(fixture(), { now: Date.parse("2026-12-08T17:27:00Z") }), "claude", /^stale data$/);
{ const d = fixture(); d.find((p) => p.provider === "codex").usage.secondary = null;
  unknownCase("no expected windows listed and none present", build(d, { settings: withRules({ expectedWindows: { claude: ["five_hour"] } }) }), "codex", /no windows/); }
{ const c = build(fixture(), { settings: withRules({ expectedWindows: { claude: ["five_hour"] } }) });
  check(tool(c, "codex").state === "ok" && tool(c, "codex").headroomPercent === 89, "without an expectedWindows key, every window present is expected"); }
check(tool(build(claudeUsed(59, 31)), "claude").extraWindows.length === 1 && tool(build((() => { const d = fixture(); d.find((p) => p.provider === "claude").usage.extraRateWindows[0].window.usedPercent = 100; return d; })()), "claude").state === "ok", "extra windows are shown but never change the state");

check(S.runError({ result: { code: 0, stdout: "x".repeat(S.MAX_OUTPUT + 1) }, elapsedMs: 5, timeoutMs: 60000 }) === "codexbar output too large", "output over 1 MiB");
check(S.runError({ result: { code: 0, stdout: "[\uFFFD]" }, elapsedMs: 5, timeoutMs: 60000 }) === "codexbar output not UTF-8", "output that was not UTF-8");
// A window with a usedPercent but no resetsAt still counts (CodexBar 0.85.0 on
// the Air gave five_hour usedPercent 47 with no resetsAt). Its reset is unknown.
{ const d = fixture(); delete d.find((p) => p.provider === "claude").usage.primary.resetsAt;
  const c = build(d), t = tool(c, "claude");
  check(t.state === "ok" && t.error === null && t.headroomPercent === 41 && t.bindingWindow === "five_hour" && t.resetsAt === null && t.windows[0].resetsAt === null,
    "no resetsAt on the binding window: state from usedPercent, resetsAt null");
  check(c.routing.roles.lead.why === "Codex 89% free; Claude 41% free, Session reset unknown", "why text: the other tool's reset unknown");
  check(c.routing.summary === "Send new work to Codex. Claude has 41% free; its Session reset time is unknown.", "summary text: the other tool's reset unknown");
  check(c.routing.validUntil === "2026-12-08T17:26:53Z", "validUntil skips a window without resetsAt"); }
{ const d = fixture(); delete d.find((p) => p.provider === "claude").usage.secondary.resetsAt;
  const t = tool(build(d), "claude");
  check(t.state === "ok" && t.bindingWindow === "five_hour" && t.resetsAt === "2026-12-08T18:29:59Z", "no resetsAt on a non-binding window: state and reset from the binding window"); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.primary.resetsAt = "soon";
  const t = tool(build(d), "claude");
  check(t.state === "ok" && t.resetsAt === null && t.windows[0].resetsAt === null, "unparseable resetsAt counts as no resetsAt"); }
{ const d = claudeUsed(97, 10, 11); delete d.find((p) => p.provider === "claude").usage.primary.resetsAt;
  const c = build(d);
  check(tool(c, "claude").state === "at" && tool(c, "claude").resetsAt === null, "no resetsAt: at from usedPercent");
  check(c.routing.roles.lead.why === "Codex 89% free; Claude at limit, Session reset unknown", "why text: the other tool at limit, reset unknown");
  check(c.routing.summary === "Send new work to Codex. Claude at limit; its Session reset time is unknown.", "summary text: the other tool at limit, reset unknown"); }
{ const d = claudeUsed(85, 10, 96); delete d.find((p) => p.provider === "claude").usage.primary.resetsAt;
  const c = build(d);
  check(c.routing.roles.lead.why === "none qualifies; earliest reset Codex Weekly 16:32", "earliest reset skips a tool without a reset time"); }
{ const d = claudeUsed(85, 10, 11); delete d.find((p) => p.provider === "claude").usage.primary.resetsAt;
  d.find((p) => p.provider === "codex").usage.secondary.usedPercent = null;
  const c = build(d);
  check(c.routing.roles.lead.why === "no current data", "earliest reset with no reset time anywhere: no current data"); }
{ const d = fixture(); delete d.find((p) => p.provider === "claude").usage.primary.windowMinutes;
  const c = build(d); unknownCase("slot without numeric windowMinutes", c, "claude", /^bad window$/);
  check(tool(c, "claude").windows.length === 0 && tool(c, "codex").state === "ok", "a bad window empties that tool's windows only"); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.primary = "x";
  unknownCase("slot that is not an object", build(d), "claude", /^bad window$/); }
{ const d = fixture(); const u = d.find((p) => p.provider === "claude").usage;
  u.updatedAt = "2026-12-08T12:11:51.250-05:00"; u.primary.resetsAt = "2026-12-08T18:29:59.900Z";
  const t = tool(build(d), "claude");
  check(t.observedAt === "2026-12-08T17:11:51Z" && t.resetsAt === "2026-12-08T18:29:59Z" && t.windows[0].resetsAt === "2026-12-08T18:29:59Z", "times normalized to second-precision UTC"); }
{ const c = build(claudeUsed(58.6, 10, 11));
  check(tool(c, "claude").headroomPercent === 100 - 58.6 && c.routing.summary.includes("Claude has 41% free"), "cache keeps 100 - used; text rounds it"); }
{ const d = claudeUsed(40, 40);
  check(tool(build(d), "claude").bindingWindow === "five_hour", "binding tie goes to the first expected window"); }

// --- Thresholds ---
const st = (p, s) => tool(build(claudeUsed(p, s)), "claude").state;
check(st(79, 10) === "ok", "79% used is ok");
check(st(80, 10) === "near", "80% used is near (>= nearPercent)");
check(st(94, 10) === "near", "94% used is near");
check(st(10, 95) === "at", "95% used in the weekly window is at (>= atPercent)");
check(tool(build(claudeUsed(10, 95)), "claude").bindingWindow === "seven_day", "binding window is the most used expected window");
check(tool(build(claudeUsed(85, 10), { settings: withRules({ nearPercent: 90 }) }), "claude").state === "ok", "nearPercent from settings");

// --- Routing ---
{ const c = build(claudeUsed(10, 10, 50));
  check(c.routing.roles.lead.send === "claude" && c.routing.roles.lead.why === "Claude 90% free; Codex 50% free, Weekly resets 16:32", "higher headroom wins"); }
{ const c = build(claudeUsed(30, 10, 30));
  check(Object.values(c.routing.roles).every((r) => r.send === "claude"), "tie goes to claude"); }
{ const c = build(claudeUsed(10, 10, 50), { settings: withRules({ roles: { reviewer: { prefer: "codex" } } }) });
  check(c.routing.roles.reviewer.send === "codex" && c.routing.roles.lead.send === "claude", "prefer wins when both qualify");
  check(c.rules.roles.reviewer.needsHeadroom === 10 && c.rules.roles.reviewer.prefer === "codex", "a role in settings merges over its default");
  check(c.routing.summary === "Send lead work to Claude; Send worker work to Claude; Send reviewer work to Codex.", "summary when roles differ"); }
{ const c = build(claudeUsed(65, 10, 70)); // Claude 35% free, Codex 30%: lead needs 40
  check(c.routing.roles.lead.send === "none" && c.routing.roles.lead.why === "no current data", "none qualifies and nothing at or near: no current data");
  check(c.routing.summary === "no lead work; Send worker work to Claude; Send reviewer work to Claude.", "summary with a none role, in role order"); }
{ const c = build(claudeUsed(85, 10, 96)); // Claude near 15% free, Codex at
  check(c.routing.roles.lead.send === "none" && c.routing.roles.lead.why === "none qualifies; earliest reset Claude Session 18:29", "none qualifies: names the earliest reset among at/near");
  check(c.routing.roles.reviewer.send === "claude" && c.routing.roles.reviewer.why === "Claude 15% free; Codex at limit, Weekly resets 16:32", "near still qualifies; the other at limit");
  check(c.routing.summary === "no lead work; no worker work; Send reviewer work to Claude.", "summary text when lead and worker have none"); }
{ const c = build(claudeUsed(96, 10, 96));
  check(Object.values(c.routing.roles).every((r) => r.send === "none"), "at never qualifies");
  check(c.routing.summary === "No tool has headroom; earliest reset Claude Session at 18:29.", "summary when every role has none"); }
{ const c = build(fixture().filter((p) => p.provider !== "claude"));
  check(c.routing.roles.lead.send === "codex" && c.routing.roles.lead.why === "Codex 89% free; Claude unknown", "unknown never qualifies; other unknown text");
  check(c.routing.summary === "Send new work to Codex. Claude unknown.", "summary with the other unknown"); }
{ const c = build(null, { run: { error: "timeout" } });
  check(Object.values(c.routing.roles).every((r) => r.send === "none" && r.why === "no current data") && c.routing.summary === "No current data.", "nothing known: no current data"); }
{ const c = build(claudeUsed(10, 10, 96));
  check(c.routing.summary === "Send new work to Claude. Codex at limit until its Weekly resets at 16:32.", "summary with the other at limit"); }

// --- validUntil ---
check(cache.routing.validUntil === "2026-12-08T17:26:53Z", "validUntil: the sent tool's observedAt + staleAfterSeconds (Codex 17:11:53 + 900 s)");
{ const d = claudeUsed(10, 10, 50); d.find((p) => p.provider === "claude").usage.primary.resetsAt = "2026-12-08T17:20:00Z";
  check(build(d).routing.validUntil === "2026-12-08T17:20:00Z", "validUntil: an expected window's earlier reset"); }
{ const d = claudeUsed(10, 10, 50); d.find((p) => p.provider === "codex").usage.secondary.resetsAt = "2026-12-08T17:15:00Z";
  check(build(d).routing.validUntil === "2026-12-08T17:26:51Z", "validUntil ignores tools no role sends"); }
check(build(null, { run: { error: "timeout" } }).routing.validUntil === "2026-12-08T17:27:00Z", "validUntil with no tool sent: writtenAt + staleAfterSeconds");

// A sent tool without resetsAt: validUntil uses its observedAt and any reset it has.
{ const d = claudeUsed(10, 10, 96); const u = d.find((p) => p.provider === "claude").usage; delete u.primary.resetsAt; delete u.secondary.resetsAt;
  const c = build(d);
  check(c.routing.roles.lead.send === "claude" && c.routing.validUntil === "2026-12-08T17:26:51Z", "validUntil: a sent tool with no resetsAt uses observedAt + staleAfterSeconds"); }
{ const d = claudeUsed(10, 10, 96); const u = d.find((p) => p.provider === "claude").usage; delete u.primary.resetsAt; u.secondary.resetsAt = "2026-12-08T17:20:00Z";
  const c = build(d);
  check(c.routing.roles.lead.send === "claude" && c.routing.validUntil === "2026-12-08T17:20:00Z", "validUntil: a sent tool's other window reset still counts"); }

// --- Reader states ---
const settingsOn = JSON.stringify({ producer: "nightwire" });
const cacheText = JSON.stringify(cache);
const view = (o) => keep(S.readerView({ settingsText: settingsOn, cacheText, codexbarFound: true, now: NOW + 60000, ...o }));
check(view({ settingsText: null }).mode === "hidden", "reader: no settings file hides the chip");
check(view({ settingsText: "not json" }).mode === "hidden", "reader: unreadable settings hide the chip");
check(view({ settingsText: JSON.stringify({ producer: "off" }) }).mode === "hidden", "reader: producer off hides the chip");
check(view({ cacheText: null }).mode === "hidden", "reader: no cache hides the chip");
check(view({ codexbarFound: false }).mode === "install" && view({ codexbarFound: false }).url === "https://github.com/steipete/CodexBar", "reader: nightwire producer without codexbar shows Install CodexBar");
check(view({ codexbarFound: false, settingsText: JSON.stringify({ producer: "swamp" }), cacheText: JSON.stringify({ ...cache, producer: "swamp" }) }).mode === "live", "reader: swamp producer needs no local codexbar");
check(view({ cacheText: JSON.stringify({ ...cache, schema: "other/v9" }) }).mode === "schema" && S.chipText(view({ cacheText: "{}" })) === "?", "reader: wrong schema shows ?");
{ const v = view({ now: Date.parse("2026-12-08T17:30:00Z") });
  check(v.mode === "stale" && v.tools.every((t) => t.text === "?" && t.state === "unknown") && v.age === "18m" && v.summary === null && v.roles.length === 0 && v.paused === "Routing paused: data is old", "reader: past validUntil shows every tool grey ? with the age and no routing"); }
{ const v = view({ now: Date.parse("2026-12-08T17:26:52Z") }); // past Claude's observedAt + 900, before validUntil
  check(v.mode === "live" && v.tools[0].text === "?" && v.tools[1].text === "89%", "reader: one tool past its observedAt + staleAfterSeconds shows ?"); }
{ const v = view({});
  check(v.mode === "live" && S.chipText(v) === "Claude 41% · Codex 89%" && v.summary === cache.routing.summary && v.roles.length === 3, "reader: live chip text, summary and three roles");
  check(v.tools[0].state === "ok" && v.tools[0].plan === "Claude Pro", "reader: state and plan for the popup"); }
{ const v = view({ cacheText: JSON.stringify(build(null, { run: { error: "timeout" } })) });
  check(S.chipText(v) === "Claude ? · Codex ?", "reader: unknown tools show ?"); }

// --- v1.2 item 1: producer handoff ---
check(S.stillProducer(JSON.stringify({ producer: "nightwire" })) === true, "handoff: settings still name nightwire, so it writes");
check(S.stillProducer(JSON.stringify({ producer: "swamp" })) === false && S.stillProducer(JSON.stringify({ producer: "off" })) === false && S.stillProducer(null) === false, "handoff: swamp, off or no settings at write time, so it does not write");
{ const v = view({ settingsText: JSON.stringify({ producer: "swamp" }) }); // cache written by nightwire
  check(v.mode === "nodata" && S.chipText(v) === "no data", "reader: a cache from the other producer shows no data");
  const w = view({ cacheText: JSON.stringify({ ...cache, producer: "swamp" }) });
  check(w.mode === "nodata", "reader: a late swamp write is not shown while nightwire is the producer"); }
{ const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  const body = src.slice(src.indexOf("async function produce("), src.indexOf("async function codexbarFound"));
  const write = body.indexOf("S.WRITE_SCRIPT"), recheck = body.indexOf("S.stillProducer(await readTextFile(settingsPath())");
  check(recheck > 0 && recheck < write, "producer re-reads the settings just before the write"); }

// --- v1.2 item 2: parse and drop ---
{ const p = S.parseRun({ result: { code: 0, stdout: RAW }, elapsedMs: 5, timeoutMs: 60000 });
  outputs.push(JSON.stringify(p));
  check(Object.keys(p).join() === "providers" && Object.keys(p.providers).sort().join() === "claude,codex", "parseRun keeps only the per-tool permitted fields");
  check(Object.keys(p.providers.claude).sort().join() === "extraWindows,observedAt,plan,problem,source,windows", "parseRun: no other provider field survives");
  eq(S.buildCache({ parsed: p, settings: SETTINGS, now: NOW, host: null, codexbarVersion: "0.85.0" }), cache, "cache from parseRun equals the expected cache");
  eq(S.parseRun({ result: { code: 3, stdout: "Error: secret text" }, elapsedMs: 5, timeoutMs: 60000 }), { error: "codexbar exit 3" }, "parseRun on a failed run keeps no output");
  check(S.versionOf({ result: { code: 0, stdout: "CodexBar 0.85.0\n" }, elapsedMs: 5, timeoutMs: 60000 }) === "0.85.0" && S.versionOf({ rejected: true, elapsedMs: 5, timeoutMs: 60000 }) === null, "versionOf: the number, or null on failure"); }
{ const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  const body = src.slice(src.indexOf("async function produce("), src.indexOf("async function codexbarFound"));
  check(/const parsed = S\.parseRun\(await timedExec\(settings\.codexbar, S\.usageArgs\(\)/.test(body) && (body.match(/stdout/g) ?? []).length === 1, "producer: the usage output goes straight into parseRun; only hostname's stdout is read there"); }

// --- v1.2 item 3: chip numbers exactly as cached ---
check(S.percent(41) === "41" && S.percent(40.6) === "40.6" && S.percent(100 - 58.7) === "41.3" && S.percent(0) === "0" && S.percent(null) === "?", "percent: integers as they are, fractions with one decimal");
{ const c = build(claudeUsed(59.4, 31));
  const v = view({ cacheText: JSON.stringify(c) });
  check(S.chipText(v) === "Claude 40.6% · Codex 89%", "chip shows 40.6%, not 41%");
  check(v.tools[0].windows[0].used === "59.4" && v.tools[0].windows[0].label === "Session", "popup shows usedPercent as cached");
  check(c.routing.summary.includes("Claude has 41% free"), "only why/summary text rounds"); }
{ const v = view({ now: Date.parse("2026-12-08T17:30:00Z") });
  const all = v.tools.flatMap((t) => [...t.windows, ...t.extraWindows]);
  check(v.mode === "stale" && all.length === 4 && all.every((w) => w.used === "?") && all.every((w) => typeof w.resetsAt === "string") && v.tools.every((t) => t.stale && t.age), "stale cache: popup shows ? for every share, keeps reset times, shows the age"); }
{ const v = view({ now: Date.parse("2026-12-08T17:26:52Z") });
  check(v.tools[0].windows.every((w) => w.used === "?") && v.tools[0].extraWindows[0].used === "?" && v.tools[0].age === "15m" && v.tools[1].windows[0].used === "11", "stale tool: ? for its shares only, with its age"); }

// --- v1.2 item 4: account labels ---
{ const s = (claude) => S.mergeSettings(JSON.stringify({ producer: "nightwire", rules: { accounts: { claude, codex: "ok-label" } } }));
  check(s("a".repeat(64)).accounts.claude === "a".repeat(64), "account label of 64 characters is kept");
  for (const [bad, label] of [["a".repeat(65), "65 characters"], ["", "empty"], [7, "a number"]]) {
    const st = s(bad);
    const c = build(fixture(), { settings: st });
    check(st && !("claude" in st.accounts) && !("account" in tool(c, "claude")) && tool(c, "codex").account === "ok-label" && tool(c, "claude").state === "ok", `account label ${label} is ignored and the run goes on`);
  } }

// --- v1.3 item 1: the reader is the handoff guard ---
{ const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  const tick = src.slice(src.indexOf("async subTick("), src.indexOf("async subRefresh("));
  const refresh = src.slice(src.indexOf("async subRefresh("), src.indexOf("openCodexBar()"));
  check(tick.indexOf("await produce(") < tick.indexOf("await this.subRefresh(") && !/readerView/.test(tick), "reader: the view is built after any producer run, not in the tick");
  check(refresh.indexOf("readTextFile(settingsPath())") > 0 && refresh.indexOf("readTextFile(settingsPath())") < refresh.indexOf("readTextFile(cachePath())") && /readerView\(\{ settingsText,/.test(refresh), "reader: settings read fresh, right before the cache, for every view");
  const body = src.slice(src.indexOf("async function produce("), src.indexOf("async function codexbarFound"));
  const gap = body.slice(body.indexOf("const still = S.stillProducer(await"), body.indexOf("S.WRITE_SCRIPT"));
  check((gap.match(/await/g) ?? []).length === 2 && /await exec\("sh"/.test(gap), "producer: no async work between the settings re-check and the write script");
  check(/no data[^.]*one interval|one interval[^.]*no data/i.test(readFileSync(join(HERE, "../INSTALL.md"), "utf8").replace(/\n/g, " ")), "INSTALL.md states the handoff limit"); }
{ const v = view({ settingsText: JSON.stringify({ producer: "swamp" }), cacheText: JSON.stringify(cache) });
  check(v.mode === "nodata", "reader: a late write by the old producer shows no data"); }

// --- r3 fixes ---
// (1) The reader reads the settings again after the cache; all three must agree.
{ const on = JSON.stringify({ producer: "nightwire" }), sw = JSON.stringify({ producer: "swamp" });
  check(view({ settingsText: on, settingsAfterText: sw }).mode === "nodata", "reader: a switch to swamp during the cache read shows no data");
  check(view({ settingsText: on, settingsAfterText: null }).mode === "nodata", "reader: settings gone after the cache read shows no data");
  check(view({ settingsText: on, settingsAfterText: on }).mode === "live", "reader: both reads and the cache agree, so it shows");
  const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  const refresh = src.slice(src.indexOf("async subRefresh("), src.indexOf("openCodexBar()"));
  const cacheAt = refresh.indexOf("readTextFile(cachePath())"), againAt = refresh.indexOf("const settingsAfterText = await readTextFile(settingsPath())");
  check(cacheAt > 0 && againAt > cacheAt && /readerView\(\{ settingsText, settingsAfterText,/.test(refresh), "reader: settings read again after the cache and passed to readerView"); }
// (2) The producer re-reads the settings before the usage call and before the version call.
{ const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  const body = src.slice(src.indexOf("async function produce("), src.indexOf("async function codexbarFound"));
  const usage = body.indexOf("S.usageArgs()"), version = body.indexOf("S.versionArgs()");
  const checks = [...body.matchAll(/if \(!\(await stillNightwire\(\)\)\) return false;/g)].map((m) => m.index);
  check(checks.length === 2 && checks[0] < usage && usage < checks[1] && checks[1] < version, "producer: settings re-read right before usage and right before --version; it stops if no longer nightwire");
  check(/const stillNightwire = async \(\) => S\.stillProducer\(await readTextFile\(settingsPath\(\)\)/.test(src), "producer: each re-read reads the settings file fresh");
  const tick = src.slice(src.indexOf("async subTick("), src.indexOf("async subRefresh("));
  check(tick.indexOf("codexbarFound(settings.codexbar)") < tick.indexOf("await produce("), "producer: the command probe comes before produce, so the re-read follows it");
// (3) --version gets the full timeout; the lock covers both calls.
  check(/timedExec\(settings\.codexbar, S\.versionArgs\(\), timeoutMs\)/.test(body) && !/Math\.min\(timeoutMs/.test(body), "producer: --version runs with the full timeoutSeconds");
  check(S.newLock("x", 0, 60).expiresAt === (2 * 60 + 30) * 1000, "lock: start + 2 x 60 s + 30 s for the default timeout"); }

// --- v1.3 item 2: run lock ---
{ const start = Date.parse("2026-12-08T17:00:00Z");
  const lock = S.newLock("run-a", start, 60);
  eq(lock, { owner: "run-a", expiresAt: start + 150000 }, "lock: owner and expiresAt = start + 2 x timeoutSeconds + 30 s");
  check(S.lockHeld(lock, start + 149999) && !S.lockHeld(lock, start + 150000), "lock: held until expiresAt");
  check(S.lockHeld(S.newLock("run-a", start, 600), start + 1200000), "lock: a long run's lock is held by its own timeout, whatever a shorter setting says now");
  check(!S.lockHeld(null, start) && !S.lockHeld(12345, start), "lock: none, or an old-format value, is not held");
  check(S.mayClear(lock, "run-a") && !S.mayClear(lock, "run-b") && !S.mayClear(null, "run-a"), "lock: only its owner clears it");
  const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  check(/if \(S\.mayClear\(shared\(SUB_LOCK\), owner\)\) setShared\(SUB_LOCK, null\)/.test(src) && /!S\.lockHeld\(shared\(SUB_LOCK\), Date\.now\(\)\)/.test(src), "lock: the producer checks lockHeld and clears only its own lock");
  check(/Date\.now\(\) >= lock\.expiresAt - 10000\) return false/.test(src), "lock: a run past its lock does not write"); }

// --- v1.3 item 3: whole seconds ---
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.updatedAt = "2026-12-08T17:12:00.900Z";
  const c = build(d, { now: Date.parse("2026-12-08T17:27:00.500Z") });
  check(tool(c, "claude").state === "ok" && c.writtenAt === "2026-12-08T17:27:00Z", "time: observed 17:12:00.900, now 17:27:00.500, stale 900 s: still fresh (both truncated)");
  check(tool(build(d, { now: Date.parse("2026-12-08T17:27:01.000Z") }), "claude").state === "unknown", "time: one whole second later it is stale"); }
{ const d = fixture(); d.find((p) => p.provider === "claude").usage.primary.resetsAt = "2026-12-08T17:12:00.400Z";
  check(tool(build(d, { now: Date.parse("2026-12-08T17:12:00.900Z") }), "claude").state !== "unknown", "time: a reset in the same whole second has not passed");
  const c = build(claudeUsed(10, 10, 50), { now: Date.parse("2026-12-08T17:12:00.700Z") });
  check(c.routing.validUntil === "2026-12-08T17:26:51Z", "time: validUntil from whole-second times"); }
{ const v = (n) => S.readerView({ settingsText: settingsOn, cacheText, codexbarFound: true, now: Date.parse(n) });
  check(v("2026-12-08T17:26:53.900Z").mode === "live" && v("2026-12-08T17:26:54.000Z").mode === "stale", "time: the reader compares validUntil in whole seconds"); }

// --- v1.3 item 4: stale masking includes text ---
{ const v = view({ now: Date.parse("2026-12-08T17:26:52Z") }); // Claude stale by age, cache still valid
  check(v.mode === "live" && v.summary === null && v.roles.length === 0 && v.paused === "Routing paused: data is old", "paused: a stale tool hides why and summary");
  check(!JSON.stringify(v).includes("41%") && !JSON.stringify(v).includes("Session resets"), "paused: no stale percentage reaches the text"); }
{ const v = view({ cacheText: JSON.stringify(build(null, { run: { error: "codexbar exit 1" } })) });
  check(v.paused === null && v.summary === "No current data." && v.roles.length === 3, "not paused: fresh unknown tools (a CodexBar error) keep the routing text"); }
{ const d = fixture(); d.find((p) => p.provider === "codex").usage.secondary.usedPercent = null;
  const v = view({ cacheText: JSON.stringify(build(d)) });
  check(v.paused === null && v.summary.startsWith("Send new work to Claude."), "not paused: a fresh unknown tool with an observedAt"); }
{ const v = view({ now: Date.parse("2026-12-08T17:30:00Z") });
  check(v.paused === "Routing paused: data is old" && v.summary === null && v.roles.length === 0, "paused: a stale cache"); }

// --- v1.5: one provider's failure does not hide the other ---
{ const run = (code, stdout) => S.parseRun({ result: { code, stdout, stderr: "stderr secret" }, elapsedMs: 5, timeoutMs: 60000 });
  const c = keep(S.buildCache({ parsed: run(3, RAW_ERR), settings: SETTINGS, now: NOW, host: null, codexbarVersion: "0.85.0" }));
  if (process.argv.includes("--write-expected")) writeFileSync(EXPECTED_ERR, JSON.stringify(c, null, 2) + "\n");
  eq(c, JSON.parse(readFileSync(EXPECTED_ERR, "utf8")), "exit 3 with the claude-error fixture gives expected-claude-error.json");
  const cl = tool(c, "claude");
  check(cl.state === "unknown" && cl.error === "codexbar claude error" && cl.source === null && cl.windows.length === 0, "exit 3: Claude unknown, reason codexbar claude error");
  eq(tool(c, "codex"), tool(cache, "codex"), "exit 3: Codex exactly as in expected-both.json");
  check(c.routing.summary === "Send new work to Codex. Claude unknown." && c.routing.roles.lead.why === "Codex 89% free; Claude unknown", "exit 3: routing from those two states");
  check(!JSON.stringify(c).includes("fixture error text") && !JSON.stringify(c).includes("stderr secret") && !JSON.stringify(c).includes("\"kind\""), "exit 3: nothing from the error object or stderr is kept");
  const nj = S.buildCache({ parsed: run(3, "Error: not json"), settings: SETTINGS, now: NOW });
  check(nj.tools.every((t) => t.state === "unknown" && t.error === "codexbar exit 3"), "exit 3 with non-JSON stdout: codexbar exit 3 for both");
  check(run(3, "{}").error === "codexbar exit 3" && run(3, "[\uFFFD]").error === "codexbar exit 3", "exit 3 with a non-array or non-UTF-8 stdout: codexbar exit 3");
  check(run(0, "{}").error === "codexbar output not an array" && run(0, "x").error === "codexbar output not JSON" && run(0, "[\uFFFD]").error === "codexbar output not UTF-8", "exit 0 keeps the existing reasons");
  check(run(3, "x".repeat(S.MAX_OUTPUT + 1)).error === "codexbar output too large" && S.parseRun({ rejected: true, elapsedMs: 60000, timeoutMs: 60000 }).error === "codexbar timeout", "timeout and too large still come first");
  const z = S.buildCache({ parsed: run(0, RAW_ERR), settings: SETTINGS, now: NOW });
  check(tool(z, "claude").error === "codexbar claude error" && tool(z, "codex").state === "ok", "exit 0 with an error entry: that tool unknown, the other as usual");
  const both = JSON.parse(RAW).map((p) => (p.provider === "codex" ? { ...p, error: { message: "x" } } : p));
  const e2 = S.buildCache({ parsed: run(0, JSON.stringify(both)), settings: SETTINGS, now: NOW });
  check(tool(e2, "codex").error === "codexbar codex error" && tool(e2, "claude").state === "ok", "an error entry with usage present is still unknown");
  const nul = JSON.parse(RAW).map((p) => ({ ...p, error: null }));
  check(S.buildCache({ parsed: run(0, JSON.stringify(nul)), settings: SETTINGS, now: NOW }).tools.every((t) => t.state === "ok"), "error: null is not an error");
  check(S.versionOf({ result: { code: 3, stdout: "CodexBar 0.85.0" }, elapsedMs: 5, timeoutMs: 60000 }) === null, "--version run unchanged: non-zero exit gives null"); }
outputs.push(JSON.stringify(S.parseOutput(RAW_ERR)));

// --- v1.6: CodexBar runs with a full PATH ---
check(S.buildPath("/Applications/CodexBar.app/Contents/MacOS/codexbar", "/Users/u", "/usr/bin:/bin") ===
  "/Applications/CodexBar.app/Contents/MacOS:/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: absolute setting adds its folder first");
check(S.buildPath("codexbar", "/Users/u", "/usr/bin:/bin:/usr/sbin:/sbin") ===
  "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: bare codexbar adds no folder");
check(S.buildPath("/opt/homebrew/bin/codexbar", "/Users/u", "/opt/homebrew/bin:/x:/x::/usr/local/bin:/Users/u/.local/bin:/y:") ===
  "/opt/homebrew/bin:/Users/u/.local/bin:/usr/local/bin:/x:/y:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: duplicates and empty entries dropped, first place kept");
check(S.buildPath("codexbar", "/Users/u", "") === "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: empty inherited PATH");
check(S.buildPath("/codexbar", "", undefined) === "/:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: empty HOME adds nothing; the folder of /codexbar is /");
// The other producer's vectors (fix2-w2-report.md), which must give the same string.
for (const [cmd, home, inh, want] of [
  ["/Applications/CodexBar.app/Contents/Helpers/codexbar", "/Users/u", "/usr/bin:/bin:/usr/sbin:/sbin", "/Applications/CodexBar.app/Contents/Helpers:/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"],
  ["codexbar", "/Users/u", "/custom/bin:/usr/bin", "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/custom/bin:/usr/bin:/bin:/usr/sbin:/sbin"],
  ["/opt/homebrew/bin/codexbar", "/Users/u", "/opt/homebrew/bin:/Users/u/.local/bin:/x::/x:/usr/local/bin", "/opt/homebrew/bin:/Users/u/.local/bin:/usr/local/bin:/x:/usr/bin:/bin:/usr/sbin:/sbin"],
  ["codexbar", "/Users/u", "", "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"],
  ["codexbar", "/Users/u", undefined, "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"],
]) check(S.buildPath(cmd, home, inh) === want, `PATH: w2 vector (${cmd}, inherited ${JSON.stringify(inh)})`);
check(S.buildPath("bin/codexbar", "/Users/u", "/usr/bin") === "/Users/u/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "PATH: a relative setting with a slash adds no folder");
{ const TMP = mkdtempSync(join(tmpdir(), "nightwire-subs-"));
  process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));
  const bin = join(TMP, "bin"); mkdirSync(bin);
  const fake = join(bin, "codexbar");
  writeFileSync(fake, '#!/bin/sh\nprintf "%s|%s" "$PATH" "$*"\n'); chmodSync(fake, 0o755);
  const envDump = join(bin, "envdump");
  writeFileSync(envDump, '#!/bin/sh\n/usr/bin/env\n'); chmodSync(envDump, 0o755);
  const childEnv = (env) => Object.fromEntries(spawnSync("/bin/sh", S.runArgs(envDump, []), { env, encoding: "utf8" }).stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const me = spawnSync("/usr/bin/id", ["-un"], { encoding: "utf8" }).stdout.trim();
  { const e = childEnv({ HOME: "/Users/u", PATH: "/usr/bin:/bin" });
    check(me && e.USER === me && e.LOGNAME === me, "USER and LOGNAME missing: both set to the login name"); }
  { const e = childEnv({ HOME: "/Users/u", PATH: "/usr/bin:/bin", USER: "", LOGNAME: "" });
    check(e.USER === me && e.LOGNAME === me, "USER and LOGNAME empty: both set to the login name"); }
  { const e = childEnv({ HOME: "/Users/u", PATH: "/usr/bin:/bin", USER: "someone" });
    check(e.USER === "someone" && e.LOGNAME === "someone", "existing USER kept; missing LOGNAME takes USER"); }
  { const e = childEnv({ HOME: "/Users/u", PATH: "/usr/bin:/bin", USER: "someone", LOGNAME: "other" });
    check(e.USER === "someone" && e.LOGNAME === "other", "existing USER and LOGNAME kept"); }
  { const e = childEnv({ HOME: "/Users/u", PATH: "/usr/bin:/bin", FOO: "bar", USER: "someone" });
    const keys = Object.keys(e).filter((k) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(k)).sort();
    check(keys.join() === "FOO,HOME,LOGNAME,PATH,USER" && e.FOO === "bar" && e.HOME === "/Users/u" && !("CLAUDE_CLI_PATH" in e), "no other variable changes; CLAUDE_CLI_PATH not set"); }
  const run = (cmd, home, path, args = ["usage", "--provider", "both"]) => spawnSync("/bin/sh", S.runArgs(cmd, args), { env: { HOME: home, PATH: path }, encoding: "utf8" });
  const cases = [
    [fake, "/Users/u", "/usr/bin:/bin", "absolute setting"],
    ["codexbar", "/Users/u", `${bin}:/usr/bin:/usr/bin::/bin`, "bare codexbar, with duplicates"],
    [fake, "/Users/u", "", "empty inherited PATH"],
    [fake, "", "/usr/bin", "empty HOME"],
  ];
  for (const [cmd, home, path, label] of cases) {
    const r = run(cmd, home, path);
    check(r.status === 0 && r.stdout === `${S.buildPath(cmd, home, path)}|usage --provider both`, `wrapper: same PATH as buildPath, args passed as is (${label})`);
  }
  const missing = run(join(TMP, "nope", "codexbar"), "/Users/u", "/usr/bin:/bin");
  const bare = run("no-such-codexbar-xyz", "/Users/u", "/usr/bin:/bin");
  check(missing.status === 127 && missing.stdout === "" && bare.status === 127 && bare.stdout === "", "wrapper: a missing codexbar exits 127 with no output");
  const asOutcome = (r) => ({ result: { code: r.status, stdout: r.stdout, stderr: r.stderr }, elapsedMs: 5, timeoutMs: 60000 });
  check(S.parseRun(asOutcome(missing)).error === "codexbar failed to start" && S.parseRun(asOutcome(bare)).error === "codexbar failed to start", "exit 127 with empty stdout keeps the old reason: codexbar failed to start");
  check(S.versionOf(asOutcome(missing)) === null && S.runError(asOutcome(missing)) === "codexbar failed to start", "--version with a missing codexbar gives null");
  check(S.parseRun({ result: { code: 127, stdout: "[]" }, elapsedMs: 5, timeoutMs: 60000 }).error === undefined, "exit 127 with output is parsed like any non-zero exit");
  const marker = join(TMP, "injected");
  const evil = `codexbar; touch ${marker}; $(touch ${marker})`;
  run(evil, "/Users/u", "/usr/bin:/bin");
  check(!existsSync(marker) && !S.RUN_SCRIPT.includes("codexbar"), "wrapper: the setting is only an argument, never run as script text");
  // The chip probe uses the same PATH: a bare codexbar found only through it
  // (here $HOME/.local/bin, standing in for /opt/homebrew/bin) is installed.
  const home = join(TMP, "home"); mkdirSync(join(home, ".local", "bin"), { recursive: true });
  const homeBar = join(home, ".local", "bin", "codexbar");
  writeFileSync(homeBar, "#!/bin/sh\nexit 0\n"); chmodSync(homeBar, 0o755);
  const probe = (cmd, h, path) => spawnSync("/bin/sh", ["-c", S.FOUND_SCRIPT, "sh", cmd], { env: { HOME: h, PATH: path } }).status;
  const plain = spawnSync("/bin/sh", ["-c", 'command -v -- "$1" >/dev/null 2>&1', "sh", "codexbar"], { env: { HOME: home, PATH: "/usr/bin:/bin" } }).status;
  check(plain !== 0 && probe("codexbar", home, "/usr/bin:/bin") === 0, "probe: a bare codexbar off Herdr's PATH but on the wrapper PATH is found (no Install CodexBar)");
  check(probe(fake, "/Users/u", "/usr/bin:/bin") === 0 && probe("no-such-codexbar-xyz", home, "/usr/bin:/bin") !== 0 && probe(join(TMP, "nope", "codexbar"), home, "/usr/bin") !== 0, "probe: absolute setting found; missing commands not found");
  const pathPart = (script) => script.slice(0, script.indexOf("PATH=$p; export PATH"));
  check(pathPart(S.FOUND_SCRIPT) === pathPart(S.RUN_SCRIPT) && pathPart(S.RUN_SCRIPT).includes("add /opt/homebrew/bin"), "probe: builds exactly the same PATH as the CodexBar calls, /opt/homebrew/bin included");
  check(!S.FOUND_SCRIPT.includes("exec "), "probe: runs nothing, only looks the command up");
  const src = readFileSync(join(HERE, "../mods/nightwire-status/main.js"), "utf8");
  check(/exec\("sh", \["-c", S\.FOUND_SCRIPT, "sh", command\]/.test(src), "probe: the chip uses FOUND_SCRIPT with the setting as an argument");
  check(/exec\("sh", S\.runArgs\(command, args\), \{ timeout: timeoutMs \}\)/.test(src) && (src.match(/timedExec\(settings\.codexbar/g) ?? []).length === 2, "producer: usage and --version both go through the wrapper with the timeout"); }

// --- Settings ---
{ const s = S.mergeSettings("{}");
  check(s.producer === "off" && s.intervalSeconds === 300 && s.timeoutSeconds === 60 && s.codexbar === "codexbar", "settings defaults");
  eq(s.rules, S.DEFAULT_RULES, "rules defaults");
  check(S.mergeSettings(null) === null && S.mergeSettings("[]") === null, "missing or non-object settings: feature off"); }
eq(S.usageArgs(), ["usage", "--provider", "both", "--format", "json", "--no-color"], "the exact CodexBar command");
check(S.windowId(300) === "five_hour" && S.windowId(10080) === "seven_day" && S.windowId(60) === "window_60m", "window ids");

// --- Identity never leaks ---
outputs.push(JSON.stringify(S.parseOutput(RAW)));
const leak = outputs.filter((o) => o.includes("user@example.com") || o.includes("accountEmail") || o.includes("\"identity\"") || o.includes("accountOrganization") || o.includes("credits"));
check(leak.length === 0, `no email, accountEmail, identity, organization or credits in ${outputs.length} outputs`);
check(!readFileSync(EXPECTED, "utf8").match(/user@example\.com|accountEmail|identity/), "expected-both.json holds no identity");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
