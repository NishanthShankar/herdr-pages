# Herdr Pages

Arc-style spaces for Herdr's sidebar. Spaces are grouped into projects, and the sidebar shows one project per page: its spaces (under the machines they are on), its bots, and a tint of its color. Two fingers sideways move between pages; a row of page icons, by default at the foot of the sidebar between Add machine and Settings, shows where you are and which pages have a bot waiting on you. Underneath, the Spaces list also folds a repo's worktrees under its main checkout, revives bots lost to a crash, and lets projects be dragged into order.

![Herdr Pages](preview.png)

## Pages

- **A page** is a project, or "Other spaces" for spaces in none (last). Pages run in list order: projects as their spaces come, then empty ones, then Other spaces.
- **What it shows.** The Spaces list shows only the page's rows, without project rows or dividers; machine headers only for machines the page's spaces are on (an empty page: the machine it was made on). The 31px header shows the page's icon and name in its color (click: the project's Rename window). The Agents list shows only bots whose space is on the page, pinned ones too.
- **Swipe.** On any of the four sidebar blocks, a two-finger trackpad swipe whose first movement is sideways moves the list 1:1 with the fingers (`left`, natively sprung with response 55 ms while fingers are down, 230 ms otherwise; opacity falls with distance). Let go past 28% of the list's width, or faster than 0.5 px/ms, and the list slides out (110 ms), the next page's list (a new element id) appears 60% of a width to the other side and springs to 0. Past the first or last page the list moves a quarter as far, at most 40px, and springs back. Momentum after letting go is ignored. A sideways mouse wheel (no touch phases) turns a page after 90px. Fingers left: the next page. With the block's props `{ "agents": true }` (as in `layouts/pages.json`), the Spaces block hosts the agents list itself (`cx.new` of `./agents.js`, a copy of `mods/agents-active/main.js`, since mods can't import across folders; it moves its saved state over from `data/agents-active` once): each page is one sheet (name, spaces, a line, agents) and the sheets sit side by side on one strip, the only thing that moves, so spaces and agents can never drift apart. A second hosted copy draws the page coming in. The agents' height is set by dragging the line between spaces and agents (a 9px handle; each page keeps its own, in `agents.heights`; a new page starts at the height last set, else half the block). That line is one still element over the strip: it hides (60 ms) as soon as a page moves and eases back in (320 ms after a 140 ms pause) once it has settled, so it never shows in two places. Without the prop, the separate agents block follows by messages, as below. It is a carousel: while a page moves, the page beside it (its name, list, divider, "Agents" heading and bots) is drawn one width away and moves with it; on letting go both slide (330 ms) until the new page sits in place, then it becomes the page. The sidebar color holds for the first 30% of the travel, blends to the next page's by 60%, then is the next page's; after letting go it finishes the blend over 260 ms. The Spaces list sends the blended color to the other blocks (`pages-dock.tint:<hex>`, `chrome-tint.tint:<hex>`, and in the agents slide message). The agents list moves with it as one pane: whenever the list's offset changes the Spaces list sends `agents-active.slide:<px>:<soft>` (only when the layout has `agents-active`), and the agents list (its rows, section titles and its "Agents" heading) takes the same offset, opacity and springs, keyed by page so the next page's comes in from the side. The page's name in the Spaces header slides too; the header buttons and the page icons stay put.
- **Following you.** When the active space changes to one on another page (an agent click, a key, another mod), the page turns to it without a slide. Each page remembers its last space (`localStorage` `pages.last`); going to a page selects it, else its first top-level space. A space made from the header's `+`, a machine's `+` or an empty page's "New space" joins the page's project (the first new space within 15 s).
- **Shared value** `space.page`: `{ id, name, color, spaces }` (space ids on the page), and `space.pages`: `{ cur, list: [{ id, name, color, loose, file, emoji, spaces }] }`. Written from `cx.timer.after(1, ...)`, only when they change.
- **Commands** (to `nextCommand()`): `page-next`, `page-prev`, `go-<id>`, `drop-<id>` (a space being dragged moves to that page's project, else go there), `edit-<id>` (the spaces checklist), `name-<id>` (the Rename window), `swipe:<dx>:<dy>:<phase>` (another block's swipe event).
- **Settings.** The layout's `pages` option (choice): `off`, `above_agents`, `bottom`, `in_list`. Its `set` shows the `pages-dock-top` block (above agents) or the `pages-dock` block (foot) and hides `sidebar-footer` for `bottom`. Without the option, a header button toggles pages and the icons draw under the spaces.

