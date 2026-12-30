// Server and store behavior: session isolation, column ordering, claims, completion, attachments, live role
// permissions, and title, notes and attachment validation.

import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { type Card, type CardId, type Column, Kanban, MAX_ATTACHMENTS } from "../contract.ts";
import { cleanAttachmentMachine, cleanAttachmentName, cleanAttachmentPath, cleanNotes, cleanTitle } from "../store.ts";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

const PLUGIN = await pluginCopy();
after(removePluginCopy);

type Board = {
	readonly inbox: CardId[];
	readonly todo: CardId[];
	readonly doing: CardId[];
	readonly done: CardId[];
};

let t: TestServer;
let owner: PagePerson;
let ann: PagePerson;
let bob: PagePerson;
let first: SessionId;
let second: SessionId;

beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN] }, context);
	owner = await machineOwner(t, context);
	ann = await person(t, { name: "Ann" }, context);
	bob = await person(t, { name: "Bob" }, context);
	first = await makeSession("First");
	second = await makeSession("Second");
});

afterEach(async () => {
	await t?.close(context);
});

async function makeSession(name: string): Promise<SessionId> {
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name, input: { model: null }, by: { kind: "person", person: owner.person } },
			ctx,
		);
		return sessionOf(workspace);
	});
}

function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

async function setRole(session: SessionId, who: PagePerson, role: "viewer" | "participant" | "editor" | "none") {
	await as(owner, async (ctx) => {
		const here = await ctx.get(Workspace, { workspace: session });
		try {
			await withTicks(here, "share")!.setRole({ party: { kind: "person", person: who.person }, role }, ctx);
		} finally {
			here.release();
		}
	});
}

/** The board's card ids by column, read as `who`. */
async function columns(who: PagePerson, session: SessionId): Promise<Board> {
	return as(who, async (ctx) => {
		const board = await ctx.get(Kanban, { session });
		const watches = await Promise.all([
			board.inbox.watch(ctx),
			board.todo.watch(ctx),
			board.doing.watch(ctx),
			board.done.watch(ctx),
		]);
		try {
			return {
				inbox: watches[0]!.value.rows.map((card) => card.card),
				todo: watches[1]!.value.rows.map((card) => card.card),
				doing: watches[2]!.value.rows.map((card) => card.card),
				done: watches[3]!.value.rows.map((card) => card.card),
			};
		} finally {
			await Promise.all(watches.map((watch) => watch.stop()));
			board.release();
		}
	});
}

