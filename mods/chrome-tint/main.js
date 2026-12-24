import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, layoutOptions, nextCommand } from "herdr";
// The blended color while a page slides in, from the spaces list.
const TINT = { now: null };
// A copy of Herdr's workspace-chrome (the brand row and the sidebar footer) that takes on the
// spaces list's page color, as the rest of the sidebar does.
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
const paged = (t) => TINT.now || (shared("space.page")?.color ? tint(t.chrome, shared("space.page").color, 0.14, t.foreground) : t.chrome);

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
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  // Settings > Look > Sidebar button: Hide. pages-tabs draws the button that brings it back.
  if (!narrow() && layoutOptions().sidebar_button === "hide") return run("layout.hide", { id: "sidebar" });
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

export default class WorkspaceChrome extends View {
  init(_props, cx) {
    // "tint:<#rrggbb>" from the spaces list while a page slides in (empty: back to the page's).
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c.startsWith("tint:")) { TINT.now = c.slice(5) || null; cx.notify(); }
      }
    });
  }

  button(id, label, action) {
    const t = theme();
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(label);
  }
  render() {
    const t = theme();
    const collapsed = narrow();
    if (props()?.footer) {
      const row = (id, icon, label, dim, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
        .when(collapsed, el => el.relative().w(32).px(0).justify_center().tooltip(label))
        .text_color(dim ? t.dim : t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(action).child(svg(`mods/chrome-tint/${icon}.svg`).size(14))
        .when(!collapsed, el => el.child(label));
      const { app, mode } = updates();
      const dot = div().size(6).rounded_full().bg(t.accent);
      return v_flex().id(`chrome-foot-${TINT.now ?? shared("space.page")?.color ?? "plain"}`).size_full().bg(paged(t)).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
        .when(collapsed, el => el.px(0).items_center())
        .child(row("settings", "settings", "Settings", false, () => run("app.settings"))
          .when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(collapsed ? dot.absolute().top(5).right(6) : dot)))
        .child(row("machine", "plus", "Add machine", true, () => run("mod.open", { name: "machine-add" })));
    }
    return h_flex().id(`chrome-top-${TINT.now ?? shared("space.page")?.color ?? "plain"}`).size_full().bg(paged(t)).pl(collapsed ? 6 : 14).pr(10).gap(4).items_center().text_size(13.5)
      .when(window()?.platform === "macos" && !window()?.fullscreen && !collapsed, el => el.pl(76))
      .when(!collapsed, el => el.child(h_flex().flex_1().gap(8).items_center().child(image("frame/welcome/herdr.png").size(20).rounded(5)).child(div().font_semibold().text_color(t.foreground).child("Herdr"))))
      .when(!collapsed, el => el.child(this.button("search", svg("mods/chrome-tint/search.svg").size(15), () => run("mod.open", { name: "picker" }))))
      // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
      .when(!(collapsed && window()?.platform === "macos"), el => el.child(this.button("sidebar-toggle", svg("mods/chrome-tint/sidebar.svg").size(15), toggleSidebar)));
  }
}
