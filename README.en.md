<p align="center">
  <img src="docs/icon-app.png" alt="dsh-session-forest icon" width="72">
</p>

<p align="center">
  <img src="docs/banner.jpg" alt="dsh-session-forest — Session forest for dsh" width="860">
</p>

<h1 align="center">dsh-session-forest</h1>

<p align="center">
  Every branch of a conversation, drawn as a tree down the right edge of
  <a href="https://github.com/deepseek-ai">DeepSeek Harness</a>.<br>
  Click a dot to jump to that turn. Click <b>＋</b> to continue from it.
</p>

<p align="center">
  <b>English</b> · <a href="README.md">中文</a>
</p>

---

## Install

**Desktop app** (DeepSeek Harness 0.2 onward; tested through 0.3.0-rc.2): open **Settings → Plugins → Install** and enter
`github:i1j/dsh-session-forest` (or `dsh-session-forest` once the npm package is published).
Its settings live under **Settings → Session forest**.

**Web / CLI** (dsh 0.1.5):

```sh
# GitHub
dsh plugin --profile web add github:i1j/dsh-session-forest

# Gitee mirror
dsh plugin --profile web add https://gitee.com/dsh-session-forest contributors/dsh-session-forest.git
```

For local development use `link:<absolute path to the repository>`.

Refresh your browser after installing. Upgrades that change the host half need a dsh restart;
the browser half only needs a page refresh. **0.1.15** adapts to desktop 0.3.0-rc.2: the current
session follows `uiWorkspace.selection` (falling back to the workspace membership table while the
list projection lags), and the native turn rail is hidden from the host's real stylesheet. It also
fixes the four-character auto-label slowdown and the rail jumping when the back-to-bottom button
appears. Fully restart the desktop app after upgrading to this release. No other plugins are required. If CA-slim
(`ca-op-slim`) is installed, compression/summary shapes and topic creases appear on their own.
Per-turn summaries also need `CA_TURN_DB` or `DSH_CA_TURN_DB` pointing at the `ca_topics.db`
file; without it, only those summaries are skipped.

To remove it: `dsh plugin --profile web remove dsh-session-forest`. It also shows up under
**Installed** in the plugin market, where the toggle turns it on and off in about a second.

## The tree draws itself

<img src="docs/rail.png" alt="The conversation tree" width="300" align="right">

Refresh the page and it's already there, next to your chat.

Every dot is one turn. **Click one to jump to it** — the turn you're looking at
is filled in solid as you scroll.

Branches sit side by side, so you can see at a glance where a conversation split
and which path you're on. Named nodes carry their label right on the tree.

<br clear="right">

## The sidebar folds too

In the session list on the left, a tree takes up one row: branches tuck under
the root, and a chevron at the front of the row unfolds them. While folded, the
row shows how many conversations the tree holds; a blue dot on the chevron means
a branch inside is still running, a green one means it finished while you
weren't looking. Prefer the flat list? Turn off **Fold sidebar by conversation** in settings.
The favorite tip starts gray and uses the default favorite icon (CSS / Unicode /
image). Click it once to favorite with that icon and the favorite color. Click
the now-colored icon to get a compact icon-only picker: cancel, five CSS
shapes for the node type, up to five recent Unicode icons, and the default image
when one exists. Picking one reclassifies the node.

**Fold sidebar by conversation**
in settings.

## Every node has a card

<img src="docs/card.png" alt="Node detail card" width="470" align="right">

Hover a dot for a preview. **Double-click the card to expand it** — rename the
node, pick a shape, pick a color, or upload an image.

The red ✕ at the far right of the expanded card **deletes** a branch: the node's
session plus every branch hanging under it on the tree is archived into the host's
archive list — a second click confirms, and anything archived can be restored.
Only the first turn of a branch can be deleted: a log can't lose its middle, so to
drop a few turns use rewind on the message row.

An expanded card closes as soon as you click anywhere in the chat.

