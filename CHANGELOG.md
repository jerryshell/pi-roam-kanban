# Changelog

All notable changes to this project are documented in this file.

## [0.1.0]

### Added

- Per-session kanban boards with Inbox, Todo, Doing, and Done columns, ordered placement, claims, completion, reopening, deletion, and session removal cleanup.
- Live board pane in the session side panel, session header button, and session rail menu item. Wide panes show four columns; narrow panes show tabs.
- Pointer drag and drop for reordering inside a column and moving between columns, including dropping on a tab in narrow view.
- Card attachments through `pi.files`: upload, progress and error display, download, and removal from the card. Attachment counts appear on card faces.
- Eight agent tools in the `kanban__tools` code-mode namespace, tool switches, Settings page, and the fixed `kanban` prompt section.
- Automatic start of Todo cards after a person's write while the agent is idle and after a main conversation run answers, with a per-conversation signature guard against loops.
- English and Simplified Chinese messages.
- MIT license.