/** Calls `fn` with `who`'s access to `session`'s board, releasing the reference after. */
function onBoard<T>(
	who: PagePerson,
	session: SessionId,
	fn: (board: Reference<typeof Kanban>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	return as(who, async (ctx) => {
		const board = await ctx.get(Kanban, { session });
		try {
			return await fn(board, ctx);
		} finally {
			board.release();
		}
	});
}

/** Adds a card as `who` (who must be able to write) and answers it. */
async function addCard(
	who: PagePerson,
	session: SessionId,
	title: string,
	rest: { notes?: string; column?: Column; position?: "top" | "bottom" } = {},
) {
	return onBoard(who, session, async (board, ctx) => {
		const write = withTicks(board, "write");
		assert.ok(write !== undefined, "the caller has the write tick");
		return (await write.add({ title, ...rest }, ctx)).card;
	});
}

/** Reads one card with all its fields (including attachments) as `who`. */
async function fullCard(who: PagePerson, session: SessionId, id: CardId): Promise<Card | undefined> {
	return onBoard(who, session, async (board, ctx) => {
		const watches = await Promise.all([
			board.inbox.watch(ctx),
			board.todo.watch(ctx),
			board.doing.watch(ctx),
			board.done.watch(ctx),
		]);
		try {
			for (const watch of watches) {
				const found = watch.value.rows.find((card) => card.card === id);
				if (found !== undefined) return found;
			}
			return undefined;
		} finally {
			await Promise.all(watches.map((watch) => watch.stop()));
		}
	});
}

describe("one board per session", () => {
	it("keeps cards in the session they were added to", async () => {
		const card = await addCard(owner, first, "First session's card");
		assert.deepEqual(await columns(owner, first), { inbox: [card.card], todo: [], doing: [], done: [] });
		assert.deepEqual(await columns(owner, second), { inbox: [], todo: [], doing: [], done: [] });
	});

	it("keeps a person outside the session out", async () => {
		await assert.rejects(
			() =>
				as(ann, async (ctx) => {
					const board = await ctx.get(Kanban, { session: first });
					board.release();
				}),
			/forbidden|denied|kanban/i,
		);
	});
});

describe("the card flow", () => {
	it("adds to inbox by default, claims the top of todo, completes to done and deletes", async () => {
		await setRole(first, bob, "participant");
		const inboxCard = await addCard(bob, first, "  A   thought  ", { notes: "  some\nnotes  " });
		assert.equal(inboxCard.title, "A thought");
		assert.equal(inboxCard.notes, "some\nnotes");
		assert.equal(inboxCard.column, "inbox");
		assert.equal(inboxCard.createdBy, "Bob");

		const a = await addCard(bob, first, "A", { column: "todo" });
		const b = await addCard(bob, first, "B", { column: "todo" });
		assert.deepEqual((await columns(bob, first)).todo, [a.card, b.card]);
		const d = await addCard(bob, first, "D", { column: "todo", position: "top" });
		assert.deepEqual((await columns(bob, first)).todo, [d.card, a.card, b.card]);

		const claimedTop = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.claim({}, ctx)).card;
		});
		assert.equal(claimedTop?.card, d.card);
		assert.equal(claimedTop?.claimedBy, "Bob");
		assert.ok((claimedTop?.claimedAt ?? 0) > 0);
		assert.deepEqual((await columns(bob, first)).doing, [d.card]);
		assert.deepEqual((await columns(bob, first)).todo, [a.card, b.card]);

		const claimedNamed = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.claim({ card: b.card }, ctx)).card;
		});
		assert.equal(claimedNamed?.card, b.card);
		assert.deepEqual((await columns(bob, first)).doing, [b.card, d.card]);

		const completed = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.complete({ card: d.card, notes: "  result D  " }, ctx)).card;
		});
		assert.equal(completed.column, "done");
		assert.equal(completed.notes, "result D");
		assert.ok(completed.doneAt > 0);
		assert.equal(completed.claimedBy, "Bob");
		assert.deepEqual((await columns(bob, first)).done, [d.card]);

		// Reopening clears doneAt; claiming an inbox card is refused.
		const reopened = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.update({ card: d.card, column: "todo" }, ctx)).card;
		});
		assert.equal(reopened.column, "todo");
		assert.equal(reopened.doneAt, 0);
		assert.deepEqual((await columns(bob, first)).todo, [a.card, d.card]);
		await assert.rejects(
			() =>
				onBoard(bob, first, async (board, ctx) => {
					await withTicks(board, "write")!.claim({ card: inboxCard.card }, ctx);
				}),
			/move it to Todo|inbox/i,
		);

		const removed = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.remove({ card: inboxCard.card }, ctx)).card;
		});
		assert.equal(removed.card, inboxCard.card);
		assert.deepEqual((await columns(bob, first)).inbox, []);
		await assert.rejects(
			() =>
				onBoard(bob, first, async (board, ctx) => {
					await withTicks(board, "write")!.remove({ card: inboxCard.card }, ctx);
				}),
			/there is no card/i,
		);
	});

	it("answers { card: null } when todo is empty", async () => {
		const claimed = await onBoard(owner, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.claim({}, ctx)).card;
		});
		assert.equal(claimed, null);
	});

	it("orders cards and moves them between columns", async () => {
		const one = await addCard(owner, first, "one", { column: "todo" });
		const two = await addCard(owner, first, "two", { column: "todo" });
		const three = await addCard(owner, first, "three", { column: "todo" });
		const ids = async () => (await columns(owner, first)).todo;
		assert.deepEqual(await ids(), [one.card, two.card, three.card]);

		const move = async (position: "top" | "up" | "down" | "bottom", card = three.card) =>
			onBoard(owner, first, async (board, ctx) => {
				await withTicks(board, "write")!.update({ card, position }, ctx);
			});
		await move("top");
		assert.deepEqual(await ids(), [three.card, one.card, two.card]);
		await move("down");
		assert.deepEqual(await ids(), [one.card, three.card, two.card]);
		await move("up");
		assert.deepEqual(await ids(), [three.card, one.card, two.card]);
		await move("bottom");
		assert.deepEqual(await ids(), [one.card, two.card, three.card]);
		await move("top", one.card);
		await move("down", one.card);
		assert.deepEqual(await ids(), [two.card, one.card, three.card]);

		// Moving to another column without a position: todo's bottom, doing's top.
		await onBoard(owner, first, async (board, ctx) => {
			await withTicks(board, "write")!.update({ card: two.card, column: "doing" }, ctx);
		});
		const a = await addCard(owner, first, "doing two", { column: "doing" });
		await onBoard(owner, first, async (board, ctx) => {
			await withTicks(board, "write")!.update({ card: three.card, column: "doing" }, ctx);
		});
		assert.deepEqual((await columns(owner, first)).doing, [three.card, a.card, two.card]);
		// A move returning to todo goes to the bottom.
		await onBoard(owner, first, async (board, ctx) => {
			await withTicks(board, "write")!.update({ card: three.card, column: "todo" }, ctx);
		});
		assert.deepEqual(await ids(), [one.card, three.card]);
	});

	it("places a card at an exact index, across columns and within one, recording done", async () => {
		const a = await addCard(owner, first, "A", { column: "todo" });
		const b = await addCard(owner, first, "B", { column: "todo" });
		const c = await addCard(owner, first, "C", { column: "todo" });
		const place = (card: typeof a.card, column: Column, index: number) =>
			onBoard(owner, first, async (board, ctx) => {
				return (await withTicks(board, "write")!.placeAt({ card, column, index }, ctx)).card;
			});
		// Within a column, index 0 is the top; the other cards close the gap.
		assert.equal((await place(c.card, "todo", 0)).position, 0);
		assert.deepEqual((await columns(owner, first)).todo, [c.card, a.card, b.card]);
		await place(c.card, "todo", 2);
		assert.deepEqual((await columns(owner, first)).todo, [a.card, b.card, c.card]);
		// Across columns, an index past the end clamps to the bottom; entering done records doneAt.
		const done = await place(b.card, "done", 99);
		assert.equal(done.column, "done");
		assert.ok(done.doneAt > 0);
		assert.deepEqual((await columns(owner, first)).done, [b.card]);
		// Leaving done clears doneAt; an empty column accepts 0.
		const moved = await place(b.card, "doing", 0);
		assert.equal(moved.column, "doing");
		assert.equal(moved.doneAt, 0);
		assert.deepEqual((await columns(owner, first)).doing, [b.card]);
		// A card from another column enters between existing cards.
		const d = await addCard(owner, first, "D", { column: "doing", position: "bottom" });
		const e = await addCard(owner, first, "E", { column: "doing", position: "bottom" });
		await place(a.card, "doing", 1);
		assert.deepEqual((await columns(owner, first)).doing, [b.card, a.card, d.card, e.card]);
	});
});

