import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, openOverlay, closeOverlay, checking, theme, window, shared, setShared, layout, settings, updates, nextCommand } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Tells the panel it was opened on purpose, so it takes the keyboard (my-files listens).
// Hocus geometry the tab foot lines up with: the tab bar's height, the panes area's left
// edge (work-gutter), its radius, and how far its border + padding go before the panes.
const BAR = 32, AREA_X = 8, AREA_RADIUS = 18, AREA_DEPTH = 8, GAP = 2, EAR = 8;

function opened(id) { if (id === "files") setShared("my-files.focus", Date.now()); }

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.widths = {};
    this.hovered = null;
    this.foot = null; this.footKey = null;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // Keys: "my-tabs.files" / "my-tabs.changes" act like the tab bar's panel buttons.
    cx.spawn(async cx => {
      for (;;) {
        const c = await nextCommand();
        if (c === "files" || c === "changes") this.togglePanel(c);
        cx.notify();
      }
    });
  }

  togglePanel(id) {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === id) run("layout.hide", { id: "panel" });
    else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); opened(id); }
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // The tab can't draw below its block, so a frameless window under the active tab
  // (my-tab-foot) covers the panes area's top line there and its rounded corner.
  placeFoot(shown, padding, w) {
    if (checking()) return;
    const zoom = settings().zoom ?? 1;
    const i = shown.findIndex(c => c.active);
    let spec = null;
    if (i >= 0 && shown.slice(0, i + 1).every(c => this.widths[c.id])) {
      // Everything in whole device pixels, so the foot's lines land on the layout's lines.
      const d = v => Math.round(v * zoom);
      // Tab widths come in whole device px; GPUI puts each tab at the previous one's right edge plus
      // the zoomed gap, rounded each time (rounding once at the end drifts by a pixel).
      let left = d(padding);
      for (const c of shown.slice(0, i)) left = Math.round(left + this.widths[c.id] + GAP * zoom);
      const right = left + Math.round(this.widths[shown[i].id]), line = d(BAR), ear = d(EAR);
      spec = {
        x: left - ear, y: line - ear, zoom, ear, tab: right - left,
        first: i === 0 && padding === AREA_X,
        depth: d(BAR + AREA_DEPTH + 1) - line - 1,   // down to just above the panes
        side: d(AREA_X + AREA_DEPTH + 1) - left - 1, // across to just left of the panes
        corner: d(AREA_RADIUS) + 1,
      };
    }
    const key = spec && w?.visible !== false ? JSON.stringify(spec) : null;
    if (key === this.footKey) return;
    this.footKey = key;
    if (this.foot) { closeOverlay(this.foot); this.foot = null; }
    if (!key) { setShared("my-tab-foot.id", null); return; }
    this.foot = openOverlay({ mod: "my-tab-foot", kind: "window", frame: "none", at: { x: spec.x, y: spec.y }, props: spec });
    setShared("my-tab-foot.id", this.foot);
  }

  close() { if (this.foot) closeOverlay(this.foot); this.foot = null; }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const name = c.named ? c.name : program?.name ?? "Terminal";
      return h_flex().id(`tab-${c.id}`).pl(12).pr(c.active ? 6 : 12).gap(8).items_center().flex_none().text_size(12.8)
        // 28px, rounded top, on the bar's bottom edge; the active tab's outward bottom curves are
        // my-tab-foot's. No hover highlight.
        .h(28).rounded_t(9)
        // unselected: text and one-color icon light up on hover (no background highlight). Hover is
        // tracked here, not with .hover(): after a click GPUI kept the previous tab lit until the mouse moved.
        .bg(c.active ? t.canvas : t.chrome).text_color(c.active || this.hovered === c.id ? t.foreground : t.muted)
        .on_hover((on, cx) => {
          if (on) this.hovered = c.id; else if (this.hovered === c.id) this.hovered = null;
          cx.notify();
        })
        .when(c.active, el => el.border_t(1).border_l(1).border_r(1).border_color(t.border))
        .on_size_change((size, cx) => { if (this.widths[c.id] !== size.width) { this.widths[c.id] = size.width; cx.notify(); } })
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else { this.hovered = c.id; run("tab.select", { id: c.id }); }
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).when(c.active, i => i.text_color(t.muted)) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`tab-close-${c.id}`).size(18).flex_none().flex().items_center().justify_center().rounded(5)
          .text_size(13).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop).on_mouse_up("left", stop)
          .on_click(() => run("tab.close", { id: c.id })).child("×")));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 8;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    this.placeFoot(shown, lightsPadding, w);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(22).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); opened(id); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_end().gap(GAP).overflow_x_scrollbar().children(shown.map(item))
        .child(h_flex().h(28).flex_none().items_center().ml(4)
          .child(button("tab-new", "+", () => openOverlay({ mod: "my-new-menu", kind: "popup", width: 250, height: 554 })).text_size(16).tooltip("New"))))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      // The sidebar's header carries the window buttons; when it's hidden or a rail, they move here.
      .when(sidebar?.hidden || (sidebar?.size?.px ?? Infinity) < 160, el => el
        .child(div().w(1).h(14).mx(4).flex_none().bg(t.border))
        .child(button("win-minimize", svg("mods/my-chrome/minus.svg").size(12), () => run("window.minimize")).tooltip("Minimize"))
        .child(button("win-close", svg("mods/my-chrome/x.svg").size(12), () => run("window.close")).tooltip("Close")));
  }
}
