# Kanban

Kanban boards for every Pi Roam session. Each session has its own board with four columns: Inbox, Todo, Doing, and Done. People edit cards in a live pane beside the transcript. The session's agent and its subagents use code-mode tools to read, move, claim, and complete cards on the same board.

## Install

Install the repository as a plugin source in Pi Roam:

```sh
pi-roam plugin install git:github.com/jerryshell/pi-roam-kanban
```

The plugin is enabled by default. To install from a local clone during development, run `pi-roam plugin install ~/pi-roam-kanban` after cloning the repository.

## What it adds

- A board pane for each session. Open it from the session's `+` menu, from the session rail row menu item `Open kanban board`, or from the Kanban button in the session header. Wide panes show all four columns. Narrow panes and phones show one column at a time under tabs.
- Live cards with a title, notes, and attachments. Cards move between columns, reorder inside a column, complete, reopen, and delete in a card sheet. Agents' changes appear immediately in open panes.
- Drag and drop. Hold a card with a mouse anywhere on it, or use its grip on a touch screen or with a pen, then drop it on a card slot to reorder or on another column to move it. A floating copy, drop line, and target highlight show the result. Esc cancels a drag. In a narrow pane, dropping a card on a column tab moves it to that column.
- Card attachments. Writers upload files in the card sheet. Files are stored in the session's uploads folder through `pi.files`, and the card records the display name, full path, machine, and size. Click an attachment to download it. Removing an attachment removes it from the card and keeps the file. Each card holds up to 20 attachments.
- Automatic start of Todo cards. When a person puts a card in Todo while the session agent is idle, the server wakes the agent with a message from the Kanban plugin. When a run answers with cards still in Todo, the worker's after-run task queues the next wake. Inbox cards never start automatically. A per-conversation state keeps a run that makes no board change from looping.
- Agent tools in the code-mode namespace `kanban__tools`: `list`, `get`, `add`, `update`, `move` (with `column`, `position`, or a 0-based `index`), `claim`, `complete`, and `delete`. The **Kanban tools** thing can be switched off per place in Settings.
- A fixed `kanban` prompt section that tells the agent to claim the top card of Todo when idle, start subagents for independent cards, verify results before completing cards, and maintain the board when asked.
- English and Simplified Chinese interface text.

## The board

| Column | Key | Purpose |
| --- | --- | --- |
| Inbox | `inbox` | New cards and unsorted ideas |
| Todo | `todo` | Cards ready to be claimed and started |
| Doing | `doing` | Cards being worked on |
| Done | `done` | Finished and verified cards |

New cards enter `inbox` by default. A card entering `inbox` or `todo` goes to the bottom unless `top` is requested. A card entering `doing` or `done` goes to the top unless `bottom` is requested. Completing a card moves it to the top of `done` and records the completion time. Moving a card out of `done` clears that time. A person who moves a card to `doing` does not become its claimant. Agents record claimants with the `claim` tool. Claiming without a card takes the top card of `todo`. Claiming a card in `inbox` or `done` is refused.

A card holds at most 200 characters in its title, 8,000 characters in notes, and 20 attachments. A board holds at most 500 cards. Titles and notes have control characters removed before saving.

## Permissions

| Caller | Access |
| --- | --- |
| Session's own agents and subagents | Read and write |
| Person at Participant or above in the session | Read and write |
| Person at Viewer in the session | Read only, including attachment downloads |
| Anyone outside the session | No access |

Permissions follow the caller's live role in the session. Removing a role closes open holds and withdraws writes immediately. Card titles, notes, and attachment names are data from people or other agents. They do not grant the agent extra authority.

## Automatic start

The plugin starts Todo cards through two paths.

A person's write to the board checks the session when the card lands in Todo. If the session agent is idle and Todo has cards, the server sends the plugin wake message. If the agent is busy, the server leaves the current run alone.

When the main conversation's run answers, the worker runs an after-run task that reads Todo. If cards remain and their ordered card IDs differ from the last signature started for this conversation, the task queues the wake message for the next run. An empty Todo clears the signature. Subagent runs do not trigger this task. Stopping a run or a failed run does not wake the session by itself.

The wake message asks the agent to claim the top card of Todo, finish its work, verify the result, complete the card with a short result note, and continue with the next card. When several cards are independent, the agent starts one subagent per card in parallel.

## For agents

`api("kanban__tools")` prints the tool list and usage instructions. The tools always act on the calling worker's session, so a subagent shares its parent session's board and never sees another session's board.

`list` returns card summaries column by column, including `hasNotes` and `attachmentCount`. `get` returns one card with its full notes and attachment metadata. Attached files live in the session's uploads folder on the machine recorded in the attachment. Agents can open them with the coding tools. Agents have no attach or detach tools. People upload attachments in the board pane.

## Development

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm run check` runs TypeScript, Biome, and the Pi Roam plugin manifest check. `npm test` runs server and worker tests. `npm run test:page` runs browser tests from a temporary copy of the plugin with this repository's `node_modules` linked in.

The project rules, architecture, storage versions, behavior invariants, and file responsibilities live in [AGENTS.md](AGENTS.md). Release history lives in [CHANGELOG.md](CHANGELOG.md).

## License

MIT. See [LICENSE](LICENSE).
