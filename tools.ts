// The eight kanban code-mode tools (kanban__tools): list, get, add, update, move, claim, complete and delete.
// Each acts on the board of the calling worker's session, so a main agent and its subagents share one board and other
// sessions stay isolated.

import {
	agentTool,
	arr,
	bool,
	type Ctx,
	EpochMs,
	forbidden,
	int,
	invalid,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	Card,
	CardId as CardIdSchema,
	type CardSummary,
	Column,
	Kanban,
	KanbanToolsKind,
	MAX_CARDS,
	MAX_TITLE,
	Position as PositionSchema,
} from "./contract.ts";

const CARD_FROM = "`card` from the kanban `list` or another kanban tool's answer";

/** A listed card's summary schema. */
const Summary = obj({
	card: CardIdSchema,
	title: str({ max: MAX_TITLE }),
	hasNotes: bool(),
	attachmentCount: int({ min: 0 }),
	createdBy: str({ max: 200 }),
	claimedBy: str({ max: 200 }),
	claimedAt: EpochMs,
	doneAt: EpochMs,
});

/** The four columns of one listing. */
const Listing = obj({
	inbox: arr(Summary),
	todo: arr(Summary),
	doing: arr(Summary),
	done: arr(Summary),
});

/** The session's four columns, each read to its end while watched. */
async function columnsNow(held: Reference<typeof Kanban>, ctx: Ctx<PiRoamPrincipal>) {
	const watches = await Promise.all([
		held.inbox.watch(ctx),
		held.todo.watch(ctx),
		held.doing.watch(ctx),
		held.done.watch(ctx),
	]);
	try {
		return {
			inbox: [...watches[0]!.value.rows],
			todo: [...watches[1]!.value.rows],
			doing: [...watches[2]!.value.rows],
			done: [...watches[3]!.value.rows],
		};
	} finally {
		await Promise.all(watches.map((watch) => watch.stop()));
	}
}

/** A card summary for `list`, without notes text. */
function summarize(card: Card): CardSummary {
	return {
		card: card.card,
		title: card.title,
		hasNotes: card.notes !== "",
		attachmentCount: card.attachments.length,
		createdBy: card.createdBy,
		claimedBy: card.claimedBy,
		claimedAt: card.claimedAt,
		doneAt: card.doneAt,
	};
}

