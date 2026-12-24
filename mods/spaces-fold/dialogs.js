// Three small windows of the Spaces list, each worked by keys alone: a space's right-click menu,
// "Move to page", and the checklist of a page's spaces with its search and groups.
// main.js hands over its helpers as `H` (pages, assign, projectDialog, ...).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, InputState, Input } from "gpui-base";
import { run, spaces, agents, panes, shared, setShared, props, closeOverlay, openOverlay, exec, keys, window } from "herdr";

const close = (v) => closeOverlay(v.overlay);
const LOOSE = "loose", OTHER = "Other spaces", HERE = "This computer";
const icon = (name) => svg(`mods/workspace-chrome/${name}.svg`);
const cap = (t, text) => div().px(5).h(17).flex().flex_none().items_center().rounded(4).bg(t.raised).border_1().border_color(t.border).text_size(10.5).font_medium().text_color(t.muted).child(text);
const hint = (t, key, text) => h_flex().flex_none().gap(5).items_center().child(cap(t, key)).child(div().text_size(11.5).text_color(t.dim).child(text));

// ---- a space's menu: Herdr's own items, and Move to page

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null. As Herdr's menu does.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}
// The key bound to a command, for the hint on the right.
function shortcut(name) {
  const bound = keys().find((b) => b.section === "global" && b.action === name)?.keys, mac = window()?.platform === "macos";
  const mark = mac ? { cmd: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃" } : { cmd: "Super ", shift: "⇧ ", alt: "Alt ", ctrl: "Ctrl " };
  return (bound ?? "").split("-").map((k, i, all) => (i < all.length - 1 ? mark[k] ?? `${k} ` : k.toUpperCase())).join("");
}
export function openMenu(space, head, heads) {
  openOverlay({ mod: "spaces-fold", kind: "popup", width: 210, height: 280, props: { spaceMenu: { id: space, head, heads } } });
}
export function openMove(head, heads) {
  openOverlay({ mod: "spaces-fold", kind: "dialog", width: 380, props: { move: { id: head, heads } } });
}
export function menuInit(v, cx, H) {
  v.overlay = props().overlay;
  v.at = 0;
  v.git = null;
  v.handle = cx.focus_handle();
  v.handle.focus();
  const s = spaces().find((x) => x.id === props().spaceMenu.id), folder = s && H.place(s, panes());
  if (folder) cx.spawn(async (cx) => { v.git = await checkout(folder, s.machine).catch(() => null); cx.notify(); });
}
export function menuView(v, t) {
  const { id, head, heads } = props().spaceMenu;
  const tree = (action) => () => openOverlay({ mod: "worktree", kind: "dialog", ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: { space: id, action } });
  const list = [
    ["Rename", "square-pen", () => run("space.rename", { id }), shortcut("space.rename")],
    ["Move to page…", "folder", () => openMove(head, heads), shortcut("spaces-fold.move")],
    ...(v.git ? [["New worktree", "git-branch", tree("new")], ["Open worktree", "git-branch", tree("open")]] : []),
    ...(v.git === "linked" ? [["Remove worktree", "git-branch", tree("remove")]] : []),
    ["Close", "x", () => run("space.close", { id }), ""],
  ];
  // The worktree items come in late: the highlight stays on the item it was on.
  const at = Math.max(0, list.findIndex((it) => it[0] === v.on));
  const choose = (i) => { close(v); list[i][2](); };
  return v_flex().id("space-menu").track_focus(v.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
    .on_key_down((e, cx) => {
      if (e.key === "down") v.on = list[(at + 1) % list.length][0];
      else if (e.key === "up") v.on = list[(at + list.length - 1) % list.length][0];
      else if (e.key === "enter") choose(at);
      else if (e.key === "escape") close(v);
      else return;
      cx.stop_propagation();
      cx.notify();
    })
    .children(list.map(([label, name, , key], i) => v_flex()
      .when(label === "Close", (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
      .child(h_flex().id(`mi-${i}`).h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground).cursor_pointer()
        .when(i === at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(() => choose(i))
        .child(icon(name).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(label))
        .when(Boolean(key), (el) => el.child(div().text_size(11).text_color(t.dim).child(key))))));
}

// ---- a search field over a list of rows: arrows move, Enter takes the highlighted one

export function findInit(v, cx, placeholder) {
  v.overlay = props().overlay;
  v.query = "";
  v.at = 0;
  v.field = InputState.new({ placeholder });
  v.rowsAt = ScrollHandle.new();
  v.handle = cx.focus_handle();
  v.field.on("change", (_e, cx) => { v.query = v.field.value(); v.at = 0; v.typed = true; v.rowsAt.scroll_to_item(0); cx.notify(); });
  v.field.on("submit", (_e, cx) => v.take?.(v.at, cx));
  v.field.focus();
  cx.timer.after(50, () => v.field.focus());
}
const matches = (v, ...texts) => { const hay = texts.join(" ").toLowerCase(); return v.query.toLowerCase().split(/\s+/).every((w) => hay.includes(w)); };
const searchField = (v, t) => h_flex().h(36).flex_none().px(10).gap(8).items_center().rounded(9).border_1().border_color(t.accent).bg(t.background)
  .child(icon("search").size(13).flex_none().text_color(t.dim))
  .child(Input.new(v.field).flex_1().h_full().text_size(12.8).text_color(t.foreground));
// `above`: how many group titles stand above each row, to bring a row into view by its place among both.
function findKeys(v, e, count, above, cx) {
  if (e.key === "escape") { if (v.query) { v.query = ""; v.field.set_value(""); v.at = 0; } else close(v); }
  else if (e.key === "down" || e.key === "up") {
    if (count) v.at = (e.key === "down" ? v.at + 1 : Math.max(v.at, 0) + count - 1) % count;
    if (!above || v.at < above.length) v.rowsAt.scroll_to_item(v.at === 0 ? 0 : v.at + (above?.[v.at] ?? 0));
  } else return false;
  cx.stop_propagation();
  cx.notify();
  return true;
}
const head = (t, text, sub) => h_flex().gap(8).items_center().child(div().min_w(0).truncate().text_size(15).font_semibold().child(text)).when(Boolean(sub), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(sub)))
  .child(div().flex_1()).child(div().flex_none().text_size(11).text_color(t.dim).child("Esc"));

// ---- Move to page

export function moveView(v, t, H) {
  const { id, heads } = props().move, space = spaces().find((s) => s.id === id), pages = H.projects(), now = pages.find((p) => p.spaces.includes(id));
  if (!space) return div();
  const list = [
    ...pages.filter((p) => p !== now).map((p) => ({ key: p.id, name: p.name, color: H.colorOf(p), go: () => H.assign(id, p.id) })),
    ...(now ? [{ key: LOOSE, name: OTHER, note: "on no page", go: () => H.assign(id, null) }] : []),
  ].filter((r) => matches(v, r.name));
  list.push({ key: "new", name: v.query.trim() ? `New page “${v.query.trim()}”…` : "New page…", icon: "plus", go: () => H.projectDialog({ mode: "name", add: id, heads, name: v.query.trim() }) });
  v.at = Math.min(v.at, list.length - 1);
  v.take = (i) => { const r = list[i]; if (!r) return; close(v); r.go(); };
  return v_flex().id("move-space").track_focus(v.handle).w_full().min_h(0).p(16).gap(12).bg(t.popover).text_color(t.foreground)
    .on_key_down((e, cx) => { findKeys(v, e, list.length, null, cx); })
    .child(head(t, `Move ${space.name}`, now ? `from ${now.name}` : null))
    .child(searchField(v, t))
    .child(v_flex().id("move-list").max_h(340).min_h(0).overflow_y_scroll().track_scroll(v.rowsAt).children(list.map((r, i) =>
      h_flex().id(`move-${r.key}`).h(34).flex_none().px(8).gap(10).rounded(8).items_center().text_size(13).cursor_pointer()
        .when(i === v.at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.take(i, cx))
        .child(h_flex().size(16).flex_none().items_center().justify_center().child(r.icon ? icon(r.icon).size(13).text_color(t.muted) : div().size(9).rounded(5).bg(r.color ?? t.dim)))
        .child(div().flex_1().min_w(0).truncate().child(r.name))
        .when(Boolean(r.note), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(r.note))))))
    .child(h_flex().gap(14).child(hint(t, "↑↓", "choose")).child(hint(t, "↵", "move")));
}

// ---- a page's spaces

const GROUPS = [["page", "Pages"], ["machine", "Machines"], ["both", "Both"]];
export function listInit(v, cx, H) {
  findInit(v, cx, "Search by space, bot, page or machine");
  // Where each space was when this opened: a ticked row stays where it is instead of jumping away.
  v.loadMachines(cx);
  v.was = new Map(H.projects().flatMap((p) => p.spaces.map((id) => [id, p.id])));
}
export function listView(v, t, H, p) {
  v.page = p.id;
  const pj = props().project, pages = H.projects(), name = new Map(pages.map((k) => [k.id, k]));
  const by = GROUPS.some(([k]) => k === shared("pages.group")) ? shared("pages.group") : "page";
  const live = spaces(), all = pj.heads?.length ? pj.heads.filter((h) => h.machine || live.some((s) => s.id === h.id)) : live.map((s) => ({ id: s.id, name: s.name, machine: s.machine ?? null }));
  const home = pj.machine ?? p.machine ?? null, bots = new Map();
  for (const a of agents()) bots.set(a.space, `${bots.get(a.space) ?? ""} ${a.name ?? ""} ${a.tab_name ?? ""}`);
  // This page first, the others in their order, then spaces on no page; the page's own machine first.
  const pageRank = (id) => (id === p.id ? -1 : id ? pages.findIndex((k) => k.id === id) : 1e6), machineRank = (m) => (m === home ? -2 : m === null ? -1 : 0);
  const rows = all.map((h, i) => { const page = name.has(v.was.get(h.id)) ? v.was.get(h.id) : null; return { ...h, i, machine: h.machine ?? null, page, pageName: page ? name.get(page).name : OTHER }; })
    .filter((r) => matches(v, r.name, r.pageName, r.machine ?? HERE, bots.get(r.id) ?? ""))
    .sort((a, b) => (by !== "machine" && pageRank(a.page) - pageRank(b.page)) || machineRank(a.machine) - machineRank(b.machine) || (a.machine ?? "").localeCompare(b.machine ?? "") || (by === "machine" && pageRank(a.page) - pageRank(b.page)) || a.i - b.i);
  const group = (r) => (by === "page" ? r.page ?? LOOSE : by === "machine" ? r.machine ?? HERE : `${r.page ?? LOOSE}/${r.machine ?? HERE}`);
  const inside = new Set(p.spaces), colors = shared("space.colors") ?? {};
  // What you type is most likely a space's own name: highlight that one, though its page or bot matches others.
  if (v.typed) { v.typed = false; const q = v.query.trim().toLowerCase(); v.at = !rows.length ? -1 : q ? Math.max(0, rows.findIndex((r) => r.name.toLowerCase().includes(q))) : 0; }
  // After the spaces come the machines to open a new one on: ↑ from the first row gets there.
  const on = v.firsts().slice(1), open = on.filter((m) => !m.off);
  v.at = Math.min(v.at, rows.length + open.length - 1);
  v.take = (i, cx) => {
    const m = open[i - rows.length];
    if (m) { close(v); run(`spaces-fold.start-${encodeURIComponent(JSON.stringify({ page: p.id, machine: m.id }))}`); return; }
    const r = rows[i]; if (!r) return; v.at = i; H.assign(r.id, inside.has(r.id) ? null : p.id); cx.notify();
  };
  const kids = [], above = [];
  let titles = 0;
  rows.forEach((r, i) => {
    if (!i || group(r) !== group(rows[i - 1])) {
      titles++;
      const count = rows.filter((x) => group(x) === group(r)).length;
      kids.push(h_flex().id(`pj-group-${group(r)}`).h(28).flex_none().px(8).pt(4).gap(7).items_center().text_size(11.5).text_color(t.dim)
        .when(by !== "machine", (el) => el.child(div().size(7).flex_none().rounded(4).bg(r.page ? H.colorOf(name.get(r.page)) : t.dim)))
        .child(div().min_w(0).truncate().font_medium().text_color(t.muted).child(by === "machine" ? r.machine ?? HERE : r.page === p.id ? "On this page" : r.pageName))
        .when(by === "both", (el) => el.child(div().flex_none().child(r.machine ?? HERE)))
        .child(div().flex_none().child(String(count))));
    }
    above.push(titles);
    if (i === v.at && v.seen !== i) { v.seen = i; if (i) v.rowsAt.scroll_to_item(i + titles); }
    const on = inside.has(r.id), c = colors[r.id] ?? "ansi6";
    kids.push(h_flex().id(`pj-space-${r.id}`).h(32).flex_none().px(8).gap(9).rounded(7).items_center().text_size(12.8).cursor_pointer()
      .when(i === v.at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.take(i, cx))
      .child(h_flex().size(15).flex_none().rounded(4).border_1().border_color(on ? t.solid : t.input).bg(on ? t.solid : t.background).items_center().justify_center()
        .when(on, (el) => el.child(icon("check").size(11).text_color(t.solid_foreground))))
      .child(h_flex().size(18).flex_none().rounded(5).bg(c.startsWith("#") ? c : H.MARK[c] ?? t[c]).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(H.spaceAvatar(r.name)))
      .child(div().flex_1().min_w(0).truncate().child(r.name))
      // What the group's title doesn't say already.
      .when(by === "page" && Boolean(r.machine), (el) => el.child(div().flex_none().max_w(150).truncate().text_size(11).text_color(t.dim).child(r.machine)))
      .when(by === "machine" && Boolean(r.page), (el) => el.child(div().flex_none().max_w(150).truncate().text_size(11).text_color(t.dim).child(r.page === p.id ? "this page" : r.pageName))));
  });
  v.count = rows.length + open.length;
  v.above = above;
  const turn = (k, cx) => { setShared("pages.group", k); v.at = 0; v.rowsAt.scroll_to_item(0); cx.notify(); };
  // As high as the whole list from the start, so the window keeps its size while you search.
  v.tall = Math.max(v.tall ?? 0, Math.min(320, rows.length * 32 + titles * 28));
  return v_flex().gap(12).min_h(0)
    .child(searchField(v, t))
    .child(h_flex().gap(8).items_center().child(div().flex_none().text_size(11.5).text_color(t.dim).child("Group by"))
      .child(h_flex().p(2).gap(2).rounded(8).bg(t.background).border_1().border_color(t.border).children(GROUPS.map(([k, label]) => div().id(`pj-by-${k}`).h(22).px(9).flex().items_center().rounded(6).text_size(11.5).cursor_pointer()
        .text_color(k === by ? t.foreground : t.muted).when(k === by, (el) => el.bg(t.selected)).on_click((_e, cx) => turn(k, cx)).child(label))))
      .child(div().flex_1()).child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${p.spaces.filter((id) => all.some((h) => h.id === id)).length} on this page`)))
    .child(v_flex().id("pj-list").h(v.tall).min_h(0).overflow_y_scroll().track_scroll(v.rowsAt)
      .when(!rows.length, (el) => el.child(div().px(8).py(10).text_size(12.5).text_color(t.dim).child("No space matches.")))
      .children(kids))
    .child(v_flex().gap(7).child(div().text_size(11.5).text_color(t.dim).child("New space on"))
      .child(h_flex().flex_wrap().gap(6).children(on.map((m) => {
        const i = m.off ? -2 : rows.length + open.indexOf(m), at = i === v.at;
        return h_flex().id(`pj-on-${m.id || "here"}`).h(26).max_w_full().px(9).gap(6).items_center().rounded(7).border_1().text_size(12)
          .border_color(at ? t.accent : t.input).bg(at ? t.selected : t.background).text_color(m.off ? t.dim : t.foreground)
          .when(Boolean(m.off), (el) => el.opacity(0.6).tooltip(`${m.name}: ${m.off}`))
          .when(!m.off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.take(i, cx)))
          .child(icon(m.id ? "server" : "monitor").size(12).flex_none().text_color(t.dim)).child(div().min_w(0).truncate().child(m.name));
      }))))
    .child(h_flex().gap(14).child(hint(t, "↑↓", "choose")).child(hint(t, "↵", v.at >= rows.length ? "open a space there" : "add or remove")).child(hint(t, "Tab", "group by")));
}
export function listKeys(v, e, cx) {
  const by = shared("pages.group") ?? "page", at = Math.max(0, GROUPS.findIndex(([k]) => k === by));
  if (e.key === "tab") { setShared("pages.group", GROUPS[(at + (e.modifiers?.shift ? 2 : 1)) % 3][0]); v.at = 0; v.rowsAt.scroll_to_item(0); cx.stop_propagation(); cx.notify(); return; }
  if (e.key === "f2") { close(v); v.rename(v.page); cx.stop_propagation(); return; }
  findKeys(v, e, v.count ?? 0, v.above, cx);
}
export { head };