There is an invisible divider on the left edge of the tree: drag it to give the tree more or
less room (the chat column re-centres in what is left). The same value is the "tree band
width" setting; 0 turns it off.

On touch devices, a tap does what hovering does.

<br clear="right">

| | |
|---|---|
| **＋** | Continue from this turn as a new branch. On the empty root node, starts a fresh conversation in the same tree |
| **☆** | Favorite. The dot becomes a gold star, and you can give it its own icon and color |
| **⇥ / ⇤** | Split a branch off into its own tree, or put it back |
| **⊕ / ⊖** | Merge another conversation from this folder into the tree, or pull it back out |
| **Root node** | Click to expand side branches at every level (each branch still folds its middle turns into n) and regenerate session names for branches whose conversation nodes changed; click again to fold them and keep only the path to this tree's latest question |

A greyed-out button means you can't do it right now — hover it and it will say why.

## The colors mean something

| | |
|---|---|
| Blue outline | This node is part of your current conversation |
| Solid blue | The turn you're looking at |
| Pale green solid square | The node of the latest question; moves there on send, before the answer arrives |
| Thin blue frame | A node visited in this navigation; survives branch switches and resets only on a new turn |
| Thick blue frame | The last node opened |
| Orange triangle | This turn was compacted |
| Green | Another branch finished while you weren't looking. Open it and the node goes back to normal |
| Faded branch | Turns you rewound — no longer pretending to be part of the conversation |

## Shapes and status

The rail shows **shapes, colors and line styles only, no labels**. Shape and status are two dimensions:

| | |
|---|---|
| Large square | A normal turn, not folded in model context |
| Diamond | Folded by a CA-slim L2 turn summary. It stays on the current path and does not turn grey |
| Square with two folded corners | A CA-slim L1 operation fold |
| Triangle | A native /compact turn |
| Color + line style | One row each for normal / current / compact / unread / empty / favorite; solid for read, dashed for unread by default |
| Crease | A topic-switch boundary. No edge is drawn between the two nodes across it; the crease spans only its own branch columns, not parallel branches. Not a node: no click, fork, or favorite. **Show topic boundary** hides it globally |

The hover card explains L2 / L1 / native compaction; the rail itself stays text-free.
For any turn where CA generated a per-turn `turn_hdl`, the hover card and fold list use it and fall back to the original prompt. The card title gets its own line (up to two lines), so status chips and buttons no longer squeeze it to a dozen characters. The local detail card's question line always shows the original prompt; the summary never replaces it.
`turn_hdl` is optional data: without CA-slim, or when its database cannot be read, everything
else works exactly the same — you just don't get per-turn summaries.

## Where turn summaries come from

By default each turn's short summary is the **first sentence of the user's prompt** (whitespace collapsed, cut at 64 characters). It needs neither CA nor any other plugin. **Summary source** in settings can be:

| Value | Meaning |
|---|---|
| `prompt` | First sentence of the user prompt; default |
| `hdl` | CA-slim's `turn_hdl`; requires `CA_TURN_DB` / `DSH_CA_TURN_DB` pointing at `ca_topics.db` |
| any other id | A provider registered by a local text-summary or memory plugin |

CA-slim L2 / L1 summaries are no longer used by default; they are just optional `hdl` or third-party providers. The L2 / L1 **shapes** on the rail still follow the `fold` markers in the log; this section is about summary text. A provider may supply **text only**; it cannot change the tree's structure, shapes or colours. The host service is `sessionForestSummaries`:

```js
ctx.inject(['sessionForestSummaries'], (ctx) => {
  ctx.sessionForestSummaries.register({
    id: 'my-memory',
    label: 'My local memory',
    summaryOf: ({ entry }) => mySummaryFor(entry.turn), // string or Promise<string>
  })
})
```

## Where branch names come from

There are two name layers, stored and used separately:

