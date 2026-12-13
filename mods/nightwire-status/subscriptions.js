// The subscription chip's logic, without the UI: the settings file, CodexBar's
// output turned into the cache file, the routing hint, and what the chip
// shows. Nothing here imports from Herdr, so extras/test-subscriptions.mjs
// runs it under Node. It follows the subscription cache interface v1 with
// the v1.1 amendments; a second producer (outside this repo) writes the same
// file from the same rules, so change both together.
//
// Identity: CodexBar's output also holds the account email, organization,
// credits and more. parseOutput keeps only the fields listed in FIELDS
// below, so nothing else reaches the cache, a log or the screen.

export const SCHEMA = "nightwire.subscriptions/v1";
export const TOOLS = ["claude", "codex"];
export const NAMES = { claude: "Claude", codex: "Codex" };
export const ROLES = ["lead", "worker", "reviewer"];
export const SETTINGS_FILE = "nightwire-subscriptions.json"; // in Herdr's app folder
export const CACHE_DIR = ".local/state/nightwire"; // from home
export const CACHE_FILE = "subscriptions.json";
export const CODEXBAR_URL = "https://github.com/steipete/CodexBar";
export const PRODUCERS = ["nightwire", "swamp", "off"];
const SLOTS = ["primary", "secondary", "tertiary"];

export const DEFAULT_RULES = {
  nearPercent: 80,
  atPercent: 95,
  staleAfterSeconds: 900,
  expectedWindows: { claude: ["five_hour", "seven_day"], codex: ["seven_day"] },
  roles: {
    lead: { needsHeadroom: 40 },
    worker: { needsHeadroom: 25 },
    reviewer: { needsHeadroom: 10 },
  },
};

export const DEFAULT_SETTINGS = {
  producer: "off",
  intervalSeconds: 300,
  timeoutSeconds: 60,
  codexbar: "codexbar",
};

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
const clone = (v) => JSON.parse(JSON.stringify(v));

export const validAccount = (v) => typeof v === "string" && v.length >= 1 && v.length <= 64;

// The settings file's text, with defaults filled in. Null (feature off) when
// the file is missing or is not a JSON object. Every rules key is optional and
// replaces its default whole, except roles: each named role is merged over
// its default (only lead, worker and reviewer). accounts (tool -> label) has
// no default.
export function mergeSettings(text) {
  let raw;
  try { raw = JSON.parse(text ?? "null"); } catch { return null; }
  if (!isObj(raw)) return null;
  const r = isObj(raw.rules) ? raw.rules : {};
  const rules = clone(DEFAULT_RULES);
  rules.nearPercent = num(r.nearPercent, rules.nearPercent);
  rules.atPercent = num(r.atPercent, rules.atPercent);
  rules.staleAfterSeconds = num(r.staleAfterSeconds, rules.staleAfterSeconds);
  if (isObj(r.expectedWindows)) {
    rules.expectedWindows = {};
    for (const [tool, ids] of Object.entries(r.expectedWindows)) {
      if (Array.isArray(ids)) rules.expectedWindows[tool] = ids.filter((x) => typeof x === "string");
    }
  }
  if (isObj(r.roles)) {
    for (const [role, spec] of Object.entries(r.roles)) {
      if (!ROLES.includes(role) || !isObj(spec)) continue;
      const out = { ...rules.roles[role] };
      out.needsHeadroom = num(spec.needsHeadroom, out.needsHeadroom);
      if (TOOLS.includes(spec.prefer)) out.prefer = spec.prefer;
      rules.roles[role] = out;
    }
  }
  const accounts = {};
  if (isObj(r.accounts)) {
    // A label is 1-64 characters; an invalid one is ignored, and the run goes on.
    for (const tool of TOOLS) if (validAccount(r.accounts[tool])) accounts[tool] = r.accounts[tool];
  }
  return {
    producer: PRODUCERS.includes(raw.producer) ? raw.producer : "off",
    intervalSeconds: Math.max(30, num(raw.intervalSeconds, DEFAULT_SETTINGS.intervalSeconds)),
    timeoutSeconds: Math.min(600, Math.max(1, num(raw.timeoutSeconds, DEFAULT_SETTINGS.timeoutSeconds))),
    codexbar: typeof raw.codexbar === "string" && raw.codexbar.trim() ? raw.codexbar.trim() : DEFAULT_SETTINGS.codexbar,
    rules,
    accounts,
  };
}

