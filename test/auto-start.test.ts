// After-run auto-start on a real session worker: cards an agent leaves in Todo start when its run answers, and a run
// that finishes one card is followed by another wake for the next card. The server wake path is covered in
// auto-start-server.test.ts.

import assert from "node:assert/strict";
import { after, afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Kanban } from "../contract.ts";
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

type CardRow = { readonly card: string; readonly title: string; readonly notes: string; readonly claimedBy: string };

/** The board's todo, doing and done cards, read as the machine's owner. */
async function readBoard(): Promise<{
	readonly todo: readonly CardRow[];
	readonly doing: readonly CardRow[];
	readonly done: readonly CardRow[];
}> {
	const owner = await machineOwner(t, context);
	return (await t.client(owner, context)).root(async (ctx) => {
		const board = await ctx.get(Kanban, { session: h.session });
		const watches = await Promise.all([board.todo.watch(ctx), board.doing.watch(ctx), board.done.watch(ctx)]);
		try {
			return {
				todo: watches[0]!.value.rows,
				doing: watches[1]!.value.rows,
				done: watches[2]!.value.rows,
			};
		} finally {
			await Promise.all(watches.map((watch) => watch.stop()));
			board.release();
		}
	}, context);
}

/** Polls `read` until `done` holds, or fails after `ms`. */
async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string, ms = 20_000): Promise<T> {
	const deadline = Date.now() + ms;
	for (;;) {
		const value = await read();
		if (done(value)) return value;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/** A codemode script that claims the top Todo card and completes it with `note`, answering which card. */
function claimAndComplete(note: string) {
	return fauxAssistantMessage(
		[
			fauxToolCall("codemode", {
				code:
					"const claimed = await tools.kanban__tools__claim({}); " +
					`if (claimed.card) await tools.kanban__tools__complete({ card: claimed.card.card, notes: ${JSON.stringify(note)} }); ` +
					"return { card: claimed.card?.card ?? null };",
			}),
		],
		{ stopReason: "toolUse" },
	);
}

/** Waits until the test worker has no run, afterRun task or queued input left. */
async function idle(): Promise<void> {
	await (await h.harness(context)).durable.waitForIdle(within("the auto-started run", context));
}

it("starts cards an agent leaves in Todo, one after another, when each run answers", async () => {
	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code:
						'const a = await tools.kanban__tools__add({ title: "First", column: "todo" }); ' +
						'const b = await tools.kanban__tools__add({ title: "Second", column: "todo" }); ' +
						"return { a: a.card.card, b: b.card.card };",
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Queued both.")]),
		claimAndComplete("First done"),
		fauxAssistantMessage([fauxText("First finished.")]),
		claimAndComplete("Second done"),
		fauxAssistantMessage([fauxText("Second finished.")]),
	]);
	assert.equal((await h.ask("Put two tasks in Todo.", context)).status, "done");
	const board = await waitFor(
		readBoard,
		({ todo, doing, done }) => todo.length === 0 && doing.length === 0 && done.length === 2,
		"both queued cards picked up after runs answered",
	);
	assert.deepEqual(board.done.map((card) => card.title).sort(), ["First", "Second"]);
	assert.deepEqual(board.done.map((card) => card.notes).sort(), ["First done", "Second done"]);
	await idle();
});
