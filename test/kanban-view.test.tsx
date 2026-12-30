// Browser tests for the kanban pane: live columns, card sheet actions, live role changes, narrow tabs in Simplified
// Chinese, drag and drop, and attachment upload, read-only view and removal.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { KanbanPane } from "../kanban-pane.tsx";

async function boardSession(page: ComponentPage): Promise<SessionId> {
	const workspace = await page.things.makeWorkspace({
		kind: "pi.sessions.session" as never,
		workspace: page.team,
		name: "Board session",
		input: { model: null, shared: true },
		by: { kind: "system", as: "owner" },
	});
	return workspace as unknown as SessionId;
}

function Frame({ session }: { readonly session: SessionId }) {
	return (
		<div style={{ display: "flex", flexDirection: "column", height: "100vh", width: "100vw" }}>
			<KanbanPane session={session} />
		</div>
	);
}

async function settle(page: ComponentPage): Promise<void> {
	await page.loaded();
	await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function cardsIn(column: string): HTMLButtonElement[] {
	return [...document.querySelectorAll<HTMLButtonElement>(`[data-kanban-column="${column}"] [data-kanban-card]`)];
}

it("adds, edits, moves, completes, reopens and deletes a card, and follows a role change", async () => {
	const page = await componentPage({ as: "editor" });
	const session = await boardSession(page);
	page.render(<Frame session={session} />);
	await page.screen.findByText("This session's board");
	for (const column of ["inbox", "todo", "doing", "done"]) {
		assert.ok(document.querySelector(`[data-kanban-column="${column}"]`), `the ${column} column shows`);
	}

	// Add to Todo.
	await page.user.click(await page.screen.findByRole("button", { name: "Add card to Todo" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "Card title" }), "First card");
	await page.user.click(page.screen.getByRole("button", { name: "Add" }));
	await waitFor(() => assert.equal(cardsIn("todo").length, 1));
	await waitFor(() => assert.equal(document.querySelector("[data-kanban-add-form]"), null));
	await settle(page);
	assert.equal(cardsIn("todo")[0]!.textContent, "First card");

	// Edit its title and notes in the card sheet, and save.
	await page.user.click(cardsIn("todo")[0]!);
	const titleInput = await page.screen.findByRole("textbox", { name: "Title" });
	await page.user.clear(titleInput);
	await page.user.type(titleInput, "First card edited");
	const notesInput = await page.screen.findByRole("textbox", { name: "Notes" });
	await page.user.type(notesInput, "Some details");
	await page.user.click(page.screen.getByRole("button", { name: "Save" }));
	await settle(page);
	await waitFor(() => assert.equal(cardsIn("todo")[0]?.textContent?.startsWith("First card edited"), true));
	assert.equal(cardsIn("todo")[0]?.textContent?.includes("Some details"), true);

	// Move to Doing through the column picker.
	await page.user.click(document.querySelector<HTMLButtonElement>('[data-kanban-move="doing"]')!);
	await settle(page);
	await waitFor(() => assert.equal(cardsIn("doing").length, 1));
	assert.equal(cardsIn("todo").length, 0);

	// Complete moves it to Done; Reopen returns it to Todo.
	await page.user.click(page.screen.getByRole("button", { name: "Complete" }));
	await settle(page);
	await waitFor(() => assert.equal(cardsIn("done").length, 1));
	await page.user.click(page.screen.getByRole("button", { name: "Reopen" }));
	await settle(page);
	await waitFor(() => assert.equal(cardsIn("todo").length, 1));

	// The sheet is still open. A Viewer role live strips the writing controls; the sheet turns read-only.
	await settle(page);
	assert.ok(document.querySelector("[data-kanban-title-input]"));
	await page.setRole("viewer");
	await waitFor(() => assert.equal(document.querySelector('[data-kanban-add="todo"]'), null));
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-readonly]")));
	assert.equal(document.querySelector("[data-kanban-title-input]"), null);

	// Back to Editor: writing controls return; delete asks twice.
	await page.setRole("editor");
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-title-input]")));
	await settle(page);
	await page.user.click(page.screen.getByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(document.querySelector("[data-kanban-sheet]"), null));
	await settle(page);
	await page.user.click(cardsIn("todo")[0]!);
	const remove = await page.screen.findByRole("button", { name: "Delete" });
	await page.user.click(remove);
	await page.user.click(await page.screen.findByRole("button", { name: "Delete this card?" }));
	await settle(page);
	await waitFor(() => assert.equal(cardsIn("todo").length, 0));
	await waitFor(() => assert.equal(document.querySelector("[data-kanban-sheet]"), null));
});