- **Forest-view branch summary**: every branch in the tree gets its own summary, and branches on the current spine are no more important than branches folded under `N`. It lives under `branches` in `branch-summaries.json`; the `N` list, open-branch tips and forest cards read this one.
- **Native `session/title`**: the name the host sidebar and window title use. It is a subtree roll-up: the branch's own summary plus the subtree titles of its child branches, composed bottom-up. A leaf has no children, so its native title is its own summary. When a child branch is renamed, its parent's native title is recomputed.

Clicking the tree-root node regenerates the forest summary only for **branches whose conversation nodes changed**. A new node updates only the summary of the branch it belongs to; parent forest summaries are never rewritten just because a child changed. Native titles are a separate layer: they are rewritten only when their input (the branch's own summary plus child subtree titles) changes, so only the affected subtrees are updated.

By default this reuses the **session-naming model** (the provider/model the host uses to title this session). **Branch summary model** in settings can override it with a local `provider/model`; leave it empty to keep following the naming model. The field lists the models the host can discover, and still accepts manual input when no catalog is available.

The settings card also has a **Recent workspaces** action: it reloads the outlines of the 15 most recently visited workspaces and fills in their branch summaries using the current model. The range shares the same 15-workspace limit as the browser-side outlines LRU, most recent first; when fewer than 15 are recorded, it first loads the full outline set and fills the rest by recent session activity. Before summarizing each workspace it sends a tiny warm-up request, so a local llama.cpp model that stopped after `sleep-idle-seconds` is woken instead of stalling the whole batch on a cold start. After 3 consecutive model failures it aborts the batch, keeps the summaries already written, and avoids waiting out a timeout for every remaining branch. While running, the label shows the real "processing N / M" progress, and processed workspaces are added to the recent list so it no longer stays at a stale "recorded 3 / 15".

A forest summary only sees the branch's own turns after its fork point, never the parent history. A native title only sees the already-generated branch summaries, not the full transcripts. A failed summary only costs that one rename; the tree and the conversation are unaffected.

## Make it yours

Two entries edit the same config: on the desktop app (0.2) the **Session forest** section in the
settings sidebar; on web (0.1.5) **Settings → Plugins → Session forest**. The generic form the
desktop plugin page generates from the schema works too. The card is split by rules into
**Scale & spacing**, **Window & scrolling**, **Tips & interaction**, **Summary & naming**,
**Compression & summary shapes**, **Special shapes** and **Colour & line type**; related
parameters sit side by side on wide screens, with row spacing, lane spacing, dot size and
icon size in the same group.

**Row spacing**, **lane spacing**, **dot size**, **icon size** and **wheel step** are
independent pixel/step values set with `<` / `>` or by typing a number; there is
no percentage scaling. **Visible rows** is a fixed window (default 18; 0 =
unlimited): the wheel moves the window's start through the row index instead of
enlarging it. Clicking a node jumps to that turn. The **︾** button at the
bottom-right returns to the latest turn of the **whole tree**; the host's own
return only goes to the latest turn of the current branch. A cut top has no text hint and no fade; nodes keep
normal size and opacity. **Tree band width** is an upper bound and shrinks to the tree's
actual width. **Tip delay** (default 250 ms) controls how long the pointer must
rest on a node or `n` before the detail card / fold list opens; **tip opacity**
(default 66%) controls their background, so lowering it shows more of the tree
underneath. Both take effect immediately. **Branch summary model** stays empty to
follow the session-naming model; set it to a local `provider/model` to override it
(the field lists discoverable models). **Automatic root icon** (the legacy
switch label says "first character", but it controls the whole automatic
label) is on by default: a tree without its own icon takes an automatic label
from its main conversation title; a per-tree icon or a global root Unicode /
image still wins. **Automatic root icon characters** defaults to **4**: a
verb + noun pair on two lines (for example "修复 / 会话"), with a documented
fallback chain for shorter titles. Choosing 1 or 2 restores the single-line
first-character / two-character look. Use **two-line badge font size** to size
the two-line badge independently.

The setting is **row spacing**: effective row height = row spacing + node diameter.
Likewise, **lane spacing** is the blank between adjacent columns: effective lane
pitch = lane spacing + the widest shape's width (dot diameter for plain circles).
The whole tree now uses one display window: the five nodes before the latest
question, plus three nodes either side of an explicit click. Everything else
shows only key nodes; hidden runs of four or more collapse to a count (1–3
stay as nodes; 4–99 show the count; 100 or more use lowercase `n`). Hovering a count opens the fold list immediately; touch devices
tap it. Clicking a count pins the list: it stays after the pointer leaves and
closes only on a blank click or another control. Each row leads with the same shape and colour the node has on the rail, then shows only `#number + summary`; L1/L2 chips are omitted, the text stays on one line, and the list is 280px wide. **Double-clicking a list** expands every node on the rail at once (all branches, all turns). Branches without key nodes draw no nodes: a short spur in the trunk
colour leaves the vertical connector below the fork, with a bold count at its
end — always `├N` on the right of the connector (`3`; uppercase `N` beyond
nine). The `N` marker and the omission count share the same fold-marker code: hover opens the branch summary list, click pins it, and the list shows each branch's forest-view summary (not its native `session/title`). Double-clicking that list also expands all nodes. Its line leaves the top of the connector at the same
height as an open branch, while the count stays at the half-row position; the
spur keeps only its lead-in and the count sits in the gap between adjacent
node columns. Open branches always keep their head node, and a fork inside an
open branch keeps its own fork node; `N` attaches only to a real fork node,
never to an omission count. Their spur leaves the top of the vertical connector
(about 2px below the dot,
all levels at the same height; `┤` left / `├` right), and the fold-back targets sit on that high seam and the
child column (hovering an open branch marker shows that branch's summary/name, not the native browser title),
or the branch head node itself when the fork row is clipped by the window. Each
click folds one branch, so multiple open branches are folded one at a time,
with no extra `−` glyph; folding also removes the subtree's omission segments
instead of leaving a stray `n` at the bottom.
If the window top lands on a branch head's next row, the window lifts one row to
keep the head and hide the `…n…` instead. **Max open columns** (default 5, 0 = no limit) is enforced against real columns; over-budget
automatic branches fall back to the vertical-connector spur + count, while manual branches and the current
chain may exceed. Root nodes are their own node type with separate shape/icon
settings; color and line style follow the current path. Double-click a root node's
tip to use the **Root icon** field: type a Unicode symbol or Han character
directly (clearing it falls back to the automatic first character / default
shape), or use the icon button for CSS / Unicode / image candidates. The value is
stored per tree and survives unfavouriting.

When a shape row uses a one-character icon, an **icon size** dropdown appears
right below it; 0 follows the global value. Normal / L2 / L1 / compact / empty /
root each have their own override.

**Fold sidebar by conversation** switches the session list back to the host's
flat layout, one row per branch, when turned off. **Pin current path to right column** (on by
default) keeps the chain from the root to the tree's latest question in the rightmost column.
**Show topic boundary** is on
by default; turning it off hides the fold mark and restores the cut edge, so the
tree reads as one continuous chain.

**Compression and summary shapes** are one row per state: normal turn / L2 turn
summary / L1 operation summary / native compaction. Shape expresses only this
dimension — the defaults are square / diamond / folded square / triangle. Each
row has three layers: CSS shape, Unicode override, then image override; clearing
a layer falls back to the one below. Each node type keeps its own last 15 Unicode characters
globally for quick reuse.

**Colors and line styles** keep the plugin's original rows: normal, current path,
compact, unread, empty and favorite. Pick a color with the wheel or type a hex
value; choose solid or dashed for the line. The line style is the shape's own
outline (circle / square / diamond / polygon edge), not an extra ring; image
shapes have no outline. Read is solid and unread is dashed by default, and empty
is dashed. Shape and color never override each other.
**Reset** hands a row back to the default.

<br clear="right">

## Favorite icons

Clicking an unstarred tip icon favorites the node with the default icon from
settings. Once starred, clicking the tip icon opens a compact icon-only picker
(no type labels, not the full tip width):

- cancel;
- five CSS shapes for the node's type (normal favorites use favorite-themed shapes;
  compressed / empty / root nodes keep their own context);
- up to five recent Unicode icons, skipped when there are none;
- the default image, only when one exists.

Names, favorites, icons and colors are all stored on the dsh side
(`$DSH_HOME/plugins/dsh-session-forest/labels.json`), so they follow you to another
browser or your phone — only the recent-Unicode list is kept in the browser.

## Where it keeps things

The plugin only writes inside its own directory under the dsh home (`$DSH_HOME`, or `~/.dsh` when
unset); leaving those behind after uninstalling is harmless:

| File | What |
|---|---|
| `plugins/dsh-session-forest/shape.json` | which sessions belong to the same tree, which branches were split off |
| `plugins/dsh-session-forest/labels.json` | names, favorites, favorite icons and colors |
| `plugins/dsh-session-forest/icons/` | custom node images (PNG, file name is a content hash; at most 200 kept) |

Two things reach other people's files, and only when the other plugin is installed: with
dsh-claude it writes a branch's sidecar early (the same file that plugin writes anyway); the
CA-slim summaries, topic boundaries and the host's own session logs are **read only**.

**It never writes your session logs.** The tree is recomputed every time from lineage, the logs
and those sidecars, so uninstalling the plugin loses nothing — and there is no data to migrate.

## Known limits

- A branch forked while its parent session is **running** starts without the inherited memory for
  a few seconds (the branch and the tree are still correct). dsh-claude reads its sidecar once at
  startup; the fix-up has to wait until the parent goes idle.
- Past 200 custom images the least recently used ones are dropped (loading an image refreshes its
  timestamp, so images in use stay near the front); a dropped node falls back to a plain shape and
  re-uploading fixes it.
- Branches on Claude Code keep their memory only with a `forkSession` patch to dsh-claude — see
  [AGENTS.md](AGENTS.md) §4 item 6.
- dsh **0.2.2 no longer writes the parent session** for ordinary forks (only subagent sessions keep it).
  The plugin infers the parent from the branch's inherited prefix, so the tree still connects; when it
  cannot (the parent's log is gone, or the branch came from another machine) that branch shows up as a
  tree of its own. See [docs/dev/INCIDENT-2026-12-08-no-parent-fork.md](docs/dev/INCIDENT-2026-12-08-no-parent-fork.md).

---

Using Claude Code through dsh-claude? Read the note in [AGENTS.md](AGENTS.md) first.

Want to hack on it? [AGENTS.md](AGENTS.md). Construction, design and testing live in
[docs/dev/ARCHITECTURE.md](docs/dev/ARCHITECTURE.md), [docs/dev/DESIGN.md](docs/dev/DESIGN.md) and
[docs/dev/WORKFLOW.md](docs/dev/WORKFLOW.md).

## Origin and acknowledgements

This project is derived from [dsh-chat-tree](https://github.com/JRJRJPRO/dsh-chat-tree) (MIT, by Rongjie Jiang). Thank you to the upstream author for publishing the idea, the implementation and the hard-won debugging notes; this project would not exist without it. The original copyright notice is retained in [LICENSE](LICENSE) and [NOTICE](NOTICE).

### Code reuse estimate

Using dsh-chat-tree 0.3.0 (commit `0e53e30`) as the baseline, a line-level diff estimates:

- **Runtime source**: 13,855 lines now; 9,216 unchanged (66.5%), 3,667 rewritten (26.5%), 972 in new files (7.0%).
- **Upstream runtime**: 9,967 lines; 92.5% of those lines are still present.
- **Tests / tools**: 11,076 lines now; 8,749 unchanged (79.0%).
- **All code** (runtime + tests / tools): 24,931 lines now; 17,965 unchanged (72.1%).

The generated `client.js` is excluded to avoid double-counting `src/client/`. This is a file-by-file line diff, not a legal audit; see [LICENSE](LICENSE) and [NOTICE](NOTICE) for the actual licence and attribution.

MIT
