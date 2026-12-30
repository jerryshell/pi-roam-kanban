// Server store for every session's cards (KanbanStore): table kanban.cards keyed by (session, card), ordered column
// queries and every write. It checks no caller; Kanban admission and its write tick decide who may call mutating methods.

import { randomBytes } from "node:crypto";
import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	isFullPath,
	json,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	type Tx,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	Attachment,
	type AttachmentId,
	AttachmentId as AttachmentIdSchema,
	Card,
	type CardId,
	CardId as CardIdSchema,
	type Column,
	Column as ColumnSchema,
	MAX_ATTACHMENTS,
	MAX_CARDS,
	MAX_NOTES,
	MAX_TITLE,
	NO_TIME,
	Position,
} from "./contract.ts";
import { kanbanPlugin } from "./plugin.ts";

/** Every session's cards: named column query and every write. */
export const KanbanStore = kanbanPlugin.local("store", {
	version: 4,
	params: {},
	members: {
		/** Session `session`'s cards in `column`, top to bottom. */
		cards: queries(Card, { ofColumn: obj({ session: SessionId, column: ColumnSchema }) }),
		/** Adds a card to `session`; answers it. */
		add: method(
			obj({
				session: SessionId,
				title: str(),
				notes: opt(str()),
				column: opt(ColumnSchema),
				position: opt(Position),
				by: str(),
			}),
			Card,
		),
		/** Changes a card's fields and/or place; answers it as stored. */
		update: method(
			obj({
				session: SessionId,
				card: CardIdSchema,
				title: opt(str()),
				notes: opt(str()),
				column: opt(ColumnSchema),
				position: opt(Position),
			}),
			Card,
		),
		/** Claims the top card of todo or the named card; answers it, or null when todo is empty. */
		claim: method(obj({ session: SessionId, card: opt(CardIdSchema), by: str() }), union([Card, nul()])),
		/** Places a card at `index` (0-based, clamped) inside `column`, shifting the others; answers it. */
		placeAt: method(
			obj({
				session: SessionId,
				card: CardIdSchema,
				column: ColumnSchema,
				index: int({ min: 0, max: MAX_CARDS - 1 }),
			}),
			Card,
		),
		/** Completes a card; answers it as stored. */
		complete: method(obj({ session: SessionId, card: CardIdSchema, notes: opt(str()) }), Card),
		/** Attaches a landed file to a card; answers it as stored. */
		attach: method(
			obj({
				session: SessionId,
				card: CardIdSchema,
				name: str(),
				path: str(),
				machine: str(),
				size: int({ min: 0 }),
				by: str(),
			}),
			Card,
		),
		/** Removes an attachment from a card; answers it as stored. */
		detach: method(obj({ session: SessionId, card: CardIdSchema, attachment: AttachmentIdSchema }), Card),
		/** Deletes a card; answers it as it was. */
		remove: method(obj({ session: SessionId, card: CardIdSchema }), Card),
		/** Whether `session`'s Todo column has at least one card. */
		hasTodo: method(obj({ session: SessionId }), bool()),
		/** Removes every card of `session`. Safe to repeat. */
		clear: method(obj({ session: SessionId })),
	},
});

/** Version 1: before attachments; base of the table history. */
const CardsV1 = kanbanPlugin.table("cards", {
	version: 1,
	columns: {
		session: SessionId,
		card: str<CardId>(),
		title: str(),
		notes: str(),
		column: str<Column>(),
		position: int(),
		createdBy: str(),
		createdAt: EpochMs,
		updatedAt: EpochMs,
		claimedBy: str(),
		claimedAt: EpochMs,
		doneAt: EpochMs,
	},
	key: ["session", "card"],
	indexes: { by_column: ["session", "column", "position"] },
});

/** One row per card with attachments (version 2); by_column lists a session column top to bottom. */
const Cards = evolveTable(CardsV1, (t) => t.add("attachments", opt(json(arr(Attachment), { version: 1 }))));

/** Where a card enters a column when no place is chosen: the top of doing/done, the bottom of inbox/todo. */
export function defaultPosition(column: Column): "top" | "bottom" {
	return column === "doing" || column === "done" ? "top" : "bottom";
}

/** A refusal of a board change, in words the caller reads. */
function refuse(message: string): never {
	throw invalid("args", `kanban: ${message}`);
}

