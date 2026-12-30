// Shared names and schemas for every facet: the per-session Kanban remote object, cards, attachments, columns, limits and the kanban tools kind. Data only; no server, worker or page code.
import {
	agentKind,
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	listOf,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { kanbanPlugin } from "./plugin.ts";

/** The four columns, in board order. */
export const COLUMNS = ["inbox", "todo", "doing", "done"] as const;
/** A column's key: `inbox` (Inbox), `todo` (Todo), `doing` (Doing), or `done` (Done). */
export const Column = oneOf(...COLUMNS);
export type Column = Static<typeof Column>;

/** Where a card goes inside its column. */
export const POSITIONS = ["top", "bottom", "up", "down"] as const;
export const Position = oneOf(...POSITIONS);
export type Position = Static<typeof Position>;

/** A card's id (`k_1a2b3c4d`). */
export type CardId = Brand<string, "kanban.card">;
export const CardId = str<CardId>({ min: 1, max: 40, pattern: "^k_[0-9a-f]{8}$" });

/** Limits of one session's board. */
export const MAX_CARDS = 500;
export const MAX_TITLE = 200;
export const MAX_NOTES = 8000;
export const MAX_ATTACHMENTS = 20;

const NO_TIME = 0 as EpochMs;

/** An attachment's id (`a_1a2b3c4d`). */
export type AttachmentId = Brand<string, "kanban.attachment">;
export const AttachmentId = str<AttachmentId>({ min: 1, max: 40, pattern: "^a_[0-9a-f]{8}$" });

/**
 * A file attached to a card: display name, full path and machine in the session uploads folder, size, and upload facts.
 * Detaching removes the attachment from the card only.
 */
export const Attachment = obj({
	attachment: AttachmentId,
	name: str({ min: 1, max: 255 }),
	path: str({ min: 1, max: 4096 }),
	machine: str({ min: 1, max: 200 }),
	size: int({ min: 0 }),
	uploadedBy: str({ max: 200 }),
	uploadedAt: EpochMs,
});
export type Attachment = Static<typeof Attachment>;

/**
 * A card on a session board: content, attachments, column and order, and claim and completion facts. `createdBy` and
 * `claimedBy` hold a person's name or `"Pi"` for the session agent. `claimedAt` and `doneAt` are 0 when unset.
 */
export const Card = obj({
	card: CardId,
	title: str({ min: 1, max: MAX_TITLE }),
	notes: str({ max: MAX_NOTES }),
	attachments: arr(Attachment),
	column: Column,
	position: int(),
	createdBy: str({ max: 200 }),
	createdAt: EpochMs,
	updatedAt: EpochMs,
	claimedBy: str({ max: 200 }),
	claimedAt: EpochMs,
	doneAt: EpochMs,
});
export type Card = Static<typeof Card>;

/** A compact card in a column listing, without notes text. */
export const CardSummary = obj({
	card: CardId,
	title: str({ max: MAX_TITLE }),
	hasNotes: bool(),
	attachmentCount: int({ min: 0 }),
	createdBy: str({ max: 200 }),
	claimedBy: str({ max: 200 }),
	claimedAt: EpochMs,
	doneAt: EpochMs,
});
export type CardSummary = Static<typeof CardSummary>;

/** The four columns of one board, each top to bottom. */
export const Columns = obj({
	inbox: listOf(Card),
	todo: listOf(Card),
	doing: listOf(Card),
	done: listOf(Card),
});

/**
 * Session `session`'s kanban board. Every conversation of the session, including subagents, shares this board; other
 * sessions have separate boards. Present people and session agents read it. People at Participant or above and
 * session agents hold the `write` tick, which gives every mutating method. Admission lives in server.ts.
 */
export const Kanban = kanbanPlugin.remote("board", {
	version: 3,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		inbox: listOf(Card),
		todo: listOf(Card),
		doing: listOf(Card),
		done: listOf(Card),
	},
	methods: {
		/** Adds a card; `column` defaults to `inbox`, its place to the bottom (top for doing/done). */
		add: method(
			obj({
				title: str(),
				notes: opt(str()),
				column: opt(Column),
				position: opt(Position),
			}),
			obj({ card: Card }),
		),
		/** Changes a card's title, notes (an empty string clears them), column and/or place; at least one is given. */
		update: method(
			obj({
				card: CardId,
				title: opt(str()),
				notes: opt(str()),
				column: opt(Column),
				position: opt(Position),
			}),
			obj({ card: Card }),
		),
		/**
		 * Takes the top card of Todo, or the named card there or already being worked on, and moves it to the
		 * top of Doing, recording who claimed it. Answers `{ card: null }` when Todo is empty and no card is
		 * named.
		 */
		claim: method(obj({ card: opt(CardId) }), obj({ card: union([Card, nul()]) })),
		/** Moves a card to the top of Done, recording when it finished, and optionally replacing its notes. */
		complete: method(obj({ card: CardId, notes: opt(str()) }), obj({ card: Card })),
		/**
		 * Places a card at `index` (0-based, clamped) inside `column`, shifting the others; what dragging a card onto a
		 * spot uses, and exact placement from an agent. Records completion when the target is Done and clears
		 * it when leaving done.
		 */
		placeAt: method(
			obj({ card: CardId, column: Column, index: int({ min: 0, max: MAX_CARDS - 1 }) }),
			obj({ card: Card }),
		),
		/**
		 * Attaches a file already in the session uploads folder (`path` on `machine`) to a card. Validates name, full
		 * path, machine and size, records who attached it and when, and answers the card. At most MAX_ATTACHMENTS per
		 * card; the same path twice on one card is refused.
		 */
		attach: method(
			obj({ card: CardId, name: str(), path: str(), machine: str(), size: int({ min: 0 }) }),
			obj({ card: Card }),
		),
		/** Removes attachment `attachment` from a card (the file itself stays in the uploads folder); answers the card. */
		detach: method(obj({ card: CardId, attachment: AttachmentId }), obj({ card: Card })),
		/** Deletes a card and answers it as it was. */
		remove: method(obj({ card: CardId }), obj({ card: Card })),
	},
	ticks: {
		write: {
			label: messages.message("tickWrite"),
			gives: ["add", "update", "placeAt", "claim", "complete", "attach", "detach", "remove"],
		},
	},
});

/** The kanban tools the session's agents get, one switch each. */
export const KANBAN_SWITCHES = ["list", "get", "add", "update", "move", "claim", "complete", "delete"] as const;
export type KanbanTool = (typeof KANBAN_SWITCHES)[number];

/** The kanban tools kind: one switch per tool, seeded in Pi, switched by a place's Settings. */
export const KanbanToolsKind = kanbanPlugin.thing("tools", toolSwitches(KANBAN_SWITCHES, "Kanban tools"));

/** The namespace of the kanban tools in a session's conversations (`kanban__tools`). */
export const KANBAN_TOOLS = agentKind(KanbanToolsKind.name);

export { NO_TIME };