it("shows tabs and one column at a time on a phone, in Simplified Chinese", async () => {
	const page = await componentPage({
		as: "editor",
		language: "zh-Hans",
		viewport: { width: 390, height: 844, phone: true },
	});
	const session = await boardSession(page);
	page.render(<Frame session={session} />);
	await page.screen.findByText("本会话的看板");
	const tabs = [...document.querySelectorAll<HTMLButtonElement>("[data-kanban-tab]")];
	assert.deepEqual(
		tabs.map((tab) => tab.getAttribute("data-kanban-tab")),
		["inbox", "todo", "doing", "done"],
	);
	assert.ok(
		tabs.every((tab) => getComputedStyle(tab).display !== "none"),
		"the tabs show on a phone",
	);
	assert.match(document.querySelector('[data-kanban-tab="inbox"]')?.textContent ?? "", /Inbox/);
	assert.match(document.querySelector('[data-kanban-tab="todo"]')?.textContent ?? "", /Todo/);
	assert.match(document.querySelector('[data-kanban-tab="doing"]')?.textContent ?? "", /Doing/);
	assert.match(document.querySelector('[data-kanban-tab="done"]')?.textContent ?? "", /Done/);
	const inbox = document.querySelector<HTMLElement>('section[data-column="inbox"]')!;
	const todo = document.querySelector<HTMLElement>('section[data-column="todo"]')!;
	assert.notEqual(getComputedStyle(inbox).display, "none");
	assert.equal(getComputedStyle(todo).display, "none");
	await page.user.click(tabs[1]!);
	await waitFor(() => assert.notEqual(getComputedStyle(todo).display, "none"));
	assert.equal(getComputedStyle(inbox).display, "none");
	assert.equal(document.querySelector('[data-kanban-add="todo"]')?.getAttribute("aria-label"), "向 Todo 添加卡片");
});

it("drags cards to reorder a column and drop them into another column", async () => {
	const page = await componentPage({ as: "editor" });
	const session = await boardSession(page);
	page.render(<Frame session={session} />);
	await page.screen.findByText("This session's board");
	const add = async (title: string) => {
		await page.user.click(await page.screen.findByRole("button", { name: "Add card to Todo" }));
		await page.user.type(await page.screen.findByRole("textbox", { name: "Card title" }), title);
		await page.user.click(page.screen.getByRole("button", { name: "Add" }));
		await waitFor(() => assert.equal(document.querySelector("[data-kanban-add-form]"), null));
		await settle(page);
	};
	await add("Drag A");
	await add("Drag B");
	await add("Drag C");
	const titles = (column: string) =>
		cardsIn(column).map((card) => card.querySelector("[class*='cardTitle']")?.textContent ?? "");
	assert.deepEqual(titles("todo"), ["Drag A", "Drag B", "Drag C"]);

	// Drag A below C inside Todo: B, C, A.
	const a = cardsIn("todo")[0]!;
	const c = cardsIn("todo")[2]!;
	const cBox = c.getBoundingClientRect();
	await page.user.mouse.move(a);
	await page.user.mouse.down();
	await page.user.mouse.move({ x: cBox.left + cBox.width / 2, y: cBox.top + 8 });
	await page.user.mouse.move({ x: cBox.left + cBox.width / 2, y: cBox.bottom - 2 });
	await settle(page);
	assert.ok(document.querySelector("[data-kanban-ghost]"), "a floating copy follows the pointer");
	assert.ok(document.querySelector('[data-kanban-drop-line="todo"]'), "a line shows where it lands");
	assert.equal(document.querySelector("[data-kanban-board]")?.getAttribute("data-dragging"), "true");
	await page.user.mouse.up();
	await settle(page);
	await waitFor(() => assert.deepEqual(titles("todo"), ["Drag B", "Drag C", "Drag A"]));
	assert.equal(document.querySelector("[data-kanban-ghost]"), null);
	assert.equal(document.querySelector("[data-kanban-sheet]"), null, "a drag does not open the card sheet");

	// Drag B into Doing, which is empty.
	const b = cardsIn("todo")[0]!;
	const doing = document.querySelector<HTMLElement>('section[data-column="doing"]')!;
	const dBox = doing.getBoundingClientRect();
	await page.user.mouse.move(b);
	await page.user.mouse.down();
	await page.user.mouse.move({ x: b.getBoundingClientRect().left + 20, y: b.getBoundingClientRect().top + 15 });
	await page.user.mouse.move({ x: dBox.left + dBox.width / 2, y: dBox.top + 100 });
	await settle(page);
	assert.ok(document.querySelector('[data-kanban-drop-line="doing"]'), "the target column shows its line");
	await page.user.mouse.up();
	await settle(page);
	await waitFor(() => assert.deepEqual(titles("doing"), ["Drag B"]));
	assert.deepEqual(titles("todo"), ["Drag C", "Drag A"]);

	// Clicking a card still opens its sheet, and the grip alone does not.
	await page.user.click(cardsIn("todo")[0]!);
	await page.screen.findByRole("dialog", { name: "Card details" });
});

