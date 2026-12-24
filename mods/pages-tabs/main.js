// Herdr's own tab bar (tabs.js, an unchanged copy of mods/tabs/main.js), with a button to bring the sidebar back while it's hidden.
// It sits by the window buttons and is gone while the sidebar shows, so the tabs lose no room.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, settings, theme, window } from "herdr";
import Tabs from "./tabs.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class PagesTabs extends Tabs {
  render(...args) {
    const bar = super.render(...args), root = layout(), w = window();
    if (!find(root, "sidebar")?.hidden) return bar;
    const t = theme();
    // Right of the macOS window buttons, as the tabs themselves would be.
    const lights = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom) : 10;
    return h_flex().size_full().min_w(0).bg(t.chrome)
      .child(h_flex().h_full().flex_none().pl(lights).items_center().border_b(1).border_color(t.border)
        .child(div().id("sidebar-show").size(26).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Show sidebar")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => run("layout.show", { id: "sidebar" }))
          .child(svg("mods/chrome-tint/sidebar.svg").size(15))))
      .child(div().flex_1().min_w(0).h_full().child(bar.pl(6)));
  }
}
