// agents-active: a copy of the shipped agents mod that hides idle agents.
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, nextCommand, readTextFile, appHome } from "herdr";

// When spaces-fold hosts this view, it puts its swipe handler here, so a swipe over the agents
// reaches it directly (same event, same frame) instead of as a command.
// Rows show their space's name, or every one the bot's own. Shared, so both lists agree.
export const showBots = () => shared("agents.names") === "bot";
// The address `hc send` takes (t7, or vps/t7), copied by a button on a hovered row.
let copied = null;
export function copyButton(address, name, t) {
  return div().id(`copy-${address}`).flex_none().p(2).rounded(4).text_color(copied === address ? t.done : t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(copied === address ? `Copied ${address}` : `Copy ${name}'s address for hc send: ${address}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      cx.write_to_clipboard(address);
      copied = address;
      cx.timer.after(1500, (cx) => { if (copied === address) copied = null; cx.notify(); });
      cx.notify();
    })
    .child(svg(copied === address ? "mods/workspace-chrome/check.svg" : "mods/spaces-fold/copy.svg").size(13));
}
// The bot a space's row stands for: the focused one, else the last to do something.
export const botIn = (space) => agents().filter((a) => a.space === space)
  .sort((a, b) => Number(Boolean(b.focused)) - Number(Boolean(a.focused)) || (b.since ?? 0) - (a.since ?? 0))[0];
export const swapNames = () => setShared("agents.names", showBots() ? "space" : "bot");
export const HUB = { onSwipe: null, lists: new Set() };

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
export function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "recent", label: "Most recent", icon: "clock" },
  { id: "priority", label: "Priority", icon: "mods/agents-active/priority.svg" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const iconPath = (name) => (name.includes("/") ? name : `mods/workspace-chrome/${name}.svg`);
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const QUIET = 48 * 3600000;
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  // Hosted by spaces-fold inside a page (props { embedded, page, beside }): that page's bots,
  // no slide of its own (the page moves it), and with beside, a second copy for the page coming in.
  update(p) {
    if (p?.embedded) this.embed = p;
  }

  init(p, cx) {
    if (p?.embedded) {
      this.embed = p;
      this.slide = { off: 0, soft: true };
      this.folded = new Set();
      this.migratingPins = new Set();
      this.pendingPins = [];
      try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}") ?? {}; } catch { this.changed = {}; }
      try { this.hidden = JSON.parse(localStorage.getItem("hidden") ?? "{}") ?? {}; } catch { this.hidden = {}; }
      if (localStorage.getItem("past.open") !== "1") this.folded.add("past");
      // The page hosting it can change it for a companion (the phone web version).
      HUB.lists.add(this);
      // Hosted for the first time: bring over what the agents block remembered.
      if (!p.beside && !localStorage.getItem("agents.moved")) {
        cx.spawn(async (cx) => {
          try {
            const old = JSON.parse(await readTextFile(`${appHome()}/data/agents-active/store.json`) ?? "{}");
            for (const k of ["changed", "hidden", "past.open", "recent.default", "pins"]) if (old[k] != null && localStorage.getItem(k) == null) localStorage.setItem(k, old[k]);
            this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}") ?? {};
            this.hidden = JSON.parse(localStorage.getItem("hidden") ?? "{}") ?? {};
            if (localStorage.getItem("past.open") === "1") this.folded.delete("past");
          } catch {}
          localStorage.setItem("agents.moved", "1");
          cx.notify();
        });
      }
      cx.timer.every(30000, (cx) => cx.notify());
      return;
    }
    if (props()?.sortMenu || props()?.pinMenu) return;
    this.folded = new Set();
    // The spaces list's page slide, so this list moves with it as one pane:
    // "agents-active.slide:<offset px>:<soft 0|1>".
    this.slide = { off: 0, soft: true };
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "names") { swapNames(); continue; }
        if (!c.startsWith("slide:")) continue;
        const [, off, soft, nb, dir, w, cur, bg] = c.split(":");
        this.slide = { off: Number(off) || 0, soft: soft === "1", nb: nb || null, dir: Number(dir) || 0, w: Number(w) || 260, cur: cur || null, bg: bg || null };
        cx.notify();
      }
    });
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    // Agents taken out of Recent by hand: address -> when. Each comes back once it does something.
    try { this.hidden = JSON.parse(localStorage.getItem("hidden") ?? "{}"); } catch { this.hidden = {}; }
    if (!this.hidden || typeof this.hidden !== "object" || Array.isArray(this.hidden)) this.hidden = {};
    // Past agents (quiet for 48 hours) start folded; opening them is remembered.
    if (localStorage.getItem("past.open") !== "1") this.folded.add("past");
    // The recent view is the default once; the sort menu still switches.
    if (!localStorage.getItem("recent.default")) { localStorage.setItem("recent.default", "1"); setShared("agents.sort", "recent"); }
    cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  // An agent seen for the first time takes the time core last saw its state change.
  track(list, now, statusMs = new Map()) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: this.changed[a.address] ? now : (statusMs.get(a.address) || now) };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    // Ones that did something since they were taken out are back.
    for (const [k, at] of Object.entries(this.hidden)) if ((this.changed[k]?.at ?? 0) > at || (!listed.has(k) && now - at > 30 * 86400000)) delete this.hidden[k];
    localStorage.setItem("hidden", JSON.stringify(this.hidden));
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  // Takes an agent out of Recent (to Past), or puts it back.
  hide(a, out, cx) {
    if (out) this.hidden[a.address] = Date.now();
    else delete this.hidden[a.address];
    if (out && this.kept === a.address) this.kept = null;
    localStorage.setItem("hidden", JSON.stringify(this.hidden));
    this.hovered = null;
    cx.notify();
  }

  // A sideways swipe here moves the spaces list's page, as if it were over the list:
  // every step goes there as it happens, so the list follows the fingers.
  swipe(e, cx) {
    if (this.embed && HUB.onSwipe) { HUB.onSwipe(e, cx); return; }
    if (!shared("space.page")) return;
    run(`spaces-fold.swipe:${e.delta.x}:${e.delta.y}:${e.touch_phase}`);
  }


  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(iconPath(s.icon)).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  // Every bot, idle ones too (the list hides those), so any of them can be pinned.
  pinMenu(t, cx) {
    const list = [...agents()].sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0)
      || (x.space_name || "").localeCompare(y.space_name || "") || x.seq - y.seq);
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    const label = (a) => {
      const tab = tabs.get(a.tab);
      return tab ? title(tab, leads.get(a.tab)) : (a.title || a.program?.name || "");
    };
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Pin bots to the top"))
      .child(v_flex().id("pin-list").max_h(380).overflow_y_scroll()
        .when(list.length === 0, (el) => el.child(div().px(8).py(6).text_color(t.dim).child("No bots running.")))
        .children(list.map((a) => h_flex()
          .id(`pick-${a.address}`)
          .h(31)
          .flex_none()
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .cursor_pointer()
          .hover((el) => el.bg(t.hover))
          .on_click((_e, cx) => { run("terminal.pin", { terminal: a.address, pinned: !a.pinned }); cx.notify(); })
          .child(div().flex_none().text_color(t.foreground).child(a.space_name || label(a)))
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(a.space_name ? label(a) : ""))
          .child(svg("mods/workspace-chrome/pin.svg").size(13).flex_none()
            .text_color(a.pinned ? t.accent : t.dim + "70")))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.pinMenu) return this.pinMenu(t, cx);
    const collapsed = narrow();
    // The page beside this one while the spaces list slides: its rows, from a second pass.
    let besideRows = null;
    if (!this.embed && !this.besideMode && !collapsed && this.slide?.nb) {
      const saved = [this.visible, this.kept, this.shownKey, this.listed];
      this.besideMode = this.slide.nb;
      try { besideRows = this.render(cx); } finally { [this.visible, this.kept, this.shownKey, this.listed] = saved; this.besideMode = null; }
    }
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    // A hosted copy for the page coming in only draws; the page's own copy keeps the books.
    const quiet = this.besideMode || this.embed?.beside;
    if (!quiet) this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    if (!quiet) this.track(list, now, new Map(all.map((k) => [k.address, k.status_ms])));
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    // With the spaces list showing one project per page, only that page's bots are here
    // (pinned ones too). Its page icon blinks when a bot elsewhere waits on you.
    // The page: the one beside (second pass), else the one the spaces list says it shows.
    const pageList = shared("space.pages")?.list ?? [];
    const page = this.embed ? pageList.find((p) => p.id === this.embed.page) ?? shared("space.page")
      : this.besideMode ? pageList.find((p) => p.id === this.besideMode) ?? { spaces: [] }
      : (this.slide?.cur && pageList.find((p) => p.id === this.slide.cur)) || shared("space.page");
    if (!collapsed && page && Array.isArray(page.spaces)) {
      const inPage = new Set(page.spaces);
      list = list.filter((a) => inPage.has(a.space));
    }
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    const byRecent = sort.id === "recent";
    // When it last answered: a working agent is answering now; otherwise when its state last changed.
    const last = (a) => (a.status === "working" ? now : this.since(a));
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    // Recent: bots waiting on you (finished, or needing you) come before the rest; newest first in each.
    const waiting = (a) => rankOf(a) >= RANK.done;
    if (byRecent) list = [...list].sort((x, y) => waiting(y) - waiting(x) || last(y) - last(x) || y.seq - x.seq);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    // Agents quiet for 48 hours go under Past, folded, unless they finished (blue) or need you.
    // The one you are in stays where it is until you go to another.
    const cur = list.find((a) => a.focused)?.address;
    if (cur && cur !== this.kept) this.kept = this.visible?.has(cur) ? cur : null;
    // Taken out by hand: until it works again or its state changes (looking at a finished one doesn't count).
    const out = (a) => a.address in this.hidden && a.status !== "working" && this.since(a) <= this.hidden[a.address];
    const fresh = (a) => !out(a) && (rankOf(a) > RANK.idle || now - last(a) < QUIET || a.address === this.kept);
    const past = rest.filter((a) => !fresh(a));
    rest.splice(0, rest.length, ...rest.filter(fresh));
    list = [...pinned, ...rest];
    this.visible = new Set(list.map((a) => a.address));
    if (!quiet) setAgentOrder([...list, ...past].map((a) => a.address));
    // The office seats the same bots: tell it who is shown (only when that changes).
    const shownKey = JSON.stringify([...this.visible].sort());
    if (!collapsed && !quiet && shownKey !== this.shownKey) {
      this.shownKey = shownKey;
      cx.timer.after(1, () => setShared("agents.shown", JSON.parse(shownKey)));
    }

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs, !this.visible.has(a.address));
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = [], inPast = false) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = last(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin (or right-click the row)" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Out of Recent, or back from Past when it was taken out by hand.
      const taken = a.address in this.hidden;
      const away = !isPinned && (!inPast || taken) && div()
        .id(`hide-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(inPast ? "Back to Recent (or right-click the row)" : "Remove from Recent, until it does something (or right-click the row)")
        .on_click((_e, cx) => { cx.stop_propagation(); this.hide(a, !inPast, cx); })
        .child(svg(`mods/workspace-chrome/${inPast ? "plus" : "x"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || byRecent || isPinned;
      // One name a row. Without a space header above, the space's name; clicking the Agents
      // heading (or its key) swaps every row to the bot's own name (a named tab or its title).
      const botName = more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const name = full && !showBots() ? a.space_name || label(a) : botName;
      return h_flex()
        .id(`ag-${a.address}`)
        .relative()
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        // Right-click: a pinned one unpins; others leave Recent, or come back from Past.
        .on_mouse_down("right", (_e, cx) => {
          if (isPinned) { run("terminal.pin", { terminal: a.address, pinned: false }); this.hovered = null; cx.notify(); }
          else if (!inPast || taken) this.hide(a, !inPast, cx);
        })
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().id(`ag-name-${a.address}`).min_w(0).max_w(200).truncate().when(isPinned, (el) => el.font_medium())
            .tooltip(String((full && !showBots() ? botName : a.space_name || label(a)) || ""))
            .text_color(idle && !isPinned ? t.muted : t.foreground).child(String(name || a.program?.name || a.address)))
          )
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address && Boolean(away), el => el.child(away))
        .when(this.hovered === a.address, el => el.child(copyButton(a.address, String(name || a.address), t)))
        .when(this.hovered === a.address, el => el.child(pin))
        // Pinned says so with an icon: a background or an edge bar would read as selected.
        .when(isPinned && this.hovered !== a.address, el => el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.accent)))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: "accent", members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byRecent ? (waiting(a) ? "waiting" : "recent") : byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byRecent ? (waiting(a) ? "Waiting on you" : "Recent") : byPriority ? SECTION[r] : a.space_name || "", status: byRecent ? (waiting(a) ? "done" : null) : byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }
    if (past.length) groups.push({ id: "past", label: "Past agents", status: null, members: past, past: true });

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          if (g.past) localStorage.setItem("past.open", open ? "0" : "1");
          cx.notify();
        })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || g.past || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);
    if (this.besideMode) return rows.length ? rows : [div().px(12).text_size(12).text_color(t.dim).child(agents().length ? "No agents from the last 48 hours." : "No agent status yet.")];
    const off = this.slide?.off ?? 0, W = this.slide?.w ?? 260;
    const springy = { response: this.slide?.soft === false ? 55 : 230, damping: 1 };
    const pageId = page?.id ?? shared("space.page")?.id ?? "all";
    const besideColor = besideRows && pageList.find((p) => p.id === this.slide.nb)?.color;

    return v_flex()
      .size_full()
      .min_h(0)
      // A sideways two-finger swipe here turns the spaces list's page too.
      .on_scroll_wheel((e, cx) => this.swipe(e, cx))
      // The spaces list's page color, a little, so the page reads as one place.
      .id(`agents-root-${this.slide?.bg ?? shared("space.page")?.color ?? "plain"}`)
      // While a page comes in, the blended color the spaces list sends; else the page's.
      // Hosted, the page behind it is the background.
      .when(!this.embed, (el) => el.bg(this.slide?.bg ?? (shared("space.page")?.color ? tint(t.chrome, shared("space.page").color, 0.14, t.foreground) : t.chrome)))
      .relative()
      .overflow_hidden()
      .text_size(13)
      // The line above it is the page's own, sliding with it, so spaces and agents read as one page.
      .when(!collapsed && !this.embed, (el) => el.child(div().id(`ag-line-${pageId}`).absolute().top(0).h(1).w(W - 16).left(8 + off).spring("left", springy).bg(t.border)))
      // Hosted, the page draws the line (and the handle to resize this).
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            // The heading slides with the page, like the rows; the buttons stay.
            .child(div().id(`ag-title-${pageId}`).relative().text_size(11.5).font_medium().text_color(t.dim)
              .hover((s) => s.text_color(t.foreground))
              .on_click(() => swapNames())
              .tooltip(showBots() ? "Showing bot names. Click for space names" : "Showing space names. Click for bot names")
              .left(off).spring("left", springy).child(showBots() ? "Agents · bot names" : "Agents"))
            .child(h_flex().gap(10).items_center()
              .child(div()
                .id("ag-pin")
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "agents-active", kind: "popup", width: 300, height: 440, props: { pinMenu: true } }))
                .tooltip("Pin bots to the top")
                .child(svg("mods/workspace-chrome/pin.svg").size(14)))
              .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "agents-active", kind: "popup", width: 200, height: 175, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(iconPath(sort.icon)).size(14)),
            )),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child(agents().length ? "No agents from the last 48 hours." : "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      // The list scrolls, and a scrolling element keeps the wheel: it passes swipes on itself.
      // A new element per page (so the next page's list comes in from the side), sliding with the spaces list.
      .child(v_flex().id(`ag-list-${pageId}`).flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always")
        .relative().left(off).spring("left", springy)
        .on_scroll_wheel((e, cx) => this.swipe(e, cx)).children(rows))
      // The page beside, in its own color: its line, heading and bots, in step with this one.
      .when(Boolean(besideRows), (el) => el.child(v_flex().id(`ag-beside-${this.slide.nb}`).absolute().top(0).bottom(0).w(W)
        .left(off + this.slide.dir * W).spring("left", springy)
        .child(div().h(1).mx(8).flex_none().bg(t.border))
        .child(h_flex().px(16).h(40).pt(14).pb(5).flex_none().items_center().child(div().text_size(11.5).font_medium().text_color(t.dim).child(showBots() ? "Agents · bot names" : "Agents")))
        .child(v_flex().flex_1().min_h(0).px(8).overflow_hidden().children(besideRows))))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
