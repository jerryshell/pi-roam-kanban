// Worker behavior on a real session with the faux model: the kanban prompt section, code-mode tools, exact-index move,
// and per-session boards.

import assert from "node:assert/strict";
import { after, afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

const PLUGIN = await pluginCopy();
after(removePluginCopy);

let t: TestServer;
let h: TestHarness;

beforeEach(async () => {
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [PLUGIN] }, context);
});

afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

type Summary = { card: string; title: string; hasNotes: boolean };
type Listing = { todo: Summary[]; done: Summary[] };
type CardOut = { card: string; title: string; notes: string; column: string; claimedBy: string; doneAt: number };
type Out = {
	first: CardOut;
	second: CardOut;
	listed: Listing;
	claimed: CardOut;
	done: CardOut;
	remaining: Listing & { inbox: Summary[]; doing: Summary[] };
};

/** The JSON value the first codemode tool result carried. */
function toolResultJson(): Out {
	const result = h.results()[0];
	assert.ok(result !== undefined, "a tool result arrived");
	const text = result.text;
	return JSON.parse(text.slice(text.indexOf("{"))) as Out;
}

it("gives the agent the kanban tools and the section about idle work and subagents", async () => {
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: [
						'const first = await tools.kanban__tools__add({ title: "Write the guide", column: "todo", notes: "Cover setup" });',
						'const second = await tools.kanban__tools__add({ title: "Add tests", column: "todo" });',
						"const listed = await tools.kanban__tools__list({});",
						"const claimed = await tools.kanban__tools__claim({});",
						'const done = await tools.kanban__tools__complete({ card: claimed.card.card, notes: "Guide written" });',
						"const remaining = await tools.kanban__tools__list({});",
						'await tools.kanban__tools__move({ card: second.card.card, column: "inbox" });',
						"return { first: first.card, second: second.card, listed, claimed: claimed.card, done: done.card, remaining };",
					].join(" "),
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Done.")]),
	]);
	assert.equal((await h.ask("Work on the board.", context)).status, "done");
	const sections = h.sections();
	const guide = sections.get("kanban");
	assert.ok(guide !== undefined, "the kanban section is in the prompt");
	assert.match(guide, /four columns: Inbox, Todo, Doing, and Done/);
	assert.match(guide, /claim the top card of Todo/);
	assert.match(guide, /subagent/);
	assert.match(guide, /freely operate the board/);
	assert.match(guide, /attachments/);
	assert.ok(sections.has("senders"), "the usual sections are still there");

	const out = toolResultJson();
	assert.equal(out.first.title, "Write the guide");
	assert.equal(out.first.notes, "Cover setup");
	assert.equal(out.first.column, "todo");
	assert.equal(out.second.column, "todo");
	assert.deepEqual(
		out.listed.todo.map((card) => card.card),
		[out.first.card, out.second.card],
	);
	assert.equal(out.listed.todo[0].hasNotes, true);
	assert.equal(out.claimed.card, out.first.card);
	assert.equal(out.claimed.claimedBy, "Pi");
	assert.equal(out.claimed.notes, "Cover setup");
	assert.equal(out.done.column, "done");
	assert.equal(out.done.notes, "Guide written");
	assert.ok(out.done.doneAt > 0);
	assert.deepEqual(
		out.remaining.todo.map((card) => card.card),
		[out.second.card],
	);
	assert.deepEqual(
		out.remaining.done.map((card) => card.card),
		[out.first.card],
	);
});

it("creates an empty board for another session's agent", async () => {
	// A second harness is a second session of the same server: its board is its own.
	const other = await testHarness(t, { plugins: [PLUGIN] }, context);
	try {
		other.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code: "return await tools.kanban__tools__list({});",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Empty.")]),
		]);
		assert.equal((await other.ask("What is on my board?", context)).status, "done");
		const result = other.results()[0]!;
		const listed = JSON.parse(result.text.slice(result.text.indexOf("{")));
		assert.deepEqual(listed, { inbox: [], todo: [], doing: [], done: [] });
	} finally {
		await other.close(context);
	}
});

it("places a card at an exact index with the move tool's index", async () => {
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code: [
						'const a = await tools.kanban__tools__add({ title: "A", column: "todo" });',
						'const b = await tools.kanban__tools__add({ title: "B", column: "todo" });',
						'const c = await tools.kanban__tools__add({ title: "C", column: "todo" });',
						"const moved = await tools.kanban__tools__move({ card: c.card.card, index: 0 });",
						"const listed = await tools.kanban__tools__list({ column: 'todo' });",
						'const intoDone = await tools.kanban__tools__move({ card: a.card.card, column: "done", index: 0 });',
						'await tools.kanban__tools__move({ card: b.card.card, column: "inbox" });',
						'await tools.kanban__tools__move({ card: c.card.card, column: "inbox" });',
						"return { a: a.card.card, b: b.card.card, c: c.card.card, moved: moved.card, order: listed.todo.map((x) => x.card), intoDone: intoDone.card };",
					].join(" "),
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Placed.")]),
	]);
	assert.equal((await h.ask("Order the board.", context)).status, "done");
	const result = h.results()[0]!;
	const out = JSON.parse(result.text.slice(result.text.indexOf("{"))) as {
		a: string;
		b: string;
		c: string;
		moved: { card: string; position: number; column: string };
		order: string[];
		intoDone: { column: string; doneAt: number };
	};
	assert.equal(out.moved.column, "todo");
	assert.equal(out.moved.position, 0);
	assert.deepEqual(out.order, [out.c, out.a, out.b]);
	assert.equal(out.intoDone.column, "done");
	assert.ok(out.intoDone.doneAt > 0);
});