// The exact commands the producer runs.
export const usageArgs = () => ["usage", "--provider", "both", "--format", "json", "--no-color"];
export const versionArgs = () => ["--version"];

// "CodexBar 0.85.0" -> "0.85.0"; anything else -> null.
export function parseVersion(stdout) {
  const m = /\b(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\b/.exec(String(stdout ?? ""));
  return m ? m[1] : null;
}

// The version from a finished `codexbar --version` run, or null on any failure.
export function versionOf(outcome) {
  return runError(outcome) ? null : parseVersion(outcome.result.stdout);
}

// Why a CodexBar run failed, as a short fixed reason with none of its output,
// or null when it succeeded. outcome: { result: {code, stdout, stderr} } or
// { rejected: true }, plus elapsedMs and timeoutMs. Herdr's exec takes a
// timeout; whether it rejects or returns when the time is up, a run that
// lasted the whole timeout counts as a timeout. The reasons match the other
// producer's, so both write the same cache.
export const MAX_OUTPUT = 1024 * 1024;
export function runError(outcome) {
  const { result, rejected, elapsedMs = 0, timeoutMs = Infinity } = outcome ?? {};
  if (elapsedMs >= timeoutMs) return "codexbar timeout";
  if (rejected || !result || notFound(result)) return "codexbar failed to start";
  const out = String(result.stdout ?? "");
  if (out.length > MAX_OUTPUT) return "codexbar output too large";
  if (result.code !== 0) return `codexbar exit ${result.code}`;
  if (out.includes("�")) return "codexbar output not UTF-8";
  return null;
}

const num0 = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v, max = 64) => (typeof v === "string" && v.length <= max ? v : null);
// Every time is compared in whole seconds, fractions cut off (contract v1.3
// item 3): parsed times here, and "now" in buildCache and readerView.
export const wholeSeconds = (t) => Math.floor(t / 1000) * 1000;
const ms = (s) => {
  if (typeof s !== "string") return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? wholeSeconds(t) : null;
};
export const isoZ = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
const normIso = (s) => {
  const t = ms(s);
  return t === null ? null : isoZ(t);
};
// HH:MM, 24 h, in the host's local time zone (TZ).
export function hhmm(iso) {
  const d = new Date(ms(iso) ?? NaN);
  if (Number.isNaN(d.getTime())) return "??:??";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// 300 -> five_hour, 10080 -> seven_day, n -> window_<n>m.
export function windowId(minutes) {
  if (minutes === 300) return "five_hour";
  if (minutes === 10080) return "seven_day";
  return `window_${minutes}m`;
}

// One window with only the kept fields, or "bad" without numeric windowMinutes.
function win(id, label, w) {
  const minutes = num0(w.windowMinutes);
  if (minutes === null) return "bad";
  return { id, label, windowMinutes: minutes, usedPercent: num0(w.usedPercent), resetsAt: normIso(w.resetsAt) };
}

// CodexBar's stdout -> { providers } (only the listed fields, per provider)
// or { error }. The raw text is never returned.
export function parseOutput(stdout) {
  let data;
  try { data = JSON.parse(String(stdout ?? "")); } catch { return { error: "codexbar output not JSON" }; }
  if (!Array.isArray(data)) return { error: "codexbar output not an array" };
  const providers = {};
  for (const p of data) {
    if (!isObj(p) || !TOOLS.includes(p.provider) || providers[p.provider]) continue;
    // A failed provider's entry (usage null, an error object): that tool is
    // unknown. Nothing from the error object is kept.
    if (p.error !== undefined && p.error !== null) { providers[p.provider] = { failed: true }; continue; }
    const u = isObj(p.usage) ? p.usage : {};
    const labels = isObj(p.rateWindowLabels) ? p.rateWindowLabels : {};
    const base = { plan: str(u.loginMethod), source: str(p.source, 32), observedAt: normIso(u.updatedAt) };
    // Slots in order; a bad slot or a repeated id stops here, as in the other producer.
    const windows = [];
    let problem = null;
    for (const slot of SLOTS) {
      const w = u[slot];
      if (w === null || w === undefined) continue;
      const parsed = isObj(w) ? win(num0(w.windowMinutes) === null ? "" : windowId(w.windowMinutes), str(labels[slot]), w) : "bad";
      if (parsed === "bad") { problem = "bad window"; windows.length = 0; break; }
      if (windows.some((x) => x.id === parsed.id)) { problem = "duplicate window"; break; }
      windows.push(parsed);
    }
    const extraWindows = [];
    if (!problem && Array.isArray(u.extraRateWindows)) {
      for (const x of u.extraRateWindows) {
        if (!isObj(x) || !isObj(x.window) || !str(x.id)) continue;
        const parsed = win(str(x.id), str(x.title), x.window);
        if (parsed !== "bad") extraWindows.push(parsed);
      }
    }
    providers[p.provider] = { ...base, windows, extraWindows, problem };
  }
  return { providers };
}

function blank(tool, account, error, base = {}) {
  return {
    tool,
    ...(account ? { account } : {}),
    plan: base.plan ?? null,
    source: base.source ?? null,
    observedAt: base.observedAt ?? null,
    state: "unknown",
    headroomPercent: null,
    bindingWindow: null,
    resetsAt: null,
    windows: base.windows ?? [],
    extraWindows: base.extraWindows ?? [],
    error,
  };
}

// One tool's cache entry from its parsed provider record (or undefined when
// CodexBar did not report it). runErr: why the whole run failed, or null.
export function toolEntry(tool, provider, { rules, accounts = {}, now, runErr = null }) {
  const account = accounts[tool];
  if (runErr) return blank(tool, account, runErr);
  if (!provider) return blank(tool, account, "missing from CodexBar output");
  if (provider.failed) return blank(tool, account, `codexbar ${tool} error`);
  const unknown = (error) => blank(tool, account, error, provider);
  if (provider.problem) return unknown(provider.problem);
  const observed = ms(provider.observedAt);
  if (observed === null) return unknown("no updatedAt");
  if (now > observed + rules.staleAfterSeconds * 1000) return unknown("stale data");
  const { windows } = provider;
  const expected = Array.isArray(rules.expectedWindows?.[tool]) ? rules.expectedWindows[tool] : windows.map((w) => w.id);
  if (expected.length === 0) return unknown("no windows");
  let binding = null;
  for (const id of expected) {
    const w = windows.find((x) => x.id === id);
    if (!w) return unknown(`missing window ${id}`);
    if (w.usedPercent === null) return unknown(`no usedPercent for ${id}`);
    // No resetsAt: the share still counts; the reset time shows as unknown.
    const reset = ms(w.resetsAt);
    if (reset !== null && reset < now) return unknown(`${id} reset passed`);
    if (!binding || w.usedPercent > binding.usedPercent) binding = w; // tie: first in expected order
  }
  const used = binding.usedPercent;
  return {
    tool,
    ...(account ? { account } : {}),
    plan: provider.plan,
    source: provider.source,
    observedAt: provider.observedAt,
    state: used >= rules.atPercent ? "at" : used >= rules.nearPercent ? "near" : "ok",
    headroomPercent: 100 - used,
    bindingWindow: binding.id,
    resetsAt: binding.resetsAt,
    windows,
    extraWindows: provider.extraWindows,
    error: null,
  };
}

const pct = (n) => String(Math.round(n ?? 0));

const labelOf = (t) => t.windows.find((w) => w.id === t.bindingWindow)?.label ?? t.bindingWindow ?? "";
const other = (tools, name) => tools.find((t) => t.tool !== name);

// The text for the other tool after a role sends one (v1.1 templates).
// A tool without a reset time says "reset unknown" (the other producer agrees).
function otherWhy(o) {
  if (!o || o.state === "unknown") return `${NAMES[o?.tool] ?? "Other"} unknown`;
  const reset = ms(o.resetsAt) === null ? `${labelOf(o)} reset unknown` : `${labelOf(o)} resets ${hhmm(o.resetsAt)}`;
  if (o.state === "at") return `${NAMES[o.tool]} at limit, ${reset}`;
  return `${NAMES[o.tool]} ${pct(o.headroomPercent)}% free, ${reset}`;
}
function otherSummary(o) {
  if (!o || o.state === "unknown") return `${NAMES[o?.tool] ?? "Other"} unknown.`;
  if (ms(o.resetsAt) === null) {
    if (o.state === "at") return `${NAMES[o.tool]} at limit; its ${labelOf(o)} reset time is unknown.`;
    return `${NAMES[o.tool]} has ${pct(o.headroomPercent)}% free; its ${labelOf(o)} reset time is unknown.`;
  }
  if (o.state === "at") return `${NAMES[o.tool]} at limit until its ${labelOf(o)} resets at ${hhmm(o.resetsAt)}.`;
  return `${NAMES[o.tool]} has ${pct(o.headroomPercent)}% free until its ${labelOf(o)} resets at ${hhmm(o.resetsAt)}.`;
}
// The earliest reset among at and near tools with a reset time, or null.
function earliestLimited(tools) {
  return tools.filter((t) => (t.state === "at" || t.state === "near") && ms(t.resetsAt) !== null)
    .sort((a, b) => ms(a.resetsAt) - ms(b.resetsAt))[0] ?? null;
}

export function qualifies(t, need) {
  return (t.state === "ok" || t.state === "near") && typeof t.headroomPercent === "number" && t.headroomPercent >= need;
}

// Which tool each role should start new work on, and until when that holds.
export function route(tools, rules, writtenAtMs) {
  const roles = {};
  const roleNames = ROLES;
  const early = earliestLimited(tools);
  for (const role of roleNames) {
    const spec = rules.roles[role];
    const ok = tools.filter((t) => qualifies(t, spec.needsHeadroom ?? 0));
    let pick = null;
    if (ok.length === 1) pick = ok[0];
    else if (ok.length > 1) {
      pick = ok.find((t) => t.tool === spec.prefer)
        ?? [...ok].sort((a, b) => b.headroomPercent - a.headroomPercent || (a.tool === "claude" ? -1 : b.tool === "claude" ? 1 : 0))[0];
    }
    if (pick) {
      roles[role] = { send: pick.tool, why: `${NAMES[pick.tool]} ${pct(pick.headroomPercent)}% free; ${otherWhy(other(tools, pick.tool))}` };
    } else {
      roles[role] = { send: "none", why: early ? `none qualifies; earliest reset ${NAMES[early.tool]} ${labelOf(early)} ${hhmm(early.resetsAt)}` : "no current data" };
    }
  }
  // validUntil: each sent tool's observedAt + staleAfterSeconds and its expected
  // windows' resets; with no tool sent, writtenAt + staleAfterSeconds.
  const sent = [...new Set(Object.values(roles).map((r) => r.send).filter((s) => s !== "none"))];
  const stale = rules.staleAfterSeconds * 1000;
  const times = [];
  for (const name of sent) {
    const t = tools.find((x) => x.tool === name);
    times.push(ms(t.observedAt) + stale);
    const expected = Array.isArray(rules.expectedWindows?.[name]) ? rules.expectedWindows[name] : t.windows.map((w) => w.id);
    for (const id of expected) {
      const r = ms(t.windows.find((w) => w.id === id)?.resetsAt);
      if (r !== null) times.push(r);
    }
  }
  if (!times.length) times.push(writtenAtMs + stale);
  const order = ROLES.filter((r) => roles[r]);
  const sends = order.map((r) => roles[r].send);
  let summary;
  if (sends.every((s) => s === "none")) {
    summary = early ? `No tool has headroom; earliest reset ${NAMES[early.tool]} ${labelOf(early)} at ${hhmm(early.resetsAt)}.` : "No current data.";
  } else if (sends.every((s) => s === sends[0])) {
    summary = `Send new work to ${NAMES[sends[0]]}. ${otherSummary(other(tools, sends[0]))}`;
  } else {
    summary = `${order.map((r) => (roles[r].send === "none" ? `no ${r} work` : `Send ${r} work to ${NAMES[roles[r].send]}`)).join("; ")}.`;
  }
  return { validUntil: isoZ(Math.min(...times)), roles, summary };
}

// Failures that stop a usage run before its output is read: timeout, failed
// to start, output too large (contract v1.5 item 1).
// Exit 127 with no output is the PATH wrapper's "command not found": the same
// as a CodexBar that did not start.
const notFound = (result) => result.code === 127 && String(result.stdout ?? "") === "";
export function runFailure(outcome) {
  const { result, rejected, elapsedMs = 0, timeoutMs = Infinity } = outcome ?? {};
  if (elapsedMs >= timeoutMs) return "codexbar timeout";
  if (rejected || !result || notFound(result)) return "codexbar failed to start";
  if (String(result.stdout ?? "").length > MAX_OUTPUT) return "codexbar output too large";
  return null;
}

// A finished CodexBar usage run -> { providers } or { error }, at once: the
// caller keeps only this, never the output text or the full parsed JSON.
// With --provider both, CodexBar exits non-zero when one provider fails but
// still prints both entries, so a non-zero exit is parsed like exit 0; only
// output that is not a JSON array then gives "codexbar exit <N>" for both.
export function parseRun(outcome) {
  const failure = runFailure(outcome);
  if (failure) return { error: failure };
  const { code } = outcome.result;
  const out = String(outcome.result.stdout ?? "");
  const exitError = code !== 0 ? `codexbar exit ${code}` : null;
  if (out.includes("\uFFFD")) return { error: exitError ?? "codexbar output not UTF-8" };
  const parsed = parseOutput(out);
  return parsed.error ? { error: exitError ?? parsed.error } : parsed;
}

// The whole cache file from one run. parsed: from parseRun. (run: { stdout }
// or { error } is the same, parsed here; the tests use it.) now: ms;
// writtenAt = now.
export function buildCache({ parsed, run, settings, now: rawNow, host = null, producer = "nightwire", codexbarVersion = null }) {
  const now = wholeSeconds(rawNow);
  const { rules, accounts = {} } = settings;
  const p = parsed ?? (run?.error ? { error: run.error } : parseOutput(run?.stdout));
  const runErr = p.error ?? null;
  const providers = runErr ? {} : p.providers;
  const tools = TOOLS.map((tool) => toolEntry(tool, providers[tool], { rules, accounts, now, runErr }));
  return {
    schema: SCHEMA,
    producer,
    host,
    writtenAt: isoZ(now),
    codexbarVersion,
    rules: {
      nearPercent: rules.nearPercent,
      atPercent: rules.atPercent,
      staleAfterSeconds: rules.staleAfterSeconds,
      expectedWindows: rules.expectedWindows,
      roles: rules.roles,
    },
    tools,
    routing: route(tools, rules, now),
  };
}

// "3m", "2h", "1d" since an ISO time.
export function age(iso, now) {
  const s = Math.max(0, Math.round((now - (ms(iso) ?? now)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// Producer handoff: write only if the settings, read again just before the
// write, still name this producer.
export function stillProducer(settingsText, producer = "nightwire") {
  return mergeSettings(settingsText)?.producer === producer;
}

// A cached percentage as shown: integers as they are, fractions with one
// decimal (41.300000000000004 -> "41.3"). Never rounded to a whole number.
export function percent(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "?";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// What the chip shows. settingsText / cacheText: file contents or null.
// codexbarFound: whether the settings' codexbar command is on PATH (null: not
// checked yet). Modes: hidden, install, schema ("?"), stale, live.
// Every number shown comes from the cache.
export const PAUSED = "Routing paused: data is old";

// settingsText must be read fresh for each view, never kept from before a
// producer run, and settingsAfterText read again after the cache: the cache
// shows only if both reads and cache.producer agree (the handoff guard).
export function readerView({ settingsText, settingsAfterText = settingsText, cacheText, codexbarFound = null, now: rawNow }) {
  const now = wholeSeconds(rawNow);
  const settings = mergeSettings(settingsText);
  if (!settings || settings.producer === "off") return { mode: "hidden" };
  if (settings.producer === "nightwire" && codexbarFound === false) return { mode: "install", url: CODEXBAR_URL };
  if (cacheText == null) return { mode: "hidden" };
  let cache;
  try { cache = JSON.parse(cacheText); } catch { cache = null; }
  if (!isObj(cache) || cache.schema !== SCHEMA) return { mode: "schema", text: "?" };
  // A cache from another producer (a late write after a handoff) is not shown.
  if (cache.producer !== settings.producer || mergeSettings(settingsAfterText)?.producer !== settings.producer) return { mode: "nodata", text: "no data" };
  const stale = (num(cache.rules?.staleAfterSeconds, settings.rules.staleAfterSeconds)) * 1000;
  const validUntil = ms(cache.routing?.validUntil);
  const allStale = validUntil === null || now > validUntil;
  // Window rows for the popup: label, used share, reset time. A stale tool
  // shows "?" for every share; only the reset times stay.
  const rows = (list, old) => (Array.isArray(list) ? list : []).filter(isObj).map((w) => ({
    label: typeof w.label === "string" ? w.label : typeof w.id === "string" ? w.id : "",
    used: old ? "?" : percent(w.usedPercent),
    resetsAt: typeof w.resetsAt === "string" ? w.resetsAt : null,
  }));
  const tools = TOOLS.map((tool) => {
    const t = (Array.isArray(cache.tools) ? cache.tools : []).find((x) => isObj(x) && x.tool === tool);
    if (!t) return { tool, name: NAMES[tool], state: "unknown", text: "?", stale: allStale, age: null, plan: null, windows: [], extraWindows: [], error: null };
    const observed = ms(t.observedAt);
    // Stale by age. A fresh unknown tool (no observedAt, e.g. a CodexBar error) is not stale.
    const old = allStale || (observed !== null && now > observed + stale);
    const known = !old && t.state !== "unknown" && typeof t.headroomPercent === "number";
    return {
      tool,
      name: NAMES[tool],
      state: known ? t.state : "unknown",
      text: known ? `${percent(t.headroomPercent)}%` : "?",
      stale: old,
      age: observed === null ? null : age(t.observedAt, now),
      plan: typeof t.plan === "string" ? t.plan : null,
      windows: rows(t.windows, old),
      extraWindows: rows(t.extraWindows, old),
      error: typeof t.error === "string" ? t.error : null,
    };
  });
  // Any stale tool, or a stale cache, pauses the routing text: no why, no summary.
  if (allStale) return { mode: "stale", age: age(cache.writtenAt, now), tools, paused: PAUSED, summary: null, roles: [] };
  if (tools.some((t) => t.stale)) return { mode: "live", age: age(cache.writtenAt, now), tools, paused: PAUSED, summary: null, roles: [] };
  const routing = isObj(cache.routing) ? cache.routing : {};
  return {
    mode: "live",
    age: age(cache.writtenAt, now),
    tools,
    paused: null,
    summary: typeof routing.summary === "string" ? routing.summary : null,
    roles: ROLES.filter((r) => isObj(routing.roles?.[r])).map((r) => ({ role: r, send: routing.roles[r].send, why: routing.roles[r].why })),
  };
}

// The chip's one line: "Claude 41% · Codex 89%".
export function chipText(view) {
  if (view.mode === "install") return "Install CodexBar";
  if (view.mode === "schema") return "?";
  if (view.mode === "nodata") return "no data";
  return view.tools.map((t) => `${t.name} ${t.text}`).join(" · ");
}

// How to open a link on this computer (same as the Exchange mod's opener).
export function opener(platform, link) {
  let url;
  try { url = new URL(String(link)); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (platform === "windows") return { command: "explorer.exe", args: [url.href] };
  if (platform === "macos") return { command: "open", args: [url.href] };
  return { command: "xdg-open", args: [url.href] };
}

// The shell script that writes the cache: a temp file in the same folder,
// created 0600 (umask 077), then renamed over the cache. Run it as
// sh -c SCRIPT sh <text> <dir> <file>; the text goes as an argument, never
// through a log.
export const WRITE_SCRIPT = 'umask 077; mkdir -p "$2" && tmp="$2/.$3.$$.tmp" && printf "%s\\n" "$1" > "$tmp" && chmod 600 "$tmp" && mv -f "$tmp" "$2/$3" || { rm -f "$tmp"; exit 1; }';
// The run lock shared by every copy of this mod (contract v1.3 item 2):
// { owner, expiresAt }. It is held until expiresAt (start + 2 x this run's
// timeoutSeconds + 30 s: the usage and --version calls each take up to the
// timeout), whatever the other copy's settings say, and only its owner
// clears it.
export const newLock = (owner, startMs, timeoutSeconds) => ({ owner, expiresAt: startMs + (2 * timeoutSeconds + 30) * 1000 });
export const lockHeld = (lock, now) => isObj(lock) && typeof lock.expiresAt === "number" && now < lock.expiresAt;
export const mayClear = (lock, owner) => isObj(lock) && lock.owner === owner;

// The PATH every CodexBar call runs with (contract v1.6): the folder of an
// absolute codexbar setting, $HOME/.local/bin, /opt/homebrew/bin,
// /usr/local/bin, the inherited PATH, then /usr/bin, /bin, /usr/sbin, /sbin;
// empty and repeated entries dropped. CodexBar's claude child gets only the
// inherited PATH, which under a GUI app lacks Homebrew (node, for one).
// An empty HOME adds no home entry. The folder of "/codexbar" is "/".
export function buildPath(codexbar, home, inherited) {
  const out = [];
  const add = (d) => { if (d && !out.includes(d)) out.push(d); };
  const cmd = String(codexbar ?? "");
  if (cmd.startsWith("/")) add(cmd.slice(0, cmd.lastIndexOf("/")) || "/");
  if (home) add(`${home}/.local/bin`);
  add("/opt/homebrew/bin");
  add("/usr/local/bin");
  for (const d of String(inherited ?? "").split(":")) add(d);
  for (const d of ["/usr/bin", "/bin", "/usr/sbin", "/sbin"]) add(d);
  return out.join(":");
}

// Herdr's exec takes no environment, so each CodexBar call runs as
// sh -c RUN_SCRIPT sh <codexbar> <args...>: the script builds the same PATH
// as buildPath from $HOME and $PATH, exports it, and execs the command. The
// codexbar setting is only ever an argument, never part of the script text.
// v1.6 addendum: an empty or missing USER becomes the login name (id -un),
// and an empty or missing LOGNAME becomes USER; set values are kept. Claude
// Code's Keychain lookup needs USER. No other variable changes.
// A missing command (bare or absolute) exits 127 with no output (see runFailure).
// Relative settings with a slash add no folder.
const PATH_LINES = [
  'set -f; p=""',
  'add() { case "$1" in "") return 0;; esac; case ":$p:" in *":$1:"*) return 0;; esac; p="${p:+$p:}$1"; }',
  'case "$1" in /*) d="${1%/*}"; add "${d:-/}";; esac',
  'case "$HOME" in "") ;; *) add "$HOME/.local/bin";; esac',
  'add /opt/homebrew/bin; add /usr/local/bin',
  'IFS=:; for d in $PATH; do add "$d"; done; unset IFS',
  'for d in /usr/bin /bin /usr/sbin /sbin; do add "$d"; done',
  'PATH=$p; export PATH',
];
export const RUN_SCRIPT = [
  ...PATH_LINES,
  'USER="${USER:-$(id -un)}"; LOGNAME="${LOGNAME:-$USER}"; export USER LOGNAME',
  'command -v -- "$1" >/dev/null 2>&1 || exit 127',
  'exec "$@"',
].join("\n");
export const runArgs = (codexbar, args) => ["-c", RUN_SCRIPT, "sh", codexbar, ...args];

// Is a command on PATH (or an executable path)? sh -c SCRIPT sh <command>.
// Same PATH as the CodexBar calls, so the chip and the producer agree on
// whether CodexBar is installed.
export const FOUND_SCRIPT = [...PATH_LINES, 'command -v -- "$1" >/dev/null 2>&1'].join("\n");
