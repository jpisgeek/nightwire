import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, terminals, agents, theme, run, shared, setShared, nextCommand } from "herdr";
import { machineChip, machineInfo } from "./machine.js";

import { backgrounds, backgroundIndex, cycleBackground } from "./backgrounds.js";

const SUB_SHOWN = 2; // sub-agent chips per card before "+N"

// Sub-agents (terminals an agent started with `hc run`) have no pane, so the
// pane chips never show them. Collect every live descendant of this tab's
// pane terminals, nearest first, using the `parent` herdr-core records.
// A sub-agent that was given a pane (Keep in its peek) has its own tab card,
// so it and its descendants are left out here; `paned` is every pane terminal.
function subAgents(group, all, paned) {
  let frontier = new Set(group.map(p => p.terminal).filter(Boolean));
  const seen = new Set([...paned, ...frontier]);
  const out = [];
  for (let depth = 0; depth < 4 && frontier.size; depth++) {
    const next = all.filter(x => x.state === "live" && frontier.has(x.parent) && !seen.has(x.address));
    next.forEach(x => seen.add(x.address));
    out.push(...next);
    frontier = new Set(next.map(x => x.address));
  }
  return out;
}

const statusWord = (s) => (s === "blocked" ? "Needs you" : s || "Running");

// How long a blocked agent has waited, from when its status last changed:
// "<1 min", "4 min", "1 h 5 min". Null when the time is unknown.
function waited(ms, now) {
  if (!ms) return null;
  const min = Math.floor(Math.max(0, now - ms) / 60000);
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

// When each blocked terminal became blocked. agents() gives `since` for agents
// in panes. Sub-agents without a pane are not in agents(), and their record's
// `status_ms` can be missing here, so the first time this panel saw them
// blocked stands in (kept in `stamps`, which the caller saves).
function blockedAt(all, stamps, now) {
  const since = new Map(agents().map(a => [a.address, a.since]));
  const at = new Map();
  let changed = false;
  for (const x of all) {
    if (x.status !== "blocked") {
      if (x.address in stamps) { delete stamps[x.address]; changed = true; }
      continue;
    }
    const known = since.get(x.address) || x.status_ms;
    if (!known && !(x.address in stamps)) { stamps[x.address] = now; changed = true; }
    at.set(x.address, known || stamps[x.address]);
  }
  return { at, changed };
}

// Blocked helpers first (longest wait first), so the "+N" never hides one.
function blockedFirst(subs, at) {
  const rank = (x) => (x.status === "blocked" ? 1 : 0);
  return [...subs].sort((a, b) => rank(b) - rank(a) || (rank(a) ? (at.get(a.address) ?? 0) - (at.get(b.address) ?? 0) : 0));
}

export default class Fleet extends View {
  init(_props, cx) {
    // When this panel first saw each sub-agent blocked, kept across reloads.
    try { this.stamps = JSON.parse(localStorage.getItem("blocked") ?? "{}"); } catch { this.stamps = {}; }
    if (!this.stamps || typeof this.stamps !== "object" || Array.isArray(this.stamps)) this.stamps = {};
    // Redraw each 30 s, so "Needs you · N min" counts up without other changes.
    cx.timer.every(30000, (cx) => cx.notify());
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "background-next") cycleBackground(1);
        if (command === "background-prev") cycleBackground(-1);
      }
    });
  }
  button(t, id, text, on, action) {
    return div().id(id).px(8).py(3).rounded(6).text_size(10.5)
      .bg(on ? t.selected : "#00000000").text_color(on ? t.foreground : t.dim)
      .cursor_pointer().hover(el => el.bg(t.hover)).on_click(action).child(text);
  }
  // One quiet row under the pane chips: a sub-agent's name, its `role` label
  // if it has one, and a status dot. Click peeks at it without giving it a pane.
  // A blocked one also shows how long it has waited.
  subRow(t, tab, subs, names, at, now) {
    if (!subs.length) return div();
    const chip = (x) => {
      const name = x.name || x.template || x.program?.name || x.address;
      const role = x.labels?.role;
      const parent = names.get(x.parent) || x.parent;
      const wait = x.status === "blocked" ? waited(at.get(x.address), now) : null;
      return h_flex().id(`fleet-sub-${x.address}`).flex_none().max_w(wait ? 132 : 96).h(16).px(5).gap(4).items_center()
        .rounded(5).bg(wait ? t.blocked + "26" : "#1a1a1c88").cursor_pointer().hover(el => el.bg(t.hover))
        .tooltip(`${name}${role ? ` · ${role}` : ""} · ${statusWord(x.status)}${wait ? ` for ${wait}` : ""}\n${x.address}, started by ${parent}`)
        .on_click(() => run("terminal.peek", { terminal: x.address }))
        .child(div().size(5).flex_none().rounded_full().bg(t[x.status] ?? t.dim))
        .child(div().min_w(0).truncate().text_size(9.5).text_color(t.muted).child(role ? `${role}: ${name}` : name))
        .when(wait, el => el.child(div().flex_none().text_size(9).text_color(t.blocked).child(wait)));
    };
    const extra = subs.length - SUB_SHOWN;
    return h_flex().id(`fleet-subs-${tab.id}`).gap(4).items_center()
      .child(div().flex_none().text_size(9.5).text_color(t.dim).child("↳"))
      .children(subs.slice(0, SUB_SHOWN).map(chip))
      .when(extra > 0, el => el.child(div().id(`fleet-subs-more-${tab.id}`).flex_none().text_size(9.5).text_color(t.dim)
        .tooltip(subs.slice(SUB_SHOWN).map(x => x.name || x.address).join("\n")).child(`+${extra}`)));
  }

  render() {
    const t = theme();
    const allSpaces = spaces();
    const allPanes = panes();
    const allTerminals = terminals();
    const names = new Map(allTerminals.map(item => [item.address, item.name]));
    const now = Date.now();
    const { at, changed } = blockedAt(allTerminals, this.stamps, now);
    if (changed) {
      try { localStorage.setItem("blocked", JSON.stringify(this.stamps)); } catch { /* the stamps live until a reload */ }
    }
    const paned = allPanes.map(p => p.terminal).filter(Boolean);
    const current = shared("nightwire.fleet.current") === true;
    const collapsed = shared("nightwire.fleet.collapsed") === true;
    const list = (current ? allSpaces.filter(s => s.active) : allSpaces).flatMap(space =>
      space.tabs.map(tab => ({ space, tab, panes: allPanes.filter(p => p.tab === tab.id) })));
    const count = agents().length;
    const bgIndex = backgroundIndex();
    const bgLabel = bgIndex < 0 ? "Background" : `${bgIndex + 1}/${backgrounds.length} · ${backgrounds[bgIndex].name}`;
    const header = h_flex().h(30).flex_none().items_center().gap(8)
      .child(div().text_size(10.5).font_semibold().text_color(t.ansi5).child("FLEET PLACEMENT"))
      .child(div().text_size(10).text_color(t.dim).child(`${count} agents · machine / space / session / pane`))
      .child(div().flex_1())
      .child(this.button(t, "background-prev", "‹", false, () => cycleBackground(-1)))
      .child(this.button(t, "background-next", bgLabel + " ›", false, () => cycleBackground(1)))
      .child(this.button(t, "fleet-all", "All spaces", !current, () => setShared("nightwire.fleet.current", false)))
      .child(this.button(t, "fleet-current", "This space", current, () => setShared("nightwire.fleet.current", true)))
      .child(this.button(t, "fleet-collapse", collapsed ? "Expand" : "Collapse", false, () => {
        setShared("nightwire.fleet.collapsed", !collapsed);
        run("layout.resize", { id: "fleet", px: collapsed ? 174 : 40 });
      }));
    const view = v_flex().size_full().px(12).pb(collapsed ? 0 : 8).gap(4).child(header);
    if (collapsed) return view;
    return view.child(h_flex().id("fleet-scroll").flex_1().min_h(0).gap(8).overflow_x_scrollbar()
      .children(list.map(({space, tab, panes: group}) => v_flex()
        .w(240).flex_none().p(8).gap(4).rounded(10)
        .border_1().border_color(space.active && tab.active ? t.ansi5 : t.border)
        .bg(space.active && tab.active ? "#27292db8" : "#111113aa")
        .child(h_flex().items_center().gap(6)
          .child(machineChip(t, space.machine, `fleet-machine-${tab.id}`))
          .child(div().id(`fleet-space-${tab.id}`).flex_1().min_w(0).truncate().text_size(10.5)
            .text_color(t.muted).tooltip(`${machineInfo(space.machine).host} / ${space.name}`).child(space.name)))
        .child(div().id(`fleet-tab-${tab.id}`).truncate().text_size(11.5).font_medium()
          .text_color(t.foreground).tooltip(tab.name).child(tab.named ? tab.name : `Session ${tab.name}`))
        .child(h_flex().gap(4).flex_wrap().children(group.map((p, index) => {
          const name = p.name || names.get(p.terminal) || p.program?.name || p.mod || "Terminal";
          const wait = p.status === "blocked" ? waited(at.get(p.terminal), now) : null;
          const status = p.status === "blocked" ? `Needs you${wait ? ` · ${wait}` : ""}` : p.status || (p.mod ? "Panel" : "Shell");
          return v_flex().id(`fleet-pane-${p.pane}`).flex_1().min_w(85).px(7).py(5).gap(3).rounded(7)
            .bg(p.focused ? "#313338bb" : "#1a1a1caa")
            .border_1().border_color(p.focused ? t.accent : "#50545c66")
            .cursor_pointer().hover(el => el.bg(t.hover))
            .tooltip(`${machineInfo(space.machine).host} / ${space.name} / ${tab.name} / P${index+1}\n${name} · ${status}\n${p.cwd || ""}`)
            .on_click(() => {
              run("space.select", {id: space.id});
              run("tab.select", {id: tab.id});
              run("layout.select", {stack: "main-stack", child: "work"});
              run("pane.focus", {pane: p.pane});
            })
            .child(h_flex().gap(4).items_center()
              .child(div().text_size(9).text_color(p.focused ? t.accent : t.dim).child(`P${index+1}`))
              .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.foreground).child(name)))
            .child(div().text_size(9).text_color(t[p.status] ?? t.dim).child(status));
        })))
        .child(this.subRow(t, tab, blockedFirst(subAgents(group, allTerminals, paned), at), names, at, now))))
      .when(list.length === 0, el => el.child(div().text_color(t.dim).child("No panes in this space"))));
  }
}