describe("attachments", () => {
	it("attaches landed files to a card, keeps their order and metadata, and detaches them", async () => {
		const card = await addCard(owner, first, "With attachments", { column: "todo" });
		const attached = await onBoard(owner, first, async (board, ctx) => {
			const write = withTicks(board, "write")!;
			const one = await write.attach(
				{
					card: card.card,
					name: "  report.pdf  ",
					path: "  /home/jerry/uploads/s1/report.pdf  ",
					machine: "machine-1",
					size: 1234,
				},
				ctx,
			);
			const two = await write.attach(
				{
					card: card.card,
					name: "shot.png",
					path: "/home/jerry/uploads/s1/shot.png",
					machine: "machine-1",
					size: 56,
				},
				ctx,
			);
			return { one: one.card, two: two.card };
		});
		assert.equal(attached.one.attachments.length, 1);
		assert.equal(attached.one.attachments[0]!.name, "report.pdf");
		assert.equal(attached.one.attachments[0]!.path, "/home/jerry/uploads/s1/report.pdf");
		assert.equal(attached.one.attachments[0]!.machine, "machine-1");
		assert.equal(attached.one.attachments[0]!.size, 1234);
		assert.match(attached.one.attachments[0]!.attachment, /^a_[0-9a-f]{8}$/);
		assert.ok(attached.one.attachments[0]!.uploadedAt > 0);
		assert.ok(attached.one.attachments[0]!.uploadedBy.length > 0);
		assert.equal(attached.two.attachments.length, 2);
		assert.equal(attached.two.attachments[1]!.name, "shot.png");
		// The card's column and place did not change; the attachments are stored on the card.
		const stored = await fullCard(owner, first, card.card);
		assert.deepEqual(
			stored?.attachments.map((attachment) => attachment.name),
			["report.pdf", "shot.png"],
		);
		assert.equal(stored?.column, "todo");

		// Attaching the same path to the same card again is refused.
		await assert.rejects(
			() =>
				onBoard(owner, first, async (board, ctx) => {
					await withTicks(board, "write")!.attach(
						{
							card: card.card,
							name: "report.pdf",
							path: "/home/jerry/uploads/s1/report.pdf",
							machine: "machine-1",
							size: 1234,
						},
						ctx,
					);
				}),
			/already has that file/i,
		);

		// Detaching removes only that attachment; the others stay.
		const detached = await onBoard(owner, first, async (board, ctx) => {
			const write = withTicks(board, "write")!;
			const left = await write.detach({ card: card.card, attachment: attached.one.attachments[0]!.attachment }, ctx);
			await assert.rejects(
				() => write.detach({ card: card.card, attachment: attached.one.attachments[0]!.attachment }, ctx),
				/no attachment/i,
			);
			return left.card;
		});
		assert.deepEqual(
			detached.attachments.map((attachment) => attachment.name),
			["shot.png"],
		);
	});

	it("refuses bad attachment fields, more than the limit, and a Viewer's attach", async () => {
		const card = await addCard(owner, first, "Limits");
		const attach = (fields: { name: string; path: string; machine: string; size: number }) =>
			onBoard(owner, first, async (board, ctx) => {
				return (await withTicks(board, "write")!.attach({ card: card.card, ...fields }, ctx)).card;
			});
		const good = { name: "a.txt", path: "/tmp/a.txt", machine: "m1", size: 1 };
		await assert.rejects(() => attach({ ...good, name: "  " }), /needs a name/i);
		await assert.rejects(() => attach({ ...good, name: "dir/a.txt" }), /slashes/i);
		await assert.rejects(() => attach({ ...good, path: "a.txt" }), /full path/i);
		await assert.rejects(() => attach({ ...good, path: "   " }), /valid path|full path/i);
		await assert.rejects(() => attach({ ...good, machine: "  " }), /needs a machine/i);
		await assert.rejects(() => attach({ ...good, size: -1 }), /size|invalid|args/i);

		// A card holds at most MAX_ATTACHMENTS; the next one is refused.
		for (let i = 0; i < MAX_ATTACHMENTS; i++) {
			const done = await attach({ name: `f${i}.txt`, path: `/tmp/f${i}.txt`, machine: "m1", size: i });
			assert.equal(done.attachments.length, i + 1);
		}
		await assert.rejects(
			() => attach({ name: "overflow.txt", path: "/tmp/overflow.txt", machine: "m1", size: 0 }),
			/20 attachments at most/i,
		);

		// A Viewer holds no write tick, so cannot attach; a Participant can and is recorded as who attached.
		await setRole(first, ann, "viewer");
		await setRole(first, bob, "participant");
		await onBoard(ann, first, async (board) => {
			assert.equal(withTicks(board, "write"), undefined);
		});
		const other = await addCard(owner, first, "Bob's file");
		const bobAttached = await onBoard(bob, first, async (board, ctx) => {
			return (await withTicks(board, "write")!.attach({ card: other.card, ...good }, ctx)).card;
		});
		assert.equal(bobAttached.attachments[0]!.uploadedBy, "Bob");
	});

	it("cleans attachment names, paths and machines in the shared helpers", () => {
		assert.equal(cleanAttachmentName("  ab.txt  "), "ab.txt");
		assert.equal(cleanAttachmentPath("  /tmp/a b.txt  "), "/tmp/a b.txt");
		assert.equal(cleanAttachmentMachine("  machine-1  "), "machine-1");
		assert.throws(() => cleanAttachmentName(""), /needs a name/);
		assert.throws(() => cleanAttachmentName("a/b"), /slashes/);
		assert.throws(() => cleanAttachmentPath("relative/path"), /full path/);
		assert.throws(() => cleanAttachmentMachine(""), /needs a machine/);
	});
});

