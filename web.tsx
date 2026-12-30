// Page facet: session side entry (the kanban board pane), session header button, session rail menu item, Settings page
// for the kanban tools kind and message translations.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { kanbanRoute } from "./board-route.ts";
import { KANBAN_SWITCHES, KanbanToolsKind } from "./contract.ts";
import { KanbanPane } from "./contract.web.ts";
import { KanbanHeaderButton } from "./kanban-header.tsx";
import { KanbanPane as KanbanPaneView } from "./kanban-pane.tsx";
import { messages } from "./messages.ts";
import { kanbanPlugin } from "./plugin.ts";

/** The coding rail row menu's item on a session: opens its kanban board beside the transcript. */
const OPEN_BOARD: RailAction = {
	id: kanbanPlugin.id("open-board"),
	title: messages.message("openBoard"),
	order: 70,
	appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === "pi.sessions.session",
	run: async (row, _ctx, links) => {
		await links.open(
			{ kind: "workspace", workspace: row.workspace },
			{ kind: "piece", piece: ["~side", KanbanPane.part] },
		);
	},
};

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		{ slot: "header", part: kanbanPlugin.id("header"), component: KanbanHeaderButton },
		sidePart({
			token: KanbanPane,
			title: messages.message("title"),
			icon: ViewColumn2Icon,
			component: KanbanPaneView,
			route: kanbanRoute,
			keepMounted: true,
		}),
	]);
	self.contribute(CodingRailActions, [OPEN_BOARD]);
	self.contribute(Translations, messages.translations);
	switchesPage(self, KanbanToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: ViewColumn2Icon,
		switches: KANBAN_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			list: { label: messages.message("toolList") },
			get: { label: messages.message("toolGet") },
			add: { label: messages.message("toolAdd") },
			update: { label: messages.message("toolUpdate") },
			move: { label: messages.message("toolMove") },
			claim: { label: messages.message("toolClaim"), line: messages.message("toolClaimLine") },
			complete: { label: messages.message("toolComplete") },
			delete: { label: messages.message("toolDelete") },
		},
	});
});