/** The kanban tools for session `session`'s worker. */
export function kanbanTools(session: SessionId): CodeModeTool[] {
	return [
		defineTool({
			name: agentTool(KanbanToolsKind.name, "list"),
			description:
				"Lists this session's kanban board: Inbox, Todo, Doing, Done. " +
				"Each column is returned top to bottom as card summaries without notes text; each summary says whether " +
				"the card has notes and how many attachments. With `column`, only that column is filled and the others " +
				"are empty. Card ids come from here; use `get` for a card's notes and attachments.",
			parameters: obj({ column: opt(Column) }),
			structuredOutputSchema: Listing,
			execute: async ({ column }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const now = await columnsNow(held, ctx);
							const all = {
								inbox: now.inbox.map(summarize),
								todo: now.todo.map(summarize),
								doing: now.doing.map(summarize),
								done: now.done.map(summarize),
							};
							if (column === undefined) return all;
							return {
								inbox: column === "inbox" ? all.inbox : [],
								todo: column === "todo" ? all.todo : [],
								doing: column === "doing" ? all.doing : [],
								done: column === "done" ? all.done : [],
							};
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "get"),
			description:
				`Reads one card with its full notes, its attachments (name, full path on its machine, size, who attached ` +
				`it and when), and claim/completion facts (${CARD_FROM}). Attached files are in the session's uploads ` +
				"folder on their machine; open them with the coding tools.",
			parameters: obj({ card: CardIdSchema }),
			structuredOutputSchema: obj({ card: Card }),
			execute: async ({ card }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const now = await columnsNow(held, ctx);
							for (const list of [now.inbox, now.todo, now.doing, now.done]) {
								const found = list.find((c) => c.card === card);
								if (found !== undefined) return { card: found };
							}
							throw invalid("args", `kanban: there is no card ${card} on this session's board.`);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "add"),
			description:
				"Adds a card to this session's board and answers `{ card }` with the stored card (including its id). " +
				"`column` defaults to Inbox; `position` defaults to the bottom of inbox/todo and the top of " +
				"doing/done. Keep titles short and put details in `notes`.",
			parameters: obj({
				title: str(),
				notes: opt(str()),
				column: opt(Column),
				position: opt(PositionSchema),
			}),
			structuredOutputSchema: obj({ card: Card }),
			execute: async (args, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							return await write.add(
								{
									title: args.title,
									...(args.notes === undefined ? {} : { notes: args.notes }),
									...(args.column === undefined ? {} : { column: args.column }),
									...(args.position === undefined ? {} : { position: args.position }),
								},
								ctx,
							);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "update"),
			description:
				`Changes a card on this session's board (${CARD_FROM}). Give any of \`title\`, \`notes\` (an empty string ` +
				"clears them), `column`, or `position` (top, bottom, up, down); at least one is required. Moving to " +
				"another column without `position` puts it at that column's default place. Answers `{ card }`.",
			parameters: obj({
				card: CardIdSchema,
				title: opt(str()),
				notes: opt(str()),
				column: opt(Column),
				position: opt(PositionSchema),
			}),
			structuredOutputSchema: obj({ card: Card }),
			execute: async (args, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							const { card, ...changes } = args;
							return await write.update({ card, ...changes }, ctx);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "move"),
			description:
				`Moves a card on this session's board (${CARD_FROM}): give \`column\` to move it between columns, ` +
				"`position` (top, bottom, up, down) to reorder it, or both. Give `index` instead (0 to 499, 0-based, " +
				"clamped) to place it at an exact spot inside `column` (its current column when `column` is left out): " +
				"0 is the top. Do not give both `position` and `index`. Answers `{ card }`.",
			parameters: obj({
				card: CardIdSchema,
				column: opt(Column),
				position: opt(PositionSchema),
				index: opt(int({ min: 0, max: MAX_CARDS - 1 })),
			}),
			structuredOutputSchema: obj({ card: Card }),
			execute: async ({ card, column, position, index }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						if (index === undefined && column === undefined && position === undefined)
							throw invalid(
								"args",
								"kanban: give a column, a position (top, bottom, up, down), an index, or a combination.",
							);
						if (index !== undefined && position !== undefined)
							throw invalid("args", "kanban: give an index or a position, not both.");
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							if (index !== undefined) {
								let target = column;
								if (target === undefined) {
									const now = await columnsNow(held, ctx);
									const found = [...now.inbox, ...now.todo, ...now.doing, ...now.done].find(
										(c) => c.card === card,
									);
									if (found === undefined)
										throw invalid("args", `kanban: there is no card ${card} on this session's board.`);
									target = found.column;
								}
								return await write.placeAt({ card, column: target, index }, ctx);
							}
							return await write.update(
								{
									card,
									...(column === undefined ? {} : { column }),
									...(position === undefined ? {} : { position }),
								},
								ctx,
							);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "claim"),
			description:
				"Claims the top card of Todo, moving it to the top of Doing, or claims the named " +
				`\`card\` already in todo or doing (${CARD_FROM}). With no \`card\` and an empty todo, answers ` +
				"`{ card: null }`. Records the session agent as the claimant and answers `{ card }` with its notes.",
			parameters: obj({ card: opt(CardIdSchema) }),
			structuredOutputSchema: obj({ card: union([Card, nul()]) }),
			execute: async ({ card }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							return await write.claim(card === undefined ? {} : { card }, ctx);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "complete"),
			description:
				`Moves a card to the top of Done and records it done (${CARD_FROM}). When \`notes\` is given, ` +
				"it replaces the card's notes (a short result note is good); an empty string clears them. Only complete " +
				"a card once its result is checked. Answers `{ card }`.",
			parameters: obj({ card: CardIdSchema, notes: opt(str()) }),
			structuredOutputSchema: obj({ card: Card }),
			execute: async ({ card, notes }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							return await write.complete({ card, ...(notes === undefined ? {} : { notes }) }, ctx);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
		defineTool({
			name: agentTool(KanbanToolsKind.name, "delete"),
			description: `Deletes a card from this session's board (${CARD_FROM}) and answers \`{ card }\` as it was.`,
			parameters: obj({ card: CardIdSchema }),
			structuredOutputSchema: obj({ card: Card }),
			execute: async ({ card }, _api, context) =>
				answered(
					await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						try {
							const write = withTicks(held, "write");
							if (write === undefined) throw forbidden("kanban: this session's board is read-only for you");
							return await write.remove({ card }, ctx);
						} finally {
							held.release();
						}
					}, context),
				),
		}),
	];
}
