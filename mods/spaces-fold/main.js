// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.
//
// spaces-fold: a copy of Herdr's shipped `spaces` mod (0.1.18) that can fold a
// repo's worktrees away under its main checkout. Chevron on the row folds one repo,
// the chevron in the header folds them all; the worktree you are in stays shown.
// Also: projects (named groups of spaces, with an icon), a revive button for bots
// whose terminal was lost, and spaces with a bot busy lately show through a fold.

import { View, div, svg, image } from "gpui-kit";
// The agents list, hosted inside each page when the block's props say { agents: true }: a copy
// of mods/agents-active/main.js (mods can't import from each other's folders).
import Agents, { HUB, swapNames, toggleSidebar, copyButton, botIn } from "./agents.js";
import { openMenu, openMove, menuInit, menuView, findInit, moveView, listInit, listView, listKeys, head as dialogHead } from "./dialogs.js";
import { v_flex, h_flex, ScrollHandle, InputState, Input, Slider, SliderState, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import { spaces, machines, panes, terminals, run, openOverlay, exec, hc, home, readTextFile, theme, shared, setShared, watchFolder, window, layout, props, closeOverlay, appHome, nextCommand, settings, layoutOptions } from "herdr";

// A theme color with a little of a project's color mixed in (both #rrggbb[aa]); base when either isn't.
// Given the text color `fg`, it mixes in less when needed so text on it keeps a contrast of 7:1.
function tint(base, color, amount, fg) {
  const hex = (c) => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c ?? "") ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
  const a = hex(base), b = hex(color);
  if (!a || !b) return base;
  const alpha = base.length === 9 ? base.slice(7) : "";
  const mix = (k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const lum = (rgb) => rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const f = hex(fg);
  const ok = (rgb) => { if (!f) return true; const [x, y] = [lum(rgb), lum(f)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) >= 7; };
  let k = amount;
  while (k > 0 && !ok(mix(k))) k -= 0.01;
  return "#" + mix(Math.max(0, k)).map((v) => v.toString(16).padStart(2, "0")).join("") + alpha;
}

// The agents list as its own block, on screen.
const agentsShown = () => { const a = find(layout(), "agents"); return Boolean(a && !a.hidden); };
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

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// Revive: a bot whose terminal was lost (a crash, a reboot, a dead battery) comes back as a
// plain shell at the same address. What to type there to get the bot back.
const quote = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
// On Windows the shell is PowerShell: plain paths go bare (cmd takes those too), a quote inside
// quotes is doubled, and a quoted program needs & in front or it's only a string.
// A program can be a bare name ("claude"), so its folder tells too.
const onWindows = (program, cwd) => /^[a-z]:[\\/]|^\\\\/i.test(cwd ?? "") || /^[a-z]:[\\/]|\\|\.(exe|cmd|bat|ps1)$/i.test(program);
const quoteWin = (a) => (/^[\w:\\./=+-]+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`);
function commandLine(argv, cwd) {
  if (!onWindows(argv[0], cwd)) return argv.map(quote).join(" ");
  const line = argv.map(quoteWin).join(" ");
  return line.startsWith("'") ? `& ${line}` : line;
}
function reviveCommand(bot, alone) {
  const argv = bot.argv?.length ? bot.argv : ["claude"];
  if ((bot.key ?? "claude") !== "claude") return commandLine(argv, bot.cwd);
  // Its flags stay (each with its value); what it was told to resume or do goes.
  const keep = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i], value = argv[i + 1] !== undefined && !argv[i + 1].startsWith("-");
    if (!a.startsWith("-")) continue;
    if (/^(-c|--continue|-r|--resume|--session-id)(=|$)/.test(a)) { if (value) i++; continue; }
    keep.push(a);
    if (value && !a.includes("=")) keep.push(argv[++i]);
  }
  // Its own conversation when known. Else the folder's latest, unless another bot
  // shares the folder: then Claude's picker, so two don't resume the same one.
  const how = bot.sid ? ["--resume", bot.sid] : alone ? ["-c"] : ["--resume"];
  return commandLine([argv[0], ...keep, ...how], bot.cwd);
}
// How long after a bot's last change of state its space still shows through a folded
// project or folded worktrees.
const RECENT = 10 * 60000;
// Pages: one project per page, like Arc's spaces. Spaces in no project share the last page.
const LOOSE = "loose";
// A project's color when it has none of its own: one of these, from its id, so it stays put.
const PAGE_COLORS = ["#5b8def", "#e3814f", "#22a99a", "#8b7cf6", "#d9649a", "#3fae6a", "#d8a63a", "#5bb4d9"];
// Picker presets: the page colors and charcoal.
const PRESETS = [...PAGE_COLORS, "#3a3d42"];
// Hex <-> hue (0-359) and saturation (0-100); the bars keep lightness at LIGHT (no black or white:
// charcoal is a preset for those who want one).
const LIGHT = 58;
function hsl(h, s, l = LIGHT) {
  s = Math.max(0, Math.min(100, s)) / 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.max(0, Math.min(255, Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))))));
  return "#" + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function hueSat(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), Math.round(s * 100), Math.round(l * 100)];
}
// Between two #rrggbb colors: k = 0 is a, 1 is b.
function mixHex(a, b, k) {
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}/i.test(a ?? "") || !/^#[0-9a-f]{6}/i.test(b ?? "")) return k < 0.5 ? a : b;
  const x = hex(a), y = hex(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join("");
}
// As Dia does: the color holds for the first 30% of a page's travel, blends to 60%, then is the next's.
const blendAt = (p) => Math.max(0, Math.min(1, (p - 0.3) / 0.3));
const colorOf = (p) => p?.color || (p ? PAGE_COLORS[[...p.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PAGE_COLORS.length] : null);
// A swipe turns the page when let go past this share of the list's width, or quickly (px/ms).
const SWIPE_SHARE = 0.28;
const FLICK = 0.5;
// A sideways wheel (no fingers on a trackpad) turns the page after this many px.
const WHEEL = 90;
// A terminal's space as spaces() names it (another machine's ids carry its name).
const spaceOf = (t) => {
  const id = t.labels?.["herdr.space"];
  return id ? (t.address.includes("/") ? `${t.address.split("/")[0]}/${id}` : id) : null;
};

// Projects: named groups of spaces (their worktrees come along), kept in the shared
// value "space.projects" as [{ id, name, spaces: [space ids], shut, machine }]. A space is in one at
// most. `machine` is the one it was made on: where it's listed while it has no spaces in view.
const projects = () => {
  const list = shared("space.projects");
  return Array.isArray(list) ? list.filter((p) => p && typeof p.id === "string" && Array.isArray(p.spaces)) : [];
};
function saveProjects(list) {
  // Closed spaces go. An away machine's spaces just aren't listed now, so they stay.
  const live = new Set(spaces().map((s) => s.id));
  setShared("space.projects", list.map((p) => ({ ...p, spaces: live.size ? p.spaces.filter((id) => id.includes("/") || live.has(id)) : p.spaces })));
}
const dropLine = (edge, t) => div().absolute().left(0).right(0).h(2).bg(t.accent)
  .when(edge === "top", (el) => el.top(0)).when(edge === "bottom", (el) => el.bottom(0));
// The machine a project with no spaces in view is listed under (null: this computer).
function homeOf(p, known) {
  const away = p.spaces.find((id) => id.includes("/"))?.split("/")[0];
  return [p.spaces.length ? away : p.machine, p.machine].find((m) => known.includes(m)) ?? null;
}
// Projects with the same name are one project, whatever machines its spaces are on:
// the later ones' spaces join the first, and the later ones go. True when it changed any.
function mergeSameNames() {
  const all = projects();
  const key = (p) => (p.name ?? "").trim().toLowerCase();
  const out = [];
  let changed = false;
  for (const p of all) {
    const first = key(p) && out.find((k) => key(k) === key(p));
    if (!first) { out.push({ ...p }); continue; }
    first.spaces = [...new Set([...first.spaces, ...p.spaces])];
    if (!first.icon && p.icon) first.icon = p.icon;
    changed = true;
  }
  if (changed) saveProjects(out);
  return changed;
}
const projectOf = (space) => projects().find((p) => p.spaces.includes(space))?.id ?? null;
// Puts a space in project `id`, out of any other (null: out of all).
function assign(space, id) {
  saveProjects(projects().map((p) => ({ ...p, spaces: p.id === id ? [...new Set([...p.spaces, space])] : p.spaces.filter((s) => s !== space) })));
}
// The space order with project `from` dropped on group `to` (a project, or a loose space with
// its worktrees): before it when dragged up, after it when dragged down. `rows` is every space
// in order as {id, key, machine}. Each machine's spaces only trade places among themselves.
function moveGroup(rows, from, to, empty, home = null) {
  const queues = new Map();
  for (const m of new Set(rows.map((r) => r.machine))) {
    const mine = rows.filter((r) => r.machine === m);
    const moving = mine.filter((r) => r.key === from);
    const rest = mine.filter((r) => r.key !== from);
    const first = rest.findIndex((r) => r.key === to);
    if (moving.length && first !== -1) {
      const up = mine.findIndex((r) => r.key === to) < mine.findIndex((r) => r.key === from);
      rest.splice(up ? first : rest.findLastIndex((r) => r.key === to) + 1, 0, ...moving);
      queues.set(m, rest);
    } else queues.set(m, empty && m === home ? [...moving, ...rest] : mine); // empty projects head their machine's list
  }
  return rows.map((r) => queues.get(r.machine).shift().id);
}
// A project's icon: what its `icon` says (an emoji, or an image file's path), else the
// favicon found in its spaces' repos. Images are copied to where the app can draw them from.
const ICONS = "data/spaces-fold/icons";
const isPath = (icon) => /^[~/]/.test(icon ?? "");
// Prints a folder's candidate icons: tracked files in a repo, else a shallow look.
const FIND_ICONS = `{ git ls-files 2>/dev/null || find . -maxdepth 5 -type f \\( -name '*.svg' -o -name '*.png' \\) -not -path '*/node_modules/*' -not -path '*/.*' | sed 's|^\\./||'; } | grep -iE '(^|/)(favicon|icon|apple-touch-icon|logo)[^/]*\\.(svg|png)$' | grep -vE 'node_modules|\\.iconset/|@2x' | head -300`;
const iconRank = (path) => {
  const name = path.split("/").pop().toLowerCase();
  const kind = /^favicon.*\.svg$/.test(name) ? 0 : name === "icon.svg" ? 1 : /^favicon.*\.png$/.test(name) ? 2 : /^apple-touch-icon/.test(name) ? 3 : /^icon.*\.png$/.test(name) ? 4 : name === "logo.svg" ? 5 : 6;
  return kind * 1000 + path.length;
};
// The name and color dialog floats beside the sidebar without dimming it, so a color being
// tried shows on the sidebar as you pick; the spaces checklist is a plain dialog.
const SHADOW = 12;
const projectDialog = (project) => openOverlay(project.mode === "name"
  ? { mod: "spaces-fold", kind: "window", key: "spaces-fold-project", frame: "none", width: 340 + SHADOW * 2, at: { x: (layout()?.children?.find?.((n) => n.id === "sidebar")?.size?.px ?? 268) * (settings()?.zoom || 1) + 24 - SHADOW, y: 70 - SHADOW }, props: { project } }
  : { mod: "spaces-fold", kind: "dialog", width: 460, props: { project } });

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// What the windows in dialogs.js need from here.
const H = { projects, assign, projectDialog, colorOf, spaceAvatar, MARK, place };

export default class Spaces extends View {
  init(_props, cx) {
    if (props()?.spaceMenu) return menuInit(this, cx, H);
    if (props()?.move) return findInit(this, cx, "Search pages");
    // Opened as the page picker: only keys to take.
    if (props()?.pagePicker || props()?.spacePicker) {
      this.at = null; // starts on the page you are on
      // Tab turns on search: a field that filters the list as you type, Enter opens the highlight.
      this.searching = false;
      this.query = "";
      this.search = InputState.new({ value: "" });
      this.search.on("change", (_e, cx) => { this.query = this.search.value(); this.at = 0; cx.notify(); });
      this.search.on("submit", () => this.pickGo?.(this.at));
      this.handle = cx.focus_handle();
      this.handle.focus();
      cx.timer.after(50, () => this.handle.focus());
      return;
    }
    // Opened as a project's dialog (its name, or its spaces): no list to keep up.
    const pj = props()?.project;
    if (pj) {
      if (pj.mode !== "name") { this.rename = (id) => projectDialog({ mode: "name", id }); return listInit(this, cx, H); }
      this.text = projects().find((p) => p.id === pj.id)?.name ?? pj.name ?? "";
      this.input = InputState.new({ value: this.text });
      if (this.text) this.input.set_selected_range({ start: 0, end: this.text.length });
      this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
      // Only the Save button saves: Enter in a field doesn't.
      this.iconText = projects().find((p) => p.id === pj.id)?.icon ?? "";
      this.iconInput = InputState.new({ value: this.iconText });
      this.iconInput.on("change", (_e, cx) => { this.iconText = this.iconInput.value(); cx.notify(); });
      this.colorPick = projects().find((p) => p.id === pj.id)?.color ?? null;
      this.colorTouched = false; // only a color chosen in this dialog is saved with it
      // A new page starts with the palette color fewest pages have, and keeps it unless changed.
      if (!pj.id) {
        const uses = (c) => projects().filter((p) => colorOf(p) === c).length;
        this.colorPick = PAGE_COLORS.reduce((best, c) => (uses(c) < uses(best) ? c : best));
        this.colorTouched = true;
      }
      // A new page can start with a space on any machine, also one with no spaces yet, which no page
      // lists. null: spaces you have; "": this computer; else a machine's name.
      if (!pj.id && !pj.add) {
        this.first = pj.machine ?? null;
        this.loadMachines(cx);
      }
      // Any color, typed as hex.
      this.hexInput = InputState.new({ value: this.colorPick ?? colorOf(projects().find((p) => p.id === pj.id)) ?? "" });
      this.hexInput.on("change", (_e, cx) => {
        const v = this.hexInput.value().trim();
        const hex = /^#?[0-9a-f]{6}$/i.test(v) ? `#${v.replace(/^#/, "").toLowerCase()}` : null;
        if (hex) this.tryColor(hex, cx, true, false);
      });
      const [h0, s0] = hueSat(this.hexInput.value() || "#5b8def");
      this.hue = SliderState.new({ min: 0, max: 359, value: h0 });
      this.sat = SliderState.new({ min: 15, max: 100, value: Math.max(15, s0) });
      const slid = (_v, cx) => { this.tryColor(hsl(this.hue.value(), this.sat.value()), cx, false); };
      this.hue.on("change", slid);
      this.sat.on("change", slid);
      this.input.focus();
      cx.timer.after(600, () => this.input.focus());
      this.handle = cx.focus_handle();
      return;
    }
    this.heads = new Map(); // space -> the top row it is listed under (itself, or its main checkout)
    this.headList = []; // top rows' spaces, for a project's checklist
    // project -> { key: what it was found for, file: the drawable copy or null }
    try { this.icons = JSON.parse(localStorage.getItem("project.icons") ?? "{}"); } catch { this.icons = {}; }
    if (!this.icons || typeof this.icons !== "object" || Array.isArray(this.icons)) this.icons = {};
    this.iconBusy = new Set();
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.grab = null; // the project being dragged, as {key, moved}
    this.wanted = null; // the space order a dropped project asked for, until Herdr has it
    this.full = []; // every space in order, with the group it moves with
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    this.paging = localStorage.getItem("pages.on") !== "0";
    // A color left being tried (Herdr quit with the dialog open) was never saved.
    if (shared("space.colorPreview")) cx.timer.after(1, () => setShared("space.colorPreview", null));
    this.page = localStorage.getItem("page") || null;
    try { this.lastIn = JSON.parse(localStorage.getItem("pages.last") ?? "{}") ?? {}; } catch { this.lastIn = {}; }
    this.pageOf = new Map(); // space -> its page (a project id, or LOOSE)
    this.pages = []; // page ids in list order
    // Hosting the agents: one for the page shown, one for the page coming in.
    this.hosting = props()?.agents === true;
    // Herdr keeps a mod's localStorage per props: with { agents: true } this copy starts a new
    // store. Bring over what the plain list remembered (folds, lost bots), once.
    if (this.hosting && !localStorage.getItem("store.moved")) {
      cx.spawn(async (cx) => {
        try {
          const old = JSON.parse(await readTextFile(`${appHome()}/data/spaces-fold/store.json`) ?? "{}");
          for (const [k, v] of Object.entries(old)) if (localStorage.getItem(k) == null) localStorage.setItem(k, v);
          // Lost-bot records: keep both, this store's newer ones winning.
          try {
            const bots = { ...JSON.parse(old.bots ?? "{}"), ...JSON.parse(localStorage.getItem("bots") ?? "{}") };
            localStorage.setItem("bots", JSON.stringify(bots));
            this.bots = bots;
          } catch {}
          try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch {}
          try { this.shut = new Set(JSON.parse(localStorage.getItem("worktrees.folded") ?? "[]")); } catch {}
        } catch {}
        localStorage.setItem("store.moved", "1");
        cx.notify();
      });
    }
    if (this.hosting) {
      this.agentsHere = cx.new(Agents, { embedded: true });
      this.agentsBeside = cx.new(Agents, { embedded: true, beside: true, page: null });
      // A swipe over the hosted agents is queued here and handled by the page itself, from its
      // own task: the agents' cx could only redraw (and time) the agents.
      this.swipeQueue = [];
      cx.spawn(async (cx) => {
        for (;;) {
          await new Promise((wake) => { this.wake = wake; });
          // Copies: the event object may be reused by the time this runs.
          for (const e of this.swipeQueue.splice(0)) this.onSwipe(e, cx);
          cx.notify();
        }
      });
      HUB.onSwipe = (e) => {
        this.swipeQueue.push({ delta: { x: e.delta.x, y: e.delta.y }, touch_phase: e.touch_phase });
        this.wake?.();
      };
    }
    // A swipe: dx while the fingers move, their speed, which axis they took, and the slide after.
    this.swipe = { live: false, axis: null, dx: 0, v: 0, at: 0, wheel: 0, out: 0, sliding: false };
    this.width = 260; // the list's width (layout px), for how far a page slides
    // "spaces-fold.page-next" / "page-prev": from the agents panel's swipes, or a key in keys.json.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "page-next" || c === "page-prev") this.turnPage(c === "page-next" ? 1 : -1, cx);
        // A swipe over another block (agents, page icons), passed on as swipe:<x>:<y>:<phase>.
        else if (c.startsWith("swipe:")) {
          const [, x, y, phase] = c.split(":");
          this.onSwipe({ delta: { x: Number(x) || 0, y: Number(y) || 0 }, touch_phase: phase }, cx);
        }
        // From the pages-dock block: go to a page, move a dragged space there, edit its project.
        else if (c.startsWith("go-")) this.goPage(c.slice(3), cx);
        else if (c.startsWith("drop-")) this.dropOnPage(c.slice(5), cx);
        else if (c.startsWith("edit-")) this.editPage(c.slice(5));
        else if (c.startsWith("name-")) projectDialog({ mode: "name", id: c.slice(5) });
        // From the New page window: a page's first space, on the machine chosen there.
        else if (c.startsWith("start-")) this.startPage(c.slice(6), cx);
        // Bot names or space names in the agents list ("cmd-alt-b": "spaces-fold.names").
        else if (c === "names") swapNames();
        // Move the space you are in to another page ("spaces-fold.move" in keys.json).
        else if (c === "move") { const s = spaces().find((x) => x.active); if (s) openMove(this.heads.get(s.id) ?? s.id, this.headList); }
        // The page picker (bound to a key in keys.json: "cmd-k": "spaces-fold.pick").
        else if (c === "pick") openOverlay({ mod: "spaces-fold", kind: "dialog", width: 380, props: { pagePicker: true } });
        // The spaces of the page shown ("cmd-j": "spaces-fold.pick-space").
        // From a companion (the phone web version): web-<url-encoded JSON>, see fromWeb.
        else if (c.startsWith("web-")) this.fromWeb(c.slice(4), cx);
        else if (c === "pick-space") openOverlay({ mod: "spaces-fold", kind: "dialog", width: 380, props: { spacePicker: this.currentPage() } });
      }
    });
    this.adopt = null; // { page, known, at }: a space made from a page joins it
    this.started = Date.now();
    this.filed = new Set(); // spaces checked for a page to join (a new worktree joins the page it was made on)
    this.madeOn = new Map(); // a new space -> the page shown when it came, until its git is known
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    // Repos whose worktrees are folded away under their main checkout (by g.repo).
    try { this.shut = new Set(JSON.parse(localStorage.getItem("worktrees.folded") ?? "[]")); } catch { this.shut = new Set(); }
    this.repos = []; // repos that have worktrees listed, for fold all
    // Revive: address -> { pid, argv, key, cwd, sid } for every terminal seen running a bot.
    try { this.bots = JSON.parse(localStorage.getItem("bots") ?? "null"); } catch { this.bots = null; }
    if (this.bots && (typeof this.bots !== "object" || Array.isArray(this.bots))) this.bots = null;
    this.dead = new Map(); // space -> its lost bots' terminals
    this.recent = new Set(); // spaces with a bot busy now or within RECENT: these show through a fold
    this.reviving = {}; // address -> when it was sent its command
    this.asked = {}; // address -> when its conversation id was last read
    this.trackBots(cx);
    cx.timer.every(2000, (cx) => { this.trackBots(cx); this.projectIcons(cx); });
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  // Remembers which terminals run a bot, and finds the ones that lost theirs. A lost
  // terminal gets a new shell (another pid) at its address; a bot someone quit leaves
  // the shell it was started from, so that one is forgotten.
  trackBots(cx) {
    const ts = terminals();
    if (!ts.length) return;
    const now = Date.now();
    const before = JSON.stringify(this.bots);
    if (!this.bots) {
      // First run: the shells whose status all went at one moment lost a bot together.
      this.bots = {};
      const lost = ts.filter((t) => t.state === "live" && t.program?.shell && !t.reported && t.status_ms && spaceOf(t));
      const last = Math.max(0, ...lost.map((t) => t.status_ms));
      const together = lost.filter((t) => last - t.status_ms < 3000);
      if (together.length > 1) for (const t of together) this.bots[t.address] = { pid: 0, key: "claude", cwd: t.cwd };
    }
    const dead = new Map();
    const recent = new Set();
    const seen = new Set();
    for (const t of ts) {
      if (t.state !== "live" || !spaceOf(t)) continue;
      seen.add(t.address);
      const bot = this.bots[t.address];
      // Working or waiting on you now, or its state changed (it finished, it started) a moment ago.
      if (t.program?.agent && (t.status === "working" || t.status === "blocked" || now - (t.status_ms ?? 0) < RECENT)) recent.add(spaceOf(t));
      if (t.program?.agent) {
        const fg = t.foreground?.pid ?? null;
        const next = { pid: t.pid, fg, argv: t.foreground?.argv ?? bot?.argv ?? null, key: t.program.key, cwd: t.cwd, sid: bot && bot.fg === fg ? bot.sid ?? null : null };
        this.bots[t.address] = next;
        delete this.reviving[t.address];
        // Claude Code writes each running session's id by pid: read now and then (it changes on /clear).
        if (next.key === "claude" && fg && !t.address.includes("/") && now - (this.asked[t.address] ?? 0) > 30000) {
          this.asked[t.address] = now;
          cx.spawn(async () => {
            try {
              const sid = JSON.parse(await readTextFile(`${home()}/.claude/sessions/${fg}.json`) ?? "null")?.sessionId;
              const cur = this.bots[t.address];
              if (sid && cur?.fg === fg && cur.sid !== sid) {
                cur.sid = sid;
                localStorage.setItem("bots", JSON.stringify(this.bots));
              }
            } catch {}
          });
        }
      } else if (bot && t.program?.shell) {
        if (bot.pid === t.pid) delete this.bots[t.address];
        else if (now - (this.reviving[t.address] ?? 0) > 20000) {
          const space = spaceOf(t);
          dead.set(space, [...(dead.get(space) ?? []), t.address]);
        }
      }
    }
    // Closed terminals. An away machine's just aren't listed now.
    for (const a of Object.keys(this.bots)) if (!seen.has(a) && !a.includes("/")) delete this.bots[a];
    if (JSON.stringify(this.bots) !== before) localStorage.setItem("bots", JSON.stringify(this.bots));
    const was = JSON.stringify([[...this.dead], [...this.recent].sort()]);
    this.dead = dead;
    this.recent = recent;
    if (JSON.stringify([[...dead], [...recent].sort()]) !== was) cx.notify();
  }

  // Types each lost bot's command into its shell.
  revive(addresses, cx) {
    const ts = terminals();
    const now = Date.now();
    for (const a of addresses) {
      const bot = this.bots?.[a], t = ts.find((k) => k.address === a);
      if (!bot || !t?.program?.shell) continue;
      const alone = !ts.some((k) => k.address !== a && k.state === "live" && k.cwd === t.cwd && (k.program?.agent || this.bots[k.address]));
      this.reviving[a] = now;
      hc(["send", a, reviveCommand(bot, alone)]).catch(() => {});
    }
    for (const [space, list] of this.dead) this.dead.set(space, list.filter((a) => !addresses.includes(a)));
    cx.notify();
  }

  // Finds each project's icon when what it depends on changes: its `icon`, or its spaces' folders.
  projectIcons(cx) {
    const sp = spaces();
    if (!sp.length) return;
    const ps = panes();
    for (const p of projects()) {
      const folders = p.spaces.map((id) => sp.find((s) => s.id === id)).filter((s) => s && !s.machine).map((s) => place(s, ps)).filter(Boolean);
      const key = JSON.stringify(p.icon ? [p.icon] : ["auto2", ...folders]);
      if (this.icons[p.id]?.key === key || this.iconBusy.has(p.id)) continue;
      this.iconBusy.add(p.id);
      cx.spawn(async (cx) => {
        let file = null;
        try {
          let src = null;
          if (isPath(p.icon)) src = p.icon.replace(/^~(?=\/)/, home());
          else if (!p.icon) {
            // The best one across its spaces: a real favicon in a later space beats a logo in the first.
            let best = Infinity;
            for (const folder of [...new Set(folders)]) {
              const r = await exec("sh", ["-c", FIND_ICONS], { cwd: folder });
              const found = r.stdout.split("\n").filter(Boolean).sort((a, b) => iconRank(a) - iconRank(b))[0];
              const rank = found ? Math.floor(iconRank(found) / 1000) : Infinity;
              if (rank < best) { best = rank; src = `${folder}/${found}`; }
            }
          }
          const ext = src && /\.(svg|png|jpe?g|webp|gif)$/i.exec(src)?.[1].toLowerCase();
          if (ext) {
            const to = `${ICONS}/${p.id}-${Date.now().toString(36)}.${ext}`;
            const r = await exec("sh", ["-c", 'mkdir -p "$1" && rm -f "$1/$2"-* && cp "$3" "$4" && case "$4" in *.svg) ;; *) sips -Z 64 "$4" >/dev/null 2>&1 || true ;; esac', "sh", `${appHome()}/${ICONS}`, p.id, src, `${appHome()}/${to}`]);
            if (r.code === 0) file = to;
          }
        } catch {}
        this.icons[p.id] = { key, file };
        this.iconBusy.delete(p.id);
        const live = new Set(projects().map((k) => k.id));
        for (const id of Object.keys(this.icons)) if (!live.has(id)) delete this.icons[id];
        localStorage.setItem("project.icons", JSON.stringify(this.icons));
        cx.notify();
      });
    }
  }

  // The name dialog's Save: a new project (then its spaces), or a new name.
  nameProject() {
    const pj = props().project;
    this.endPreview();
    const name = this.text.trim();
    closeOverlay(props().overlay);
    if (!name) return;
    const icon = this.iconText.trim();
    const color = this.colorPick && this.colorTouched ? { color: this.colorPick } : {};
    const first = this.first ?? null; // the machine its first space opens on, if one was chosen
    const start = (id) => run(`spaces-fold.start-${encodeURIComponent(JSON.stringify({ page: id, machine: first }))}`);
    if (pj.id) { saveProjects(projects().map((p) => (p.id === pj.id ? { ...p, name, icon, ...color } : p))); return; }
    // A name already in use joins that project instead of making a second one.
    const same = projects().find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
    if (same) {
      if (pj.add) assign(pj.add, same.id);
      if (first !== null) { start(same.id); return; }
      projectDialog({ mode: "spaces", id: same.id, heads: pj.heads ?? [], machine: pj.machine });
      return;
    }
    const id = `pj${Date.now().toString(36)}`;
    saveProjects([...projects(), { id, name, icon, spaces: pj.add ? [pj.add] : [], ...(first || pj.machine ? { machine: first || pj.machine } : {}), ...color }]);
    if (first !== null) { start(id); return; }
    projectDialog({ mode: "spaces", id, heads: pj.heads ?? [], machine: pj.machine });
  }

  // Every machine you added: what is known at once, then its state now.
  loadMachines(cx) {
    this.machines = machines().filter((m) => m.name).map((m) => ({ name: m.name, state: m.layout === "unavailable" ? "unavailable" : "connected" }));
    this.refreshMachines(cx);
  }
  // What a new page starts with: spaces you have (picked next), or a new space on a machine.
  firsts() {
    return [{ id: null, name: "Spaces I have" }, { id: "", name: "This computer" }, ...this.machines.map((m) => ({ id: m.name, name: m.name, off: m.state === "connected" ? null : (m.state ?? "asleep").replace(/_/g, " ") }))];
  }
  firstPicker(t) {
    return h_flex().flex_wrap().gap(6).children(this.firsts().map((m) => {
      const on = m.id === this.first;
      return h_flex().id(`pj-first-${m.id ?? "none"}`).h(26).max_w_full().px(9).gap(6).items_center().rounded(7).border_1().text_size(12)
        .border_color(on ? t.accent : t.input).bg(on ? t.selected : t.background).text_color(m.off ? t.dim : t.foreground)
        .when(Boolean(m.off), (el) => el.opacity(0.6).tooltip(`${m.name}: ${m.off}`))
        .when(!m.off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.first = m.id; cx.notify(); }))
        .when(m.id !== null, (el) => el.child(svg(`mods/workspace-chrome/${m.id ? "server" : "monitor"}.svg`).size(12).flex_none().text_color(t.dim)))
        .child(div().min_w(0).truncate().child(m.name));
    }));
  }
  // The arrows go through the machines that can be reached; ⌘↵ (Ctrl+Enter) saves.
  nameKeys(e, cx) {
    if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control)) this.nameProject();
    else if ((e.key === "down" || e.key === "up") && this.first !== undefined) {
      const list = this.firsts().filter((m) => !m.off), at = list.findIndex((m) => m.id === this.first);
      this.first = list[(at + (e.key === "down" ? 1 : list.length - 1) + list.length) % list.length].id;
      cx.notify();
    } else return;
    cx.stop_propagation();
  }

  // A color chosen in the dialog: kept for Save, shown on the project's page at once (at most
  // every 40 ms while dragging), and the sliders and hex field follow whichever moved.
  tryColor(hex, cx, sliders = true, field = true) {
    this.colorPick = hex;
    this.colorTouched = true;
    if (sliders) {
      const [h, s] = hueSat(hex);
      // Greys (charcoal) have no hue of their own: the bars stay where they were.
      if (s > 5) { this.hue?.set_value(h); this.sat?.set_value(Math.max(15, s)); }
    }
    if (field) this.hexInput?.set_value(hex);
    const id = props()?.project?.id;
    if (id) {
      this.previewing = true;
      const send = () => { this.previewAt = Date.now(); this.previewDue = false; setShared("space.colorPreview", { id, color: this.colorPick }); };
      if (Date.now() - (this.previewAt ?? 0) > 40) send();
      else if (!this.previewDue) { this.previewDue = true; cx.timer.after(45, send); }
    }
    cx.notify();
  }

  // Back to the saved color (Cancel, Esc, closing), or done trying (Save).
  endPreview() {
    if (!this.previewing) return;
    this.previewing = false;
    setShared("space.colorPreview", null);
  }

  close() {
    this.endPreview();
  }

  // The picker: presets, a hue bar, an intensity bar, and the hex.
  picker(t) {
    const typed = this.hexInput?.value() ?? ""; // empty, or half a color while typing: not one to draw
    const now = this.colorPick ?? (/^#[0-9a-f]{6}$/i.test(typed) ? typed : "#5b8def");
    const h = this.hue.value();
    const bar = (state, stops) => Slider.new(state).w_full().child(
      SliderTrack.new(state).flex().items_center().h(22).w_full().child(
        SliderIndicator.new(state).relative().w_full().h(10).rounded(5)
          .child(h_flex().absolute().top(0).left(0).size_full().rounded(5).overflow_hidden().children(stops.map((c, i) => div().id(`stop-${i}`).flex_1().h_full().bg(c))))
          .child(SliderThumb.new(state).absolute().top(-3).size(16).rounded(8).bg("#ffffff").border_2().border_color("#00000055").ml(-8))));
    // A press here picks, it doesn't drag the window.
    return v_flex().gap(8).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(h_flex().gap(10).items_center()
        .child(div().size(36).flex_none().rounded(9).bg(now).border_1().border_color(t.border))
        .child(this.swatches(t, now, (c, cx) => this.tryColor(c, cx))))
      .child(bar(this.hue, Array.from({ length: 36 }, (_, i) => hsl(i * 10, 80))))
      .child(bar(this.sat, Array.from({ length: 12 }, (_, i) => hsl(h, 15 + (i * 85) / 11))))
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(11.5).text_color(t.dim).child("Hex"))
        .child(Input.new(this.hexInput).w(96).flex_none().h(28).px(8).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(props()?.project?.id ? "Shows as you pick" : "")));
  }

  // The page picker: a key per page, in blocks of the keyboard's left hand (1234 qwer asdf zxcv),
  // then the next four columns (5678 tyui ghjk bn): 30 keys. Pages past that have none. A key
  // goes there at once; arrows and Enter work too; Esc closes.
  // The picker's search: the field (or the hint to press Tab), and the keys it takes.
  searchRow(t, title, hint) {
    return this.searching
      ? h_flex().px(4).pt(2).pb(8).gap(8).items_center()
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).child(Input.new(this.search).h(30).px(8).rounded(7).border_1().border_color(t.accent).bg(t.background).text_size(13).text_color(t.foreground)))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child("Tab or Esc: back"))
      : h_flex().px(8).pt(2).pb(8).gap(8).items_center().text_size(11.5).text_color(t.dim).child(title).child(div().flex_1())
        .when(Boolean(hint), (el) => el.child(div().flex_none().child(hint)))
        // The way to search, said plainly: a Tab keycap and what it does.
        .child(h_flex().flex_none().h(26).pl(4).pr(9).gap(6).items_center().rounded(7).bg(t.raised).border_1().border_color(t.accent + "88")
          .child(div().px(6).h(18).flex().items_center().rounded(4).bg(t.background).border_1().border_color(t.border)
            .text_size(11).font_semibold().text_color(t.foreground).child("Tab"))
          .child(div().text_size(12).font_medium().text_color(t.foreground).child("to search")));
  }

  // Keys while searching: arrows move, Enter opens, Esc leaves the search. True when taken.
  searchKeys(k, count, go, cx) {
    if (!this.searching) return false;
    // Esc or Tab again: back to keys (Tab toggles search).
    if (k === "escape" || k === "tab") { this.searching = false; this.query = ""; this.search.set_value(""); this.at = 0; this.handle.focus(); }
    else if (k === "down") this.at = (this.at + 1) % Math.max(1, count);
    else if (k === "up") this.at = (this.at + Math.max(1, count) - 1) % Math.max(1, count);
    else if (k === "enter") { go(this.at); return true; }
    else return true; // typing: the field has it
    cx.stop_propagation();
    cx.notify();
    return true;
  }

  startSearch(cx) {
    this.searching = true;
    this.at = 0;
    this.search.focus();
    cx.timer.after(30, () => this.search.focus());
    cx.stop_propagation();
    cx.notify();
  }

  pagePicker(t) {
    const pages = shared("space.pages");
    const all = Array.isArray(pages?.list) ? pages.list : [];
    const q = this.searching ? this.query.trim().toLowerCase() : "";
    const list = q ? all.filter((p) => (p.name ?? "").toLowerCase().includes(q)) : all;
    const status = new Map(spaces().map((s) => [s.id, s.status]));
    const KEYS = [..."1234qwerasdfzxcv5678tyuighjkbn"];
    // Keys only outside search: while searching, typing filters.
    const keys = list.map((_, i) => (this.searching ? null : KEYS[i] ?? null));
    const close = () => closeOverlay(props().overlay);
    const go = (i) => { const p = list[i]; if (!p) return; close(); run(`spaces-fold.go-${p.id}`); };
    this.pickGo = go;
    const cur = Math.max(0, list.findIndex((p) => p.id === pages?.cur));
    if (this.at === null || this.at === undefined || this.at >= list.length) this.at = cur;
    const badge = (text, on) => div().w(20).h(20).flex_none().flex().items_center().justify_center().rounded(5)
      .bg(on ? t.accent : t.raised).border_1().border_color(t.border).text_size(11).font_semibold()
      .text_color(on ? t.accent_foreground : t.muted).child(text);
    return v_flex().id("page-picker").track_focus(this.handle).w_full().min_h(0).p(8).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        const k = (e.key ?? "").toLowerCase();
        if (this.searchKeys(k, list.length, go, cx)) return;
        if (k === "escape") { close(); cx.stop_propagation(); return; }
        if (k === "tab" && !e.modifiers?.shift) { this.startSearch(cx); return; }
        if (k === "down") this.at = (this.at + 1) % list.length;
        else if (k === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (k === "enter") { go(this.at); return; }
        // Right: that project's spaces, in a picker of their own.
        else if (k === "right") {
          const p = list[this.at];
          if (p) { close(); openOverlay({ mod: "spaces-fold", kind: "dialog", width: 380, props: { spacePicker: p.id } }); }
          cx.stop_propagation();
          return;
        }
        else {
          const i = keys.indexOf(k);
          if (i >= 0) { go(i); cx.stop_propagation(); return; }
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(this.searchRow(t, "Go to a page", "→ its spaces"))
      .when(!list.length, (el) => el.child(div().px(8).py(10).text_size(12.5).text_color(t.dim).child(q ? "No page matches." : "No pages yet.")))
      .children(list.map((p, i) => {
        const sts = (p.spaces ?? []).map((id) => status.get(id));
        const wait = sts.includes("blocked") ? t.blocked : sts.includes("done") ? t.done : null;
        return h_flex().id(`pick-${p.id}`).h(36).px(8).gap(10).rounded(8).items_center().cursor_pointer()
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => go(i))
          .child(h_flex().size(22).flex_none().items_center().justify_center().rounded(6)
            .bg(p.color ? tint(t.chrome, p.color, 0.35) : t.raised)
            .child(p.loose ? svg("mods/workspace-chrome/files.svg").size(11).text_color(t.muted)
              : p.file ? image(p.file).size(16).rounded(4)
              : p.emoji ? div().text_size(11).child(p.emoji)
              : svg("mods/workspace-chrome/folder.svg").size(11).text_color(t.muted)))
          .child(div().flex_1().min_w(0).truncate().text_size(13).when(p.id === pages?.cur, (el) => el.font_semibold()).child(p.name))
          .when(Boolean(wait), (el) => el.child(div().size(7).rounded(4).bg(wait)))
          .when(Boolean(keys[i]), (el) => el.child(badge(keys[i].toUpperCase(), false)));
      }));
  }

  // A project's spaces, with the same keys: a key goes to that space. Left or Shift+Tab: back
  // to the projects.
  spacePicker(t) {
    const pages = shared("space.pages");
    const page = (pages?.list ?? []).find((p) => p.id === props().spacePicker);
    const ids = new Set(page?.spaces ?? []);
    const q = this.searching ? this.query.trim().toLowerCase() : "";
    const list = spaces().filter((s) => ids.has(s.id) && (!q || `${s.name} ${s.machine ?? ""}`.toLowerCase().includes(q)));
    const KEYS = this.searching ? [] : [..."1234qwerasdfzxcv5678tyuighjkbn"];
    const close = () => closeOverlay(props().overlay);
    const go = (i) => { const s = list[i]; if (!s) return; close(); run("space.select", { id: s.id }); };
    this.pickGo = go;
    const cur = Math.max(0, list.findIndex((s) => s.active));
    if (this.at === null || this.at === undefined || this.at >= list.length) this.at = cur;
    const tone = { blocked: t.blocked, done: t.done, working: t.working };
    return v_flex().id("space-picker").track_focus(this.handle).w_full().min_h(0).p(8).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        const k = (e.key ?? "").toLowerCase();
        if (this.searchKeys(k, list.length, go, cx)) return;
        if (k === "escape") { close(); cx.stop_propagation(); return; }
        if (k === "tab" && !e.modifiers?.shift) { this.startSearch(cx); return; }
        if (k === "down") this.at = (this.at + 1) % Math.max(1, list.length);
        else if (k === "up") this.at = (this.at + list.length - 1) % Math.max(1, list.length);
        else if (k === "enter") { go(this.at); return; }
        else if (k === "left" || (k === "tab" && e.modifiers?.shift)) {
          close();
          openOverlay({ mod: "spaces-fold", kind: "dialog", width: 380, props: { pagePicker: true } });
          cx.stop_propagation();
          return;
        } else {
          const i = KEYS.indexOf(k);
          if (i >= 0 && i < list.length) { go(i); cx.stop_propagation(); }
          return;
        }
        cx.stop_propagation();
        cx.notify();
      })
      .child(this.searchRow(t, h_flex().gap(7).min_w(0).items_center()
        .when(Boolean(page), (el) => el.child(div().size(8).rounded(4).bg(page.color ?? t.dim)))
        .child(div().truncate().child(`Spaces in ${page?.name ?? "this page"}`)), "← pages"))
      .when(!list.length, (el) => el.child(div().px(8).py(10).text_size(12.5).text_color(t.dim).child(q ? "No space matches." : "No spaces here yet.")))
      .children(list.map((s, i) => {
        const colors = shared("space.colors") ?? {};
        const c = colors[s.id] ?? "ansi6";
        const fill = c.startsWith("#") ? c : (MARK[c] ?? t[c]);
        return h_flex().id(`pick-space-${s.id}`).h(34).px(8).gap(10).rounded(8).items_center().cursor_pointer()
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((st) => st.bg(t.hover))
          .on_click(() => go(i))
          .child(h_flex().size(20).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(s.name)))
          .child(div().flex_1().min_w(0).truncate().text_size(13).when(s.active, (el) => el.font_semibold()).child(s.name))
          .when(Boolean(s.machine), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(s.machine)))
          .when(Boolean(tone[s.status]), (el) => el.child(div().size(7).rounded(4).bg(tone[s.status])))
          .when(i < KEYS.length, (el) => el.child(div().w(20).h(20).flex_none().flex().items_center().justify_center().rounded(5)
            .bg(t.raised).border_1().border_color(t.border).text_size(11).font_semibold().text_color(t.muted).child(KEYS[i].toUpperCase())));
      }));
  }

  // A row of colors to pick a project's from; `now` is ringed.
  swatches(t, now, pick) {
    return h_flex().gap(6).flex_wrap().children(PRESETS.map((c) => div().id(`pj-color-${c}`).size(18).rounded(9).bg(c).cursor_pointer()
      .border_2().border_color(now === c ? t.foreground : "#00000000")
      .hover((s) => s.opacity(0.8))
      .on_click((_e, cx) => pick(c, cx))))
      ;
  }

  projectOverlay(t) {
    const pj = props().project;
    const close = () => closeOverlay(props().overlay);
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    const title = (text) => h_flex().items_center().child(div().flex_1().truncate().text_size(15).font_semibold().child(text))
      .child(div().text_size(11).text_color(t.dim).child("Esc"));
    if (pj.mode === "name") {
      // It floats over the window: drawn here with its own frame and a heavy black shadow
      // (in the clear margin around it, SHADOW px), so it reads as above everything.
      const card = v_flex().id("project-name").track_focus(this.handle)
        .on_key_down((e, cx) => { if (e.key === "escape") { this.endPreview(); close(); cx.stop_propagation(); } else this.nameKeys(e, cx); })
        .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground).rounded(12).border_1().border_color("#000000")
        .child(title(pj.id ? "Rename page" : "New page"))
        .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Name"))
        .child(div().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h(36).px(10).rounded(9).border_1().border_color(t.accent).bg(t.background).text_size(12.8).text_color(t.foreground)))
        .when(!pj.id, (el) => el.child(div().pt(6).text_size(11.5).text_color(t.dim).child("A page groups spaces, with their worktrees.")))
        .when(this.first !== undefined, (el) => el
          .child(h_flex().pt(14).pb(7).text_size(11.5).text_color(t.dim).child(div().flex_1().child("Start with")).child("↑↓"))
          .child(this.firstPicker(t))
          .child(div().pt(6).text_size(11.5).text_color(t.dim).child(this.first === null ? "You pick them next." : `A new space opens on ${this.first || "this computer"}, in its home folder.`)))
        .child(div().pt(14).pb(7).text_size(11.5).text_color(t.dim).child("Icon"))
        .child(div().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.iconInput).h(36).px(10).rounded(9).border_1().border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground)))
        .child(div().pt(6).text_size(11.5).text_color(t.dim).child("Empty: the favicon found in its spaces' repos. Or an emoji, or an image file's path (svg, png)."))
        .child(div().pt(14).pb(7).text_size(11.5).text_color(t.dim).child("Color"))
        .child(this.picker(t))
        .child(h_flex().pt(20).gap(8).justify_end()
          .child(button("pj-cancel", "Cancel", false, () => { this.endPreview(); close(); }))
          .child(button("pj-save", pj.id ? "Save" : (this.first ?? null) !== null ? "Create" : "Next", true, () => this.nameProject())));
      // A small, soft shadow: enough to lift it off what's behind.
      return div().size_full().p(SHADOW).child(div().rounded(12).shadow_md().child(card));
    }
    const all = projects();
    const p = all.find((k) => k.id === pj.id);
    if (!p) return div();
    const item = (id, text, action) => h_flex().id(id).h(30).px(8).rounded(7).items_center().text_size(12.8).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(action).child(text);
    return v_flex().id("project-spaces").track_focus(this.handle).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => listKeys(this, e, cx))
      .child(div().pb(12).child(dialogHead(t, p.name, "which spaces are on it")))
      .child(listView(this, t, H, p))
      .child(div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child("Color"))
      .child(h_flex().id("pj-color-open").gap(9).h(30).px(8).ml(-8).rounded(7).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click(() => { close(); projectDialog({ mode: "name", id: p.id }); })
        .child(div().size(18).rounded(9).bg(colorOf(p)).border_1().border_color(t.border))
        .child(div().text_size(12.8).child("Change color, name or icon")))
      .child(h_flex().pt(16).gap(8).items_center()
        .child(item("pj-rename", "Rename", () => { close(); projectDialog({ mode: "name", id: p.id }); }))
        .child(item("pj-delete", "Delete page", () => { close(); saveProjects(projects().filter((k) => k.id !== p.id)); }).text_color(t.blocked).tooltip("Its spaces stay, ungrouped"))
        .child(div().flex_1())
        .child(button("pj-done", "Done", true, close)));
  }

  // Forgets lost bots that aren't wanted back: their shells stay as they are.
  dismiss(addresses, cx) {
    for (const a of addresses) delete this.bots[a];
    localStorage.setItem("bots", JSON.stringify(this.bots));
    for (const [space, list] of this.dead) this.dead.set(space, list.filter((a) => !addresses.includes(a)));
    cx.notify();
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    // Moving takes a repo's worktrees along, so it moves the row they are listed under.
    openMenu(w.id, this.heads.get(w.id) ?? w.id, this.headList);
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    // Once per frame: a swipe redraws often, and this is the costly part.
    if (this.ordSeq === this.renderSeq && this.ordOut) return this.ordOut;
    this.ordSeq = this.renderSeq;
    return (this.ordOut = this.orderedNow());
  }

  orderedNow() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const of = new Map();
    for (const p of projects()) for (const id of p.spaces) if (!of.has(id)) of.set(id, p.id);
    // A worktree goes under its repo's main checkout in the same project, else the first one.
    const headOf = new Map();
    for (const k of list) {
      if (!nested(k)) continue;
      const heads = list.filter((h) => h.g && !h.g.linked && h.g.repo === k.g.repo);
      headOf.set(k.w.id, (of.has(k.w.id) && heads.find((h) => of.get(h.w.id) === of.get(k.w.id))) || heads[0]);
    }
    const placed = new Set(); // repos whose worktrees are listed
    for (const r of list) {
      if (nested(r)) continue;
      const head = { ...r, tree: null, kids: 0, group: [r.w.id] };
      out.push(head);
      if (!r.g || r.g.linked) continue;
      const kids = list.filter((k) => nested(k) && headOf.get(k.w.id) === r);
      if (!kids.length) continue;
      placed.add(r.g.repo);
      head.kids = kids.length;
      head.group.push(...kids.map((k) => k.w.id));
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // A project's spaces sit together, where its first one is, each with its worktrees.
    const blocks = [];
    for (const r of out) r.tree ? blocks.at(-1).push(r) : blocks.push([r]);
    const side = (b) => JSON.stringify([of.get(b[0].w.id) ?? null, b[0].w.machine ?? null]);
    const done = new Set();
    out.length = 0;
    for (const b of blocks) {
      const p = of.get(b[0].w.id);
      if (!p) { out.push(...b); continue; }
      if (done.has(side(b))) continue;
      done.add(side(b));
      for (const k of blocks) if (side(k) === side(b)) out.push(...k.map((r) => ({ ...r, project: p })));
    }
    this.heads = new Map(blocks.flatMap((b) => b[0].group.map((id) => [id, b[0].w.id])));
    if (this.wanted) {
      const at = new Map(this.wanted.ids.map((id, n) => [id, n]));
      // Spaces came or went, or Herdr never took the order: go by what it has.
      if (Date.now() - this.wanted.at > 10000 || at.size !== out.length || !out.every((r) => at.has(r.w.id))) this.wanted = null;
      else out.sort((x, y) => at.get(x.w.id) - at.get(y.w.id));
    }
    this.full = out.map((r) => ({ id: r.w.id, key: this.groupOf(r), machine: r.w.machine ?? null }));
    this.headList = blocks.map((b) => ({ id: b[0].w.id, name: b[0].w.name, machine: b[0].w.machine ?? null }));
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
      this.wanted = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    this.repos = [...placed].filter((repo) => out.some((r) => r.tree && r.g.repo === repo));
    // Pages in list order: projects as their spaces come, then empty ones, then the loose spaces.
    this.pageOf = new Map(out.map((r) => [r.w.id, r.project ?? LOOSE]));
    const seen = [...new Set(out.map((r) => r.project).filter(Boolean))];
    const known = new Set(projects().map((p) => p.id));
    this.pages = [...seen.filter((id) => known.has(id)), ...projects().map((p) => p.id).filter((id) => !seen.includes(id)), ...(out.some((r) => !r.project) ? [LOOSE] : [])];
    // A folded repo's worktrees hide, except the one you are in and those with a bot busy lately.
    return out.filter(r => this.shown.has(r.w.id) && !(r.tree && this.shut.has(r.g.repo) && !r.w.active && !this.recent.has(r.w.id)));
  }

  // The page shown: the saved one while it exists, else the first.
  currentPage() {
    if (!this.pages.includes(this.page)) this.page = this.pages[0] ?? null;
    return this.page;
  }

  pageColor(id) {
    // A color being tried in the project's dialog shows everywhere until it's saved or cancelled.
    const trying = shared("space.colorPreview");
    if (trying?.id === id && trying.color) return trying.color;
    return id === LOOSE ? null : colorOf(projects().find((p) => p.id === id));
  }

  pageName(id) {
    return id === LOOSE ? "Other spaces" : projects().find((p) => p.id === id)?.name ?? "";
  }

  // Shows page `id` and goes to the space last used there (else its first).
  goPage(id, cx) {
    if (!id || id === this.page) return;
    this.page = id;
    localStorage.setItem("page", id);
    // Say so now, not on the next render, so a hosted agents list changes in the same frame.
    const ids = [...this.pageOf].filter(([, p]) => p === id).map(([sid]) => sid);
    this.published = JSON.stringify([id, ids, this.pageColor(id)]);
    setShared("space.page", { id, name: this.pageName(id), color: this.pageColor(id), spaces: ids });
    this.syncHere();
    const rows = this.ordered().filter((r) => (r.project ?? LOOSE) === id);
    const target = rows.find((r) => r.w.id === this.lastIn[id]) ?? rows.find((r) => !r.tree) ?? rows[0];
    if (target && !target.w.active) { this.lastActive = target.w.id; run("space.select", { id: target.w.id }); }
    cx.notify();
  }

  // The next (1) or previous (-1) page.
  turnPage(by, cx) {
    if (!this.paging) return;
    if (this.neighbour(by)) this.slide(by, cx);
  }

  // A click on a page's icon: a space being dragged moves to its project (the loose page: out
  // of any); otherwise it goes to that page.
  dropOnPage(id, cx) {
    const from = this.pressed;
    this.pressed = null;
    this.over = null;
    if (!from) { this.goPage(id, cx); return; }
    this.wanted = null;
    assign(this.heads.get(from) ?? from, id === LOOSE ? null : id);
    cx.notify();
  }

  // Hosting the agents: each page is one sheet (its name, its spaces, a line, its agents), and the
  // sheets sit side by side on one strip. Only the strip moves, so the whole page moves as one.
  sheets(t, bg, list, beside, besideItems, option) {
    const W = this.width;
    const soft = this.swipe.sliding || !this.swipe.live;
    const off = this.offset();
    // The agents' height, each page its own: dragged by the line above them, remembered. A page
    // never dragged starts at half the block (or the one height set before pages had their own).
    const H = this.height ?? 600;
    let heights = {};
    try { heights = JSON.parse(localStorage.getItem("agents.heights") ?? "{}") ?? {}; } catch {}
    const fallback = Number(localStorage.getItem("agents.height")) || H / 2;
    const heightOf = (id) => Math.max(90, Math.min(H - 120, this.resizing?.page === id ? this.resizing.now : heights[id] ?? fallback));
    const agentsH = heightOf(this.page);
    const splitY = H - agentsH;
    const moving = Boolean(beside) || this.swipe.sliding || Math.abs(off) > 0.5;
    const sheet = (id, here, items, agentsView) => {
      const c = this.pageColor(id);
      const title = h_flex().id(`sheet-title-${id}`).gap(7).min_w(0).px(4).ml(-4).h(24).rounded(6).items_center().text_size(12.5).font_semibold()
        .text_color(c ? tint(t.foreground, c, 0.45, tint(t.chrome, c, 0.14, t.foreground)) : t.foreground)
        .when(here && id !== LOOSE, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).tooltip("Edit this page: its spaces, name and icon").on_click(() => this.editPage(id)))
        .child(this.pageIcon(id, t, 16)).child(div().truncate().child(this.pageName(id) || "Spaces"));
      const spacesList = here
        ? v_flex().id(`space-list-${id}`).flex_1().min_h(0).px(8).pb(10).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
          .on_scroll_wheel((e, cx) => this.onSwipe(e, cx))
          .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
          .on_mouse_up("left", (_e, cx) => { this.dropProject(cx); this.pressed = null; cx.notify(); })
          .children(items)
        : v_flex().flex_1().min_h(0).px(8).pb(10).overflow_hidden().children(items);
      const aH = heightOf(id);
      return v_flex().id(`sheet-${id}`).w(W).h_full().flex_none()
        .child(v_flex().h(H - aH).flex_none().min_h(0)
          .child(h_flex().h(31).flex_none().pl(16).pr(96).items_center().child(title))
          .child(spacesList))
        .child(v_flex().h(aH).flex_none().min_h(0).child(agentsView));
    };
    const here = sheet(this.page, true, list, this.agentsHere);
    const next = beside ? sheet(beside.id, false, besideItems, this.agentsBeside) : null;
    const pair = !next ? [here] : beside.dir > 0 ? [here, next] : [next, here];
    const left = beside && beside.dir < 0 ? off - W : off;
    const zoom = settings()?.zoom || 1;
    const endResize = (cx) => {
      if (!this.resizing) return;
      const h = Math.round(Math.max(90, Math.min(H - 120, this.resizing.now ?? agentsH)));
      // Only the dragged page's: others keep theirs (or the starting height) until dragged themselves.
      localStorage.setItem("agents.heights", JSON.stringify({ ...heights, [this.resizing.page]: h }));
      this.resizing = null;
      cx.notify();
    };
    return v_flex().id(`spaces-root-${bg}`).relative().overflow_hidden().size_full().min_h(0).bg(bg).text_size(13)
      .on_size_change((size, cx) => {
        this.width = Math.max(120, size.width / zoom);
        const h = size.height / zoom;
        if (Math.abs(h - (this.height ?? 0)) > 1) { this.height = h; cx.notify(); }
      })
      .on_scroll_wheel((e, cx) => this.onSwipe(e, cx))
      // Dragging the line: the agents grow as it goes up.
      .on_mouse_move((e, cx) => {
        if (!this.resizing) return;
        if (e.pressed_button !== "left") { endResize(cx); return; }
        this.resizing.now = this.resizing.h - (e.position.y - this.resizing.y) / zoom;
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => endResize(cx))
      .child(div().relative().flex_1().min_h(0).w_full()
        .child(h_flex().id(`strip-${this.page}-${beside?.id ?? "-"}-${beside?.dir ?? 0}`).absolute().top(0).bottom(0)
          .left(left).w(W * pair.length).spring("left", { response: soft ? 230 : 55, damping: 1 })
          .children(pair)))
      .when(this.pages.length > 1 && option === "in_list", (el) => el.child(this.dock(t)))
      // The line between spaces and agents: one, still, over the pages. It goes as soon as a page
      // moves (so it never shows in two places) and eases back in once the page has settled.
      .child(div().id("split-line").absolute().top(splitY).left(8).right(8).h(1).bg(t.border)
        .opacity(moving ? 0 : 1).transition("opacity", moving ? { duration: 60 } : { duration: 320, delay: 140, easing: "ease-in" }))
      // Its handle: a strip to drag, there even while the line is hidden.
      .child(div().id("split-handle").absolute().top(splitY - 4).left(0).right(0).h(9).cursor_row_resize()
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.resizing = { y: e.position.y, h: agentsH, now: agentsH, page: this.page }; })
        .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); endResize(cx); })
        .when(Boolean(this.resizing), (el) => el.child(div().absolute().top(4).left(8).right(8).h(1).bg(t.accent))))
      // The header's buttons stay put over the moving pages.
      .child(h_flex().absolute().top(0).right(0).h(31).pr(10).gap(0).items_center().text_color(t.dim)
        .when(this.repos.length > 0, (el) => {
          const all = this.repos.every((repo) => this.shut.has(repo));
          return el.child(div().id("space-fold-all").size(26).flex_none().flex().items_center().justify_center().rounded(6)
            .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip(all ? "Show all worktrees" : "Hide all worktrees")
            .on_click((_e, cx) => this.fold(this.repos, !all, cx))
            .child(svg(`mods/workspace-chrome/chevron-${all ? "right" : "down"}.svg`).size(13)));
        })
        .child(div().id("project-new").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("New page: a group of spaces")
          .on_click(() => projectDialog({ mode: "name", heads: this.headList }))
          .child(svg("mods/workspace-chrome/folder-plus.svg").size(14)))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .hover((st) => st.bg(t.hover).text_color(t.foreground)).on_click(() => this.newSpace())
          .child(svg("mods/workspace-chrome/plus.svg").size(14))));
  }

  // Pages on or off, and where the icons go: the layout's "pages" option (Settings > Look) when it
  // declares one, else this list's own switch.
  pagesOption() {
    const v = layoutOptions()?.pages;
    return typeof v === "string" ? v : null;
  }

  // Whether the layout shows a block running mod `name`.
  hasMod(name) {
    const find = (n) => (!n || typeof n !== "object" || n.hidden ? false : n.content?.mod === name || (n.children ?? []).some(find));
    return find(layout());
  }

  // The id of the layout's block that runs pages-dock, if there is one: the icons go there instead.
  dockBlock() {
    const find = (n) => (!n || typeof n !== "object" ? null : n.content?.mod === "pages-dock" ? n.id : (n.children ?? []).map(find).find(Boolean) ?? null);
    return find(layout());
  }

  // A project's editor: tick its spaces, rename it, set its icon, delete it.
  editPage(id) {
    if (id && id !== LOOSE) projectDialog({ mode: "spaces", id, heads: this.headList });
  }

  // Changes a companion asks for, as {a, ...}: hide or bring back a bot in Recent, move a space
  // to a project, rename or recolor a project, or make a space that joins a project.
  fromWeb(raw, cx) {
    let m;
    try { m = JSON.parse(decodeURIComponent(raw)); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.a === "hide" && typeof m.t === "string") {
      for (const l of HUB.lists) {
        if (m.out) l.hidden[m.t] = Date.now(); else delete l.hidden[m.t];
        localStorage.setItem("hidden", JSON.stringify(l.hidden));
      }
      if (this.agentsHere) cx.notify(this.agentsHere);
      if (this.agentsBeside) cx.notify(this.agentsBeside);
    } else if (m.a === "assign" && typeof m.space === "string") {
      assign(m.space, m.page && m.page !== LOOSE ? m.page : null);
    } else if (m.a === "project" && typeof m.id === "string") {
      const set = {};
      if (typeof m.name === "string" && m.name.trim()) set.name = m.name.trim();
      if (m.color === null || (typeof m.color === "string" && /^#[0-9a-f]{6}$/i.test(m.color))) set.color = m.color;
      saveProjects(projects().map((p) => (p.id === m.id ? { ...p, ...set } : p)));
    } else if (m.a === "newspace") {
      const page = typeof m.page === "string" && m.page !== LOOSE ? m.page : null;
      if (page) this.adopt = { page, known: new Set(spaces().map((s) => s.id)), at: Date.now() };
      const args = {};
      for (const k of ["name", "folder", "machine", "task"]) if (typeof m[k] === "string") args[k] = m[k];
      if (Array.isArray(m.argv)) args.argv = m.argv;
      args.focus = false;
      run("space.new", args);
    }
    cx.notify();
  }

  // A new space from this page's buttons joins its project.
  newSpace(machine) {
    const page = this.paging ? this.page : null;
    if (page && page !== LOOSE) this.adopt = { page, known: new Set(spaces().map((s) => s.id)), at: Date.now() };
    run("space.new", machine === undefined ? {} : { machine });
  }

  startPage(raw, cx) {
    let m;
    try { m = JSON.parse(decodeURIComponent(raw)); } catch { return; }
    if (typeof m?.page !== "string" || typeof m.machine !== "string") return;
    if (this.paging) this.goPage(m.page, cx);
    this.adopt = { page: m.page, known: new Set(spaces().map((s) => s.id)), at: Date.now() };
    run("space.new", { machine: m.machine });
  }

  // Two fingers sideways on a trackpad turn the page, as in Arc: the list follows the fingers
  // one to one, and on letting go it slides to the next page (far or fast enough) or back.
  // A sideways mouse wheel, with no fingers to follow, turns it once it has gone WHEEL px.
  onSwipe(e, cx) {
    const s = this.swipe;
    if (!this.paging || this.pages.length < 2) return;
    const now = Date.now();
    const { x, y } = e.delta;
    const phase = e.touch_phase;
    // The same event can arrive twice (the list and its block both listen): count it once.
    const sig = `${x}:${y}:${phase}`;
    // (Herdr may hand over the same event object each time, so the object alone isn't enough.)
    if ((e === this.swipeEvent || sig === this.swipeSig) && now - this.swipeSigAt < 4) return;
    this.swipeEvent = e;
    this.swipeSig = sig;
    this.swipeSigAt = now;
    if (phase === "started") { Object.assign(s, { live: true, axis: null, dx: 0, v: 0, at: now }); return; }
    if (!s.live) {
      // No fingers down: a wheel, or a swipe's momentum after letting go. Momentum comes as a
      // steady stream right after the fingers lift; it is ignored until the stream stops.
      if (s.coasting) {
        if (now - s.at < 150) { s.at = now; return; }
        s.coasting = false;
      }
      if (phase !== "moved" || Math.abs(x) <= Math.abs(y) || s.sliding) return;
      if (now - s.at > 300) s.wheel = 0;
      s.at = now;
      s.wheel += x;
      if (Math.abs(s.wheel) >= WHEEL) { const by = s.wheel < 0 ? 1 : -1; s.wheel = 0; s.at = now + 400; this.turnPage(by, cx); }
      return;
    }
    if (phase === "ended" || phase === "cancelled") {
      s.live = false;
      s.coasting = true;
      s.at = now;
      if (s.axis !== "x") return;
      const by = s.dx < 0 ? 1 : -1;
      const far = Math.abs(s.dx) > this.width * SWIPE_SHARE;
      const fast = Math.abs(s.v) > FLICK && Math.sign(s.v) === Math.sign(s.dx) && Math.abs(s.dx) > 12;
      if (phase === "ended" && (far || fast) && this.neighbour(by)) this.slide(by, cx);
      else { s.dx = 0; this.syncBeside(); cx.notify(); }
      return;
    }
    // Which way the fingers went first decides: sideways turns pages, up and down scrolls.
    if (!s.axis) {
      if (Math.abs(x) + Math.abs(y) < 2) return;
      s.axis = Math.abs(x) > Math.abs(y) ? "x" : "y";
    }
    if (s.axis !== "x" || s.sliding) return;
    const dt = Math.max(1, now - s.at);
    s.v = s.v * 0.6 + (x / dt) * 0.4;
    s.at = now;
    s.dx += x;
    this.syncBeside();
    cx.notify();
  }

  // The hosted agents for the page shown follow it.
  syncHere() {
    if (!this.hosting || this.hereShown === this.page) return;
    this.hereShown = this.page;
    this.agentsHere.set_props({ embedded: true, page: this.page });
  }

  // The hosted agents for the page coming in follow the page beside.
  syncBeside() {
    if (!this.hosting) return;
    const id = this.besidePage()?.id ?? null;
    if (id !== this.besideShown) { this.besideShown = id; this.agentsBeside.set_props({ embedded: true, beside: true, page: id }); }
  }

  neighbour(by) {
    return this.pages[this.pages.indexOf(this.currentPage()) + by] ?? null;
  }

  // Where the list sits now: with the fingers (held back past the first or last page),
  // or sliding out and in between pages.
  offset() {
    const s = this.swipe;
    if (s.sliding) return s.out;
    if (!s.live || s.axis !== "x") return 0;
    const edge = !this.neighbour(s.dx < 0 ? 1 : -1);
    return edge ? Math.sign(s.dx) * Math.min(40, Math.abs(s.dx) * 0.25) : s.dx;
  }

  // A carousel: the next page is drawn beside this one; both slide until it sits where this one
  // was, then it becomes the page (a new element, at rest) and the old one goes.
  slide(by, cx) {
    const s = this.swipe;
    const next = this.neighbour(by);
    if (!next || s.sliding) return;
    // The color goes on from where the fingers left it to the next page's, over the slide.
    const from = s.live || s.dx ? blendAt(Math.abs(s.dx) / this.width) : 0;
    Object.assign(s, { sliding: true, target: next, dir: by, out: -by * this.width, dx: 0, blend: from, blendAt0: Date.now(), blendFrom: from });
    this.syncBeside();
    const step = (cx) => {
      if (!s.sliding) return;
      s.blend = Math.min(1, s.blendFrom + (1 - s.blendFrom) * ((Date.now() - s.blendAt0) / 260));
      cx.notify();
      if (s.blend < 1) cx.timer.after(30, step);
    };
    cx.timer.after(30, step);
    cx.notify();
    cx.timer.after(330, (cx) => {
      Object.assign(s, { sliding: false, target: null, out: 0 });
      this.goPage(next, cx);
      this.syncHere();
      this.syncBeside();
      cx.notify();
    });
  }

  // The sidebar's color now: this page's, blending into the page beside as it comes in.
  sidebarBg(t) {
    const of = (id) => { const c = id ? this.pageColor(id) : null; return c ? tint(t.chrome, c, 0.14, t.foreground) : t.chrome; };
    const here = of(this.paging ? this.page : null);
    const beside = this.paging ? this.besidePage() : null;
    if (!beside) return here;
    const s = this.swipe;
    const k = s.sliding ? s.blend ?? 1 : blendAt(Math.abs(s.dx) / this.width);
    return mixHex(here, of(beside.id), Math.round(k * 20) / 20);
  }

  // The page drawn beside this one while it moves: { id, dir } (dir 1: on the right), or null.
  besidePage() {
    const s = this.swipe;
    if (s.sliding && s.target) return { id: s.target, dir: s.dir };
    if (!s.live || s.axis !== "x" || !s.dx) return null;
    const dir = s.dx < 0 ? 1 : -1;
    const id = this.neighbour(dir);
    return id ? { id, dir } : null;
  }


  // The page's spaces' most urgent waiting state: "blocked", "done" (finished, unseen), or null.
  waitingOn(id) {
    let best = null;
    for (const s of spaces()) {
      if (this.pageOf.get(s.id) !== id) continue;
      if (s.status === "blocked") return "blocked";
      if (s.status === "done") best = "done";
    }
    return best;
  }

  // A page's icon: the project's picture or emoji, else a folder; the loose page gets a stack.
  pageIcon(id, t, size) {
    if (id === LOOSE) return svg("mods/workspace-chrome/files.svg").size(size - 6).text_color(t.muted);
    const p = projects().find((k) => k.id === id);
    const pic = this.icons?.[id]?.file;
    if (pic) return image(pic).size(size).rounded(5);
    if (p?.icon && !isPath(p.icon)) return div().text_size(size - 6).child(p.icon);
    return svg("mods/workspace-chrome/folder.svg").size(size - 6).text_color(t.muted);
  }

  // The row of page icons under the list: click one to go there, drop a space on one to move it there.
  // A page with a bot waiting on you blinks.
  dock(t) {
    const cur = this.currentPage();
    return h_flex().id("pages-dock").flex_none().flex_wrap().justify_center().gap(4).px(8).py(7).border_t(1).border_color(t.border)
      .children(this.pages.map((id) => {
        const wait = id === cur ? null : this.waitingOn(id);
        const color = wait === "blocked" ? t.blocked : t.done;
        return div().id(`page-${id}`).relative().size(28).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
          .when(id === cur, (el) => el.bg(t.selected).border_1().border_color(t.accent))
          .when(id !== cur, (el) => el.hover((s) => s.bg(t.hover)))
          .tooltip(`${this.pageName(id)}${wait ? (wait === "blocked" ? " · needs you" : " · a bot finished") : ""}${id === LOOSE ? "" : ". Right-click to edit."}`)
          .on_mouse_down("right", () => this.editPage(id))
          .on_mouse_up("left", (_e, cx) => this.dropOnPage(id, cx))
          .child(div().when(Boolean(wait), (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1000 })).child(this.pageIcon(id, t, 18)))
          .when(Boolean(wait), (el) => el.child(div().absolute().top(-2).right(-2).size(8).rounded(4).border_1().border_color(t.chrome).bg(color)
            .loop("opacity", { from: 0.35, to: 1, period: 1000 })));
      }));
  }

  // An empty page: a way to fill it.
  emptyPage(t, page) {
    return v_flex().id("page-empty").px(10).py(14).gap(8).text_size(12).text_color(t.dim)
      .child(div().child("No spaces here yet."))
      .child(h_flex().id("page-empty-new").h(28).px(8).gap(7).items_center().rounded(7).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => this.newSpace(homeOf(projects().find((p) => p.id === page) ?? { spaces: [] }, this.machines.map((m) => m.name)) ?? ""))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space"))
      .child(div().child("Or drag a space from another page onto this page's icon below."));
  }

  // What a row moves with when projects are dragged: its project, else its top space.
  groupOf(r) {
    if (r.rule) return null;
    const p = r.head?.id ?? r.project;
    return p ? `project:${p}` : this.heads.get(r.w.id) ?? r.w.id;
  }

  // A project is being dragged over group `key`. True when one is.
  dragProject(e, key, cx) {
    if (!this.grab) return false;
    // Let go outside the list: no mouse up came.
    if (e.pressed_button !== "left") { this.grab = null; this.over = null; cx.notify(); return true; }
    if (key !== this.grab.key) this.grab.moved = true;
    if (this.over !== key) { this.over = key; cx.notify(); }
    return true;
  }

  // Ends a project's drag, moving it to where the line is. True when there was one.
  dropProject(cx) {
    const grab = this.grab, to = this.over;
    if (!grab) return false;
    this.grab = null;
    this.over = null;
    cx.notify();
    if (!to || to === grab.key) return true;
    const filled = (key) => this.full.some((r) => r.key === key);
    if (filled(grab.key)) {
      const ids = moveGroup(this.full, grab.key, to, !filled(to), this.homes?.get(to) ?? null);
      this.wanted = { ids, at: Date.now() }; // ordered() shows it and moves the spaces
    } else if (!filled(to)) {
      // Two empty projects: no spaces to go by, only the projects' own order.
      const list = [...projects()];
      const at = (key) => list.findIndex((p) => `project:${p.id}` === key);
      const a = at(grab.key), b = at(to);
      if (a !== -1 && b !== -1) { list.splice(b, 0, list.splice(a, 1)[0]); saveProjects(list); }
    }
    return true;
  }

  // Marks the row that shows where the dragged project would land.
  markDrop(items) {
    if (!this.grab || !this.over || this.over === this.grab.key) return items;
    const keys = items.map((r) => this.groupOf(r));
    const from = keys.indexOf(this.grab.key), to = keys.indexOf(this.over);
    const filled = (key) => this.full.some((r) => r.key === key);
    if (from === -1 || to === -1 || (!filled(this.grab.key) && filled(this.over))) return items;
    const up = to < from;
    // Dropped on an empty project, one with spaces lands below all the empty ones.
    const at = !filled(this.over) && filled(this.grab.key) ? keys.findLastIndex((k) => k && !filled(k)) : up ? to : keys.lastIndexOf(this.over);
    const edge = up && filled(this.over) === filled(this.grab.key) ? "top" : "bottom";
    return items.map((r, n) => (n === at ? { ...r, mark: edge } : r));
  }

  fold(repos, shut, cx) {
    for (const repo of repos) shut ? this.shut.add(repo) : this.shut.delete(repo);
    // Forget repos that no longer have worktrees listed.
    for (const repo of [...this.shut]) if (!this.repos.includes(repo)) this.shut.delete(repo);
    localStorage.setItem("worktrees.folded", JSON.stringify([...this.shut]));
    cx.notify();
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, only = null) {
    const paged = this.paging && !collapsed;
    const page = paged ? (only ?? this.currentPage()) : null;
    const rows = this.ordered().filter((r) => !paged || (r.project ?? LOOSE) === page);
    // A line between projects, and between a project and the loose spaces around it.
    const rule = () => div().h(1).flex_none().mx(8).my(7).bg(t.foreground + "38");
    const draw = (r) => (r.rule ? rule() : r.head ? this.projectRow(r, t) : collapsed ? this.compact(r, t) : this.row(r, t));
    // A header before each project's rows; a folded one keeps only the space you are in
    // and the spaces or worktrees with a bot busy lately.
    // Projects with nothing listed anywhere head their machine's rows, to be filled.
    const projected = (mine, m) => {
      // A page is one project: no project rows or dividers on it.
      if (collapsed || paged) return mine;
      const all = projects();
      const items = all.filter((p) => this.homes.get(`project:${p.id}`) === m && !rows.some((r) => r.project === p.id))
        .flatMap((p, n) => [...(n ? [{ rule: true }] : []), { head: p, members: [] }]);
      const seen = new Set();
      let last = items.length ? "empty" : null; // the project the row above belongs to
      for (const r of mine) {
        const p = r.project && all.find((k) => k.id === r.project);
        if (p && !seen.has(p.id)) {
          seen.add(p.id);
          if (items.length) items.push({ rule: true });
          items.push({ head: p, members: mine.filter((k) => k.project === p.id) });
        } else if (!p && last) items.push({ rule: true });
        last = p ? p.id : null;
        if (!p?.shut || r.w.active || this.recent.has(r.w.id)) items.push(r);
      }
      return this.markDrop(items);
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    // On a page, only the machines its spaces are on (or, empty, the one it was made on).
    const home = paged && page !== LOOSE ? homeOf(projects().find((p) => p.id === page) ?? { spaces: [] }, this.machines.map((m) => m.name)) : null;
    const remote = paged
      ? [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...(!rows.length && home ? [home] : [])])].sort()
      : [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    this.homes = new Map(projects().map((p) => [`project:${p.id}`, homeOf(p, remote)]));
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (paged && !rows.length && !remote.length) return [this.emptyPage(t, page)];
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      const items = projected(rows, null);
      this.activeAt = items.findIndex(r => r.w?.active);
      return items.map(draw);
    }
    const machineNames = paged && !rows.some((r) => !r.w.machine) ? remote : [null, ...remote];
    return machineNames.flatMap((m) => {
      const mine = projected(rows.filter((r) => (r.w.machine ?? null) === m), m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-project-${m ?? "local"}`).flex_none().px(3).py(2).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(`New page on ${m ?? "this computer"}`)
            .on_click((_e, cx) => { cx.stop_propagation(); projectDialog({ mode: "name", heads: this.headList, machine: m ?? undefined }); })
            .child(svg("mods/workspace-chrome/folder-plus.svg").size(12))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); this.newSpace(m ?? ""); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => this.newSpace(m ?? ""))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const items = [cell(head), ...guidance, ...(folded ? [] : [...mine.map(draw),
        // Only empty projects there, or nothing: still a way to add a space.
        ...(rows.some((r) => (r.w.machine ?? null) === m) || (m === null && mine.length) ? [] : [loading(m) ? loadingRow(m) : cell(empty)])])];
      const first = folded ? -1 : mine.findIndex(r => r.w?.active);
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  // The revive button: a count of lost bots, one click types each one's command.
  reviveButton(id, lost, t) {
    return h_flex().id(id).flex_none().gap(3).px(4).h(20).rounded(4).items_center()
      .text_size(11).text_color(t.blocked).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`Click: revive ${lost.length} bot${lost.length === 1 ? "" : "s"} that stopped (resumes ${lost.length === 1 ? "its" : "their"} last conversation). Right-click: dismiss.`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.dismiss(lost, cx); })
      .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); if (this.dropProject(cx)) return; this.pressed = null; this.over = null; this.revive(lost, cx); })
      .child(svg("mods/spaces-fold/revive.svg").size(11).flex_none())
      .child(String(lost.length));
  }

  // A project's header: click folds it, dragging moves it, right-click edits it, a space dropped on it joins it.
  projectRow({ head: p, members, mark }, t) {
    const tops = members.filter((r) => !r.tree);
    const lost = tops.flatMap((r) => r.group).flatMap((id) => this.dead.get(id) ?? []);
    const key = `project:${p.id}`;
    const edit = () => projectDialog({ mode: "spaces", id: p.id, heads: this.headList });
    // Its spaces' and their worktrees' most urgent state, said on the row while it is folded.
    const inside = new Set(tops.flatMap((r) => r.group));
    const URGENT = { blocked: 4, done: 3, working: 2 };
    const state = spaces().filter((s) => inside.has(s.id)).reduce((m, s) => ((URGENT[s.status] ?? 0) > (URGENT[m] ?? 0) ? s.status : m), null);
    const pic = this.icons[p.id]?.file;
    const emoji = p.icon && !isPath(p.icon) ? p.icon : null;
    // The row is the list's heading: taller than a space's, its name in bold, its icon where
    // a space's avatar is, the chevron at the right like a repo's.
    return h_flex().id(`project-${p.id}`).relative().h(32).flex_none().px(8).gap(9).items_center().rounded(8)
      .text_size(13).font_semibold().text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(this.pressed !== null && this.over === key, (el) => el.bg(t.selected))
      .when(this.grab?.key === key && this.grab.moved, (el) => el.opacity(0.5))
      .when(Boolean(mark), (el) => el.child(dropLine(mark, t)))
      .tooltip(tops.length ? "Click to fold. Drag to move. Right-click to rename it or pick its spaces. Drop a space here to add it." : "Empty. Right-click to pick its spaces, or drop a space here.")
      .on_mouse_down("left", () => { this.pressed = null; this.over = null; this.grab = { key, moved: false }; })
      .on_mouse_move((e, cx) => {
        if (this.dragProject(e, key, cx)) return;
        if (this.pressed !== null && this.over !== key) { this.over = key; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const click = this.grab?.key === key && !this.grab.moved;
        const from = this.pressed;
        if (!this.dropProject(cx)) this.over = null;
        this.pressed = null;
        const top = from === null ? null : this.heads.get(from);
        if (top) { this.wanted = null; assign(top, p.id); }
        else if (click) saveProjects(projects().map((k) => (k.id === p.id ? { ...k, shut: !p.shut } : k)));
        cx.stop_propagation();
        cx.notify();
      })
      .on_mouse_down("right", edit)
      .child(pic ? image(pic).size(18).flex_none().rounded(5)
        : h_flex().size(18).flex_none().rounded(5).bg(t.raised).border_1().border_color(t.border).items_center().justify_center()
          .child(emoji ? div().text_size(11).child(emoji) : svg("mods/workspace-chrome/folder.svg").size(11).text_color(t.muted)))
      .child(div().flex_1().min_w(0).truncate().child(p.name))
      .when(p.shut && state === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(p.shut && state === "done", (el) => el.child(div().size(7).mx(2).flex_none().rounded(4).bg(t.done)))
      .when(p.shut && state === "blocked", (el) => el.child(div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!")))
      .when(lost.length > 0, (el) => el.child(this.reviveButton(`project-revive-${p.id}`, lost, t)))
      .when(p.shut || !tops.length, (el) => el.child(div().flex_none().text_size(11).font_normal().text_color(t.dim).child(tops.length ? String(tops.length) : "empty")))
      .child(svg(`mods/workspace-chrome/chevron-${p.shut ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
  }

  row({ w, i, g, tree, kids, group, project, mark }, t) {
    const lost = (group ?? []).flatMap((id) => this.dead.get(id) ?? []);
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const bot = this.hoverSpace === w.id && this.pressed === null ? botIn(w.id) : null;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .when(Boolean(project), (el) => el.pl(20))
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .when(Boolean(mark), (el) => el.child(dropLine(mark, t)))
      .on_hover((over, cx) => {
        if (over) this.hoverSpace = w.id;
        else if (this.hoverSpace === w.id) this.hoverSpace = null;
        cx.notify();
      })
      .on_mouse_down("left", () => {
        this.grab = null;
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((e, cx) => {
        if (this.dragProject(e, this.groupOf({ w, project }), cx)) return;
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.dropProject(cx)) return;
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          this.wanted = null;
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
          // Dropped among another project's spaces (or outside any): a top row joins that project.
          const to = projectOf(this.heads.get(w.id) ?? w.id);
          if (this.heads.get(from) === from && projectOf(from) !== to) assign(from, to);
        } else if (from === w.id) {
          run("space.select", { id: w.id });
          // Going to a space with folded worktrees shows them too; only the arrow hides them.
          if (kids > 0 && this.shut.has(g.repo)) this.fold([g.repo], false, cx);
        }
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(w.name))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(t.foreground).child(w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          .when(Boolean(bot), (el) => el.child(copyButton(bot.address, w.name, t)))
          .when(lost.length > 0, (el) => el.child(this.reviveButton(`space-revive-${w.id}`, lost, t)))
          .when(kids > 0, (el) => {
            const shut = this.shut.has(g.repo);
            return el.child(h_flex().id(`space-fold-${w.id}`).flex_none().gap(3).ml(-4).px(3).h(20).rounded(4).items_center()
              .text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(shut ? `Show ${kids} worktree${kids === 1 ? "" : "s"}` : "Hide worktrees")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); if (this.dropProject(cx)) return; this.pressed = null; this.over = null; this.fold([g.repo], !shut, cx); })
              .when(shut, (el) => el.child(String(kids)))
              .child(svg(`mods/workspace-chrome/chevron-${shut ? "right" : "down"}.svg`).size(11).flex_none()));
          }),
      );
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      // A waiting or finished space's dot sits in the corner, so it never covers the number.
      .child(glyph(w.status) === "●" ? div().absolute().top(2).right(1).size(7).rounded_full().bg(tone(t, w.status))
        : div().absolute().right(1).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  // A worktree made while a page is shown joins that page's project, when that project has
  // the repo's main checkout (and nothing filed it already). Spaces there at startup are left be.
  fileNew(sp) {
    const now = Date.now(), ps = panes();
    for (const s of sp) {
      if (this.filed.has(s.id)) continue;
      const born = this.born[s.id];
      if (born === undefined) continue;
      if (born < this.started + 5000) { this.filed.add(s.id); continue; }
      if (!this.madeOn.has(s.id)) this.madeOn.set(s.id, this.page);
      const key = where(s, ps);
      if (!(key in this.git) && now - born < 15000) continue;
      const g = this.git[key];
      const page = this.madeOn.get(s.id);
      this.filed.add(s.id);
      this.madeOn.delete(s.id);
      if (!g?.linked || !page || page === LOOSE || projects().some((p) => p.spaces.includes(s.id))) continue;
      const home = this.ordered().some((r) => !r.tree && r.project === page && r.g && !r.g.linked && r.g.repo === g.repo);
      if (home) { assign(s.id, page); this.pageOf.set(s.id, page); }
    }
  }

  // Pages follow the space you go to (from an agent, a key, another mod), remember it,
  // adopt spaces made from a page, and tell other mods which spaces the page holds.
  trackPage(sp, cx) {
    this.ordered();
    if (this.adopt) {
      const born = sp.find((s) => !this.adopt.known.has(s.id));
      // This frame's map was drawn before the space joined: file it now, or the page
      // below would follow the new (active) space to Other spaces.
      if (born) { assign(born.id, this.adopt.page); this.pageOf.set(born.id, this.adopt.page); this.adopt = null; }
      else if (Date.now() - this.adopt.at > 15000) this.adopt = null;
    }
    this.fileNew(sp);
    const active = sp.find((s) => s.active)?.id;
    const page = active && this.pageOf.get(active);
    // A new space waits for its git before the page follows it: a worktree may join this page.
    if (active && active !== this.lastActive && !this.madeOn.has(active)) {
      // The space you were in closed and Herdr picked one on another page: stay, and go to a
      // space left on this page. Only when this page is empty does the page follow.
      const closed = this.lastActive && !sp.some((s) => s.id === this.lastActive);
      const rows = closed && page && page !== this.page ? this.ordered().filter((r) => (r.project ?? LOOSE) === this.page) : [];
      // The one next to it in the list, else the one before, on the same machine if it can.
      const was = this.pageOrder ?? [], at = was.indexOf(this.lastActive);
      const near = [...was.slice(at + 1), ...was.slice(0, at).reverse()].map((id) => rows.find((r) => r.w.id === id)).filter(Boolean);
      const host = (id) => (id.includes("/") ? id.split("/")[0] : null);
      const stay = near.find((r) => host(r.w.id) === host(this.lastActive)) ?? near[0] ?? rows[0];
      if (stay) { this.lastActive = stay.w.id; run("space.select", { id: stay.w.id }); }
      else {
        this.lastActive = active;
        if (page && page !== this.page) { this.page = page; localStorage.setItem("page", page); }
      }
    }
    if (active && page && page === this.page && this.lastIn[page] !== active) {
      this.lastIn[page] = active;
      localStorage.setItem("pages.last", JSON.stringify(this.lastIn));
    }
    const cur = this.currentPage();
    const ids = [...this.pageOf].filter(([, p]) => p === cur).map(([id]) => id);
    this.pageOrder = ids;
    const key = JSON.stringify([cur, ids, this.pageColor(cur)]);
    if (key !== this.published) {
      this.published = key;
      cx.timer.after(1, () => setShared("space.page", { id: cur, name: this.pageName(cur), color: this.pageColor(cur), spaces: ids }));
    }
    // Every page, for the pages-dock block.
    const all = this.pages.map((id) => {
      const p = projects().find((k) => k.id === id);
      return { id, name: this.pageName(id), color: this.pageColor(id), loose: id === LOOSE, file: this.icons[id]?.file ?? null,
        emoji: p?.icon && !isPath(p.icon) ? p.icon : null, spaces: [...this.pageOf].filter(([, k]) => k === id).map(([s]) => s) };
    });
    const pagesKey = JSON.stringify([cur, all]);
    if (pagesKey !== this.publishedPages) {
      this.publishedPages = pagesKey;
      cx.timer.after(1, () => setShared("space.pages", { cur, list: all }));
    }
  }

  render(cx) {
    this.renderSeq = (this.renderSeq ?? 0) + 1;
    const t = theme();
    const option = this.pagesOption();
    if (option) this.paging = option !== "off";
    if (props()?.spaceMenu) return menuView(this, t);
    if (props()?.move) return moveView(this, t, H);
    if (props()?.project) return this.projectOverlay(t);
    if (props()?.pagePicker) return this.pagePicker(t);
    if (props()?.spacePicker) return this.spacePicker(t);
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    // Two projects renamed to one name (or made before this rule) become one.
    if (!this.merging && projects().some((p, i, all) => all.findIndex((k) => k.name.trim().toLowerCase() === p.name.trim().toLowerCase()) !== i)) {
      this.merging = true;
      cx.timer.after(1, () => { mergeSameNames(); this.merging = false; });
    }
    const paging = this.paging && !collapsed;
    if (paging) this.trackPage(sp, cx);
    // The icon row and the top bar take the blended color while a page comes in.
    {
      const tintNow = paging && this.besidePage() ? this.sidebarBg(t) : "";
      if (tintNow !== this.sentTint) {
        this.sentTint = tintNow;
        cx.timer.after(1, () => {
          if (this.hasMod("pages-dock")) run(`pages-dock.tint:${tintNow}`);
          if (this.hasMod("chrome-tint")) run(`chrome-tint.tint:${tintNow}`);
        });
      }
    }
    // The agents list slides with this one, as one pane: tell it where this list sits.
    if (this.hasMod("agents-active")) {
      const nb = paging ? this.besidePage() : null;
      const slide = `${Math.round(paging ? this.offset() : 0)}:${this.swipe.sliding || !this.swipe.live ? 1 : 0}:${nb?.id ?? ""}:${nb?.dir ?? 0}:${Math.round(this.width)}:${this.page ?? ""}:${nb ? this.sidebarBg(theme()) : ""}`;
      if (slide !== this.sentSlide) { this.sentSlide = slide; cx.timer.after(1, () => run(`agents-active.slide:${slide}`)); }
    }
    // The page beside this one, drawn first so this page's own list sets what scrolls into view.
    const beside = paging ? this.besidePage() : null;
    const besideItems = beside ? this.grouped(t, collapsed, beside.id) : null;
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    // On a page, the list takes on a little of its project's color, as Arc's spaces do.
    const hue = paging ? this.pageColor(this.page) : null;
    // Keyed by the color: a new color is a new root, so the tint changes with the page at once.
    const bg = paging ? this.sidebarBg(t) : t.chrome;
    if (paging && this.hosting && !collapsed) {
      if (this.hereShown !== this.page) cx.timer.after(1, () => this.syncHere());
      // The hosted agents redraw whenever this does (Herdr's live data changed), at most once per frame.
      // Not while a page moves: the strip carries them, and redrawing them every step is what stutters.
      const still = !this.swipe.live && !this.swipe.sliding;
      if (still && !this.agentsDue) {
        this.agentsDue = true;
        cx.timer.after(1, (cx) => { this.agentsDue = false; cx.notify(this.agentsHere); if (this.besideShown) cx.notify(this.agentsBeside); });
      }
      return this.sheets(t, bg, list, beside, besideItems, option);
    }
    return v_flex().id(`spaces-root-${bg}`).relative().overflow_hidden().size_full().min_h(0).bg(bg).text_size(13)
      .on_size_change((size, cx) => { this.width = Math.max(120, size.width / (settings()?.zoom || 1)); })
      // Anywhere on the block, header and page icons too.
      .on_scroll_wheel((e, cx) => this.onSwipe(e, cx))
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed && !paging, el => el.child("Spaces"))
        // On a page, its name and icon say where you are.
        // Click it to edit the project: its spaces, name, icon.
        // The page's name slides with its list (a new element per page, so the next one comes in).
        .when(paging, el => el.child(h_flex().id(`page-title-${this.page}`).relative().left(this.offset())
          .spring("left", { response: this.swipe.sliding || !this.swipe.live ? 230 : 55, damping: 1 })
          .gap(7).min_w(0).px(4).ml(-4).h(24).rounded(6).items_center().text_size(12.5).font_semibold().text_color(hue ? tint(t.foreground, hue, 0.45, tint(t.chrome, hue, 0.14, t.foreground)) : t.foreground)
          .when(this.page !== LOOSE, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Edit this page: its spaces, name and icon")
            .on_click(() => this.editPage(this.page)))
          .child(this.pageIcon(this.page, t, 16)).child(div().truncate().child(this.pageName(this.page) || "Spaces"))))
        .when(!collapsed && !option, el => el.child(div().id("pages-toggle").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(paging ? t.accent : t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(paging ? "Show every page in one list" : "One page at a time: swipe sideways with two fingers to change")
          .on_click((_e, cx) => {
            this.paging = !this.paging;
            localStorage.setItem("pages.on", this.paging ? "1" : "0");
            if (!this.paging) { this.published = null; this.publishedPages = null; cx.timer.after(1, () => { setShared("space.page", null); setShared("space.pages", null); }); }
            // The layout's pages-dock block, if it has one, shows only with pages.
            if (this.dockBlock()) run(this.paging ? "layout.show" : "layout.hide", { id: this.dockBlock() });
            cx.notify();
          })
          .child(svg("mods/workspace-chrome/layers.svg").size(14))))
        .when(!collapsed, el => el.child(div().flex_1()))
        .when(!collapsed && this.repos.length > 0, el => {
          const all = this.repos.every((repo) => this.shut.has(repo));
          return el.child(div().id("space-fold-all").size(26).flex_none().flex().items_center().justify_center().rounded(6)
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip(all ? "Show all worktrees" : "Hide all worktrees")
            .on_click((_e, cx) => this.fold(this.repos, !all, cx))
            .child(svg(`mods/workspace-chrome/chevron-${all ? "right" : "down"}.svg`).size(13)));
        })
        .when(!collapsed, el => el.child(div().id("project-new").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip("New page: a group of spaces")
          .on_click(() => projectDialog({ mode: "name", heads: this.headList }))
          .child(svg("mods/workspace-chrome/folder-plus.svg").size(14))))
        // On the macOS rail the button at the top gives way to the traffic lights, and the agents list
        // that would unfold it is hidden or drawn on the pages: this is the way back.
        .when(collapsed && window()?.platform === "macos" && !agentsShown(), el => el.child(div().id("sidebar-unfold").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Show the whole sidebar")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(toggleSidebar)
          .child(svg("mods/workspace-chrome/sidebar.svg").size(15))))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.newSpace()).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().id(paging ? `space-list-${this.page}` : "space-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A long list scrolls and keeps the wheel, so it hands swipes over itself.
        .on_scroll_wheel((e, cx) => this.onSwipe(e, cx))
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        // On a divider or below the rows, a dragged project still lands where the line is.
        .on_mouse_up("left", (_e, cx) => { this.dropProject(cx); this.pressed = null; cx.notify(); })
        // The list leans with the fingers while a swipe builds up.
        // Natively sprung: quick behind the fingers, softer when it slides or settles.
        .when(paging, el => el.relative().left(this.offset())
          .spring("left", { response: this.swipe.sliding || !this.swipe.live ? 230 : 55, damping: 1 }))
        .children(list))
      .when(paging && this.pages.length > 1 && (option ? option === "in_list" : !this.dockBlock()), el => el.child(this.dock(t)))
      // The page beside, in its own color, its name and its list, sliding in step with this one.
      .when(Boolean(beside), el => {
        const bh = this.pageColor(beside.id);
        const soft = this.swipe.sliding || !this.swipe.live;
        return el.child(v_flex().id(`beside-${beside.id}`).absolute().top(0).bottom(0).w(this.width)
          .left(this.offset() + beside.dir * this.width).spring("left", { response: soft ? 230 : 55, damping: 1 })
          .child(h_flex().h(31).flex_none().pl(16).items_center()
            .child(h_flex().gap(7).min_w(0).items_center().text_size(12.5).font_semibold()
              .text_color(bh ? tint(t.foreground, bh, 0.45, tint(t.chrome, bh, 0.14, t.foreground)) : t.foreground)
              .child(this.pageIcon(beside.id, t, 16)).child(div().truncate().child(this.pageName(beside.id)))))
          .child(v_flex().flex_1().min_h(0).px(8).pb(14).overflow_hidden()
            .children(besideItems.map((r) => (r?.rule ? div().h(1).flex_none().mx(8).my(7).bg(t.foreground + "38") : r)))));
      });
  }
}