describe("who may write", () => {
	it("lets a Viewer read the board and gives no write tick; a Participant writes", async () => {
		await setRole(first, ann, "viewer");
		await setRole(first, bob, "participant");
		const card = await addCard(bob, first, "Bob's card", { column: "todo" });
		assert.deepEqual((await columns(ann, first)).todo, [card.card]);
		await onBoard(ann, first, async (board) => {
			assert.equal(withTicks(board, "write"), undefined);
		});
		// Taking the role away closes the board entirely.
		await setRole(first, ann, "none");
		await assert.rejects(
			() =>
				as(ann, async (ctx) => {
					const board = await ctx.get(Kanban, { session: first });
					board.release();
				}),
			/forbidden|denied|kanban/i,
		);
	});
});

describe("validating cards", () => {
	it("refuses empty titles, too-long titles and notes, and a change with nothing to change", async () => {
		await assert.rejects(() => addCard(owner, first, "   "), /needs a title/i);
		await assert.rejects(() => addCard(owner, first, "x".repeat(201)), /at most 200/i);
		await assert.rejects(() => addCard(owner, first, "notes", { notes: "x".repeat(8001) }), /at most 8000/i);
		const card = await addCard(owner, first, "ok", { notes: "first" });
		await onBoard(owner, first, async (board, ctx) => {
			const write = withTicks(board, "write")!;
			await assert.rejects(() => write.update({ card: card.card }, ctx), /give a title/i);
			const cleared = await write.update({ card: card.card, notes: "" }, ctx);
			assert.equal(cleared.card.notes, "");
		});
	});

	it("cleans titles and notes in the shared helpers", () => {
		assert.equal(cleanTitle("  a\n\tb  "), "a b");
		assert.equal(cleanNotes(" a\r\nb\u0007c "), "a\nbc");
		assert.throws(() => cleanTitle("  "), /needs a title/);
		assert.throws(() => cleanTitle("x".repeat(201)), /at most 200/);
		assert.throws(() => cleanNotes("x".repeat(8001)), /at most 8000/);
	});
});