/** A title as stored: controls removed, whitespace collapsed, 1 to 200 characters. */
export function cleanTitle(value: unknown): string {
	if (typeof value !== "string") refuse("a card's title must be text.");
	const title = value
		.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (title === "") refuse("a card needs a title.");
	if ([...title].length > MAX_TITLE) refuse(`a card's title is at most ${MAX_TITLE} characters.`);
	return title;
}

/** Notes as stored: newlines normalized, controls removed, up to 8000 characters; empty clears them. */
export function cleanNotes(value: unknown): string {
	if (typeof value !== "string") refuse("a card's notes must be text.");
	const notes = value
		.replace(/\r\n?/g, "\n")
		.replace(/[\p{Bidi_Control}\u2028\u2029]|[^\P{Cc}\n\t]/gu, "")
		.trim();
	if ([...notes].length > MAX_NOTES) refuse(`a card's notes are at most ${MAX_NOTES} characters.`);
	return notes;
}

/** Stored card row: card fields, session key, and the optional attachments column of rows written before version 2. */
type StoredCard = Omit<Card, "attachments"> & {
	readonly session: SessionId;
	readonly attachments?: readonly Attachment[] | null;
};

/** Card row without its session key, with attachments defaulted for rows written before version 2. */
function cardOf(row: StoredCard): Card {
	const { session: _session, attachments, ...card } = row;
	return { ...card, attachments: [...(attachments ?? [])] };
}

/** Attachment display name as stored: controls removed, trimmed, no slashes, 1 to 255 characters. */
export function cleanAttachmentName(value: unknown): string {
	if (typeof value !== "string") refuse("an attachment's name must be text.");
	const name = value.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]+/gu, "").trim();
	if (name === "") refuse("an attachment needs a name.");
	if (/[\\/]/.test(name)) refuse("an attachment's name must not contain slashes.");
	if ([...name].length > 255) refuse("an attachment's name is at most 255 characters.");
	return name;
}

/** Full path on its machine: non-empty, no controls, at most 4096 characters. */
export function cleanAttachmentPath(value: unknown): string {
	if (typeof value !== "string") refuse("an attachment's path must be text.");
	const path = value.trim();
	if (path === "" || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(path)) refuse("an attachment needs a valid path.");
	if ([...path].length > 4096) refuse("an attachment's path is at most 4096 characters.");
	if (!isFullPath(path)) refuse("an attachment's path must be a full path on its machine.");
	return path;
}

/** Machine ID as stored: non-empty text without controls, at most 200 characters. */
export function cleanAttachmentMachine(value: unknown): string {
	if (typeof value !== "string") refuse("an attachment's machine must be text.");
	const machine = value.trim();
	if (machine === "" || /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(machine))
		refuse("an attachment needs a machine.");
	if ([...machine].length > 200) refuse("an attachment's machine is at most 200 characters.");
	return machine;
}

