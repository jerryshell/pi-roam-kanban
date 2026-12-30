// After-run auto-start on a session worker. When the main conversation's run answers, a Durable task checks this
// session's board and, while Todo has cards, queues the plugin wake input so the next run claims the top card.
// A per-conversation `auto-state` document stores the todo signature the task last started, which prevents a second
// wake for unchanged todo; an empty todo clears it. The server wake handles a person's write while the agent is idle.
// This hook handles runs that end with todo cards left.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineDoc,
	defineExtension,
	defineTask,
	type Extension,
	GenerationTask,
	hook,
	hookTask,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings as SessionSettingsValue } from "@earendil-works/pi-roam/v1/worker/harness";
import { Kanban } from "./contract.ts";
import { kanbanPlugin } from "./plugin.ts";
import { AUTO_AUTHOR, WAKE_TEXT } from "./wake.ts";

/**
 * Per conversation: the todo signature the worker after-run task last started a wake for. Empty means none. Stored so
 * restarts keep the loop guard.
 */
const AutoStateDoc = defineDoc<{ lastSignature: string }>({
	kind: kanbanPlugin.id("auto-state"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ lastSignature: "" }),
	checkpointWhen: () => true,
});

/** The terminal state every ending of the auto-wake task commits. */
const COMPLETED = {
	status: "terminal",
	outcome: { status: "completed", result: null },
} as const;

/** Extension installed in every conversation of `session`: after-run hook and auto-wake task. */
export function kanbanAutoExtension(
	session: SessionId,
	harness: { readonly value: Pick<OpenHarness, "submit"> | undefined },
	settings: { readonly value: SessionSettingsValue | undefined | null },
): Extension {
	const Wake = autoWakeTask(session, harness);
	return defineExtension({
		name: kanbanPlugin.id("auto"),
		tasks: [Wake],
		hooks: [
			hook(GenerationTask, {
				afterRun: async (_run, api, _context) => {
					const current = settings.value;
					if (current === null || current === undefined || !current.known || current.ended) return undefined;
					// Only the main conversation starts tasks. A subagent answer returns to its owner, whose own run ends
					// afterwards and checks the board then.
					if (conversationKey(api.conversationId) !== current.main) return undefined;
					return { tasks: [hookTask(Wake, null)] };
				},
			}),
		],
	});
}

/** Durable task that checks the board after a main run and queues the wake input for the next run when needed. */
function autoWakeTask(session: SessionId, harness: { readonly value: Pick<OpenHarness, "submit"> | undefined }) {
	return defineTask<null, { phase: "check" }, null>({
		name: kanbanPlugin.id("auto-wake"),
		version: 1,
		initial: () => ({ phase: "check" }),
		phases: {
			check: async (_task, runtime, context) => {
				let todo: string[];
				try {
					todo = await chord(async (ctx) => {
						const held = await ctx.get(Kanban, { session });
						const watch = await held.todo.watch(ctx);
						try {
							return watch.value.rows.map((card) => card.card);
						} finally {
							await watch.stop();
							held.release();
						}
					}, context);
				} catch (error) {
					if (context.abortSignal?.aborted === true) throw error;
					runtime.report(error);
					await runtime.commit(() => COMPLETED, context);
					return;
				}
				if (todo.length === 0) {
					// Empty todo: clear the last started signature so a card returning to Todo later wakes again.
					await runtime.commit(async (tx) => {
						const doc = await tx.doc(AutoStateDoc, runtime.conversationId);
						doc.lastSignature = "";
						return COMPLETED;
					}, context);
					return;
				}
				const signature = todo.join(",");
				const state = await runtime.snapshot(AutoStateDoc, runtime.conversationId, context);
				if (state?.lastSignature === signature) {
					// This exact todo state was already started, so a run with no board change does not loop.
					await runtime.commit(() => COMPLETED, context);
					return;
				}
				const open = harness.value;
				if (open === undefined) {
					await runtime.commit(() => COMPLETED, context);
					return;
				}
				try {
					await open.submit(
						undefined,
						{
							text: WAKE_TEXT,
							author: AUTO_AUTHOR,
							// The task's id makes a retry after a crash place the same input once.
							requestId: `kanban-auto:${runtime.taskId}`,
							whenBusy: "followUp",
						},
						context,
					);
				} catch (error) {
					if (context.abortSignal?.aborted === true) throw error;
					runtime.report(error);
					await runtime.commit(() => COMPLETED, context);
					return;
				}
				await runtime.commit(async (tx) => {
					const doc = await tx.doc(AutoStateDoc, runtime.conversationId);
					doc.lastSignature = signature;
					return COMPLETED;
				}, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}
