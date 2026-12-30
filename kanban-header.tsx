// Session header button (`SessionParts`, slot `header`): opens this session's board beside the transcript and shows the
// number of cards in Todo and Doing when either column has cards.

import { Button } from "@earendil-works/elanor-react";
import { useHeld, useMessages, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { type SessionPartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { Kanban } from "./contract.ts";
import { KanbanPane } from "./contract.web.ts";
import { messages } from "./messages.ts";

const COUNTS = ["todo", "doing"] as const;

/** The header button of session `session`: opens its kanban board pane. Nothing where there is no session area. */
export function KanbanHeaderButton({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const hold = useHeld(Kanban, { session }, COUNTS);
	if (side === undefined) return null;
	const open = hold.kind === "ready" ? hold.held.data.todo.rows.length + hold.held.data.doing.rows.length : 0;
	return (
		<Button
			aria-label={t("openBoard")}
			density="compact"
			data-kanban-header={session}
			hierarchy="tertiary"
			iconStart={<ViewColumn2Icon />}
			onClick={() => side.open(KanbanPane, undefined)}
			type="button"
		>
			{t("title")}
			{open > 0 ? ` · ${open}` : ""}
		</Button>
	);
}
