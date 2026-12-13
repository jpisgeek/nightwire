// The bottom line: where this workstream lives, its branch, the agents, the
// side panels, and the key that opens the palette. Quiet enough to read as a
// footnote.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, spaces, agents, terminals, theme, run, window, keys, layout, openOverlay, props, nextCommand, appHome, home, exec, readTextFile, shared, setShared, setBadge } from "herdr";
import { machineChip, machineInfo } from "./machine.js";
import * as S from "./subscriptions.js";

const I = (name) => `mods/workspace-chrome/${name}.svg`;

// The Exchange panel only appears once ~/.config/herdr-app/nightwire-exchange.json
// names a repo. This bar is always shown, so it checks for that file and tells
// the other mods (the More menu) through shared state.
const EXCHANGE_KEY = "nightwire.exchange.configured";
async function exchangeConfigured() {
  const text = await readTextFile(appHome() + "/nightwire-exchange.json").catch(() => null);
  try {
    return typeof JSON.parse(text ?? "null")?.path === "string";
  } catch {
    return false;
  }
}

// Subscriptions (optional): ~/.config/herdr-app/nightwire-subscriptions.json
// turns it on. With producer "nightwire" this mod runs CodexBar and writes the
// cache; whichever producer is set, the chip reads only the cache. The
// logic, and what each state means, is in subscriptions.js.
const SUB_LOCK = "nightwire.subscriptions.running";
const settingsPath = () => appHome() + "/" + S.SETTINGS_FILE;
const cacheDir = () => home() + "/" + S.CACHE_DIR;
const cachePath = () => cacheDir() + "/" + S.CACHE_FILE;

// One timed CodexBar run. Herdr's exec takes the timeout (ms, at most 10 min);
// runError also counts a run that lasted the whole timeout as a timeout.
// Herdr's exec takes no environment, so the call goes through sh with the
// v1.6 PATH (S.RUN_SCRIPT); the codexbar setting is passed as an argument.
async function timedExec(command, args, timeoutMs) {
  const start = Date.now();
  let result = null;
  let rejected = false;
  try { result = await exec("sh", S.runArgs(command, args), { timeout: timeoutMs }); } catch { rejected = true; }
  return { result, rejected, elapsedMs: Date.now() - start, timeoutMs };
}

// Producer A: run CodexBar once and write the cache. CodexBar's output is
// parsed and cut down to the permitted fields in the same expression that
// receives it (parseRun), so neither the text nor the full parsed JSON is held
// across a later await. Nothing of it is logged.
// The whole run fits inside its lock (start + 2 x timeoutSeconds + 30 s):
// usage and --version each take the timeout, the rest share the 30 s, and a
// run near its lock's expiry does not write. The settings are read again
// before each CodexBar call; if they no longer name this producer, it stops.
const stillNightwire = async () => S.stillProducer(await readTextFile(settingsPath()).catch(() => null));
async function produce(settings, lock) {
  const timeoutMs = settings.timeoutSeconds * 1000;
  if (!(await stillNightwire())) return false;
  const parsed = S.parseRun(await timedExec(settings.codexbar, S.usageArgs(), timeoutMs));
  if (!(await stillNightwire())) return false;
  const codexbarVersion = S.versionOf(await timedExec(settings.codexbar, S.versionArgs(), timeoutMs));
  const host = await exec("hostname", [], { timeout: 5000 }).then((r) => (r.code === 0 ? r.stdout.trim() || null : null)).catch(() => null);
  const cache = S.buildCache({ parsed, settings, now: Date.now(), host, producer: "nightwire", codexbarVersion });
  const text = JSON.stringify(cache, null, 2);
  // Handoff: write only if the settings still name this producer. Nothing
  // else async happens between this check and the rename but the temp write.
  const still = S.stillProducer(await readTextFile(settingsPath()).catch(() => null));
  if (!still || Date.now() >= lock.expiresAt - 10000) return false;
  const res = await exec("sh", ["-c", S.WRITE_SCRIPT, "sh", text, cacheDir(), S.CACHE_FILE], { timeout: 10000 }).catch(() => null);
  return res?.code === 0;
}