/** Serves `KanbanStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KanbanStore, (_params, self) => {
		const cards = self.table(Cards);
		const ofColumn = ({ session, column }: { session: SessionId; column: Column }) =>
			query(Cards)
				.where((c) => and(eq(c.session, session), eq(c.column, column)))
				.orderBy((c) => c.position, "asc");

		/** The cards of one column, top to bottom. */
		async function columnRows(tx: Tx, session: SessionId, column: Column): Promise<Card[]> {
			const rows: Card[] = [];
			for await (const row of tx.rows(cards, ofColumn({ session, column }))) rows.push(cardOf(row));
			return rows;
		}

		/** One card's row, or a refusal naming the id. */
		async function rowOf(tx: Tx, session: SessionId, card: CardId) {
			const row = await tx.get(cards, { session, card });
			if (row === undefined) refuse(`there is no card ${card}.`);
			return row;
		}

		/** A new card id not used on this board. */
		async function newCardId(tx: Tx, session: SessionId): Promise<CardId> {
			for (;;) {
				const id = `k_${randomBytes(4).toString("hex")}` as CardId;
				if ((await tx.get(cards, { session, card: id })) === undefined) return id;
			}
		}

		/** Places a card at the top or bottom of `target`, keeping its spot when it is already there. */
		async function place(
			tx: Tx,
			session: SessionId,
			row: Card,
			target: Column,
			position: "top" | "bottom",
		): Promise<void> {
			const targetRows = await columnRows(tx, session, target);
			const key = { session, card: row.card };
			if (row.column === target) {
				if (position === "top") {
					const first = targetRows[0];
					if (first === undefined || first.card === row.card) return;
					tx.update(cards, key, { position: first.position - 1 });
				} else {
					const last = targetRows.at(-1);
					if (last === undefined || last.card === row.card) return;
					tx.update(cards, key, { position: last.position + 1 });
				}
				return;
			}
			const positionInTarget =
				targetRows.length === 0
					? 0
					: position === "top"
						? targetRows[0]!.position - 1
						: targetRows.at(-1)!.position + 1;
			tx.update(cards, key, { column: target, position: positionInTarget });
		}

		/** Moves a card one step up or down inside its column by swapping places with its neighbour. */
		async function shift(tx: Tx, session: SessionId, row: Card, direction: "up" | "down"): Promise<void> {
			const siblings = await columnRows(tx, session, row.column);
			const at = siblings.findIndex((c) => c.card === row.card);
			if (at === -1) refuse(`there is no card ${row.card}.`);
			const otherAt = direction === "up" ? at - 1 : at + 1;
			if (otherAt < 0 || otherAt >= siblings.length) return;
			const other = siblings[otherAt]!;
			tx.update(cards, { session, card: row.card }, { position: other.position });
			tx.update(cards, { session, card: other.card }, { position: row.position });
		}

		/** Puts `row` at clamped `index` in `target` and numbers that column 0, 1, 2, and so on from the top. */
		async function reposition(tx: Tx, session: SessionId, row: Card, target: Column, index: number): Promise<void> {
			const others = (await columnRows(tx, session, target)).filter((c) => c.card !== row.card);
			const at = Math.max(0, Math.min(index, others.length));
			const ordered = [...others.slice(0, at), row, ...others.slice(at)];
			ordered.forEach((card, position) => {
				if (card.card === row.card) tx.update(cards, { session, card: card.card }, { column: target, position });
				else if (card.position !== position) tx.update(cards, { session, card: card.card }, { position });
			});
		}

		/** A session's card count, to hold the board at `MAX_CARDS`. */
		async function countCards(tx: Tx, session: SessionId): Promise<number> {
			let count = 0;
			for await (const _row of tx.rows(
				cards,
				query(Cards).where((c) => eq(c.session, session)),
			))
				count++;
			return count;
		}

		return {
			cards: self.queries(cards, { map: (row) => cardOf(row) }, { ofColumn }),
			add: ({ session, title, notes, column, position, by }, ctx) =>
				self.tx(async (tx) => {
					const clean = cleanTitle(title);
					const text = notes === undefined ? "" : cleanNotes(notes);
					const where = column ?? "inbox";
					const wanted = position ?? defaultPosition(where);
					if ((await countCards(tx, session)) >= MAX_CARDS)
						refuse(`a board holds ${MAX_CARDS} cards at most. Delete some cards first.`);
					const now = epochNow();
					const existing = await columnRows(tx, session, where);
					const card: Card = {
						card: await newCardId(tx, session),
						title: clean,
						notes: text,
						attachments: [],
						column: where,
						position:
							existing.length === 0
								? 0
								: wanted === "top"
									? existing[0]!.position - 1
									: existing.at(-1)!.position + 1,
						createdBy: by,
						createdAt: now,
						updatedAt: now,
						claimedBy: "",
						claimedAt: NO_TIME,
						doneAt: NO_TIME,
					};
					tx.put(cards, { session, ...card });
					return card;
				}, ctx),
			update: ({ session, card: id, title, notes, column, position }, ctx) =>
				self.tx(async (tx) => {
					if (title === undefined && notes === undefined && column === undefined && position === undefined)
						refuse("give a title, notes, column, or position to change.");
					const current = cardOf(await rowOf(tx, session, id));
					const target = column ?? current.column;
					if (column !== undefined && column !== current.column) {
						const wanted = position === "top" || position === "bottom" ? position : defaultPosition(target);
						await place(tx, session, current, target, wanted);
					} else if (position !== undefined) {
						if (position === "top" || position === "bottom") await place(tx, session, current, target, position);
						else await shift(tx, session, current, position);
					}
					const now = epochNow();
					tx.update(
						cards,
						{ session, card: id },
						{
							updatedAt: now,
							...(title === undefined ? {} : { title: cleanTitle(title) }),
							...(notes === undefined ? {} : { notes: cleanNotes(notes) }),
							doneAt: target === "done" ? (current.doneAt === NO_TIME ? now : current.doneAt) : NO_TIME,
						},
					);
					return cardOf(await rowOf(tx, session, id));
				}, ctx),
			claim: ({ session, card: id, by }, ctx) =>
				self.tx(async (tx) => {
					let current: Card;
					if (id === undefined) {
						const top = (await columnRows(tx, session, "todo"))[0];
						if (top === undefined) return null;
						current = top;
					} else {
						current = cardOf(await rowOf(tx, session, id));
						if (current.column === "inbox" || current.column === "done") {
							const label = current.column === "inbox" ? "Inbox" : "Done";
							refuse(`card ${id} is in ${label}; move it to Todo first.`);
						}
					}
					if (current.column !== "doing") await place(tx, session, current, "doing", "top");
					const now = epochNow();
					tx.update(
						cards,
						{ session, card: current.card },
						{
							claimedBy: by,
							claimedAt: now,
							updatedAt: now,
							doneAt: NO_TIME,
						},
					);
					return cardOf(await rowOf(tx, session, current.card));
				}, ctx),
			placeAt: ({ session, card: id, column, index }, ctx) =>
				self.tx(async (tx) => {
					const current = cardOf(await rowOf(tx, session, id));
					await reposition(tx, session, current, column, index);
					const now = epochNow();
					tx.update(
						cards,
						{ session, card: id },
						{
							updatedAt: now,
							doneAt: column === "done" ? (current.doneAt === NO_TIME ? now : current.doneAt) : NO_TIME,
						},
					);
					return cardOf(await rowOf(tx, session, id));
				}, ctx),
			complete: ({ session, card: id, notes }, ctx) =>
				self.tx(async (tx) => {
					const current = cardOf(await rowOf(tx, session, id));
					if (current.column !== "done") await place(tx, session, current, "done", "top");
					const now = epochNow();
					tx.update(
						cards,
						{ session, card: id },
						{
							doneAt: current.doneAt === NO_TIME ? now : current.doneAt,
							updatedAt: now,
							...(notes === undefined ? {} : { notes: cleanNotes(notes) }),
						},
					);
					return cardOf(await rowOf(tx, session, id));
				}, ctx),
			attach: ({ session, card: id, name, path, machine, size, by }, ctx) =>
				self.tx(async (tx) => {
					const current = cardOf(await rowOf(tx, session, id));
					if (current.attachments.length >= MAX_ATTACHMENTS)
						refuse(`a card holds ${MAX_ATTACHMENTS} attachments at most. Remove one first.`);
					const cleanName = cleanAttachmentName(name);
					const cleanPath = cleanAttachmentPath(path);
					const cleanMachine = cleanAttachmentMachine(machine);
					if (current.attachments.some((a) => a.machine === cleanMachine && a.path === cleanPath))
						refuse(`card ${id} already has that file attached.`);
					if (!Number.isSafeInteger(size) || size < 0)
						refuse("an attachment's size must be a whole number of bytes.");
					let attachment: AttachmentId;
					do {
						attachment = `a_${randomBytes(4).toString("hex")}` as AttachmentId;
					} while (current.attachments.some((a) => a.attachment === attachment));
					const now = epochNow();
					const added: Attachment = {
						attachment,
						name: cleanName,
						path: cleanPath,
						machine: cleanMachine,
						size,
						uploadedBy: by,
						uploadedAt: now,
					};
					tx.update(
						cards,
						{ session, card: id },
						{ attachments: [...current.attachments, added], updatedAt: now },
					);
					return cardOf(await rowOf(tx, session, id));
				}, ctx),
			detach: ({ session, card: id, attachment }, ctx) =>
				self.tx(async (tx) => {
					const current = cardOf(await rowOf(tx, session, id));
					if (!current.attachments.some((a) => a.attachment === attachment))
						refuse(`card ${id} has no attachment ${attachment}.`);
					const now = epochNow();
					tx.update(
						cards,
						{ session, card: id },
						{
							attachments: current.attachments.filter((a) => a.attachment !== attachment),
							updatedAt: now,
						},
					);
					return cardOf(await rowOf(tx, session, id));
				}, ctx),
			remove: ({ session, card: id }, ctx) =>
				self.tx(async (tx) => {
					const current = cardOf(await rowOf(tx, session, id));
					tx.delete(cards, { session, card: id });
					return current;
				}, ctx),
			hasTodo: ({ session }, ctx) => self.tx(async (tx) => (await columnRows(tx, session, "todo")).length > 0, ctx),
			clear: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(cards, (c) => eq(c.session, session));
					return null;
				}, ctx),
		};
	});
}
