import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

export default class WorkspaceChrome extends View {
  button(id, label, action) {
    const t = theme();
    return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  render() {
    const t = theme();
    const collapsed = narrow();
    if (props()?.footer) {
      const ready = div().size(6).rounded_full().bg(t.accent);
      const dot = Boolean(updates().app.ready);
      if (collapsed) {
        const icon = (id, name, label, dim, action) => h_flex().id(id).relative().h(28).w(32).justify_center().items_center().rounded(8)
          .tooltip(label).text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
          .on_click(action).child(svg(`mods/my-chrome/${name}.svg`).size(14));
        return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).pt(4).pb(8).items_center().text_size(13)
          .child(icon("settings", "settings", "Settings", false, () => run("app.settings")).when(dot, el => el.child(ready.absolute().top(5).right(6))))
          .child(icon("machine", "server-plus", "Add machine", false, () => run("mod.open", { name: "machine-add" })));
      }
      // One line: both the same width at rest; the hovered one widens and shows its title.
      const gap = 4, small = 36;
      // Widths in layout px (what .w() takes), from the sidebar's own size, so they can slide.
      const avail = Math.max(2 * small, (find(layout(), "sidebar")?.size?.px ?? 268) - 16 - gap);
      const widthOf = (id) => !this.hot ? avail / 2 : this.hot === id ? avail - small : small;
      const btn = (id, name, label, dim, action, extra) => h_flex().id(id).relative().h(28).overflow_hidden()
        .flex_none().w(widthOf(id)).transition("width", { duration: 180, easing: "ease-out" })
        .justify_center().items_center().gap(8).rounded(8)
        .text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_hover((h, cx) => { if (h) this.hot = id; else if (this.hot === id) this.hot = null; cx.notify(); })
        // The popup covers the button, so no hover exit arrives: collapse on click.
        .on_click((e, cx) => { this.hot = null; cx.notify(); action(e, cx); }).child(svg(`mods/my-chrome/${name}.svg`).size(14).flex_none())
        .when(this.hot === id, el => el.child(div().truncate().child(label)))
        .when(Boolean(extra), el => el.child(extra));
      return h_flex().id("footer").size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).gap(gap).items_center().text_size(13)
        .child(btn("settings", "settings", "Settings", false, () => run("app.settings"), dot ? ready.absolute().top(5).right(6) : null))
        .child(btn("machine", "server-plus", "Add machine", false, () => run("mod.open", { name: "machine-add" })));
    }
    // The row is the tab bar's height (32) at the top of the block, so the window buttons
    // line up with the ones the tab bar shows when the sidebar is hidden.
    return div().size_full().bg(t.chrome).child(h_flex().w_full().h(32).pl(collapsed ? 6 : 14).pr(10).gap(4).items_center().text_size(13.5)
      .when(window()?.platform === "macos" && !window()?.fullscreen && !collapsed, el => el.pl(76))
      .when(!collapsed, el => el.child(h_flex().flex_1().gap(8).items_center().child(image("frame/welcome/herdr.png").size(20).rounded(5)).child(div().font_semibold().text_color(t.foreground).child("Herdr"))))
      .when(!collapsed, el => el
        .child(this.button("minimize", svg("mods/my-chrome/minus.svg").size(12), () => run("window.minimize")))
        .child(this.button("close-window", svg("mods/my-chrome/x.svg").size(12), () => run("window.close")))));
  }
}
