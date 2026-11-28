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