## Switcher

- `spaces-fold.pick` (in `keys.json`: `"cmd-k": "spaces-fold.pick"`) opens a 380px dialog, "Go to a project": a 36px row per page with its 22px icon tile (its color at 35% over the chrome), its name (semibold when current), a dot when a bot waits on it, and a 20px key badge. Keys by position: `1234qwerasdfzxcv5678tyuighjkbn` (30); later pages have none. A key goes there at once; up and down move the highlight (starting on the current page), Enter goes, Esc closes.
- `spaces-fold.pick-space` (`"cmd-j"`) opens the same dialog for the shown page's spaces ("Spaces in <project>", its color as a dot): each space's avatar, name (semibold when active), its machine when another, a dot for a working, done or blocked bot, and the same keys. Right in the project list opens the highlighted project's spaces; left or Shift+Tab goes back. Tab in either turns on search: the header ("Press Tab to search" until then) becomes a focused field that filters by name (spaces: name or machine) as you type; keys stop jumping, arrows move the highlight, Enter opens it, Tab again or Esc leaves search (Tab toggles), and Esc then closes. The hint is a bordered "Tab to search" pill with a Tab keycap.

## Page icons (`pages-dock`)

- 46px block. At the bottom: a 28px `+` (Add machine: `mod.open machine-add`) on the left, a 28px gear (Settings: `app.settings`; a 6px accent dot when an update is ready) on the right, icons centered between. Tooltips name everything.
- An icon: 28px, 7px corners: the project's image (18px), emoji, or a folder glyph; Other spaces a files glyph. The current page: a fill of its color at 28% over the chrome and a 1px border in its color. Others: a 2px bar of their color under the icon, hover background.
- Waiting: a page (not the current one) with a space `blocked` or `done` pulses its icon's opacity 0.25 to 1 every 1000 ms and wears an 8px dot (red for blocked, blue for done) at its top right, pulsing too.
- Crowded: when 32px per icon doesn't fit, 22px icons; when 24px doesn't, colored 7px dots in 16px cells, 2px apart, the current page still an icon. The dots are one strip, sprung (`left`, 280 ms) so the current page sits near the middle; dots cut by an edge shrink to 4px.
- Click: `spaces-fold.drop-<id>`. Right-click: `spaces-fold.edit-<id>`. Swipe: passed on as `spaces-fold.swipe:...`.

## Project colors

- `color` on the project (`#rrggbb`), else one of 8 fixed colors chosen by a hash of its id.
- Tint: the sidebar blocks' background is the theme `chrome` mixed 14% toward the color, reduced 1% at a time until the theme `foreground` on it has a 7:1 contrast. The page title's text is the foreground mixed 45% toward the color under the same rule against that background.
- A tinted root's element id includes the color, so a color change is a new element and repaints at once.
- The Rename window (`openOverlay` kind `window`, `frame: "none"`, beside the sidebar, no dimming, a 12px clear margin with a small soft shadow and a 1px black border): Name, Icon, and Color: a 36px preview, 9 presets (the 8 colors and charcoal `#3a3d42`), a hue bar (0 to 359) and an intensity bar (saturation 15 to 100) at lightness 58, both `Slider`s over strips of colored stops, and a Hex field. Every change shows at once through the shared value `space.colorPreview` (`{ id, color }`, at most every 40 ms), which the color lookup prefers. Only the Save button saves; Cancel, Esc and closing clear the preview, and a preview left over at start is cleared.

## Agents (`agents-active`) and chrome (`chrome-tint`)

- `agents-active`: the shipped `agents` mod, sorted by Recent by default: Pinned, then "Waiting on you" (blocked or done, blue header), then Recent by when each last answered (now while working). Bots quiet 48 hours (not waiting) go to a folded "Past agents". Right-click: unpin a pinned bot, else take it out of Recent until its state changes (a hover `x` too; `+` or right-click in Past brings it back). It filters to `space.page`'s spaces and is tinted with its color.
- `chrome-tint`: the shipped `workspace-chrome` (top bar and sidebar footer) with its background tinted the same way.

