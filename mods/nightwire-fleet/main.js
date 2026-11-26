import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { spaces, panes, terminals, agents, theme, run, shared, setShared, nextCommand } from "herdr";
import { machineChip, machineInfo } from "./machine.js";

import { backgrounds, backgroundIndex, cycleBackground } from "./backgrounds.js";

export default class Fleet extends View {
  init(_props, cx) {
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
  render() {
    const t = theme();
    const allSpaces = spaces();
    const allPanes = panes();
    const names = new Map(terminals().map(item => [item.address, item.name]));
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
          const status = p.status === "blocked" ? "Needs you" : p.status || (p.mod ? "Panel" : "Shell");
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
        })))))
      .when(list.length === 0, el => el.child(div().text_color(t.dim).child("No panes in this space"))));
  }
}
