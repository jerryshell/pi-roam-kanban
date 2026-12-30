// Page-side names for other parts (`@earendil-works/pi-roam/v1/web`): the side part token that opens this session's board.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const kanbanWeb = plugin("kanban");

/** The Kanban board pane: a side entry of a session view, showing that session's board. */
export const KanbanPane = kanbanWeb.sidePart<undefined>("board");
