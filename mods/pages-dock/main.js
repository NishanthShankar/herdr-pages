// The page icons for spaces-fold's pages, as their own block at the foot of the
// sidebar, like Arc's space switcher. Click an icon to go to its page, right-click
// to edit its project, drop a space dragged from the list to move it there, or
// swipe sideways with two fingers. A page with a bot waiting on you blinks.
// spaces-fold publishes the pages in the shared value "space.pages" and does
// the work through its commands (spaces-fold.go-<id>, drop-<id>, edit-<id>).

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, shared, run, theme } from "herdr";


export default class PagesDock extends View {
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
    return h_flex().id("pages-dock").size_full().justify_center().items_center().flex_wrap().gap(4).px(8)
      .bg(t.chrome).border_t(1).border_color(t.border)
      .on_scroll_wheel((e) => this.swipe(e))
      .children(list.map((p) => {
        const here = p.id === pages.cur;
        const sts = here ? [] : (p.spaces ?? []).map((id) => status.get(id));
        const wait = sts.includes("blocked") ? "blocked" : sts.includes("done") ? "done" : null;
        return div().id(`dock-${p.id}`).relative().size(28).flex_none().flex().items_center().justify_center().rounded(7).cursor_pointer()
          .when(here, (el) => el.bg(t.selected).border_1().border_color(t.accent))
          .when(!here, (el) => el.hover((s) => s.bg(t.hover)))
          .tooltip(`${p.name}${wait === "blocked" ? " · needs you" : wait === "done" ? " · a bot finished" : ""}${p.loose ? "" : ". Right-click to edit."}`)
          .on_mouse_down("right", () => { if (!p.loose) run(`spaces-fold.edit-${p.id}`); })
          // A plain click goes there; a space dragged from the list and let go here moves there.
          .on_mouse_up("left", () => run(`spaces-fold.drop-${p.id}`))
          .child(div().when(Boolean(wait), (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1000 })).child(this.icon(p, t)))
          .when(Boolean(wait), (el) => el.child(div().absolute().top(-2).right(-2).size(8).rounded(4).border_1().border_color(t.chrome)
            .bg(wait === "blocked" ? t.blocked : t.done).loop("opacity", { from: 0.35, to: 1, period: 1000 })));
      }));
  }
}
