# Herdr Pages

Arc-style spaces for [Herdr](https://herdr.dev)'s sidebar. Group your spaces into projects, then give each project its own page: swipe sideways with two fingers to move between them, and the spaces, the bots and the sidebar's color all change with you.

The story behind it, what went wrong and why it works this way: [neoshankar.com/open-source/herdr-pages](https://neoshankar.com/open-source/herdr-pages/)

![Swiping between projects: each page holds its spaces and bots, and the next one slides in beside it](docs/swipe.gif)

![Herdr Pages](preview.png)

## What it does

- **One project per page.** Each page lists only that project's spaces, under only the machines they are on. A project can hold spaces from several machines.
- **Swipe between projects.** Two fingers sideways anywhere in the sidebar. The list follows your fingers and slides to the next page when you let go, or springs back.
- **Page icons.** A row of project icons, by default at the foot of the sidebar between Add machine and Settings, as in Dia. Click one to go there, right-click to edit it, drag a space onto one to move it there. With many projects the icons shrink, then become colored dots that slide to keep your project in view.
- **Bots waiting on you blink.** A page with a bot that needs you or has finished blinks in the icon row, red or blue, so nothing waits unseen on another page.
- **The agents list follows the page.** Only that project's bots, pinned ones included: who is waiting on you first, then the rest by when they last answered. Bots quiet for 48 hours go under Past agents. Right-click one to take it out of Recent until it does something. Rows show their space's name; click the Agents heading or press Cmd+Option+B to see each bot's own name instead, its named tab or its title, and again to go back.
- **A color per project.** Picked for it, or chosen in its Rename window with presets, a hue bar, an intensity bar or a hex value. The sidebar shows it live as you pick, and only Save keeps it. Text always stays readable: the tint backs off when contrast would drop below 7:1.
- **Move a space to another page.** Right-click it, **Move to page…**, then type a few letters of the page's name and press Enter. Or start a new page from there.
- **Start on any machine.** The New page window asks what to start with: spaces you have, or a new space on this computer or any machine you added, also one with no spaces yet. Arrows choose, ⌘↵ (Ctrl+Enter) creates. A page's own window has the same machines under "New space on" (↑ from the first row).
- **Search and group a page's spaces.** The window where you tick a page's spaces finds them by name, bot, page or machine, and groups them by page, machine or both. Arrows, Enter and Tab do it all.
- **Jump to a project with one key.** `Cmd+K` opens a switcher listing every project, each with a key laid out on the left of the keyboard: `1 2 3 4`, `Q W E R`, `A S D F`, `Z X C V`, then `5 6 7 8`, `T Y U I`, `G H J K`, `B N`. Press it and you're there. Arrows and Enter work too. `Cmd+J` does the same for the spaces of the project you are on, and the right arrow in the project list opens that project's spaces, so any space is two keys away. Press Tab in either to search (Tab again to stop): type to filter, Enter to open.
- **It keeps up with you.** Going to a space from anywhere turns to its page, each page remembers the space you last used, new spaces join the page you are on, and projects with the same name merge.

It also keeps what Spaces Fold had: fold a repo's worktrees under its main checkout, drag projects to reorder them, revive bots lost to a crash or a dead battery, and keep busy bots visible through folds.

![Cmd+K: jump to a project with one key](docs/pick.gif)

## On your phone

[Herdr Pages web](https://github.com/NishanthShankar/herdr-pages-web) puts the same projects on your phone: a small server on your Mac and a web app on your Home Screen, reached over Tailscale. Swipe between pages with a finger, watch a bot's terminal live, reply to it, and get a notification when it needs you.

## Install

Open Herdr first. Then ask your agent to add `github.com/NishanthShankar/herdr-pages` to Herdr, or by hand:

```sh
git clone https://github.com/NishanthShankar/herdr-pages
cd herdr-pages
for n in mods/* layouts/pages.json; do [ -e ~/.config/herdr-app/$n ] && echo "taken: $n"; done
```

If that prints anything, you already have a mod or layout by that name: rename the new one before copying (its folder or file, the `mod` names in `layouts/pages.json`, and the mod's own `mods/<name>/` paths). Then:

```sh
mkdir -p ~/.config/herdr-app/mods ~/.config/herdr-app/layouts
cp -R mods/* ~/.config/herdr-app/mods/
cp layouts/pages.json ~/.config/herdr-app/layouts/
herdr-app do layout.switch '{"name":"pages"}'
```

Add the shortcuts from `keys.json` to your own `~/.config/herdr-app/keys.json` (its `global` section), or bind `spaces-fold.pick`, `spaces-fold.pick-space` and `spaces-fold.names` to keys you prefer. To see whether a key is already taken, `grep -n -E '"(cmd-k|cmd-j|cmd-alt-b)"' ~/.config/herdr-app/keys.json` prints the lines that use them. `spaces-fold.move` moves the space you are in to another page.

Create a page with the folder button in the Spaces header, tick its spaces, and swipe.

**Settings > Look > Pages** chooses where the icons go: at the bottom with Settings (default), above the agents, under the spaces, or off. **Sidebar button** there chooses whether it folds the sidebar to a rail (default) or hides it; while hidden, a button by the window buttons brings it back.

## Uninstall

Switch back to another layout first, then delete the files the install copied, and what the mods saved:

```sh
herdr-app do layout.switch '{"name":"main"}'
rm -rf ~/.config/herdr-app/mods/spaces-fold ~/.config/herdr-app/mods/agents-active ~/.config/herdr-app/mods/chrome-tint
rm -rf ~/.config/herdr-app/mods/pages-dock ~/.config/herdr-app/mods/pages-tabs ~/.config/herdr-app/layouts/pages.json
rm -rf ~/.config/herdr-app/data/spaces-fold ~/.config/herdr-app/data/agents-active ~/.config/herdr-app/data/chrome-tint
rm -rf ~/.config/herdr-app/data/pages-dock ~/.config/herdr-app/data/pages-tabs
```

Use your own names if you renamed any of them when you installed. Then take the shortcuts out of `keys.json`, by hand or with:

```sh
jq '.global |= with_entries(select(.value | tostring | startswith("spaces-fold.") | not))' ~/.config/herdr-app/keys.json > ~/.config/herdr-app/keys.json.new && mv ~/.config/herdr-app/keys.json.new ~/.config/herdr-app/keys.json
```

Your spaces, tabs and bots are not touched: pages only group them. What stays behind is a few entries in Herdr's `shared.json`, such as which page each space was on and the page colors. Herdr keeps that file itself; nothing reads those entries, and they come back into use only if you install Herdr Pages again.

## What's in it

| Mod | What it is |
| --- | --- |
| `spaces-fold` | The Spaces list: projects, pages, swipes, colors, worktree folding, revive. |
| `pages-dock` | The row of page icons, with Add machine and Settings beside it at the bottom. |
| `agents-active` | The Agents list. In the `pages` layout the Spaces block hosts it inside each page (from `spaces-fold/agents.js`, a copy), so a project's spaces and bots move as one page; this mod still draws its pin and sort menus, and works as a block of its own in other layouts. |
| `chrome-tint` | Herdr's top bar and sidebar footer, taking the page's color. |
| `pages-tabs` | Herdr's tab bar, with a button that brings a hidden sidebar back. |

`layouts/pages.json` is Herdr's main layout with these in place and the Pages option. To use them in a layout of your own, put `spaces-fold`, `agents-active`, `chrome-tint` and `pages-tabs` where `spaces`, `agents`, `workspace-chrome` and `tabs` are, and copy the `pages-dock` blocks and the `options` block from `pages.json`. `spaces-fold` works alone too: its icons then sit under the spaces.

For other mods: the shared value `space.page` is the page shown (`{ id, name, color, spaces }`), `run("spaces-fold.swipe:<dx>:<dy>:<phase>")` passes a swipe to the list, and `spaces-fold.page-next` / `spaces-fold.page-prev` can be bound to keys.

## Notes

- These are copies of Herdr's shipped `spaces`, `agents` and `workspace-chrome` mods with changes, so they won't get Herdr's later changes to those. See `RECIPE.md` for what they do.
- They run `git` in your spaces' folders and `hc machine ls`, `hc send` when you click Revive, read `~/.claude/sessions/<pid>.json` to know which Claude Code conversation a bot is in, and copy a project's icon into `~/.config/herdr-app/data/spaces-fold/icons`. Nothing goes over the network.

## License

Apache 2.0, the same as Herdr, whose mods these are based on. See `LICENSE` and `NOTICE`.
