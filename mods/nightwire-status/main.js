// The bottom line: where this workstream lives, its branch, the agents, the
// side panels, and the key that opens the palette. Quiet enough to read as a
// footnote.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, spaces, agents, terminals, theme, run, window, keys, layout, openOverlay, nextCommand, appHome, readTextFile, shared, setShared, setBadge } from "herdr";
import { machineChip, machineInfo } from "./machine.js";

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
    if (checking()) return;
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
