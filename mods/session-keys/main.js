// Session shortcuts: give any running agent its own key. Opens as a dialog (cmd-shift-k).
// Click Set, press the keys; Clear takes it off. A shortcut is removed by itself once its
// session ends (see keys.js).

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { agents, theme, props, closeOverlay, keys, notify } from "herdr";
import { readKeys, editKeys, sessionKeys, isSessionKey, pruneKeys } from "./keys.js";

const MODS = ["cmd", "ctrl", "alt", "shift", "fn", "platform", "super", "win"];
// Keys a shortcut needs at least one of, so typing in a terminal isn't taken.
const needsMod = (ks) => /(^|-)(cmd|ctrl|alt)-/.test(ks) || /^(shift-)?f([1-9]|1[0-9])$/.test(ks);
const pretty = (ks) => ks.split("-").map((p) => ({ cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", left: "←", right: "→", up: "↑", down: "↓", enter: "↩", space: "Space", escape: "Esc", tab: "Tab", backspace: "⌫" }[p] ?? (p.length === 1 ? p.toUpperCase() : p))).join("");

export default class SessionKeys extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.filter = "";
    this.input = InputState.new({ placeholder: "Find a session…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.input.focus();
    cx.timer.after(300, () => { if (!this.recording) this.input.focus(); });
    this.json = {};
    this.recording = null; // address waiting for its keys
    this.note = "";
    this.load(cx);
    cx.spawn(async (cx) => { try { await pruneKeys(); } catch {} this.load(cx); });
  }

  load(cx) {
    cx.spawn(async (cx) => { try { this.json = (await readKeys()).json; } catch (e) { this.note = `Couldn't read keys.json: ${e}`; } cx.notify(); });
  }

  close() { closeOverlay(props().overlay); }

  // What else already uses this key, in words, or null.
  takenBy(ks, addr) {
    for (const [section, map] of Object.entries(this.json)) {
      const a = map?.[ks];
      if (a == null) continue;
      if (isSessionKey(a)) { if (a.args.terminal === addr) return null; const o = agents().find((x) => x.address === a.args.terminal); return { session: a.args.terminal, words: `${pretty(ks)} goes to ${o ? this.name(o) : "another session"}` }; }
      return { words: `${pretty(ks)} is already ${typeof a === "string" ? a : a.command}${section === "global" ? "" : ` (${section})`}` };
    }
    const k = keys().find((b) => b.keys === ks);
    return k ? { words: `${pretty(ks)} is already ${k.action}` } : null;
  }

  // Bots go by their space's name (as in the sidebar); the task title goes under it.
  name(a) { return a.space_name || a.pane_name || a.title || a.program?.name || a.address; }
  sub(a) { const t = a.pane_name || a.title; return t && t !== this.name(a) && !/^\d+$/.test(t) ? t : ""; }

  set(addr, ks, cx) {
    const taken = this.takenBy(ks, addr);
    if (taken && !taken.session) { this.note = `${taken.words}. Pick another.`; cx.notify(); return; }
    this.recording = null;
    this.note = taken ? `${taken.words.replace(" goes to ", " moved from ")}.` : "";
    cx.spawn(async (cx) => {
      try {
        await editKeys((j) => {
          for (const [k, a] of Object.entries(j.global)) if (isSessionKey(a) && (a.args.terminal === addr || k === ks)) delete j.global[k];
          j.global[ks] = { command: "agent.focus", args: { terminal: addr } };
        });
      } catch (e) { notify({ title: "Couldn't save the shortcut", body: String(e), level: "error" }); }
      this.load(cx);
    });
    cx.notify();
  }

  clear(addr, cx) {
    cx.spawn(async (cx) => {
      try { await editKeys((j) => { for (const [k, a] of Object.entries(j.global)) if (isSessionKey(a) && a.args.terminal === addr) delete j.global[k]; }); } catch {}
      this.load(cx);
    });
  }

  render(cx) {
    const t = theme();
    const bound = sessionKeys(this.json);
    const f = this.filter.toLowerCase();
    // Ones with a shortcut first, then pinned, then most recently active.
    const list = agents().filter((a) => !f || `${this.name(a)} ${this.sub(a)}`.toLowerCase().includes(f))
      .sort((a, b) => (!!bound[b.address] - !!bound[a.address]) || (b.pinned - a.pinned) || ((b.since ?? 0) - (a.since ?? 0)));
    const btn = (id, label, on, strong) => div().id(id).px(10).py(4).rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(t.border).text_color(strong ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => on(cx)).child(label);

    const row = (a) => {
      const ks = bound[a.address], rec = this.recording === a.address;
      return h_flex().id(`sk-${a.address}`).h(44).flex_none().px(12).gap(10).items_center().rounded(8)
        .when(rec, (el) => el.bg(t.hover))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_color(t.foreground).child(String(this.name(a))))
          .child(div().truncate().text_size(11.5).text_color(t.dim).child(String(this.sub(a)))))
        .child(rec
          ? div().px(10).py(4).rounded(6).border_1().border_color(t.accent).text_size(12).text_color(t.accent).child("Press the keys…")
          : ks ? div().px(8).py(3).rounded(6).bg(t.background).border_1().border_color(t.border).text_size(13).text_color(t.foreground).child(pretty(ks)) : div())
        .child(rec
          ? btn(`sk-cancel-${a.address}`, "Cancel", (cx) => { this.recording = null; this.note = ""; cx.notify(); })
          : btn(`sk-set-${a.address}`, ks ? "Change" : "Set", (cx) => { this.recording = a.address; this.note = ""; this.handle.focus(); cx.notify(); }, !ks))
        .when(!!ks && !rec, (el) => el.child(btn(`sk-clear-${a.address}`, "Clear", (cx) => this.clear(a.address, cx))));
    };

    return v_flex().id("session-keys").track_focus(this.handle).w_full().p(18).gap(10).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        const ks = e.keystroke;
        if (!this.recording) { if (ks === "escape") { this.close(); cx.stop_propagation(); } return; }
        cx.stop_propagation();
        if (ks === "escape") { this.recording = null; this.note = ""; cx.notify(); return; }
        const last = ks.split("-").pop();
        if (MODS.includes(last)) return;
        if (!needsMod(ks)) { this.note = "Use ⌘, ⌃ or ⌥ with it (or an F key), so typing isn't taken."; cx.notify(); return; }
        this.set(this.recording, ks, cx);
      })
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Session shortcuts"))
        .child(div().id("sk-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.close()).child("Esc")))
      .child(div().text_size(12).text_color(t.muted).child("A key that jumps straight to a session. It goes away when the session ends."))
      .when(!!this.note, (el) => el.child(div().text_size(12).text_color(t.blocked ?? t.accent).child(this.note)))
      .child(h_flex().h(34).flex_none().px(10).items_center().rounded(8).border_1().border_color(t.border).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)))
      .child(v_flex().id("sk-list").max_h(420).overflow_y_scroll().gap(2)
        .when(!list.length, (el) => el.child(div().p(12).text_color(t.dim).child("No sessions running.")))
        .children(list.map(row)));
  }
}