async function codexbarFound(command) {
  const res = await exec("sh", ["-c", S.FOUND_SCRIPT, "sh", command], { timeout: 5000 }).catch(() => null);
  return res ? res.code === 0 : false;
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Agents waiting on you, counted as the Agents list's "Needs you" counts them:
// blocked agents, plus their live helpers that are blocked or errored.
function needYou(list, all) {
  const listed = new Set(list.map((a) => a.address));
  const waiting = new Set(list.filter((a) => a.status === "blocked").map((a) => a.address));
  const visit = (addr) => {
    for (const k of all.filter((x) => x.parent === addr && x.state === "live")) {
      if (!listed.has(k.address) && (k.status === "blocked" || k.status === "error")) waiting.add(k.address);
      visit(k.address);
    }
  };
  list.forEach((a) => visit(a.address));
  return waiting.size;
}

export default class JasonNeonStatus extends View {
  init(_props, cx) {
    this.sub = { mode: "hidden" };
    if (checking()) return;
    this.part = props()?.part ?? null;
    cx.spawn(async (cx) => this.subTick(cx));
    cx.timer.every(15000, (cx) => cx.spawn(async (cx) => this.subTick(cx)));
    if (this.part) return;
    const probe = async () => {
      const ok = await exchangeConfigured();
      if (ok !== (shared(EXCHANGE_KEY) === true)) setShared(EXCHANGE_KEY, ok);
    };
    cx.spawn(async () => probe());
    cx.timer.every(30000, (cx) => cx.spawn(async () => probe()));
    // Herdr delivers commands only to visible mods, so listen outside the sidebar.
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand().catch(() => null);
        if (command === null) return;
        if (command !== "toggle-sidebar") continue;
        if (find(layout(), "sidebar")?.hidden) {
          run("layout.show", { id: "sidebar" });
        } else {
          run("nightwire-sidebar.toggle");
        }
      }
    });
  }

  // Read the settings and cache; on the bar copy, also run the producer when due.
  async subTick(cx) {
    const settingsText = await readTextFile(settingsPath()).catch(() => null);
    const settings = S.mergeSettings(settingsText);
    let found = this.found ?? null;
    if (settings?.producer === "nightwire") {
      const recheck = settings.codexbar !== this.foundFor || Date.now() - (this.foundAt ?? 0) > 300000;
      if (recheck) {
        found = await codexbarFound(settings.codexbar);
        Object.assign(this, { found, foundFor: settings.codexbar, foundAt: Date.now() });
      }
      const due = Date.now() - (this.lastRun ?? 0) >= settings.intervalSeconds * 1000;
      // One run at a time, across every copy of this mod. The check and the
      // claim happen with no await between them.
      if (!this.part && found && due && !this.running && !S.lockHeld(shared(SUB_LOCK), Date.now())) {
        const owner = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        const lock = S.newLock(owner, Date.now(), settings.timeoutSeconds);
        this.running = true;
        this.lastRun = Date.now();
        setShared(SUB_LOCK, lock);
        try { await produce(settings, lock); } finally {
          this.running = false;
          if (S.mayClear(shared(SUB_LOCK), owner)) setShared(SUB_LOCK, null);
        }
      }
    }
    await this.subRefresh(cx, found);
  }

  // The chip's view: the settings are read fresh here, right before the
  // cache, never reused from before a producer run (the handoff guard).
  async subRefresh(cx, found) {
    const settingsText = await readTextFile(settingsPath()).catch(() => null);
    const on = S.mergeSettings(settingsText);
    const cacheText = on && on.producer !== "off" ? await readTextFile(cachePath()).catch(() => null) : null;
    const settingsAfterText = await readTextFile(settingsPath()).catch(() => null);
    this.sub = S.readerView({ settingsText, settingsAfterText, cacheText, codexbarFound: found, now: Date.now() });
    cx.notify();
  }

  openCodexBar() {
    const how = S.opener(window()?.platform ?? "linux", S.CODEXBAR_URL);
    if (how) exec(how.command, how.args, { timeout: 15000 }).catch(() => null);
  }

  subColor(t, state) {
    return { ok: t.done, near: t.ansi3 ?? t.working, at: t.blocked }[state] ?? t.dim;
  }

  // The chip: "Claude 41% · Codex 89%", each coloured by state, grey "?" when unknown or stale.
  subChip(t) {
    const v = this.sub;
    if (v.mode === "hidden") return null;
    const el = h_flex().id("status-subscriptions").flex_none().gap(6).items_center().cursor_pointer()
      .font_family("Geist Mono").text_size(10.5).hover((s) => s.text_color(t.muted));
    if (v.mode === "install") {
      return el.tooltip(`Subscriptions need CodexBar: ${S.CODEXBAR_URL}`).on_click(() => this.openCodexBar())
        .child(div().text_color(t.dim).child(S.chipText(v)));
    }
    if (v.mode === "schema") return el.tooltip("Subscription cache has an unknown format").child(div().child("?"));
    if (v.mode === "nodata") return el.tooltip("The cache is from another producer than the settings name").child(div().child(S.chipText(v)));
    const tip = v.mode === "stale" ? `${v.paused} (written ${v.age} ago)` : v.paused ?? v.summary ?? "Subscriptions";
    el.tooltip(tip).on_click(() => openOverlay({ mod: "nightwire-status", kind: "popup", width: 360, height: 330, props: { part: "subscriptions" } }));
    v.tools.forEach((tool, i) => {
      if (i) el.child(div().text_color(t.dim).child("·"));
      el.child(div().text_color(t.dim).child(tool.name));
      el.child(div().text_color(tool.text === "?" ? t.dim : this.subColor(t, tool.state)).child(tool.text));
    });
    if (v.mode === "stale") el.child(div().text_color(t.dim).child(v.age));
    return el;
  }

  // The popup: each tool's windows, reset times and plan, the summary and role hints.
  subPopup(t) {
    const v = this.sub;
    const when = (iso) => {
      const d = new Date(iso ?? "");
      if (!Number.isFinite(d.getTime())) return "";
      return d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
    };
    const box = v_flex().id("subscriptions-popup").size_full().p(12).gap(8).bg(t.popover).text_color(t.foreground).text_size(11.5).overflow_y_scroll();
    if (v.mode !== "live" && v.mode !== "stale") return box.child(div().text_color(t.dim).child(v.mode === "install" ? "Install CodexBar to see subscriptions." : "No subscription data."));
    for (const tool of v.tools) {
      box.child(h_flex().gap(6).items_center()
        .child(div().font_semibold().child(tool.name))
        .child(div().font_family("Geist Mono").text_color(tool.text === "?" ? t.dim : this.subColor(t, tool.state)).child(tool.text === "?" ? "?" : `${tool.text} free`))
        .when(Boolean(tool.plan), (el) => el.child(div().text_color(t.dim).child(tool.plan)))
        .when(Boolean(tool.error), (el) => el.child(div().text_color(t.dim).child(tool.error)))
        .when(tool.stale && Boolean(tool.age), (el) => el.child(div().text_color(t.dim).child(`${tool.age} old`))));
      for (const w of [...(tool.windows ?? []), ...(tool.extraWindows ?? [])]) {
        box.child(h_flex().pl(10).gap(8).font_family("Geist Mono").text_size(10.5).text_color(t.dim)
          .child(div().w(90).truncate().child(w.label))
          .child(div().w(70).child(w.used === "?" ? "?" : `${w.used}% used`))
          .child(div().child(when(w.resetsAt) ? `resets ${when(w.resetsAt)}` : "reset unknown")));
      }
    }
    if (v.paused) return box.child(div().pt(4).border_t_1().border_color(t.border).text_color(t.dim).child(v.mode === "stale" ? `${v.paused}: written ${v.age} ago.` : `${v.paused}.`));
    if (v.summary) box.child(div().pt(4).border_t_1().border_color(t.border).child(v.summary));
    for (const r of v.roles ?? []) {
      box.child(h_flex().gap(6).text_size(10.5)
        .child(div().w(60).text_color(t.dim).child(r.role))
        .child(div().w(50).font_family("Geist Mono").child(r.send === "none" ? "none" : S.NAMES[r.send] ?? r.send))
        .child(div().flex_1().min_w(0).text_color(t.dim).truncate().child(r.why ?? "")));
    }
    return box.child(div().text_size(10).text_color(t.dim).child(`Updated ${v.age} ago · CodexBar`));
  }

  // The palette key as actually bound, not a hardcoded one.
  hint() {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const bound = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = bound && bound.keys.endsWith("--") ? [...bound.keys.slice(0, -2).split("-"), "-"] : bound?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  // A side panel: the same switch the tab bar offers, as a quiet word here.
  panel(t, id, label, icon, open, active) {
    return h_flex()
      .id(`status-${id}`)
      .h_full()
      .px(8)
      .gap(5)
      .flex_none()
      .items_center()
      .text_size(10.5)
      .text_color(open && active ? t.foreground : t.dim)
      .when(open && active, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`${label} panel`)
      .on_click(() => {
        if (open && active) {
          run("layout.hide", { id: "panel" });
          return;
        }
        run("layout.select", { stack: "panel-body", child: id });
        run("layout.show", { id: "panel" });
      })
      .child(svg(icon).size(12).flex_none().text_color(t.dim))
      .child(div().child(label));
  }

  render() {
    const t = theme();
    if (this.part === "subscriptions") return this.subPopup(t);
    const space = spaces().find((s) => s.active);
    const list = agents();
    const needs = needYou(list, terminals());
    // The Dock icon and the sidebar carry the same count; the badge clears at zero.
    if (!checking() && needs !== this.badge) {
      this.badge = needs;
      setBadge(needs ? String(needs) : null);
      setShared("nightwire.needYou", needs);
    }
    const working = list.filter((a) => a.status === "working").length;
    const root = layout();
    const atHome = find(root, "main-stack")?.active === "home";
    const tab = space?.tabs.find((item) => item.active)?.id;
    // This bar stays visible while Home is hidden, so it also sees native tab changes.
    if (atHome && this.atHome && tab && tab !== this.tab) {
      run("layout.select", { stack: "main-stack", child: "work" });
    } else if (atHome && !this.atHome) {
      run("nightwire-home.focus");
    }
    this.atHome = atHome;
    this.tab = tab;
    const panel = find(root, "panel");
    const body = find(root, "panel-body");
    const open = Boolean(panel && !panel.hidden);
    return h_flex()
      .size_full()
      .px(16)
      .gap(14)
      .items_center()
      .bg(t.canvas)
      .text_size(11.5)
      .text_color(t.dim)
      .child(h_flex().flex_1().min_w(0).gap(12).items_center().font_family("Geist Mono").text_size(10.5)
        .child(h_flex().id("status-machine").min_w(0).gap(6).items_center().tooltip(space?.machine ? "Another machine" : "This computer")
          .child(svg(space?.machine ? I("server") : I("monitor")).size(12).flex_none().text_color(t.dim))
          .child(machineChip(t, space?.machine))
          .child(div().min_w(0).truncate().child(machineInfo(space?.machine).host)))
        .when(Boolean(space?.branch), (el) => el.child(h_flex().id("status-branch").min_w(0).gap(6).items_center().tooltip(space.branch)
          .child(svg(I("branch")).size(12).flex_none().text_color(t.dim))
          .child(div().min_w(0).truncate().child(space.branch)))))
      .when(this.sub.mode !== "hidden", (el) => el.child(this.subChip(t)))
      .child(h_flex().id("status-agent-count").flex_none().gap(6).items_center().cursor_pointer()
        .hover((s) => s.text_color(t.muted))
        .tooltip("Agents, with their state and pins")
        .on_click(() => openOverlay({ mod: "nightwire-agent-list", kind: "dialog", width: 420, height: 560 }))
        .child(div().size(5).rounded_full().bg(needs ? t.blocked : working ? t.working : t.input)
          .when(needs > 0, (el) => el.size(7).loop("opacity", { from: 0.2, to: 1, period: 900 }))
          .when(!needs && working > 0, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1300 })))
        .child(div().font_family("Geist Mono").text_size(10.5).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`))
        .when(needs > 0, (el) => el.child(div().text_color(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 900 }).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(h_flex().flex_none().h(20).rounded(6).border_1().border_color(t.border).overflow_hidden()
        .child(this.panel(t, "files", "Files", "mods/files/file.svg", open, body?.active === "files"))
        .child(this.panel(t, "changes", "Changes", "mods/workspace-chrome/git-compare.svg", open, body?.active === "changes"))
        .when(shared(EXCHANGE_KEY) === true && Boolean(find(root, "exchange")), (el) =>
          el.child(this.panel(t, "exchange", "Exchange", I("archive"), open, body?.active === "exchange")))
        .when(Boolean(find(root, "agents")), (el) => el.child(this.panel(t, "agents", "Agents", I("circle-check"), open, body?.active === "agents"))))
      .child(div().id("nightwire-palette").flex_none().cursor_pointer().hover((s) => s.text_color(t.muted)).on_click(() => run("app.palette")).child(this.hint()));
  }
}
