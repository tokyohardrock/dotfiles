# Local setup notes

- 2026-12-15: the person had the Files panel (file explorer) removed from `Hocus` and the `my-files` mod
  deleted: `panel-body` holds only `changes`, `my-tabs` has no Files button, no `ctrl-shift-e` key. Don't add it back unasked.
- `my-spaces` space marks: plain 10px squares (rounded 3), color only, no first letter, in a pale palette (MARK: teal #8cbdc3, gold #d8be87, blue #93acd8, violet #b4a7d6, green #9fc392, pink #d49cb4).
- `my-spaces` rows: space and worktree rows are 26px high (`rowHeight`), same as machine headers; machine header highlight is rounded 8 like space rows.
- `my-agents` agent rows are 26px high (was 30), matching helper rows and the `my-spaces` rows.
- Working indicator in `my-agents` only: a `liquid(color)` helper instead of
  the shipped spinner.svg. Two drops in a 16x12 box: 8px slots `.loop("left")` from 0 and 8 to 4, each with a flex-centred drop looping size 4→7 (small apart, big merged),
  plus a flex-centred middle blob looping width/height 0→8 and opacity 0→1 (at 2px min it showed as a stray dot between the drops). Period 1400ms, ease-in-out,
  native loops only. Don't animate the blob's left/top: separate loops drift out of sync and it looks off-centre.
- Layout `Hocus` uses `my-pane` (clone of `pane`) as the pane header, to show no working indicator at all.
  `my-tabs` shows none either (blocked/done dots stay). The person prefers working shown only in the agents list.
- `settings.json` `colors.working` = `#96b2d7` (the graphite theme's accent / ansi4 blue, close to the space marks' blue):
  the person wants working shown in blue, not the theme's yellow. Note `done` is also blue (#76a8ff, more saturated).
- `my-tabs` tabs are Chrome-like: active tab is 28px, rounded top 9 on `t.background` (the pane color) with a × close (`tab.close`), sitting on the bar's bottom edge;
  inactive tabs are plain (muted, hover bg). `+` sits right after the last tab, panel buttons stay at the right.
  Unnamed tabs show their program's name (`c.named`). The bar's left padding is 8 = work-gutter 8, so the first tab starts at the work-body outline (the canvas card around the panes);
  change it if the gutter changes.
- The active `my-tabs` tab runs into the panes area (work-body): tab bg `t.canvas`, 1px `t.border` outline on top/left/right,
  rounded top 9, 28px high, gap 2. Inactive tabs have the same shape with no background and no hover background (on hover only
  their text and one-color icon turn `t.foreground`; the icon inherits the text color, only the active tab's is set to muted;
  hover is own state `this.hovered` via `on_hover`, and a click sets it to the clicked tab: with `.hover()` the previously
  active tab stayed lit after a click until the mouse moved) (the person
  asked for none: a highlighted neighbour clashed with the active tab's curves). A tab can't draw below its block, so `my-tabs` opens `my-tab-foot` (frameless `kind: "window"` overlay, no key)
  around the active tab's bottom. It draws Chrome-like inverted bottom corners (ears, 8px × zoom) on both sides (no left one for the first tab), whose curve
  runs from the tab's side line into work-body's top line, a canvas strip hiding that top line under the tab, and for the first
  tab (no left ear) a canvas column with a left border squaring work-body's radius-18 top-left corner.
  Everything is computed in whole device pixels in `my-tabs` (`placeFoot`): at zoom 1.2 fractional positions were off by 1px.
  Tab x is built the way GPUI places tabs: widths arrive as whole device px, and each tab starts at round(previous left +
  previous width + GAP × zoom), starting from round(padding × zoom); rounding once at the end drifted 1px on later tabs.
  An ear is a clipped 2e+1 box (GPUI caps a radius at half the box). Stale feet (left over after a my-tabs reload) close
  themselves: only the id in shared `"my-tab-foot.id"` stays. Tab x comes from measured tab widths (`on_size_change`, gap 2).
  Constants BAR/AREA_X/AREA_RADIUS/AREA_DEPTH/EAR in my-tabs must follow Hocus (tabs 32px, gutter 8, radius 18,
  border 1 + padding 8). Not handled: tab strip scrolled sideways (too many tabs).