## What you see

The same list as the shipped `spaces` mod (Herdr 0.1.18): a 31px header reading "Spaces" with a `+` on the right, then one 30px row per space (colored avatar, name, then the repo, branch and ahead/behind where unusual), with each worktree space as an indented 28px row under its main checkout's row, marked with a branch icon.

Added:

- **Copy button.** On hover, a 13px copy icon on each space and bot row copies the address `hc send` takes (`t7`, or `vps/t7` on another machine), then shows a check for 1.5 seconds. A space copies its focused bot's address, else the last active one's. No button on spaces without a bot.
- **Row chevron.** At the right end of a main checkout's row, when that repo has worktree spaces listed under it. 11px `chevron-down` when open. When folded, it is `chevron-right` with the number of hidden worktrees before it in 11px dim text (`3 ›`). 20px tall, 3px side padding, 4px corners, dim; on hover it gets the hover background and foreground text. Tooltip: "Hide worktrees", or "Show 3 worktrees" when folded.
- **Header chevron.** A 26px square button between "Spaces" and `+`, only when at least one repo has worktrees listed. 13px `chevron-down` while any repo is open, `chevron-right` when all are folded. Tooltip "Hide all worktrees" / "Show all worktrees". Hidden in the narrow rail (sidebar under 160px), like the "Spaces" label.

## How it behaves

- Clicking a row chevron folds or unfolds that repo's worktrees. It does not select the space and does not start a drag.
- Clicking the header chevron folds every repo if any is open, otherwise unfolds every repo.
- A folded repo still shows the worktree you are in, so the selected space never disappears from the list. It hides again once you switch away.
- What is folded is remembered per repo (by its git common dir, with the machine) in the mod's `localStorage` key `worktrees.folded`, so it survives restarts. Repos that no longer have worktrees listed are dropped from it on the next fold click.
- Everything else (click to switch, right-click menu, drag to reorder, machine groups, git refresh, the narrow rail) is unchanged from the shipped mod.

## Projects

- **Header button.** A 26px folder-plus button in the Spaces header, before `+`. It opens a dialog for the project's name and icon, then a checklist of the top level spaces.
- **Dividers.** A 1px line (foreground at 22%, 8px in from each side, 7px above and below) before each project and between a project's last row and the loose spaces after it. None at the top of the list.
- **Project row.** 32px, the list's heading: an 18px icon where a space's avatar is (a neutral tile with a folder or the emoji when there is no image), the name in 13px semibold, the chevron at the right. Folded, it also shows its spaces' most urgent state (a spinner, a done dot, a red `!`) and its space count; empty, it says "empty". Its spaces are indented 12px more, their worktrees under them as before.
- Click folds the project. Right-click opens the checklist, with Rename and Delete project (its spaces stay). Dropping a space on the row adds it. Dropping a top level space on a row outside the project takes it out, on a row of another project moves it there.
- A space is in one project at most. Worktrees follow their main checkout's space.
- A project's spaces are kept together in Herdr's real space order (`space.move`), where its first space is.
- Dragging a project's row moves the whole project, with its spaces and worktrees, past other projects or loose spaces. An accent line shows where it lands. A press without a drag still folds it. Projects with no spaces stay at the top and reorder among themselves.
- Projects live in the shared value `space.projects` as `[{ id, name, icon, spaces, shut }]`. Shared, not `localStorage`, because the dialogs are separate copies of the mod.
- **Icon.** With no `icon`, the mod looks in its spaces' folders for `favicon*`, `icon*`, `apple-touch-icon*` or `logo*` (svg or png), favicons first, and copies the best one to `data/spaces-fold/icons/`. `icon` can be an emoji or an image file's path. No `.ico`, no fetching from a site.

## Revive

