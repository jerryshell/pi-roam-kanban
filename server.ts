// Server facet: serves KanbanStore and the per-session Kanban remote object, admits present people and session agents,
// wakes an idle session agent after a person puts a card in Todo, cleans up on SessionRemoved, and serves the kanban
// tools switches.

import { randomBytes } from "node:crypto";
import {
	type Admission,
	type Admit,
	allow,
	BACKGROUND_CONTEXT,
	defineFacet,
	deny,
	epochNow,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo, ServerRuntime, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { KANBAN_SWITCHES, Kanban, KanbanToolsKind } from "./contract.ts";
import { kanbanPlugin } from "./plugin.ts";
import { KanbanStore, serveStore } from "./store.ts";
import { AUTO_AUTHOR, WAKE_TEXT } from "./wake.ts";

/** The kanban tools' switches, a value per thing (`switchesValue`). */
const KanbanSwitches = kanbanPlugin.thingValue(KanbanToolsKind, "switches", switchesValue(KANBAN_SWITCHES));

/** Workspace ticks held by Participants and above. A Participant has Request; editors also hold make, move, rename, hide and share. */
const WRITE_TICKS = ["request", "make", "move", "rename", "hide", "share"] as const;

const READ = allow({});
const WRITE = allow({ granted: ["write"] });
const NOT_HERE: Admission<never> = deny("kanban: no session of yours there");

/**
 * Kanban admission. Only present people and agents of the session are let in. People at Participant or above and the
 * session's own agents get the `write` tick; a Viewer gets read only. Admission reads the caller's live role at the
 * session, so a removed role closes holds and withdraws writes at once.
 */
const admitKanban: Admit<typeof Kanban, PiRoamPrincipal> = ({ session }, principal, self) => {
	const caller = callerOfPrincipal(principal);
	const kind = self.get(WorkspaceKindOf, { workspace: session }).kind;
	return self.derive([kind, givesTo(self, session, caller)], ([of, answers]) => {
		// `session` is the caller's text: an inherited property of the answers object is no row.
		if (of !== SessionWorkspace.name || !Object.hasOwn(answers, session)) return NOT_HERE;
		const ticks = answers[session]!.ticks;
		return WRITE_TICKS.some((tick) => ticks.includes(tick)) ? WRITE : READ;
	});
};

/**
 * Starts Todo work on `session` when its agent is idle. Checks that Todo still has a card and the main
 * conversation is idle, then sends the plugin wake input through SessionControl. Called after a person's board write.
 * A busy agent is left to the worker after-run task. Fire and forget: a board write never waits on the worker or fails
 * because the session ended.
 */
function wakeWhenIdle(runtime: { readonly value: ServerRuntime }, session: SessionId, now: number): Promise<void> {
	return runtime.value.host
		.root(async (root) => {
			const store = await root.get(KanbanStore, {});
			if (!(await store.hasTodo({ session }, root))) return;
			const control = await root.get(SessionControl, { session });
			const answer = await control.answer({ entries: 1 }, root);
			if (answer.state !== "idle") return;
			await control.send(
				{
					text: WAKE_TEXT,
					author: AUTO_AUTHOR,
					requestId: `kanban-auto:${session}:${now}:${randomBytes(4).toString("hex")}`,
					whenBusy: "followUp",
				},
				root,
			);
		}, BACKGROUND_CONTEXT)
		.catch((error) => {
			// The host closed while the check was under way (server shutdown or a test ending): nothing to report.
			if (typeof error === "object" && error !== null && "code" in error && error.code === "released") return;
			reportError("kanban: auto-starting Todo tasks", error, BACKGROUND_CONTEXT);
		});
}

/** Serves `Kanban` on `host`; answers a function forgetting a removed session's wake bookkeeping. */
function serveKanban(host: Parameters<typeof serveStore>[0]): (session: SessionId) => void {
	/** Sessions with a wake check under way, and when each last checked. Checks are throttled for 1.5 seconds per session. */
	const checking = new Set<SessionId>();
	const checkedAt = new Map<SessionId, number>();
	const wake = (runtime: { readonly value: ServerRuntime }, session: SessionId) => {
		const now = epochNow();
		if (checking.has(session) || now - (checkedAt.get(session) ?? 0) < 1_500) return;
		checking.add(session);
		checkedAt.set(session, now);
		void wakeWhenIdle(runtime, session, now).finally(() => {
			checking.delete(session);
		});
	};
	host.serve(
		Kanban,
		({ session }, principal, _admitted, self) => {
			const store = self.get(KanbanStore, {});
			const runtime = self.registry(ServerRuntime);
			const by = principal.kind === "person" ? principal.name : "Pi";
			// Only a person's write checks immediately. An agent tool call runs inside its own run, and the worker
			// after-run task starts leftover Todo cards once that run answers, without calling into a busy worker.
			const person = principal.kind === "person";
			return {
				inbox: self.list("inbox", [[store.cards.ofColumn, { session, column: "inbox" }]]).value,
				todo: self.list("todo", [[store.cards.ofColumn, { session, column: "todo" }]]).value,
				doing: self.list("doing", [[store.cards.ofColumn, { session, column: "doing" }]]).value,
				done: self.list("done", [[store.cards.ofColumn, { session, column: "done" }]]).value,
				add: async (args, ctx) => {
					const card = await store.add({ session, ...args, by }, ctx);
					if (person && card.column === "todo") wake(runtime, session);
					return { card };
				},
				update: async (args, ctx) => {
					const card = await store.update({ session, ...args }, ctx);
					if (person && card.column === "todo") wake(runtime, session);
					return { card };
				},
				placeAt: async (args, ctx) => {
					const card = await store.placeAt({ session, ...args }, ctx);
					if (person && card.column === "todo") wake(runtime, session);
					return { card };
				},
				claim: async (args, ctx) => ({ card: await store.claim({ session, ...args, by }, ctx) }),
				complete: async (args, ctx) => ({ card: await store.complete({ session, ...args }, ctx) }),
				attach: async (args, ctx) => ({ card: await store.attach({ session, ...args, by }, ctx) }),
				detach: async (args, ctx) => ({ card: await store.detach({ session, ...args }, ctx) }),
				remove: async (args, ctx) => ({ card: await store.remove({ session, ...args }, ctx) }),
			};
		},
		{ admit: admitKanban },
	);
	return (session) => {
		checking.delete(session);
		checkedAt.delete(session);
	};
}

export default defineFacet((host, self) => {
	serveToolSwitches(host, KanbanToolsKind, KANBAN_SWITCHES, KanbanSwitches);
	serveStore(host);
	const forget = serveKanban(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		forget(session);
		await (await ctx.get(KanbanStore, {})).clear({ session }, ctx);
	});
});