it("uploads an attachment onto a card, shows it on the card face, and removes it", async () => {
	const page = await componentPage({ as: "editor" });
	const session = await boardSession(page);
	page.render(<Frame session={session} />);
	await page.screen.findByText("This session's board");

	// Add a card to Inbox and open its sheet.
	await page.user.click(await page.screen.findByRole("button", { name: "Add card to Inbox" }));
	await page.user.type(await page.screen.findByRole("textbox", { name: "Card title" }), "With a file");
	await page.user.click(page.screen.getByRole("button", { name: "Add" }));
	await waitFor(() => assert.equal(document.querySelector("[data-kanban-add-form]"), null));
	await settle(page);
	await page.user.click(cardsIn("inbox")[0]!);
	await page.screen.findByRole("textbox", { name: "Title" });

	// Pick a file once the upload control is ready: its change uploads the file to the session's uploads folder and
	// records it on the card.
	const input = document.querySelector<HTMLInputElement>("[data-kanban-attachment-input]");
	assert.ok(input, "the sheet has an attachment input for a writer");
	const uploadButton = (): HTMLButtonElement | undefined =>
		[...document.querySelectorAll<HTMLButtonElement>("[data-kanban-attachments] button")].find(
			(button) => button.textContent?.trim() === "Upload files",
		);
	await waitFor(() => assert.equal(uploadButton()?.disabled, false), { timeout: 20_000 });
	const transfer = new DataTransfer();
	transfer.items.add(new File(["hello world\n"], "hello.txt", { type: "text/plain" }));
	Object.defineProperty(input, "files", { configurable: true, value: transfer.files });
	input.dispatchEvent(new Event("change", { bubbles: true }));
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-attachment]")), { timeout: 5_000 });
	const row = document.querySelector<HTMLElement>("[data-kanban-attachment]")!;
	assert.match(row.textContent ?? "", /hello\.txt/);
	assert.match(row.textContent ?? "", /12 B/);
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-attachment-count]")), { timeout: 5000 });

	// A Viewer sees the attachment (downloadable) with no upload input and no Remove button.
	await page.setRole("viewer");
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-readonly]")));
	assert.equal(document.querySelector("[data-kanban-attachment-input]"), null);
	assert.ok(document.querySelector("[data-kanban-attachment]"));
	assert.equal(document.querySelector('[aria-label="Remove hello.txt"]'), null);

	// Back as an Editor, remove the attachment from the card.
	await page.setRole("editor");
	await waitFor(() => assert.ok(document.querySelector("[data-kanban-attachment-input]")));
	await settle(page);
	await page.user.click(await page.screen.findByRole("button", { name: "Remove hello.txt" }));
	await waitFor(() => assert.equal(document.querySelector("[data-kanban-attachment]"), null), { timeout: 5000 });
	assert.equal(document.querySelector("[data-kanban-attachment-count]"), null);
});
