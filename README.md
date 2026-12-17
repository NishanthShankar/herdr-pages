# Spaces Fold for Herdr

Fold a repo's worktrees away in [Herdr](https://herdr.dev)'s Spaces sidebar. Click the chevron on a repo's row to fold its worktrees into a count, or the chevron in the Spaces header to fold them all. The worktree you are in always stays visible, and folds are remembered across restarts.

![Spaces Fold](preview.png)

It also adds:

- **Projects.** Named groups of spaces, even from different repos. Create one with the folder button in the Spaces header, then tick its spaces or drag them onto it. Each connected machine's row has its own folder button, for a project that starts there. Drag a project by its name to reorder it. A project folds like a repo does, and shows the favicon found in its spaces' repos (or an emoji or image you set).
- **Pages.** One project per page, like Arc's spaces. Swipe sideways with two fingers to move between projects: the list follows your fingers and slides to the next page when you let go. Each page lists only its project's spaces, and only the machines they are on. A row of page icons switches pages with a click, edits a project with a right-click, and takes a space dragged onto it. A page with a bot waiting on you blinks. Spaces in no project share the last page. Going to a space from anywhere else turns to its page, and new spaces join the page you are on. Projects with the same name merge into one. Each project has a color, picked for it or chosen in its Rename window: presets, a hue bar, an intensity bar or a hex value. The sidebar shows the color as you pick it, and only Save keeps it. On a project's page the sidebar takes on a little of its color, never so much that text gets hard to read. When there are more projects than the row has room for, the icons shrink, then turn into colored dots that slide to keep the current project in view.
- **Revive.** When bots are lost to a crash, a reboot or a dead battery, their repo and project rows show a red count. One click resumes each bot in its own terminal, a right-click dismisses the count.
- **Busy bots stay visible.** A space or worktree whose bot is working, waiting on you, or changed state in the last 10 minutes shows through a folded repo or project.

## Install

Ask your agent to add `github.com/NishanthShankar/herdr-spaces-fold` to Herdr, or by hand:

```sh
git clone https://github.com/NishanthShankar/herdr-spaces-fold
cp -R herdr-spaces-fold/mods/spaces-fold ~/.config/herdr-app/mods/
```

Then use it in a layout you own. Herdr's shipped layouts are read-only, so clone `main` first:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-main"}'
```

In `~/.config/herdr-app/layouts/my-main.json`, change the `spaces` block's `"mod": "spaces"` to `"mod": "spaces-fold"`.

## Pages setup

Pages work on their own: the icons then sit under the spaces, and the header's stack button turns pages on and off. For the Arc look, add the `pages-dock` mod too (`cp -R herdr-spaces-fold/mods/pages-dock ~/.config/herdr-app/mods/`) and give your layout a block for it, with a choice in Settings > Look:

```json
{ "id": "pages-dock-top", "type": "block", "content": { "mod": "pages-dock" }, "size": { "px": 46 }, "hidden": true }
```

```json
"options": {
  "pages": {
    "kind": "choice", "label": "Pages", "default": "above_agents",
    "choices": [
      { "value": "off", "label": "Off" },
      { "value": "above_agents", "label": "Icons above agents" },
      { "value": "bottom", "label": "Icons at the bottom, with Settings" },
      { "value": "in_list", "label": "Icons under the spaces" }
    ],
    "set": {
      "above_agents": { "pages-dock-top": { "hidden": false } },
      "bottom": { "pages-dock": { "hidden": false }, "sidebar-footer": { "hidden": true } }
    }
  }
}
```

With "bottom", a second `pages-dock` block (id `pages-dock`) at the foot of the sidebar replaces the footer, as in Dia: Add machine on its left, Settings on its right. Put the block where you want the icons (above the agents block, or at the foot of the sidebar). An agents list can show only the page's bots by reading the shared value `space.page` (`{ id, name, spaces }`), and can pass its own swipes to the list with `run("spaces-fold.swipe:<dx>:<dy>:<phase>")`. `spaces-fold.page-next` and `spaces-fold.page-prev` can be bound to keys.

## Notes

- It is a copy of Herdr's shipped `spaces` mod (0.1.18) with folding added, so it won't get Herdr's later changes to that mod. See `RECIPE.md` for exactly what changed.
- Like the shipped mod, it runs `git` in your spaces' folders and `hc machine ls`. It also runs `hc send` when you click Revive, reads `~/.claude/sessions/<pid>.json` to know which Claude Code conversation a bot is in, and copies a project's icon into `~/.config/herdr-app/data/spaces-fold/icons`. Nothing goes over the network.
- Revive resumes Claude Code bots with `claude --resume <id>` (or `claude -c` when the id is not known yet). Other agents get the command they were started with.

## License

Apache 2.0, the same as Herdr, whose `spaces` mod this is based on. See `LICENSE` and `NOTICE`.
