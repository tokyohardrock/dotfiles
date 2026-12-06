# Local setup notes

- Layout `Hocus` uses `my-files` (clone of `files`) in the right panel.
  `my-files` is focusable (`"focusable": true`): pane.go / click / opening the
  panel from `my-tabs` (Files button or ctrl-shift-e, via shared
  `"my-files.focus"`) gives it the keyboard. Keys while focused: up/down,
  home/end, pgup/pgdn, enter/space (expand folder or open file), right/left
  (expand/collapse, left jumps to parent), ctrl-up/down (scroll 1 row; held: own repeat after 250ms, ~30 rows/s, to start/end), escape/backspace (back from the
  preview; escape also works with the cursor in the preview text and returns
  the keyboard to the tree), ctrl-shift-c (a small in-panel menu by the selected row: Copy name / Copy path; up/down + enter, N or P, escape or a click outside closes; works from the preview too, acting on the shown file). The `my-files.copy-path` command still copies the path directly.
- `my-files` scrolls its tree itself (own `top` offset, wheel handler and a
  drag thumb) instead of a native scroll area, so ctrl-up/down move exactly
  one 28px row. Rows must stay 28px high (ROW/PAD constants) for that math.
- The file preview does the same: the Editor is drawn at full height
  ((lines+1) × line pitch + 16) inside a clipped div moved by `ftop`, soft
  wrap off. Line pitch = round(font_size × zoom × 1.6) / zoom (measured:
  27 screen px at 13px × 1.3). If the font or editor changes, re-measure.
  ctrl-up/down there scroll one line (also after clicking into the text).
  A transparent `files-wheel` layer over the editor eats vertical wheel events
  (stop_propagation) so the editor's own scroll-past-end never kicks in.
- Horizontal scrolling in the preview works the same way: the Editor is drawn
  (widest line + 2) columns wide and moved by `fleft`; column width =
  font_size × 0.6 (measured, JetBrains Mono). The editor's own line numbers
  and folding are off; `my-files` draws a fixed line-number gutter itself.
  Shift+wheel or a sideways wheel scroll horizontally (no ctrl-left/right keys); a bottom thumb drags.
- Find in the `my-files` preview: ctrl-shift-f (Cmd-F on macOS), like the terminal's
  find bar. A bar just under the header at the right (top 38, like the terminal one); typing searches live (case-insensitive,
  from the top of what's shown), Enter / Shift-Enter next / previous (wraps), Escape
  closes and gives the keyboard back to the panel; reopening selects the old query.
  The editor has no highlight API, so `my-files` draws the match boxes itself over the
  text with the same line pitch / column width math (TEXT_X = 5 left, EDIT_PAD_Y = 0: line 1 starts at
  the editor's top, measured); tabs count as 4 columns, wide (CJK) characters aren't
  handled. The current match is also selected in the editor (copyable).
- `.proto` files in the `my-files` preview use the `go` grammar (no proto grammar is built into the editor;
  tested proto/protobuf: plain text). On top of it `my-files` paints proto words itself (`protoTokens`,
  `visibleProto`): keywords (syntax, option, message, service, rpc, returns, repeated, optional, ...) in the
  keyword color, scalar types (double, bytes, sint32, ...) in the type color, as text boxes on `t.background`
  placed with the find boxes' line pitch / column math. Skips comments, strings, field names (`to = 3`),
  qualified parts (`.to`) and words inside the editor selection (so the selection stays visible).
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
- Find a file by name in `my-files`: ctrl-shift-f (Cmd-F on macOS) while the tree has the keyboard (or the `my-files.search`
  command) swaps the tree for a search box + matching files. On open it lists the folder's files once (`sh -c`:
  `git ls-files --cached --others --exclude-standard` in a repo, else `find` skipping .git and node_modules; max 100000).
  Filtering is in JS as you type, case-insensitive (`fileMatch`): name equal < name starts with < name contains < path contains
  < letters in order (fuzzy); ties: shorter path, then alphabetical; first 500 shown. Rows 28px like the tree, own scroll
  offset `stop`, only visible rows drawn. Keys in the box: up/down/pgup/pgdn pick, ctrl-up/down scroll one row
  (same repeat as the tree), Enter opens, Escape closes. Escape / Backspace / ← in the opened file go back to the results, not the tree. Changing folder closes the search
  (the file list isn't refreshed while it stays open; reopen to re-list).
