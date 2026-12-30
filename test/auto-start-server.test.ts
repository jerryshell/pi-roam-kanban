// Server wake path on the real server: a person adds a card to Todo while the session agent is idle, the server wake
// input starts a run, and the codemode script claims and completes the card.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type SessionId,
	sessionOf,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Kanban } from "../contract.ts";
import { pluginCopy, removePluginCopy } from "./plugin-copy.ts";

const PLUGIN = await pluginCopy();
after(removePluginCopy);

let t: TestServer;
let owner: PagePerson;
let session: SessionId;
let folder: FolderPath;

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "pi-roam-kanban-auto-")));
	t = await testServer({ plugins: [PLUGIN, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(
		t,
		{
			workspace: pi,
			by: owner,
			script: [
				callAnswer("codemode", {
					code:
						"const claimed = await tools.kanban__tools__claim({}); " +
						'if (claimed.card) await tools.kanban__tools__complete({ card: claimed.card.card, notes: "Auto done" }); ' +
						"return { card: claimed.card?.card ?? null };",
				}),
				"Auto finished.",
			],
		},
		context,
	);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { workspace } = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: pi,
				name: "Auto session",
				input: { model, location: null },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return sessionOf(workspace);
	}, context);
});

afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

type CardRow = { readonly card: string; readonly title: string; readonly notes: string; readonly claimedBy: string };

async function boardState(): Promise<{
	readonly todo: readonly CardRow[];
	readonly done: readonly CardRow[];
}> {
	return (await t.client(owner, context)).root(async (ctx) => {
		const board = await ctx.get(Kanban, { session });
		const watches = await Promise.all([board.todo.watch(ctx), board.done.watch(ctx)]);
		try {
			return { todo: watches[0]!.value.rows, done: watches[1]!.value.rows };
		} finally {
			await Promise.all(watches.map((watch) => watch.stop()));
			board.release();
		}
	}, context);
}

it("starts a card added to Todo by a person when the session agent is idle", async () => {
	await (await t.client(owner, context)).root(async (ctx) => {
		const board = await ctx.get(Kanban, { session });
		try {
			const write = withTicks(board, "write");
			assert.ok(write !== undefined, "the owner writes the session's board");
			await write.add({ title: "Start me", column: "todo" }, ctx);
		} finally {
			board.release();
		}
	}, context);
	const deadline = Date.now() + 30_000;
	for (;;) {
		const state = await boardState();
		if (state.todo.length === 0 && state.done.length === 1) {
			assert.equal(state.done[0]!.title, "Start me");
			assert.equal(state.done[0]!.notes, "Auto done");
			assert.equal(state.done[0]!.claimedBy, "Pi");
			break;
		}
		if (Date.now() > deadline) {
			assert.fail(`timed out waiting for the auto-started card: ${JSON.stringify(state)}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	// A moment later the board is unchanged and the next run didn't loop.
	await new Promise((resolve) => setTimeout(resolve, 800));
	const after = await boardState();
	assert.deepEqual(
		{ todo: after.todo.length, done: after.done.map((card) => card.title) },
		{ todo: 0, done: ["Start me"] },
	);
});