- A lost terminal (core crash, reboot) gets a new shell at the same address, and its command is not run again. Herdr has no flag for "this shell had a bot", so the mod keeps one: `localStorage` key `bots`, address to `{ pid, fg, argv, key, cwd, sid }`, written while a terminal runs an agent.
- A terminal is a lost bot when it has a record, now runs a shell, and its `pid` is not the recorded one. The same `pid` means someone quit the bot, and the record goes.
- First run only: shells whose `status_ms` all fall within 3 seconds of the latest one (two or more) are taken as bots lost together, so a crash from before the mod was installed can be revived.
- `sid` is the Claude Code session id, read from `~/.claude/sessions/<foreground pid>.json` every 30 seconds.
- **Button.** A red 11px revive icon and a count on a top level space's row (its own bots and its worktrees') and on a project's row. A click runs `hc send <address> <command>` for each. A right-click dismisses them: their records are dropped and the shells stay as they are.
- **Command.** Claude Code: its flags, then `--resume <sid>`. Without a `sid`: `-c`, or a bare `--resume` (the picker) when another bot shares the folder. Other agents: the recorded command again.

## Busy bots show through folds

- A space is busy when one of its agents is `working` or `blocked`, or its `status_ms` is under 10 minutes old (`RECENT`). Checked every 2 seconds.
- A busy space's row shows in a folded project, and a busy worktree's row under a folded repo, like the space you are in.

## Built from

- `layouts/pages.json`: the main layout's sidebar column with blocks `brand` (`chrome-tint`), `sidebar-lists` (`spaces` = `spaces-fold`, `pages-dock-top` = `pages-dock` hidden, `agents` = `agents-active`), `pages-dock` (`pages-dock`, hidden) and `sidebar-footer` (`chrome-tint` with `footer: true`), plus the `pages` option.
- A clone of the shipped `spaces` mod (`herdr-app do mod.clone '{"name":"spaces","as":"spaces-fold"}'`), `mods/spaces-fold/main.js` and `mod.json`.
- In `ordered()`: each main checkout row gets `kids` (the count of its worktree rows). The full list is still used for `space.move` ordering; only the returned list drops worktree rows of folded repos (`r.tree && this.shut.has(r.g.repo) && !r.w.active`). `this.repos` keeps the repos that have worktrees listed.
- `fold(repos, shut, cx)`: adds or removes repos from `this.shut`, prunes stale ones, writes `localStorage`, `cx.notify()`.
- Row chevron: `on_mouse_down("left")` and `on_mouse_up("left")` both call `cx.stop_propagation()`, because the row selects and drags on mouse down/up, not on click.
- Icons: the shipped `mods/workspace-chrome/chevron-down.svg`, `chevron-right.svg`, `folder-plus.svg` and `check.svg`, and the mod's own `revive.svg` (Lucide `rotate-ccw`).
- Like the shipped mod, it runs `git` (via `exec`) in each space's folder and `hc machine ls`. Beyond that: `hc send` on Revive, a read of `~/.claude/sessions/`, and `sh`, `cp` and `sips` to find and copy a project's icon. No network.

## Watch out

- Shipped layouts are read-only, so the mod only shows in a layout you own. Clone `main` (`herdr-app do layout.clone '{"name":"main","as":"my-main"}'`) or use your own layout, and set the `spaces` block's `content.mod` to `"spaces-fold"`.
- This is a copy of the shipped mod at 0.1.18 and does not get Herdr's later fixes to `spaces`. To update, clone the new shipped `spaces` and reapply the changes above.
- A click handler on the chevron alone is not enough: without stopping propagation on mouse down and up, the row underneath also selects the space.

## Done when

- A repo with worktree spaces shows a chevron on its row; a repo without them does not.
- Clicking it hides that repo's worktree rows and shows their count; clicking again brings them back. The selected space does not change.
- The header chevron folds and unfolds all repos at once.
- While in a worktree of a folded repo, that worktree's row stays visible.
- Folds are still there after restarting Herdr.
- A project can be made, filled, folded, renamed and deleted, and shows an icon.
- After a reboot, rows with lost bots show a count, and a click brings the bots back.
- A folded project still shows a space whose bot is working.
- With two or more projects, a sideways swipe moves the list with the fingers and turns the page on letting go; a short one springs back.
- Each page shows only its spaces, its machines and its bots; the sidebar takes its color; the icon row marks the page.
- A bot needing you on another page makes that page's icon blink.
- Dragging the color bars recolors the sidebar live; Cancel restores it; Save keeps it.
- `herdr-app check` passes for all four mods and `herdr-app status` shows no errors.
