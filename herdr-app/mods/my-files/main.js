// A lazy file browser for the focused pane's folder, with a read-only file viewer.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, shared, nextCommand, notify } from "herdr";

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
  sh: "bash", bash: "bash", zsh: "bash", ksh: "bash", ash: "bash", env: "bash", bashrc: "bash", zshrc: "bash", profile: "bash", bash_profile: "bash", zprofile: "bash", envrc: "bash",
  md: "markdown", markdown: "markdown", mdx: "markdown", mkd: "markdown",
  mk: "make", mak: "make", make: "make",
  yml: "yaml", yaml: "yaml",
  // No Dockerfile grammar is built in; bash colors its instructions, strings, comments and RUN commands well.
  dockerfile: "bash", containerfile: "bash",
  // No proto grammar is built in; go colors its strings, comments, numbers, scalar types (int32, string, bool...) and package/import/map.
  proto: "go" };
// Language from the extension, else a shell shebang (extensionless scripts).
function language(path, text) {
  const name = path.split("/").pop(), ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  // Makefile, makefile, GNUmakefile, Makefile.am / .in / .local ...
  if (/^(gnu)?makefile(\.|$)/i.test(name)) return "make";
  // Dockerfile, Dockerfile.dev, Containerfile ...
  if (/^(docker|container)file(\.|$)/i.test(name)) return "bash";
  if (LANG[ext]) return LANG[ext];
  if (/^#!.*\b(ba|z|k|da)?sh\b/.test(text)) return "bash";
  return ext || "txt";
}
const PER_FOLDER = 500, TOTAL = 5000;
// The tree scrolls itself (a native scroll area can only reveal a child, not move by exact px).
const ROW = 28, PAD = 6;
// The preview's text inset from the editor's left edge (no gutter), in script px.
const EDIT_PAD_X = 8;
// The first line's top inside the editor, in script px (measured: none; lines start at 0 like the gutter).
const EDIT_PAD_Y = 0;
// Where the first column's text really starts, in script px (measured from screenshots: 5, not EDIT_PAD_X).
const TEXT_X = 5;
// Find in the preview: at most this many matches are kept and highlighted.
const MAX_MATCHES = 10000;
const FIND_BG = "#d8be8755", FIND_CUR = "#e8a75ccc";
// Find a file by name (ctrl-shift-f in the tree): every file under the folder, listed once per search.
// git ls-files in a repo (tracked + untracked, not ignored), else find (skips .git, node_modules).
const SEARCH_FILES = 100000, SEARCH_SHOWN = 500;
const SEARCH_SCRIPT = 'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git ls-files -z --cached --others --exclude-standard --deduplicate 2>/dev/null; else find . \\( -name .git -o -name node_modules \\) -prune -o -type f -print0 2>/dev/null; fi | head -z -n ' + SEARCH_FILES;
// How well a path fits the query (lower is better), and where to highlight in its name; null: no match.
// Name equal < name starts with < name contains < path contains < letters in order (fuzzy).
function fileMatch(path, q) {
  const lp = path.toLowerCase(), slash = lp.lastIndexOf("/"), name = lp.slice(slash + 1);
  if (name === q) return { score: 0, at: [0, q.length] };
  if (name.startsWith(q)) return { score: 1, at: [0, q.length] };
  let i = name.indexOf(q);
  if (i >= 0) return { score: 2, at: [i, i + q.length] };
  if (lp.includes(q)) return { score: 3, at: null };
  for (let k = 0, j = 0; k < q.length; k++, j++) { j = lp.indexOf(q[k], j); if (j < 0) return null; }
  return { score: 4, at: null };
}

// Code preview palette, matching the screenshots pixel for pixel.
const SYN = { fg: "#d2d4d9", rose: "#dc8c95", gold: "#d8be87", sage: "#a6bd91", lavender: "#b5a2ce",
  teal: "#8cbdc3", mint: "#b9d4cf", comment: "#6c6f77", punct: "#818793" };

// Proto: no grammar is built in, so .proto files use Go's and we paint proto's own words over it
// (same line/column math as the find boxes). Kinds: "k" keyword, "t" scalar type.
const PROTO_WORDS = Object.assign(Object.create(null),
  Object.fromEntries(["syntax", "edition", "package", "import", "option", "message", "enum", "service", "rpc", "returns",
    "stream", "repeated", "optional", "required", "oneof", "map", "reserved", "extend", "extensions", "to", "max",
    "weak", "public", "group"].map(w => [w, "k"])),
  Object.fromEntries(["double", "float", "int32", "int64", "uint32", "uint64", "sint32", "sint64", "fixed32", "fixed64",
    "sfixed32", "sfixed64", "bool", "string", "bytes"].map(w => [w, "t"])));
// Every proto word outside comments and strings as [start, end, kind]; not a field name (`to = 3`) or a qualified part (`.to`).
function protoTokens(text) {
  const out = [], n = text.length;
  for (let i = 0; i < n;) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < n && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1; i = j + 1; continue; }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1; while (j < n && /\w/.test(text[j])) j++;
      const kind = PROTO_WORDS[text.slice(i, j)];
      if (kind && text[i - 1] !== ".") {
        let k = j; while (k < n && (text[k] === " " || text[k] === "\t")) k++;
        if (text[k] !== "=" && text[k] !== ".") out.push([i, j, kind]);
      }
      i = j; continue;
    }
    i++;
  }
  return out;
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    // The shown file's path as selectable text: a read-only field (edits are undone).
    this.pathInput = InputState.new();
    this.pathInput.on("change", () => { if (this.pathInput.value() !== (this.file ?? "")) this.pathInput.set_value(this.file ?? ""); });
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    // Keyboard: the tree takes focus like a pane (pane.go, a click, or opening the panel).
    this.handle = cx.focus_handle();
    this.top = 0; this.viewH = 0; this.drag = null; // the tree's own scroll offset and viewport, in script px
    this.ftop = 0; this.fviewH = 0; this.flines = 0; this.editorFocused = false; // the same for the file preview
    this.fleft = 0; this.fviewW = 0; this.fcols = 0; // and sideways
    this.selected = null; this.visible = [];
    this.focusSeen = shared("my-files.focus");
    // Find in the shown file (ctrl-f / ctrl-shift-f), like the terminal's find bar.
    this.findInput = InputState.new({ placeholder: "Find in file" });
    this.findOpen = false; this.findFocused = false; this.matches = []; this.match = -1; this.lineStarts = [0];
    this.findInput.on("change", (_e, cx) => { this.runFind(true); cx.notify(); });
    this.findInput.on("submit", (_e, cx) => { if (this.enterSeen) { this.enterSeen = false; return; } this.step(1, cx); });
    this.findInput.on("focus", () => { this.findFocused = true; });
    this.findInput.on("blur", () => { this.findFocused = false; });
    // Find a file by name: replaces the tree while open; a result opens the file.
    this.searchInput = InputState.new({ placeholder: "Find file by name" });
    this.search = null; this.searchFocused = false; this.searchSeq = 0; this.stop = 0; this.sviewH = 0;
    this.searchInput.on("change", (_e, cx) => { this.filterSearch(); cx.notify(); });
    this.searchInput.on("focus", () => { this.searchFocused = true; });
    this.searchInput.on("blur", () => { this.searchFocused = false; });
    cx.spawn(async cx => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.takeFocus(cx);
        else if (c === "copy-path") this.copyPath(cx);
        else if (c === "copy-menu") this.openCopyMenu(cx);
        else if (c === "search") { if (this.file) this.show(null); this.openSearch(cx); }
      }
    });
    this.refresh(cx);
    cx.timer.every(10000, cx => this.refresh(cx));
  }

  takeFocus(cx) {
    this.handle.focus();
    if (!this.file && !this.visible.some(r => r.path === this.selected)) this.selected = this.visible[0]?.path ?? null;
    cx.notify();
  }

  select(index, cx) {
    if (!this.visible.length) return;
    index = Math.max(0, Math.min(this.visible.length - 1, index));
    this.selected = this.visible[index].path;
    this.reveal(index);
    cx.notify();
  }

  maxTop() { return Math.max(0, this.visible.length * ROW + 2 * PAD - this.viewH); }
  setTop(top) {
    const next = Math.max(0, Math.min(this.maxTop(), top));
    if (next === this.top) return false;
    this.top = next;
    return true;
  }

  // Scroll just enough to show row `index` (like arrow keys in any list).
  reveal(index) {
    const rowTop = PAD + index * ROW;
    if (rowTop < this.top) this.setTop(index === 0 ? 0 : rowTop);
    else if (rowTop + ROW > this.top + this.viewH) this.setTop(rowTop + ROW - this.viewH + (index === this.visible.length - 1 ? PAD : 0));
  }

  // The preview's line pitch, measured: font px × 1.6, rounded to whole screen pixels.
  lineH() {
    const z = settings().zoom || 1;
    return Math.round((settings().font_size || 13) * z * 1.6) / z;
  }
  // JetBrains Mono and most code fonts advance 0.6 em per character.
  charW() { return (settings().font_size || 13) * 0.6; }
  // The editor is drawn big enough for every line and column and we clip and move it
  // ourselves, so it never scrolls on its own (it has no API to scroll by an exact amount).
  editorH() { return (this.flines + 1) * this.lineH() + 16; }
  editorW() { return (this.fcols + 2) * this.charW() + 2 * EDIT_PAD_X; }
  fileMaxTop() { return Math.max(0, this.editorH() - this.fviewH); }
  fileMaxLeft() { return Math.max(0, this.editorW() - this.fviewW); }
  setFileTop(top) {
    const next = Math.max(0, Math.min(this.fileMaxTop(), top));
    if (next === this.ftop) return false;
    this.ftop = next;
    return true;
  }
  setFileLeft(left) {
    const next = Math.max(0, Math.min(this.fileMaxLeft(), left));
    if (next === this.fleft) return false;
    this.fleft = next;
    return true;
  }

  // Exactly one tree row (28px) or one preview line per step; sideways steps are the
  // same distance as a line so both directions feel alike;
  // false at the start or end.
  scrollRows(by, cx, axis = "y") {
    const moved = axis === "x" ? Boolean(this.file && this.code) && this.setFileLeft(this.fleft + by * this.lineH())
      : this.file ? Boolean(this.code) && this.setFileTop(this.ftop + by * this.lineH())
      : this.search ? this.setSearchTop(this.stop + by * ROW) : this.setTop(this.top + by * ROW);
    if (moved) cx.notify();
    return moved;
  }

  // Our own key repeat: one step at once, then steadily after 250ms while held,
  // instead of waiting for the system's repeat delay.
  startScroll(by, cx, axis = "y") {
    this.stopScroll();
    this.scrollRows(by, cx, axis);
    const started = Date.now(), file = this.file;
    this.repeat = cx.timer.every(33, cx => {
      if (!(this.handle.is_focused() || this.editorFocused || this.searchFocused) || this.file !== file) return this.stopScroll();
      if (Date.now() - started < 250) return;
      if (!this.scrollRows(by, cx, axis)) this.stopScroll();
    });
  }

  stopScroll() { this.repeat?.cancel(); this.repeat = null; }

  onKeyUp(e) {
    if (this.repeat && ["up", "down", "control"].includes(e.key)) this.stopScroll();
  }

  // The selected item (or the shown file): its full path and name.
  target() {
    if (!this.root) return null;
    const rel = this.file ?? this.selected;
    const path = rel ? `${this.root}/${rel}` : this.root;
    return { rel, path, name: path.split(/[\\/]/).filter(Boolean).pop() ?? path };
  }

  copyPath(cx) { this.copy("path", cx); }

  copy(what, cx) {
    const t = this.target();
    this.copyMenu = null;
    if (!t) { cx.notify(); return; }
    const text = what === "name" ? t.name : t.path;
    cx.write_to_clipboard(text);
    notify({ title: what === "name" ? "Copied name" : "Copied path", body: text, timeout: 2000 });
    cx.notify();
  }

  // ctrl-shift-c: a small menu by the selected row (Copy name / Copy path).
  openCopyMenu(cx) {
    const t = this.target();
    if (!t) return;
    let y = 34;
    if (!this.file) {
      const i = this.visible.findIndex(r => r.path === this.selected);
      if (i >= 0) y = 30 + PAD + (i + 1) * ROW - this.top + 2;
      y = Math.max(34, Math.min(y, 30 + this.viewH - 70));
    }
    if (this.editorFocused) { this.code?.blur(); this.editorFocused = false; }
    this.copyMenu = { y, index: 0 };
    this.handle.focus();
    cx.notify();
  }

  onMenuKey(e, cx) {
    const m = this.copyMenu, items = ["name", "path"];
    switch (e.key) {
      case "up": case "down": case "tab": m.index = (m.index + 1) % 2; break;
      case "enter": case "space": this.copy(items[m.index], cx); break;
      case "n": this.copy("name", cx); break;
      case "p": this.copy("path", cx); break;
      case "escape": this.copyMenu = null; break;
      default: if (!(e.modifiers.control && e.modifiers.shift && e.key.toLowerCase() === "c")) return cx.stop_propagation();
        this.copyMenu = null;
    }
    cx.stop_propagation(); cx.notify();
  }

  copyMenuView(t) {
    const m = this.copyMenu;
    const item = (i, what, label, hint) => h_flex().id(`files-copy-${what}`).h(26).px(10).gap(16).items_center().justify_between().rounded(5).cursor_pointer()
      .bg(m.index === i ? t.selected : t.popover).hover(s => s.bg(t.hover))
      .on_mouse_move((_e, cx) => { if (m.index !== i) { m.index = i; cx.notify(); } })
      .on_click((_e, cx) => this.copy(what, cx))
      .child(div().child(label)).child(div().text_size(11).text_color(t.dim).child(hint));
    return div().id("files-copy-backdrop").absolute().top(0).left(0).size_full()
      .on_mouse_down("left", (_e, cx) => { this.copyMenu = null; cx.stop_propagation(); cx.notify(); })
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(v_flex().id("files-copy-menu").absolute().top(m.y).left(16).w(170).p(4).gap(2).rounded(7)
        .bg(t.popover).border_1().border_color(t.border).shadow_md()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(item(0, "name", "Copy name", "N"))
        .child(item(1, "path", "Copy path", "P")));
  }

  onKey(e, cx) {
    const m = e.modifiers, plain = !m.control && !m.alt && !m.platform && !m.shift;
    const findKey = (m.control && m.shift || m.platform && !m.shift) && !m.alt && e.key.toLowerCase() === "f"; // ctrl-shift-f (Cmd-F on macOS), as in terminals
    // The search field has the keyboard: arrows pick a result, Enter opens it, Escape closes the search.
    if (this.search && this.searchFocused && !this.file) {
      const n = this.search.rows.length, i = this.search.index;
      // ctrl-up/down scroll the results one row, without moving the selection (held: our own repeat).
      if (m.control && !m.shift && !m.alt && !m.platform && (e.key === "up" || e.key === "down")) {
        if (!e.is_held || !this.repeat) this.startScroll(e.key === "up" ? -1 : 1, cx);
      }
      else if (e.key === "down" && !m.control) this.searchSelect(i + 1, cx);
      else if (e.key === "up" && !m.control) this.searchSelect(i - 1, cx);
      else if (e.key === "pagedown") this.searchSelect(i + 15, cx);
      else if (e.key === "pageup") this.searchSelect(i - 15, cx);
      else if (e.key === "enter" && n) this.openResult(Math.max(0, i), cx);
      else if (e.key === "escape") this.closeSearch(cx);
      else if (findKey) this.searchInput.set_selected_range({ start: 0, end: this.searchInput.value().length });
      else return;
      cx.stop_propagation(); return;
    }
    // The find field has the keyboard: Enter / Shift-Enter move, Escape closes, the rest types.
    if (this.findOpen && this.findFocused) {
      if (e.key === "enter" && !m.control && !m.alt) { this.enterSeen = true; this.step(m.shift ? -1 : 1, cx); }
      else if (e.key === "escape") this.closeFind(cx);
      else if (findKey) this.openFind(cx);
      else return;
      cx.stop_propagation(); return;
    }
    // The panel itself, or the preview's text after a click in it (not the path field).
    if (!this.handle.is_focused() && !this.editorFocused) return;
    if (findKey && this.file && this.code && !this.copyMenu) { this.openFind(cx); cx.stop_propagation(); return; }
    if (findKey && !this.file && !this.copyMenu) { this.openSearch(cx); cx.stop_propagation(); return; }
    if (this.copyMenu) return this.onMenuKey(e, cx);
    if (m.control && m.shift && !m.alt && e.key.toLowerCase() === "c") { this.openCopyMenu(cx); cx.stop_propagation(); return; }
    // ctrl-up/down scroll the tree one row, or the preview one line, without moving the selection.
    if (m.control && !m.shift && !m.alt && !m.platform && (e.key === "up" || e.key === "down")) {
      if (!e.is_held || !this.repeat) this.startScroll(e.key === "up" ? -1 : 1, cx); // system repeats: ours runs already
      cx.stop_propagation(); return;
    }
    // Escape in the preview's text (cursor in it): give the keyboard back to the tree.
    if (plain && e.key === "escape" && this.editorFocused && !this.handle.is_focused()) {
      this.code?.blur(); this.editorFocused = false; this.stopScroll();
      this.back(cx); cx.stop_propagation(); return;
    }
    if (!plain || !this.handle.is_focused()) return;
    if (this.file) {
      if (e.key === "escape" || e.key === "backspace") { this.back(cx); cx.stop_propagation(); }
      return;
    }
    const index = this.visible.findIndex(r => r.path === this.selected), row = this.visible[index];
    switch (e.key) {
      case "down": this.select(index < 0 ? 0 : index + 1, cx); break;
      case "up": this.select(index < 0 ? 0 : index - 1, cx); break;
      case "home": this.select(0, cx); break;
      case "end": this.select(this.visible.length - 1, cx); break;
      case "pagedown": this.select(index + 15, cx); break;
      case "pageup": this.select(index - 15, cx); break;
      case "enter": case "space":
        if (!row) return;
        if (row.dir) this.toggle(row.path, cx); else this.show(row.path, cx);
        break;
      case "right":
        if (row?.dir && !this.folders.has(row.path)) this.toggle(row.path, cx);
        else if (row?.dir) this.select(index + 1, cx);
        break;
      case "left":
        if (row?.dir && this.folders.has(row.path)) this.toggle(row.path, cx);
        else if (row?.path.includes("/")) this.select(this.visible.findIndex(r => r.path === row.path.slice(0, row.path.lastIndexOf("/"))), cx);
        break;
      default: return;
    }
    cx.stop_propagation();
  }

  // ctrl-f: open the find bar with its query selected, so typing replaces it.
  openFind(cx) {
    this.findOpen = true;
    if (this.editorFocused) { this.code?.blur(); this.editorFocused = false; }
    this.findInput.focus();
    this.findInput.set_selected_range({ start: 0, end: this.findInput.value().length });
    this.runFind(true);
    cx.notify();
  }

  closeFind(cx) {
    this.findOpen = false; this.matches = []; this.match = -1;
    this.findInput.blur(); this.handle.focus();
    cx?.notify();
  }

  // Every match of the query (case-insensitive) as [start, end) offsets in the file's text.
  // `fromView`: pick the first match at or below the top of what's shown.
  runFind(fromView) {
    const q = this.findInput.value();
    const prev = this.matches[this.match]?.[0] ?? -1;
    this.matches = []; this.match = -1;
    if (!this.findOpen || !this.code || !q) return;
    const text = this.code.value();
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    for (let r; (r = re.exec(text)) && this.matches.length < MAX_MATCHES;) {
      if (!r[0].length) { re.lastIndex++; continue; }
      this.matches.push([r.index, r.index + r[0].length]);
    }
    if (!this.matches.length) return;
    const from = fromView ? this.lineStarts[Math.max(0, Math.floor((this.ftop - EDIT_PAD_Y) / this.lineH()))] ?? 0 : prev;
    const i = this.matches.findIndex(([s]) => s >= from);
    this.match = i < 0 ? 0 : i;
    this.revealMatch();
  }

  step(by, cx) {
    if (!this.matches.length) return;
    this.match = (this.match + by + this.matches.length) % this.matches.length;
    this.revealMatch();
    cx.notify();
  }

  // A text offset's line and display column (tabs to the next multiple of 4).
  where(offset) {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; }
    const text = this.code.value();
    let col = 0;
    for (let i = this.lineStarts[lo]; i < offset; i++) col = text[i] === "\t" ? col + 4 - (col % 4) : col + 1;
    return { line: lo, col };
  }

  // Each match as boxes in editor px (one per line it covers).
  boxes([start, end]) {
    const a = this.where(start), b = this.where(end), lh = this.lineH(), cw = this.charW(), out = [];
    for (let line = a.line; line <= b.line; line++) {
      const c0 = line === a.line ? a.col : 0;
      const c1 = line === b.line ? b.col : this.where(Math.max(this.lineStarts[line], (this.lineStarts[line + 1] ?? end + 1) - 1)).col + 1;
      out.push({ top: EDIT_PAD_Y + line * lh, left: TEXT_X + c0 * cw, w: Math.max(cw / 2, (c1 - c0) * cw), h: lh });
    }
    return out;
  }

  // Scroll the current match into view (centered when it was off screen) and select it in the text.
  revealMatch() {
    const m = this.matches[this.match];
    if (!m || !this.code) return;
    this.code.set_selected_range({ start: m[0], end: m[1] });
    const [box] = this.boxes(m);
    if (this.fviewH > 0 && (box.top < this.ftop || box.top + box.h > this.ftop + this.fviewH)) this.setFileTop(box.top - (this.fviewH - box.h) / 2);
    if (this.fviewW > 0 && (box.left < this.fleft || box.left + box.w > this.fleft + this.fviewW))
      this.setFileLeft(box.left + box.w < this.fviewW - 40 ? 0 : box.left - 60);
  }

  findBar(t) {
    const count = !this.findInput.value() ? "" : this.matches.length ? `${this.match + 1}/${this.matches.length}${this.matches.length >= MAX_MATCHES ? "+" : ""}` : "No results";
    const btn = (id, label, by) => div().id(id).w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { by ? this.step(by, cx) : this.closeFind(cx); });
    // Like the terminal's find bar: inside the content, just under the header, at the right.
    return h_flex().id("files-find").absolute().top(38).right(16).w(340).h(34).pl(10).pr(6).gap(6).items_center().rounded(7)
      .bg(t.popover).border_1().border_color(t.border).shadow_md().text_size(13)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(div().flex_1().min_w(0).child(Input.new(this.findInput).w_full().text_size(13)))
      .child(div().flex_none().text_size(12).text_right().text_color(this.findInput.value() && !this.matches.length ? t.ansi1 : t.dim).child(count))
      .child(btn("files-find-prev", "↑", -1).child("↑"))
      .child(btn("files-find-next", "↓", 1).child("↓"))
      .child(btn("files-find-close", "×", 0).child("×"));
  }

  // Leave the preview: back to the search results if a search is open, else the tree.
  back(cx) {
    this.show(null);
    if (this.search) this.searchInput.focus(); else this.handle.focus();
    cx.notify();
  }

  // ctrl-shift-f in the tree: find a file by name, the old query selected. Lists the folder's files once.
  openSearch(cx) {
    if (!this.root) return;
    if (!this.search) {
      this.search = { rows: [], index: -1, count: 0, all: null, busy: true, error: null };
      this.stop = 0;
      this.loadFileList(cx);
    }
    this.searchInput.focus();
    this.searchInput.set_selected_range({ start: 0, end: this.searchInput.value().length });
    cx.notify();
  }

  closeSearch(cx) {
    this.searchSeq++;
    this.search = null; this.searchInput.blur(); this.handle.focus();
    cx?.notify();
  }

  loadFileList(cx) {
    const context = this.context, root = this.root, on = this.on, seq = ++this.searchSeq;
    cx.spawn(async cx => {
      let r = null, error = null;
      try { r = await exec("sh", ["-c", SEARCH_SCRIPT], { cwd: root, on, timeout: 30000 }); }
      catch (e) { error = String(e); }
      if (seq !== this.searchSeq || !this.search || !this.current(context)) return;
      const all = (r?.stdout ?? "").split("\0").filter(Boolean).map(p => p.replace(/^\.\//, ""));
      this.search.all = all; this.search.busy = false;
      this.search.error = all.length ? null : error || (r && r.code !== 0 && r.stderr ? r.stderr.trim() : null);
      this.filterSearch();
      cx.notify();
    });
  }

  // The files matching the query, best first (then shorter paths, then alphabetical).
  filterSearch() {
    const sr = this.search;
    if (!sr) return;
    const q = this.searchInput.value().trim().toLowerCase();
    sr.query = q;
    if (!q || !sr.all) { sr.rows = []; sr.count = 0; sr.index = -1; return; }
    const hits = [];
    for (const path of sr.all) { const m = fileMatch(path, q); if (m) hits.push({ kind: "file", path, ...m }); }
    hits.sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
    sr.count = hits.length; sr.rows = hits.slice(0, SEARCH_SHOWN); sr.index = sr.rows.length ? 0 : -1;
    this.stop = 0;
  }

  searchSelect(index, cx) {
    const n = this.search.rows.length;
    if (!n) return;
    index = Math.max(0, Math.min(n - 1, index));
    this.search.index = index;
    const rowTop = PAD + index * ROW;
    if (rowTop < this.stop) this.setSearchTop(index === 0 ? 0 : rowTop);
    else if (rowTop + ROW > this.stop + this.sviewH) this.setSearchTop(rowTop + ROW - this.sviewH + (index === n - 1 ? PAD : 0));
    cx.notify();
  }

  searchMaxTop() { return Math.max(0, (this.search?.rows.length ?? 0) * ROW + 2 * PAD - this.sviewH); }
  setSearchTop(top) {
    const next = Math.max(0, Math.min(this.searchMaxTop(), top));
    if (next === this.stop) return false;
    this.stop = next;
    return true;
  }

  // Open a result: the file's preview (Escape comes back to the results).
  openResult(index, cx) {
    const row = this.search.rows[index];
    if (!row) return;
    this.search.index = index;
    this.selected = row.path;
    this.searchInput.blur(); this.handle.focus();
    this.show(row.path, cx);
  }

  searchView(t, zoom) {
    const sr = this.search, q = sr.query;
    const total = sr.all ? `${sr.all.length}${sr.all.length >= SEARCH_FILES ? "+" : ""} files` : "";
    const status = sr.busy ? "Listing files…" : sr.error ? sr.error : !q ? total : sr.count
      ? `${sr.count} match${sr.count === 1 ? "" : "es"}${sr.count > SEARCH_SHOWN ? `, first ${SEARCH_SHOWN} shown` : ""}` : "No matching files";
    const content = sr.rows.length * ROW + 2 * PAD;
    if (this.sviewH > 0) this.stop = Math.max(0, Math.min(this.searchMaxTop(), this.stop));
    const thumbH = this.sviewH > 0 && content > this.sviewH ? Math.max(24, this.sviewH * this.sviewH / content) : 0;
    const thumbY = thumbH ? (this.stop / this.searchMaxTop()) * (this.sviewH - thumbH) : 0;
    // Only the rows on screen are drawn (a search can return thousands).
    const first = Math.max(0, Math.floor((this.stop - PAD) / ROW) - 1), last = Math.min(sr.rows.length, first + Math.ceil(this.sviewH / ROW) + 3);
    const rows = sr.rows.slice(first, last).map((row, k) => {
      const i = first + k, selected = i === sr.index;
      const el = h_flex().id(`files-sr-${i}`).absolute().left(PAD).right(PAD).top(PAD + i * ROW - this.stop).h(ROW).gap(7).items_center().rounded(7).cursor_pointer()
        .when(selected, el => el.bg(t.selected)).hover(s => s.bg(selected ? t.selected : t.hover))
        .on_click((_e, cx) => this.openResult(i, cx));
      const slash = row.path.lastIndexOf("/"), name = row.path.slice(slash + 1), [a, b] = row.at ?? [0, 0];
      return el.pl(8).pr(8)
        .child(svg("mods/my-files/file.svg").size(14).flex_none().text_color(t.muted))
        .child(h_flex().flex_none().max_w(260).overflow_hidden().whitespace_nowrap()
          .when(a > 0, el => el.child(div().flex_none().child(name.slice(0, a))))
          .when(b > a, el => el.child(div().flex_none().rounded(2).bg(FIND_BG).child(name.slice(a, b))))
          .child(div().flex_1().min_w(0).truncate().child(name.slice(b))))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(slash > 0 ? row.path.slice(0, slash) : ""));
    });
    return v_flex().flex_1().min_h(0)
      .child(v_flex().flex_none().px(10).pt(8).pb(6).gap(4)
        .child(h_flex().id("files-search").h(30).px(10).gap(6).items_center().rounded(7).bg(t.surface).border_1().border_color(this.searchFocused ? t.accent : t.border)
          .on_mouse_down("left", (_e, cx) => { this.searchInput.focus(); cx.stop_propagation(); cx.notify(); })
          .child(div().flex_1().min_w(0).child(Input.new(this.searchInput).w_full().text_size(13)))
          .child(div().id("files-search-close").w(20).h(20).flex().flex_none().items_center().justify_center().rounded(5).cursor_pointer()
            .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => this.closeSearch(cx)).child("×")))
        .child(div().h(16).px(2).text_size(11).truncate().text_color(sr.error || (q && !sr.busy && !sr.count) ? t.ansi1 : t.dim).child(status)))
      .child(div().id("files-results").relative().flex_1().min_h(0).overflow_hidden().border_t(1).border_color(t.border)
        .on_size_change((size, cx) => { this.sviewH = size.height / (settings().zoom || 1); cx.notify(); })
        .on_scroll_wheel((e, cx) => { if (this.setSearchTop(this.stop - e.delta.y / zoom)) cx.notify(); })
        .on_window_mouse_move((e, cx) => {
          if (!this.sdrag) return;
          if (e.pressed_button !== "left") { this.sdrag = null; cx.notify(); return; }
          const travel = this.sviewH - thumbH;
          if (travel > 0 && this.setSearchTop(this.sdrag.top + (e.position.y - this.sdrag.y) / zoom * this.searchMaxTop() / travel)) cx.notify();
        })
        .on_window_mouse_up("left", (_e, cx) => { if (this.sdrag) { this.sdrag = null; cx.notify(); } })
        .children(rows)
        .when(thumbH > 0, el => el.child(div().id("files-sthumb").absolute().right(2).top(thumbY).w(6).h(thumbH).rounded(3)
          .bg(this.sdrag ? t.muted : t.border).hover(s => s.bg(t.muted))
          .on_mouse_down("left", (e, cx) => { this.sdrag = { y: e.position.y, top: this.stop }; cx.stop_propagation(); cx.notify(); }))));
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    const context = this.context;
    cx.spawn(async cx => {
      try { while (this.context === context) { await watchFolder(root); if (this.current(context)) this.refresh(cx); } }
      catch { if (this.context === context) this.watched = null; }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    if (next !== this.context?.key) {
      if (this.context) this.saved.set(this.context.key, { folders: this.folders, file: this.file, selected: this.selected, top: this.top });
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null);
      if (this.search) { this.searchSeq++; this.search = null; this.searchInput.blur(); } this.watched = null; this.error = null; this.limited = false;
      this.selected = saved?.selected ?? null; this.top = saved?.top ?? 0;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    if (!cwd || this.loading) return;
    const context = this.context;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        const marks = {};
        if (top?.code === 0) {
          // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
          const status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd, on }).catch(() => null);
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${top.stdout.trim()}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        }
        if (!this.current(context)) return;
        this.marks = marks; this.error = null; this.watch(cwd, cx);
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally { if (this.context === context) this.loading = false; cx.notify(); }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.stopScroll();
    this.code?.release(); this.code = null; this.protoTokens = []; this.file = path; this.fileError = null; this.ftop = 0; this.fleft = 0; this.editorFocused = false;
    if (this.findOpen) { this.findOpen = false; this.matches = []; this.match = -1; this.findInput.blur(); }
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme();
        const truncated = text.length > 400000;
        const lang = language(path, text);
        const docker = /^(docker|container)file(\.|$)/i.test(path.split("/").pop());
        // Line numbers are drawn by us (they stay put while the text scrolls sideways); no folding,
        // so every line keeps its row and the scroll math stays exact.
        this.code = EditorState.new({ language: lang, readonly: true, tab_size: 4, hard_tabs: true, line_numbers: false, folding: false,
          value: truncated ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          // Exact colors sampled from the editor screenshots in ~/Pictures/Screenshots.
          // Built-in grammars (probed): Go gives params/fields/method calls "variable" and type names
          // no capture (they stay foreground); Make gives var names "variable", values/prereqs "string",
          // targets and $(shell ...) "function", ifeq/else/export/$ "keyword"; Dockerfile (bash grammar)
          // gives FROM/RUN/... and --flags "variable".
          syntax: { keyword: SYN.rose, operator: SYN.rose, string: SYN.gold, "string.escape": SYN.mint, comment: SYN.comment,
            type: SYN.teal, number: SYN.lavender, constant: SYN.lavender, boolean: SYN.lavender, function: SYN.sage, variable: SYN.fg,
            // Markdown only exposes its markers (# ** - ` [ ]) as punctuation: make them stand out there.
            punctuation: lang === "markdown" ? t.accent : SYN.punct,
            ...(lang === "make" ? { variable: SYN.lavender, function: SYN.fg, keyword: SYN.fg }
              : docker ? { variable: SYN.rose } : {}) } });
        // Tabs display 4 columns wide.
        this.code.set_tab_size(4, true);
        // One row per line, so the drawn height (and each scroll step) is exact.
        this.code.set_soft_wrap(false);
        const lines = this.code.value().split("\n");
        this.flines = lines.length;
        this.lineStarts = [0];
        for (const line of lines) this.lineStarts.push(this.lineStarts[this.lineStarts.length - 1] + line.length + 1);
        this.lineStarts.pop();
        // Widest line in columns, tabs to the next multiple of 4.
        this.fcols = lines.reduce((w, line) => {
          let c = 0;
          for (const ch of line) c = ch === "\t" ? c + 4 - (c % 4) : c + 1;
          return Math.max(w, c);
        }, 0);
        this.protoTokens = lang === "go" && /\.proto$/i.test(path) ? protoTokens(this.code.value()) : [];
        this.code.on("focus", () => { this.editorFocused = true; });
        this.code.on("blur", () => { this.editorFocused = false; this.stopScroll(); });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      this.visible.push({ path, dir: entry.dir });
      const selected = path === this.selected;
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .when(selected, el => el.bg(t.selected)).hover(s => s.bg(selected ? t.selected : t.hover))
        .on_click((_e, cx) => { this.selected = path; this.handle.focus(); entry.dir ? this.toggle(path, cx) : this.show(path, cx); })
        .child(entry.dir ? svg(`mods/my-files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/my-files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  // Highlight boxes for the matches inside the shown lines only.
  visibleBoxes() {
    const lh = this.lineH(), firstLine = Math.floor((this.ftop - EDIT_PAD_Y) / lh) - 1, lastLine = firstLine + Math.ceil(this.fviewH / lh) + 3;
    const from = this.lineStarts[Math.max(0, firstLine)] ?? 0, to = this.lineStarts[Math.min(this.lineStarts.length - 1, Math.max(0, lastLine))] ?? Infinity;
    let lo = 0, hi = this.matches.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.matches[mid][1] < from) lo = mid + 1; else hi = mid; }
    const out = [];
    for (let i = lo; i < this.matches.length && this.matches[i][0] <= to && out.length < 400; i++)
      for (const b of this.boxes(this.matches[i])) out.push({ ...b, current: i === this.match });
    return out;
  }

  // Proto words inside the shown lines, as boxes in editor px; none inside the selection (so it stays visible).
  visibleProto() {
    const toks = this.protoTokens;
    if (!toks?.length) return [];
    const lh = this.lineH(), firstLine = Math.floor((this.ftop - EDIT_PAD_Y) / lh) - 1, lastLine = firstLine + Math.ceil(this.fviewH / lh) + 3;
    const from = this.lineStarts[Math.max(0, firstLine)] ?? 0, to = this.lineStarts[Math.min(this.lineStarts.length - 1, Math.max(0, lastLine))] ?? Infinity;
    const sel = this.code.selected_range();
    let lo = 0, hi = toks.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (toks[mid][1] < from) lo = mid + 1; else hi = mid; }
    const text = this.code.value(), out = [];
    for (let i = lo; i < toks.length && toks[i][0] <= to && out.length < 600; i++) {
      const [s, e, kind] = toks[i];
      if (sel.start !== sel.end && s < sel.end && e > sel.start) continue;
      const [b] = this.boxes([s, e]);
      out.push({ ...b, word: text.slice(s, e), kind });
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    // Text state can't change while drawing: update the path field right after.
    if (this.pathInput.value() !== (this.file ?? "")) cx.spawn(async cx => { this.pathInput.set_value(this.file ?? ""); cx.notify(); });
    // The tab bar opened the panel on purpose: take the keyboard (focus can't move while drawing).
    const asked = shared("my-files.focus");
    if (asked !== this.focusSeen) { this.focusSeen = asked; cx.spawn(async cx => this.takeFocus(cx)); }
    const t = theme();
    const font = this.code ? settings() : null;
    this.visible = [];
    const rows = this.file || this.search ? [] : this.rows("", 0, [], t);
    // Folders closed or the panel grew: keep the offset in range (not before it's measured or loaded).
    if (this.viewH > 0 && rows.length && !this.loading) this.top = Math.max(0, Math.min(this.maxTop(), this.top));
    const zoom = settings().zoom || 1, content = rows.length * ROW + 2 * PAD;
    const thumbH = this.viewH > 0 && content > this.viewH ? Math.max(24, this.viewH * this.viewH / content) : 0;
    const thumbY = thumbH ? (this.top / this.maxTop()) * (this.viewH - thumbH) : 0;
    const editorH = this.code ? this.editorH() : 0;
    if (this.code && this.fviewH > 0) this.ftop = Math.max(0, Math.min(this.fileMaxTop(), this.ftop)); // the panel grew
    const fthumbH = this.fviewH > 0 && editorH > this.fviewH ? Math.max(24, this.fviewH * this.fviewH / editorH) : 0;
    const fthumbY = fthumbH ? (this.ftop / this.fileMaxTop()) * (this.fviewH - fthumbH) : 0;
    const editorW = this.code ? this.editorW() : 0;
    if (this.code && this.fviewW > 0) this.fleft = Math.max(0, Math.min(this.fileMaxLeft(), this.fleft));
    const hthumbW = this.fviewW > 0 && editorW > this.fviewW ? Math.max(24, this.fviewW * this.fviewW / editorW) : 0;
    const hthumbX = hthumbW ? (this.fleft / this.fileMaxLeft()) * (this.fviewW - hthumbW) : 0;
    // Our line numbers: only the ones on screen, moved with the text.
    const lh = this.code ? this.lineH() : 0, first = lh ? Math.floor(this.ftop / lh) : 0;
    const shown = lh ? Math.min(this.flines - first, Math.ceil(this.fviewH / lh) + 2) : 0;
    const gutterW = this.code ? String(this.flines).length * this.charW() + 22 : 0;
    return v_flex().id("files").relative().size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).focus(s => s.border_color(t.accent)).on_key_down((e, cx) => this.onKey(e, cx))
      .on_key_up(e => this.onKeyUp(e)).on_modifiers_changed(e => { if (!e.modifiers.control) this.stopScroll(); })
      .child(h_flex().h(30).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => this.back(cx)).child("←")))
        .child(div().font_semibold().child("files"))
        .child(this.file
          // The file's path as selectable text (a read-only field; 7.2px a character in the 12px monospace UI font).
          ? h_flex().flex_1().min_w(0).justify_end().child(Input.new(this.pathInput).w(this.file.length * 7.2 + 8).max_w_full().text_size(12).text_color(t.dim))
          : div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.root?.split(/[\\/]/).pop() ?? "")))
      .when(!this.file && Boolean(this.search), el => el.child(this.searchView(t, zoom)))
      .when(!this.file && !this.search && (Boolean(this.error) || !this.entries.get("")?.length), el => el.child(div().flex_none().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
      .when(!this.file && !this.search, el => el.child(div().id("files-tree").relative().flex_1().min_h(0).overflow_hidden()
        .on_size_change((size, cx) => { this.viewH = size.height / (settings().zoom || 1); cx.notify(); })
        .on_mouse_down("left", (_e, cx) => { this.handle.focus(); cx.notify(); })
        .on_scroll_wheel((e, cx) => { if (this.setTop(this.top - e.delta.y / zoom)) cx.notify(); })
        .on_window_mouse_move((e, cx) => {
          if (!this.drag) return;
          if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
          const travel = this.viewH - thumbH;
          if (travel > 0 && this.setTop(this.drag.top + (e.position.y - this.drag.y) / zoom * this.maxTop() / travel)) cx.notify();
        })
        .on_window_mouse_up("left", (_e, cx) => { if (this.drag) { this.drag = null; cx.notify(); } })
        .child(v_flex().flex_none().w_full().mt(-this.top).p(PAD).children(rows))
        .when(thumbH > 0, el => el.child(div().id("files-thumb").absolute().right(2).top(thumbY).w(6).h(thumbH).rounded(3)
          .bg(this.drag ? t.muted : t.border).hover(s => s.bg(t.muted))
          .on_mouse_down("left", (e, cx) => { this.drag = { y: e.position.y, top: this.top }; this.handle.focus(); cx.stop_propagation(); cx.notify(); })))))
      .when(!this.file && !this.search && this.limited, el => el.child(div().flex_none().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))
      .when(Boolean(this.file), el => el.child(this.code
        ? h_flex().id("files-editor").flex_1().min_h(0).items_start().overflow_hidden()
            .on_window_mouse_move((e, cx) => {
              const d = this.fdrag;
              if (!d) return;
              if (e.pressed_button !== "left") { this.fdrag = null; cx.notify(); return; }
              const moved = d.axis === "y"
                ? this.fviewH - fthumbH > 0 && this.setFileTop(d.from + (e.position.y - d.at) / zoom * this.fileMaxTop() / (this.fviewH - fthumbH))
                : this.fviewW - hthumbW > 0 && this.setFileLeft(d.from + (e.position.x - d.at) / zoom * this.fileMaxLeft() / (this.fviewW - hthumbW));
              if (moved) cx.notify();
            })
            .on_window_mouse_up("left", (_e, cx) => { if (this.fdrag) { this.fdrag = null; cx.notify(); } })
            .child(div().relative().flex_none().w(gutterW).h_full().overflow_hidden()
              .children(Array.from({ length: Math.max(0, shown) }, (_, i) =>
                div().absolute().left(0).w(gutterW).top((first + i) * lh - this.ftop).h(lh).flex().items_center().justify_end().pr(14)
                  .font_family(font.font_family).text_size(font.font_size).text_color(t.dim).child(String(first + i + 1)))))
            .child(div().id("files-text").relative().flex_1().min_w(0).h_full().overflow_hidden()
              .on_size_change((size, cx) => {
                const z = settings().zoom || 1;
                this.fviewW = size.width / z; this.fviewH = size.height / z;
                cx.notify();
              })
              .child(div().absolute().top(-this.ftop).left(-this.fleft).w(editorW).h(editorH)
                .child(Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).size_full()))
              // Proto words, painted over the Go-colored text on the editor's own background.
              .children(this.visibleProto().map(({ top, left, w, h, word, kind }) =>
                div().absolute().top(top - this.ftop).left(left - this.fleft).w(w).h(h).flex().items_center().bg(t.background)
                  .font_family(font.font_family).text_size(font.font_size).text_color(kind === "t" ? SYN.teal : SYN.rose).child(word)))
              // Find: every match on screen, the current one stronger. Drawn over the text, see-through.
              .children(this.findOpen ? this.visibleBoxes().map(({ top, left, w, h, current }) =>
                div().absolute().top(top - this.ftop).left(left - this.fleft).w(w).h(h).rounded(2)
                  .bg(current ? FIND_CUR : FIND_BG).when(current, el => el.opacity(0.55))) : [])
              // Over the text: takes wheel scrolling first and stops it, so the editor never scrolls
              // itself (it would run past the end into blank space). Clicks and selection pass through.
              // Shift+wheel scrolls sideways.
              .child(div().id("files-wheel").absolute().top(0).left(0).size_full()
                .on_scroll_wheel((e, cx) => {
                  let dx = e.delta.x, dy = e.delta.y;
                  if (e.modifiers.shift && dx === 0) { dx = dy; dy = 0; }
                  cx.stop_propagation();
                  const a = this.setFileTop(this.ftop - dy / zoom), b = this.setFileLeft(this.fleft - dx / zoom);
                  if (a || b) cx.notify();
                }))
              .when(fthumbH > 0, el => el.child(div().id("files-fthumb").absolute().right(2).top(fthumbY).w(6).h(fthumbH).rounded(3)
                .bg(this.fdrag?.axis === "y" ? t.muted : t.border).hover(s => s.bg(t.muted))
                .on_mouse_down("left", (e, cx) => { this.fdrag = { axis: "y", at: e.position.y, from: this.ftop }; cx.stop_propagation(); cx.notify(); })))
              .when(hthumbW > 0, el => el.child(div().id("files-hthumb").absolute().bottom(2).left(hthumbX).h(6).w(hthumbW).rounded(3)
                .bg(this.fdrag?.axis === "x" ? t.muted : t.border).hover(s => s.bg(t.muted))
                .on_mouse_down("left", (e, cx) => { this.fdrag = { axis: "x", at: e.position.x, from: this.fleft }; cx.stop_propagation(); cx.notify(); }))))
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")))
      .when(this.findOpen && Boolean(this.code), el => el.child(this.findBar(t)))
      .when(Boolean(this.copyMenu), el => el.child(this.copyMenuView(t)));
  }
}
