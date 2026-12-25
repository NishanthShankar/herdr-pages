// The page icons for spaces-fold's pages, as their own block at the foot of the
// sidebar, like Arc's space switcher. Click an icon to go to its page, right-click
// to edit its project, drop a space dragged from the list to move it there, or
// swipe sideways with two fingers. A page with a bot waiting on you blinks.
// spaces-fold publishes the pages in the shared value "space.pages" and does
// the work through its commands (spaces-fold.go-<id>, drop-<id>, edit-<id>).

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, shared, run, theme, layoutOptions, updates, settings, nextCommand } from "herdr";
// The blended color while a page slides in, from the spaces list.
const TINT = { now: null };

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


export default class PagesDock extends View {
  init(_props, cx) {
    // "tint:<#rrggbb>" from the spaces list while a page slides in (empty: back to the page's).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c.startsWith("tint:")) { TINT.now = c.slice(5) || null; cx.notify(); }
      }
    });
  }

  // A sideways swipe here moves the spaces list's page, as if it were over the list:
  // every step goes there as it happens, so the list follows the fingers.
  swipe(e) {
    if (!shared("space.page")) return;
    run(`spaces-fold.swipe:${e.delta.x}:${e.delta.y}:${e.touch_phase}`);
  }


  icon(p, t) {
    if (p.loose) return svg("mods/workspace-chrome/files.svg").size(13).text_color(t.muted);
    if (p.file) return image(p.file).size(18).rounded(5);
    if (p.emoji) return div().text_size(13).child(p.emoji);
    return svg("mods/workspace-chrome/folder.svg").size(13).text_color(t.muted);
  }

  render() {
    const t = theme();
    const pages = shared("space.pages");
    const list = Array.isArray(pages?.list) ? pages.list : [];
    // Most urgent state per space, to know which pages have a bot waiting on you.
    const status = new Map(spaces().map((s) => [s.id, s.status]));
    const hue = shared("space.page")?.color;
    // At the foot of the sidebar (the layout's "pages" option set to "bottom") it takes the
    // footer's place, as in Dia: Add machine on the left, Settings on the right.
    const foot = layoutOptions()?.pages === "bottom";
    const side = (id, icon, label, action, dot) => div().id(id).relative().size(28).flex_none().flex().items_center().justify_center().rounded(7)
      .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(label).on_click(action)
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(15))
      .when(Boolean(dot), (el) => el.child(div().absolute().top(4).right(4).size(6).rounded_full().bg(t.accent)));
    const { app, mode } = updates() ?? { app: {} };
    const update = Boolean(app?.ready || (app?.available && !(mode === "auto" && app?.downloading)));
    // One line always. When the icons don't fit they shrink, then turn into colored dots
    // (the page you are on stays an icon), as Arc and Dia do.
    const room = this.room ?? 200;
    const size = list.length * 32 <= room ? 28 : list.length * 26 <= room ? 22 : 0;
    // Dots: the whole row of them slides (sprung) to keep the page you are on near the middle,
    // so moving past the edge glides instead of jumping. Dots cut by an edge shrink: more that way.
    const at = Math.max(0, list.findIndex((p) => p.id === pages?.cur));
    const wide = (p) => (p.id === pages?.cur ? 28 : 16);
    let x = 0;
    const mid = list.map((p) => { const c = x + wide(p) / 2; x += wide(p) + 2; return c; });
    const total = Math.max(0, x - 2);
    const off = total <= room ? (room - total) / 2 : Math.min(0, Math.max(room - total, room / 2 - mid[at]));
    const cut = (i) => mid[i] + off - 8 < 0 || mid[i] + off + 8 > room;
    const measure = (el) => el.on_size_change((sz, cx) => { const w = sz.width / (settings()?.zoom || 1); if (Math.abs(w - (this.room ?? 0)) > 2) { this.room = w; cx.notify(); } });
    const icons = size
      // A little room above and below: the dot of a waiting page sits on its icon's corner, and the row cuts what sticks out.
      ? measure(h_flex().id("dock-icons").flex_1().py(4).min_w(0).justify_center().items_center().gap(4).overflow_hidden())
        .children(list.map((p) => this.page(p, pages, status, t, size, false)))
      : measure(div().id("dock-icons").relative().flex_1().min_w(0).h(30).overflow_hidden())
        .child(h_flex().id("dock-strip").absolute().top(0).h(30).items_center().gap(2).left(off).spring("left", { response: 280, damping: 1 })
          .children(list.map((p, i) => this.page(p, pages, status, t, 0, cut(i)))));
    if (foot) {
      return h_flex().id(`pages-dock-${TINT.now ?? hue ?? "plain"}`).size_full().items_center().gap(4).px(8)
        .bg(TINT.now || (hue ? tint(t.chrome, hue, 0.14, t.foreground) : t.chrome)).border_t(1).border_color(t.border)
        .on_scroll_wheel((e) => this.swipe(e))
        .child(side("dock-machine", "plus", "Add machine", () => run("mod.open", { name: "machine-add" })))
        .child(icons)
        .child(side("dock-settings", "settings", update ? "Settings · an update is ready" : "Settings", () => run("app.settings"), update));
    }
    return h_flex().id(`pages-dock-${TINT.now ?? hue ?? "plain"}`).size_full().justify_center().items_center().flex_wrap().gap(4).px(8)
      .bg(TINT.now || (hue ? tint(t.chrome, hue, 0.14, t.foreground) : t.chrome)).border_t(1).border_color(t.border)
      .on_scroll_wheel((e) => this.swipe(e))
      .child(icons);
  }

  // One page's icon.
  page(p, pages, status, t, size = 28, edge = false) {
        const here = p.id === pages.cur;
        const sts = here ? [] : (p.spaces ?? []).map((id) => status.get(id));
        const wait = sts.includes("blocked") ? "blocked" : sts.includes("done") ? "done" : null;
        if (!size && !here) {
          // A dot in the page's color; a waiting page's dot blinks in its state's color.
          return div().id(`dock-${p.id}`).size(16).spring("width", { response: 220, damping: 1 }).flex_none().flex().items_center().justify_center().rounded(8).cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(`${p.name}${wait === "blocked" ? " · needs you" : wait === "done" ? " · a bot finished" : ""}${p.loose ? "" : ". Right-click to edit."}`)
            .on_mouse_down("right", () => { if (!p.loose) run(`spaces-fold.edit-${p.id}`); })
            .on_mouse_up("left", () => run(`spaces-fold.drop-${p.id}`))
            .child(div().size(edge ? 4 : 7).spring("width", { response: 220, damping: 1 }).spring("height", { response: 220, damping: 1 }).rounded(4).bg(wait === "blocked" ? t.blocked : wait === "done" ? t.done : p.color ?? t.dim)
              .when(Boolean(wait), (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1000 })));
        }
        return div().id(`dock-${p.id}`).relative().size(size || 28).spring("width", { response: 220, damping: 1 }).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
          .when(here, (el) => el.bg(p.color ? tint(t.chrome, p.color, 0.28) : t.selected).border_1().border_color(p.color ?? t.accent))
          // Each page's color, as a short bar under its icon.
          .when(!here && Boolean(p.color), (el) => el.child(div().absolute().bottom(1).left(10).right(10).h(2).rounded(1).bg(p.color).opacity(0.7)))
          .when(!here, (el) => el.hover((s) => s.bg(t.hover)))
          .tooltip(`${p.name}${wait === "blocked" ? " · needs you" : wait === "done" ? " · a bot finished" : ""}${p.loose ? "" : ". Right-click to edit."}`)
          .on_mouse_down("right", () => { if (!p.loose) run(`spaces-fold.edit-${p.id}`); })
          // A plain click goes there; a space dragged from the list and let go here moves there.
          .on_mouse_up("left", () => run(`spaces-fold.drop-${p.id}`))
          .child(div().when(Boolean(wait), (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1000 })).child(this.icon(p, t)))
          .when(Boolean(wait), (el) => el.child(div().absolute().top(-2).right(-2).size(8).rounded(4).border_1().border_color(t.chrome)
            .bg(wait === "blocked" ? t.blocked : t.done).loop("opacity", { from: 0.35, to: 1, period: 1000 })));
  }
}
