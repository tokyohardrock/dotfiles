import { View, div } from "gpui-kit";
import { props, theme, shared, closeOverlay } from "herdr";

// Drawn by my-tabs as a frameless window around the active tab's bottom: my-tabs opens it
// at (tab x - ear, bar height - ear). It draws
// - the inverted ("subtracted circle") corners on both sides of the tab, whose curve runs
//   from the tab's side outline into the panes area's top line,
// - a strip hiding that top line (and padding) under the tab,
// - for a tab at the area's left edge: no left ear, and the area's rounded top-left corner squared.
// props (device px, from my-tabs): { zoom, ear, tab, first, last, depth, side, corner, x, y }.
export default class TabFoot extends View {
  render() {
    // Only the foot my-tabs placed last stays (a reload of my-tabs can leave an old one open).
    const own = props()?.overlay;
    if (own && shared("my-tab-foot.id") !== own) { closeOverlay(own); return div(); }
    const t = theme();
    const p = props() ?? { zoom: 1, ear: 8, tab: 40, first: false, last: true, depth: 8, side: 8, corner: 18 };
    // props are device pixels; px() turns them into layout px so they stay whole once zoomed.
    const px = v => v / p.zoom;
    const e = p.ear, stop = (_e, cx) => cx.stop_propagation();
    // An ear: tab color square, with the bar color rounded box carved out of it; the box's two
    // borders continue the tab's side line and the area's top line, joined by the curve.
    // (The box is twice the ear and clipped: GPUI caps a radius at half the box.)
    const earAt = (left, side) => div().absolute().left(px(left)).top(0).w(px(e + 1)).h(px(e + 1)).bg(t.canvas).overflow_hidden()
      .child(div().absolute().top(px(-e)).left(px(side === "left" ? -e : 0)).w(px(2 * e + 1)).h(px(2 * e + 1))
        .bg(t.chrome).border_b(px(1)).border_color(t.border)
        .when(side === "left", el => el.rounded_br(px(e)).border_r(px(1)))
        .when(side === "right", el => el.rounded_bl(px(e)).border_l(px(1))));
    return div().id("foot").relative().w(px(p.tab + 2 * e)).h(px(e + Math.max(p.corner, p.depth)))
      .on_mouse_down("left", stop).on_mouse_down("right", stop)
      // curves on both sides (none on the left for the first tab: it lines up with the area's edge)
      .when(!p.first, el => el.child(earAt(0, "left")))
      .child(earAt(e + p.tab - 1, "right"))
      // the area's top line and padding under the tab, between the tab's side lines (stops above the panes)
      .child(div().absolute().left(px(e + 1)).top(px(e)).w(px(p.tab - 2)).h(px(p.depth)).bg(t.canvas))
      // first tab: the area's rounded top-left corner squared, with its left outline
      .when(Boolean(p.first), el => el.child(div().absolute().left(px(e)).top(px(e)).w(px(p.side)).h(px(p.corner))
        .bg(t.canvas).border_l(px(1)).border_color(t.border)));
  }
}
