// Route shape for the kanban pane (`~side/kanban.board`): no path segments, always the surrounding session's board.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** The pane route shape: no extra segments. */
export const kanbanRoute: RouteShape<undefined> = {
	parse: (segments) => (segments.length === 0 ? { value: undefined, inner: [] } : undefined),
	format: () => [],
};
