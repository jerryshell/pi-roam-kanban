// Kanban board pane for one session (`SessionParts` side part, route ~side/kanban.board). Four live columns:
// Inbox, Todo, Doing, Done. Wide panes show columns side by side; narrow panes and
// phones show tabs over one column. Pointer events drive card dragging. The card sheet edits title and notes, manages
// attachments, moves and reorders cards, completes or reopens, and deletes; readers without write see a read-only view.
// Uploads and downloads use pi.files' Files remote object.

import { Button, IconButton, Input, TextArea } from "@earendil-works/elanor-react";
import { idOf, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import {
	type Access,
	AddIcon,
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	CheckIcon,
	CloseIcon,
	DeleteIcon,
	DownloadIcon,
	ErrorLine,
	type Held,
	NotAvailable,
	PersonIcon,
	SmartToyIcon,
	UndoIcon,
	UploadFileIcon,
	useAction,
	useHeld,
	useMessages,
	useThings,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type FormEvent, type PointerEvent as ReactPointerEvent, useEffect, useId, useRef, useState } from "react";
import {
	type Attachment,
	type Card,
	type CardId,
	COLUMNS,
	type Column,
	Kanban,
	MAX_ATTACHMENTS,
	MAX_CARDS,
	MAX_NOTES,
	MAX_TITLE,
} from "./contract.ts";
import styles from "./kanban.module.css";
import { messages } from "./messages.ts";

/** What the board pane reads of its session's board. */
const READ = ["inbox", "todo", "doing", "done"] as const;

type BoardHeld = Held<typeof Kanban, typeof READ>;
type BoardWrite = Access<typeof Kanban, "write">;
type BoardCards = Readonly<Record<Column, readonly Card[]>>;

/** Where a dragged card would land: a column and a 0-based index among the cards there without the dragged one. */
type DropTarget = { readonly column: Column; readonly index: number };

/** The floating copy of a dragged card, positioned inside the board pane. */
type DragVisual = {
	readonly card: Card;
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly target: DropTarget | null;
};

/** The pointer gesture in progress: a press becomes a drag once it moves past a few pixels. */
type DragSession = {
	readonly pointerId: number;
	readonly card: Card;
	readonly startX: number;
	readonly startY: number;
	x: number;
	y: number;
	readonly offsetX: number;
	readonly offsetY: number;
	readonly width: number;
	active: boolean;
	target: DropTarget | null;
	readonly capture: HTMLElement;
};

const DRAG_THRESHOLD = 6;

/** The column at the pointer (or the tab under it, placing at that column's bottom), and the insertion index there. */
function dropTargetAt(x: number, y: number, dragged: CardId): DropTarget | null {
	const over = document.elementFromPoint(x, y);
	const tab = over?.closest<HTMLElement>("[data-kanban-tab]");
	if (tab !== null && tab !== undefined) {
		const key = tab.getAttribute("data-kanban-tab");
		if (key !== null && (COLUMNS as readonly string[]).includes(key)) {
			const column = key as Column;
			const list = document.querySelector<HTMLElement>(`[data-kanban-column="${column}"]`);
			const count =
				list === null
					? 0
					: [...list.querySelectorAll<HTMLElement>("[data-kanban-card-el]")].filter(
							(el) => el.getAttribute("data-kanban-card-el") !== dragged,
						).length;
			return { column, index: Math.min(count, MAX_CARDS - 1) };
		}
	}
	let best: { readonly column: Column; readonly distance: number } | undefined;
	for (const section of document.querySelectorAll<HTMLElement>("[data-kanban-column-section]")) {
		const rect = section.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) continue;
		if (y < rect.top - 8 || y > rect.bottom + 8) continue;
		const column = section.getAttribute("data-kanban-column-section");
		if (column === null || !(COLUMNS as readonly string[]).includes(column)) continue;
		const distance = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
		if (best === undefined || distance < best.distance) best = { column: column as Column, distance };
	}
	if (best === undefined) return null;
	const list = document.querySelector<HTMLElement>(`[data-kanban-card-list="${best.column}"]`);
	if (list === null) return { column: best.column, index: 0 };
	let index = 0;
	for (const el of list.querySelectorAll<HTMLElement>("[data-kanban-card-el]")) {
		if (el.getAttribute("data-kanban-card-el") === dragged) continue;
		const rect = el.getBoundingClientRect();
		if (rect.height === 0) continue;
		if (y > rect.top + rect.height / 2) index++;
		else break;
	}
	return { column: best.column, index };
}

/** The one-line preview of a card's notes shown on its face. */
function previewOf(notes: string): string | undefined {
	return notes
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line !== "");
}

type Translate = (key: "columnInbox" | "columnTodo" | "columnDoing" | "columnDone") => string;

function labelOf(column: Column, t: Translate): string {
	switch (column) {
		case "inbox":
			return t("columnInbox");
		case "todo":
			return t("columnTodo");
		case "doing":
			return t("columnDoing");
		case "done":
			return t("columnDone");
	}
}

/** The pane for `session`: its own board, keyed by the session so nothing leaks between sessions. */
export function KanbanPane({ session }: { readonly session: SessionId }) {
	return <SessionBoard key={session} session={session} />;
}

function SessionBoard({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Kanban, { session }, READ);
	switch (hold.kind) {
		case "loading":
			return (
				<div className={styles.state} data-kanban-state="loading">
					<span className={styles.stateText}>{t("loading")}</span>
				</div>
			);
		case "unavailable":
			return (
				<div className={styles.state} data-kanban-state="unavailable">
					<NotAvailable />
				</div>
			);
		case "failed":
			return (
				<div className={styles.state} data-kanban-state="failed" role="alert">
					<ErrorLine text={hold.error} />
				</div>
			);
		case "ready":
			return <Board held={hold.held} session={session} />;
	}
}

function Board({ held, session }: { readonly held: BoardHeld; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const cards: BoardCards = {
		inbox: held.data.inbox.rows,
		todo: held.data.todo.rows,
		doing: held.data.doing.rows,
		done: held.data.done.rows,
	};
	const write = held.can.write;
	const [active, setActive] = useState<Column>("inbox");
	const [selectedId, setSelectedId] = useState<CardId | undefined>();
	const [drag, setDrag] = useState<DragVisual | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const dragRef = useRef<DragSession | null>(null);
	const suppressClick = useRef(false);
	const dropAction = useAction(write);
	const latest = useRef({ write, cards, action: dropAction, setActive });
	latest.current = { write, cards, action: dropAction, setActive };

	// Pointer moves and releases are followed on the window: a drag can leave the card, the column or the pane.
	useEffect(() => {
		const visualOf = (current: DragSession): DragVisual => {
			const bounds = rootRef.current?.getBoundingClientRect();
			return {
				card: current.card,
				left: current.x - current.offsetX - (bounds?.left ?? 0),
				top: current.y - current.offsetY - (bounds?.top ?? 0),
				width: current.width,
				target: current.target,
			};
		};
		const move = (event: PointerEvent) => {
			const current = dragRef.current;
			if (current === null || event.pointerId !== current.pointerId) return;
			if (!current.active) {
				const dx = event.clientX - current.startX;
				const dy = event.clientY - current.startY;
				if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
				current.active = true;
				try {
					current.capture.setPointerCapture(current.pointerId);
				} catch {
					// The pointer is already gone: the release handler clears the drag.
				}
			}
			event.preventDefault();
			current.x = event.clientX;
			current.y = event.clientY;
			current.target = dropTargetAt(event.clientX, event.clientY, current.card.card);
			setDrag(visualOf(current));
		};
		const finish = (event: PointerEvent, cancelled: boolean) => {
			const current = dragRef.current;
			if (current === null || event.pointerId !== current.pointerId) return;
			dragRef.current = null;
			try {
				current.capture.releasePointerCapture(current.pointerId);
			} catch {
				// Capture was never taken or the pointer is gone.
			}
			setDrag(null);
			if (!current.active) return;
			suppressClick.current = true;
			if (cancelled) return;
			const target = current.target;
			if (target === null) return;
			const { write: canWrite, cards: now, action, setActive: showColumn } = latest.current;
			if (canWrite === undefined) return;
			if (target.column !== current.card.column) showColumn(target.column);
			const source = now[current.card.column].findIndex((card) => card.card === current.card.card);
			if (target.column === current.card.column && target.index === source) return;
			void action.run((ctx) =>
				canWrite.placeAt(
					{
						card: current.card.card,
						column: target.column,
						index: Math.min(target.index, MAX_CARDS - 1),
					},
					ctx,
				),
			);
		};
		const up = (event: PointerEvent) => finish(event, false);
		const cancel = (event: PointerEvent) => {
			const current = dragRef.current;
			if (current === null || event.pointerId !== current.pointerId) return;
			finish(event, true);
		};
		const key = (event: KeyboardEvent) => {
			const current = dragRef.current;
			if (event.key !== "Escape" || current === null) return;
			event.preventDefault();
			dragRef.current = null;
			try {
				current.capture.releasePointerCapture(current.pointerId);
			} catch {
				// Capture was never taken or the pointer is gone.
			}
			setDrag(null);
			suppressClick.current = true;
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
		window.addEventListener("pointercancel", cancel);
		window.addEventListener("keydown", key);
		return () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			window.removeEventListener("pointercancel", cancel);
			window.removeEventListener("keydown", key);
		};
	}, []);

	const beginDrag = (event: ReactPointerEvent<HTMLElement>, card: Card) => {
		if (write === undefined || dragRef.current !== null) return;
		const target = event.target as HTMLElement;
		const handle = target.closest<HTMLElement>("[data-kanban-drag-handle]");
		// A mouse drags a card from anywhere on it; a finger or pen uses the grip, so a touch on the card still scrolls.
		if (event.pointerType === "mouse") {
			if (event.button !== 0) return;
		} else if (handle === null) {
			return;
		}
		const cardEl = target.closest<HTMLElement>("[data-kanban-card-el]");
		if (cardEl === null) return;
		const rect = cardEl.getBoundingClientRect();
		event.stopPropagation();
		suppressClick.current = false;
		dragRef.current = {
			pointerId: event.pointerId,
			card,
			startX: event.clientX,
			startY: event.clientY,
			x: event.clientX,
			y: event.clientY,
			offsetX: event.clientX - rect.left,
			offsetY: event.clientY - rect.top,
			width: rect.width,
			active: false,
			target: null,
			capture: handle ?? cardEl,
		};
	};

	const openCard = (id: CardId) => {
		// The click a browser sends after a drag's release belongs to the drag, not to opening the sheet.
		if (suppressClick.current) {
			suppressClick.current = false;
			return;
		}
		setSelectedId(id);
	};

	const total = cards.inbox.length + cards.todo.length + cards.doing.length + cards.done.length;
	const selected = selectedId === undefined ? undefined : findCard(cards, selectedId);
	const ghostPreview = drag === null ? undefined : previewOf(drag.card.notes);
	return (
		<div
			className={styles.root}
			data-dragging={drag === null ? undefined : "true"}
			data-kanban-board={session}
			ref={rootRef}
		>
			<header className={styles.header}>
				<div className={styles.heading}>
					<span className={styles.headIcon} aria-hidden="true">
						<ViewColumn2Icon />
					</span>
					<div className={styles.headText}>
						<span className={styles.title}>{t("title")}</span>
						<span className={styles.subtitle}>{t("subtitle")}</span>
					</div>
					{write === undefined ? <span className={styles.readOnly}>{t("readOnly")}</span> : null}
				</div>
				<span className={styles.total}>{t("columnCount", total)}</span>
			</header>
			<div className={styles.tabs} role="tablist" aria-label={t("title")}>
				{COLUMNS.map((column) => (
					<button
						aria-selected={active === column}
						className={styles.tab}
						data-active={active === column || undefined}
						data-drop-target={drag?.target?.column === column || undefined}
						data-kanban-tab={column}
						key={column}
						onClick={() => setActive(column)}
						role="tab"
						type="button"
					>
						<span aria-hidden="true" className={styles.dot} data-column={column} />
						<span className={styles.tabLabel}>{labelOf(column, t)}</span>
						<span className={styles.tabCount}>{cards[column].length}</span>
					</button>
				))}
			</div>
			<div className={styles.columns}>
				{COLUMNS.map((column) => (
					<ColumnView
						active={active === column}
						canDrag={write !== undefined}
						cards={cards[column]}
						column={column}
						dragCardId={drag?.card.card}
						dropIndex={drag?.target?.column === column ? drag.target.index : undefined}
						key={column}
						onDragStart={beginDrag}
						onOpen={(card) => openCard(card)}
						write={write}
					/>
				))}
			</div>
			{drag === null ? null : (
				<div
					aria-hidden="true"
					className={styles.dragGhost}
					data-kanban-ghost={drag.card.card}
					style={{ left: drag.left, top: drag.top, width: drag.width }}
				>
					<span className={styles.cardTitle}>{drag.card.title}</span>
					{ghostPreview === undefined ? null : <span className={styles.cardPreview}>{ghostPreview}</span>}
				</div>
			)}
			{dropAction.error === undefined ? null : (
				<div className={styles.boardError}>
					<ErrorLine text={dropAction.error} />
				</div>
			)}
			{selected === undefined ? null : (
				<CardSheet
					card={selected}
					cards={cards}
					key={selected.card}
					onClose={() => setSelectedId(undefined)}
					session={session}
					write={write}
				/>
			)}
		</div>
	);
}

function findCard(cards: BoardCards, id: CardId): Card | undefined {
	for (const column of COLUMNS) {
		const found = cards[column].find((card) => card.card === id);
		if (found !== undefined) return found;
	}
	return undefined;
}

function ColumnView({
	active,
	canDrag,
	cards,
	column,
	dragCardId,
	dropIndex,
	onDragStart,
	onOpen,
	write,
}: {
	readonly active: boolean;
	readonly canDrag: boolean;
	readonly cards: readonly Card[];
	readonly column: Column;
	readonly dragCardId: CardId | undefined;
	readonly dropIndex: number | undefined;
	readonly onDragStart: (event: ReactPointerEvent<HTMLElement>, card: Card) => void;
	readonly onOpen: (id: CardId) => void;
	readonly write: BoardWrite | undefined;
}) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const label = labelOf(column, t);
	// The drop line sits where the card would land, counted without the card being dragged.
	const items = [];
	let shown = 0;
	for (const card of cards) {
		const dragged = card.card === dragCardId;
		if (dropIndex !== undefined && !dragged && shown === dropIndex) {
			items.push(<div aria-hidden="true" className={styles.dropLine} data-kanban-drop-line={column} key="line" />);
		}
		if (!dragged) shown++;
		items.push(
			<CardItem
				canDrag={canDrag}
				card={card}
				dragging={dragged}
				key={card.card}
				onDragStart={onDragStart}
				onOpen={() => onOpen(card.card)}
			/>,
		);
	}
	if (dropIndex !== undefined && shown === dropIndex) {
		items.push(<div aria-hidden="true" className={styles.dropLine} data-kanban-drop-line={column} key="line-end" />);
	}
	return (
		<section
			aria-label={`${label} (${column})`}
			className={styles.column}
			data-active={active || undefined}
			data-column={column}
			data-drop-target={dropIndex !== undefined || undefined}
			data-kanban-column-section={column}
		>
			<header className={styles.columnHead}>
				<div className={styles.columnTitle}>
					<span aria-hidden="true" className={styles.dot} data-column={column} />
					<span className={styles.columnName}>{label}</span>
					<span className={styles.columnKey}>{column}</span>
					<span className={styles.columnCount}>{cards.length}</span>
				</div>
				{write === undefined ? null : (
					<IconButton
						aria-label={t("addCardTo", label)}
						className={styles.addButton}
						data-kanban-add={column}
						density="compact"
						hierarchy="tertiary"
						onClick={() => setAdding((open) => !open)}
						type="button"
					>
						<AddIcon />
					</IconButton>
				)}
			</header>
			{adding && write !== undefined ? (
				<AddCardForm column={column} onClose={() => setAdding(false)} write={write} />
			) : null}
			<div className={styles.cards} data-kanban-card-list={column} data-kanban-column={column}>
				{cards.length === 0 ? <p className={styles.empty}>{t("emptyColumn")}</p> : null}
				{items}
			</div>
		</section>
	);
}

function AddCardForm({
	column,
	onClose,
	write,
}: {
	readonly column: Column;
	readonly onClose: () => void;
	readonly write: BoardWrite;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const [title, setTitle] = useState("");
	const submit = async (event?: FormEvent) => {
		event?.preventDefault();
		const value = title.trim();
		if (value === "" || action.pending) return;
		const done = await action.run((ctx) => write.add({ title: value, column }, ctx));
		if (done.kind === "done") {
			setTitle("");
			onClose();
		}
	};
	return (
		<form className={styles.addForm} data-kanban-add-form={column} onSubmit={(event) => void submit(event)}>
			<Input
				aria-label={t("newCardPlaceholder")}
				autoFocus
				className={styles.addInput}
				maxLength={MAX_TITLE}
				onChange={(event) => setTitle(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						onClose();
					}
				}}
				placeholder={t("newCardPlaceholder")}
				value={title}
			/>
			<div className={styles.addActions}>
				<Button density="compact" hierarchy="tertiary" onClick={onClose} type="button">
					{t("cancel")}
				</Button>
				<Button density="compact" disabled={title.trim() === ""} pending={action.pending} type="submit">
					{t("add")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}

function CardItem({
	canDrag,
	card,
	dragging,
	onDragStart,
	onOpen,
}: {
	readonly canDrag: boolean;
	readonly card: Card;
	readonly dragging: boolean;
	readonly onDragStart: (event: ReactPointerEvent<HTMLElement>, card: Card) => void;
	readonly onOpen: () => void;
}) {
	const { t } = useMessages(messages);
	const preview = previewOf(card.notes);
	return (
		<button
			aria-label={card.title}
			className={styles.card}
			data-column={card.column}
			data-kanban-card={card.card}
			data-kanban-card-el={card.card}
			data-dragging={dragging || undefined}
			onClick={onOpen}
			onPointerDown={(event) => {
				if (!canDrag || event.pointerType !== "mouse" || event.button !== 0) return;
				onDragStart(event, card);
			}}
			title={card.notes === "" ? card.title : `${card.title}\n${preview ?? ""}`}
			type="button"
		>
			<span className={styles.cardTop}>
				<span className={styles.cardTitle}>{card.title}</span>
				{canDrag ? (
					<span
						aria-hidden="true"
						className={styles.grip}
						data-kanban-drag-handle={card.card}
						onClick={(event) => {
							event.preventDefault();
							event.stopPropagation();
						}}
						onPointerDown={(event) => {
							if (event.pointerType === "mouse" && event.button !== 0) return;
							event.stopPropagation();
							onDragStart(event, card);
						}}
						title={t("dragCard")}
					>
						<svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16">
							<circle cx="5.5" cy="4" r="1.2" />
							<circle cx="10.5" cy="4" r="1.2" />
							<circle cx="5.5" cy="8" r="1.2" />
							<circle cx="10.5" cy="8" r="1.2" />
							<circle cx="5.5" cy="12" r="1.2" />
							<circle cx="10.5" cy="12" r="1.2" />
						</svg>
					</span>
				) : null}
			</span>
			{preview === undefined ? null : <span className={styles.cardPreview}>{preview}</span>}
			{card.claimedBy === "" && card.doneAt === 0 && card.attachments.length === 0 ? null : (
				<span className={styles.cardMeta}>
					{card.attachments.length === 0 ? null : (
						<span
							className={styles.attachmentMark}
							data-kanban-attachment-count={card.attachments.length}
							title={t("attachmentsLabel")}
						>
							<ClipIcon />
							<span>{card.attachments.length}</span>
						</span>
					)}
					{card.claimedBy === "" ? null : (
						<span className={styles.claimed} data-kanban-claimed={card.claimedBy}>
							{card.claimedBy === "Pi" ? <SmartToyIcon /> : <PersonIcon />}
							<span>{card.claimedBy}</span>
						</span>
					)}
					{card.doneAt === 0 ? null : (
						<span className={styles.doneMark} title={t("columnDone")}>
							<CheckIcon />
						</span>
					)}
				</span>
			)}
		</button>
	);
}

function CardSheet({
	card,
	cards,
	onClose,
	session,
	write,
}: {
	readonly card: Card;
	readonly cards: BoardCards;
	readonly onClose: () => void;
	readonly session: SessionId;
	readonly write: BoardWrite | undefined;
}) {
	const { t } = useMessages(messages);
	const [title, setTitle] = useState(card.title);
	const [notes, setNotes] = useState(card.notes);
	const [dirty, setDirty] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const fieldId = useId();
	const action = useAction(write);

	// An agent or another tab may change the card while the sheet is open: follow it when there is no unsaved draft.
	useEffect(() => {
		if (dirty) return;
		setTitle(card.title);
		setNotes(card.notes);
	}, [card.title, card.notes, dirty]);

	const siblings = cards[card.column];
	const at = siblings.findIndex((item) => item.card === card.card);
	const first = at <= 0;
	const last = at === -1 || at >= siblings.length - 1;

	/** Saves pending title/notes changes; true when there is nothing left unsaved. */
	const saveDraft = async (): Promise<boolean> => {
		if (write === undefined) return false;
		const nextTitle = title.trim();
		if (nextTitle === "") return false;
		const nextNotes = notes.trim();
		const changes: { title?: string; notes?: string } = {};
		if (nextTitle !== card.title) changes.title = nextTitle;
		if (nextNotes !== card.notes) changes.notes = nextNotes;
		if (changes.title === undefined && changes.notes === undefined) {
			setDirty(false);
			return true;
		}
		const result = await action.run((ctx) => write.update({ card: card.card, ...changes }, ctx));
		if (result.kind !== "done") return false;
		setDirty(false);
		return true;
	};

	const moveTo = async (column: Column) => {
		if (write === undefined || column === card.column) return;
		await action.run((ctx) => write.update({ card: card.card, column }, ctx));
	};

	const reorder = async (position: "top" | "up" | "down" | "bottom") => {
		if (write === undefined) return;
		await action.run((ctx) => write.update({ card: card.card, position }, ctx));
	};

	const complete = async () => {
		if (write === undefined) return;
		if (!(await saveDraft())) return;
		await action.run((ctx) => write.complete({ card: card.card }, ctx));
	};

	const reopen = async () => {
		if (write === undefined) return;
		if (!(await saveDraft())) return;
		await action.run((ctx) => write.update({ card: card.card, column: "todo" }, ctx));
	};

	const remove = async () => {
		if (write === undefined) return;
		if (!confirmDelete) {
			setConfirmDelete(true);
			return;
		}
		const result = await action.run((ctx) => write.remove({ card: card.card }, ctx));
		if (result.kind === "done") onClose();
	};

	const busy = action.pending;
	return (
		<div className={styles.sheetLayer} data-kanban-sheet-layer="">
			<button aria-hidden="true" className={styles.backdrop} onClick={onClose} tabIndex={-1} type="button" />
			<aside
				aria-label={t("cardDetails")}
				aria-modal="true"
				className={styles.sheet}
				data-kanban-sheet={card.card}
				role="dialog"
			>
				<header className={styles.sheetHead}>
					<div className={styles.sheetHeading}>
						<span className={styles.sheetIcon} aria-hidden="true">
							<ViewColumn2Icon />
						</span>
						<span className={styles.sheetTitle}>{t("cardDetails")}</span>
					</div>
					<IconButton
						aria-label={t("close")}
						density="compact"
						hierarchy="tertiary"
						onClick={onClose}
						type="button"
					>
						<CloseIcon />
					</IconButton>
				</header>

				{write === undefined ? (
					<div className={styles.sheetBody} data-kanban-readonly="">
						<h3 className={styles.readTitle}>{card.title}</h3>
						{card.notes === "" ? null : <p className={styles.readNotes}>{card.notes}</p>}
						<AttachmentsSection card={card} session={session} write={undefined} />
						<div className={styles.meta}>
							<span>{t("claimedBy", card.claimedBy || t("unclaimed"))}</span>
							{card.claimedAt > 0 ? (
								<span>
									{t("claimedAt")} <TimeAgo at={card.claimedAt} />
								</span>
							) : null}
							{card.doneAt > 0 ? (
								<span>
									{t("doneAt")} <TimeAgo at={card.doneAt} />
								</span>
							) : null}
							<span>
								{t("createdBy", card.createdBy)} · <TimeAgo at={card.createdAt} />
							</span>
						</div>
					</div>
				) : (
					<div className={styles.sheetBody}>
						<div className={styles.field}>
							<label className={styles.label} htmlFor={`${fieldId}-title`}>
								{t("titleLabel")}
							</label>
							<Input
								data-kanban-title-input=""
								id={`${fieldId}-title`}
								maxLength={MAX_TITLE}
								onChange={(event) => {
									setTitle(event.target.value);
									setDirty(true);
								}}
								value={title}
							/>
						</div>
						<div className={styles.field}>
							<label className={styles.label} htmlFor={`${fieldId}-notes`}>
								{t("notesLabel")}
							</label>
							<TextArea
								className={styles.notes}
								data-kanban-notes-input=""
								id={`${fieldId}-notes`}
								maxLength={MAX_NOTES}
								onValueChange={(value: string) => {
									setNotes(value);
									setDirty(true);
								}}
								placeholder={t("notesPlaceholder")}
								rows={7}
								value={notes}
							/>
						</div>
						<AttachmentsSection card={card} session={session} write={write} />
						<div className={styles.sheetActions}>
							<Button
								density="compact"
								disabled={!dirty || title.trim() === "" || busy}
								onClick={() => void saveDraft()}
								pending={busy}
								type="button"
							>
								{t("save")}
							</Button>
						</div>

						<div className={styles.field}>
							<span className={styles.label}>{t("columnLabel")}</span>
							<div className={styles.columnPicker}>
								{COLUMNS.map((column) => (
									<button
										aria-pressed={column === card.column}
										className={styles.columnChoice}
										data-active={column === card.column || undefined}
										data-kanban-move={column}
										disabled={busy}
										key={column}
										onClick={() => void moveTo(column)}
										type="button"
									>
										<span aria-hidden="true" className={styles.dot} data-column={column} />
										<span>{labelOf(column, t)}</span>
									</button>
								))}
							</div>
						</div>

						<div className={styles.field}>
							<span className={styles.label}>{t("orderLabel")}</span>
							<div className={styles.orderRow}>
								<Button
									density="compact"
									disabled={busy || first}
									hierarchy="tertiary"
									iconStart={<ArrowUpwardIcon />}
									onClick={() => void reorder("top")}
									type="button"
								>
									{t("moveTop")}
								</Button>
								<Button
									density="compact"
									disabled={busy || first}
									hierarchy="tertiary"
									iconStart={<ArrowUpwardIcon />}
									onClick={() => void reorder("up")}
									type="button"
								>
									{t("moveUp")}
								</Button>
								<Button
									density="compact"
									disabled={busy || last}
									hierarchy="tertiary"
									iconStart={<ArrowDownwardIcon />}
									onClick={() => void reorder("down")}
									type="button"
								>
									{t("moveDown")}
								</Button>
								<Button
									density="compact"
									disabled={busy || last}
									hierarchy="tertiary"
									iconStart={<ArrowDownwardIcon />}
									onClick={() => void reorder("bottom")}
									type="button"
								>
									{t("moveBottom")}
								</Button>
							</div>
						</div>

						<div className={styles.sheetActions}>
							{card.column === "done" ? (
								<Button
									density="compact"
									disabled={busy}
									hierarchy="secondary"
									iconStart={<UndoIcon />}
									onClick={() => void reopen()}
									type="button"
								>
									{t("reopen")}
								</Button>
							) : (
								<Button
									density="compact"
									disabled={busy}
									iconStart={<CheckIcon />}
									onClick={() => void complete()}
									type="button"
								>
									{t("complete")}
								</Button>
							)}
							<Button
								density="compact"
								disabled={busy}
								hierarchy="tertiary"
								iconStart={<DeleteIcon />}
								onClick={() => void remove()}
								semantic="negative"
								type="button"
							>
								{confirmDelete ? t("confirmDelete") : t("delete")}
							</Button>
						</div>

						<div className={styles.meta}>
							{card.claimedBy === "" ? (
								<span>{t("unclaimed")}</span>
							) : (
								<span>
									{t("claimedBy", card.claimedBy)}
									{card.claimedAt > 0 ? (
										<>
											{" · "}
											<TimeAgo at={card.claimedAt} />
										</>
									) : null}
								</span>
							)}
							{card.doneAt > 0 ? (
								<span>
									{t("doneAt")} <TimeAgo at={card.doneAt} />
								</span>
							) : null}
							<span>
								{t("createdBy", card.createdBy)} · <TimeAgo at={card.createdAt} />
							</span>
						</div>
					</div>
				)}
				<ErrorLine text={action.error} />
			</aside>
		</div>
	);
}

/** A paperclip marking a card with attachments. */
function ClipIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.5"
			viewBox="0 0 16 16"
		>
			<path d="M10.5 4.5 6 9a1.5 1.5 0 0 0 2.1 2.1l4.8-4.8a3 3 0 0 0-4.2-4.2L3.9 6.9a4 4 0 0 0 5.7 5.7l3.9-3.9" />
		</svg>
	);
}

/** No state read of `Files`: attachments only call its methods. */
const NO_FILES_READ = [] as const;

/** Where a session's uploads land on the page: its main conversation's machine, else This device. */
type SessionMachine =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "ready"; readonly machine: MachineId };

function useSessionMachine(session: SessionId): SessionMachine {
	const location = useConversationLocation(session, undefined);
	const devices = useThings(session, { kind: ThisDevice });
	if (location.kind === "loading") return { kind: "loading" };
	if (location.kind === "ready" && location.chosen !== null)
		return { kind: "ready", machine: location.chosen.machine };
	if (devices.kind === "loading") return { kind: "loading" };
	const device = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const machine = device === undefined ? undefined : idOf(Machine, device);
	return machine === undefined ? { kind: "unavailable" } : { kind: "ready", machine };
}

/** A file size for people: bytes, KB, MB or GB. */
function formatBytes(size: number): string {
	if (size < 1024) return `${size} B`;
	const units = ["KB", "MB", "GB", "TB"] as const;
	let value = size;
	let unit = -1;
	do {
		value /= 1024;
		unit++;
	} while (value >= 1024 && unit < units.length - 1);
	return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")} ${units[unit]}`;
}

/** Sends `file` whole to `url`; resolves the PUT's status, or 0 when no answer came (aborted or network). */
function putFile(url: string, file: File, onProgress: (sent: number) => void, signal: AbortSignal): Promise<number> {
	if (signal.aborted) return Promise.resolve(0);
	return new Promise<number>((resolve) => {
		const request = new XMLHttpRequest();
		request.upload.onprogress = (event) => onProgress(event.loaded);
		request.onload = () => resolve(request.status);
		request.onerror = () => resolve(0);
		request.onabort = () => resolve(0);
		signal.addEventListener("abort", () => request.abort(), { once: true });
		try {
			request.open("PUT", url);
			request.send(file);
		} catch {
			resolve(0);
		}
	});
}

/** Saves the signed download `url` under `name` without leaving the page. */
function saveDownload(url: string, name: string): void {
	const link = document.createElement("a");
	link.download = name;
	link.href = url;
	link.rel = "noopener";
	link.style.display = "none";
	document.body.append(link);
	link.click();
	link.remove();
}

/** A card's attachments in its sheet: the files already attached, and for writers the upload control. */
function AttachmentsSection({
	card,
	session,
	write,
}: {
	readonly card: Card;
	readonly session: SessionId;
	readonly write: BoardWrite | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const remove = async (attachment: Attachment) => {
		if (write === undefined) return;
		await action.run((ctx) => write.detach({ card: card.card, attachment: attachment.attachment }, ctx));
	};
	return (
		<div className={styles.field} data-kanban-attachments={card.card}>
			<span className={styles.label}>
				{t("attachmentsLabel")}
				{card.attachments.length > 0 ? ` · ${card.attachments.length}` : ""}
			</span>
			{card.attachments.length > 0 ? (
				<ul className={styles.attachments}>
					{card.attachments.map((attachment) => (
						<AttachmentRow
							attachment={attachment}
							key={attachment.attachment}
							onRemove={write === undefined ? undefined : () => void remove(attachment)}
							pending={action.pending}
							session={session}
							write={write !== undefined}
						/>
					))}
				</ul>
			) : null}
			{action.error === undefined ? null : (
				<span className={styles.attachmentError} role="alert">
					{action.error}
				</span>
			)}
			{write === undefined ? null : <UploadControl card={card} session={session} write={write} />}
		</div>
	);
}

/** One attached file: the name and size button downloads it; writers can remove it from the card. */
function AttachmentRow({
	attachment,
	onRemove,
	pending,
	session,
	write,
}: {
	readonly attachment: Attachment;
	readonly onRemove: (() => void) | undefined;
	readonly pending: boolean;
	readonly session: SessionId;
	readonly write: boolean;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Files, { workspace: session, machine: attachment.machine as MachineId }, NO_FILES_READ);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const download = async () => {
		if (hold.kind !== "ready") return;
		const files = hold.held.plain;
		const result = await action.run((ctx) => files.download({ path: attachment.path, lasts: "once" }, ctx));
		if (result.kind === "done") saveDownload(result.value.url, attachment.name);
	};
	const available = hold.kind === "ready";
	return (
		<li className={styles.attachment} data-kanban-attachment={attachment.attachment}>
			<button
				aria-label={t("downloadAttachment", attachment.name)}
				className={styles.attachmentOpen}
				disabled={!available || action.pending}
				onClick={() => void download()}
				title={attachment.path}
				type="button"
			>
				<DownloadIcon />
				<span className={styles.attachmentName}>{attachment.name}</span>
				<span className={styles.attachmentSize}>{formatBytes(attachment.size)}</span>
			</button>
			{write && onRemove !== undefined ? (
				<IconButton
					aria-label={t("removeAttachment", attachment.name)}
					density="compact"
					disabled={pending}
					hierarchy="tertiary"
					onClick={onRemove}
					type="button"
				>
					<CloseIcon />
				</IconButton>
			) : null}
			{action.error === undefined ? null : (
				<span className={styles.attachmentError} role="alert">
					{t("downloadFailed", attachment.name)} {action.error}
				</span>
			)}
		</li>
	);
}

/** One file being uploaded: its row in the sheet. */
type UploadItem = {
	readonly id: number;
	readonly name: string;
	readonly size: number;
	readonly sent: number;
	readonly state: "uploading" | "failed";
	readonly error?: string;
};

/** Upload control for writers: picks files, sends them to the session uploads folder, and records each on the card. */
function UploadControl({
	card,
	session,
	write,
}: {
	readonly card: Card;
	readonly session: SessionId;
	readonly write: BoardWrite;
}) {
	const { t } = useMessages(messages);
	const machine = useSessionMachine(session);
	const machineId = machine.kind === "ready" ? machine.machine : undefined;
	const hold = useHeld(
		Files,
		machineId === undefined ? undefined : { workspace: session, machine: machineId },
		NO_FILES_READ,
	);
	const filesAction = useAction(hold.kind === "ready" ? hold.held : undefined);
	const boardAction = useAction(write);
	const [uploads, setUploads] = useState<readonly UploadItem[]>([]);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const jobs = useRef(new Map<number, AbortController>());
	const next = useRef(0);
	const input = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const running = jobs.current;
		return () => {
			for (const abort of running.values()) abort.abort();
			running.clear();
		};
	}, []);

	const update = (id: number, patch: Partial<Pick<UploadItem, "sent" | "state" | "error">>) => {
		setUploads((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
	};
	const drop = (id: number) => {
		setUploads((list) => list.filter((item) => item.id !== id));
	};
	const fail = (id: number, error: string) => {
		jobs.current.delete(id);
		update(id, { state: "failed", error });
	};

	const start = (picked: readonly File[]) => {
		if (machineId === undefined || hold.kind !== "ready") return;
		const files = hold.held.plain;
		const targetMachine = machineId;
		const room = Math.max(0, MAX_ATTACHMENTS - card.attachments.length - jobs.current.size);
		const take = picked.slice(0, room);
		setNotice(take.length < picked.length ? t("attachmentsFull", MAX_ATTACHMENTS) : undefined);
		for (const file of take) {
			const id = next.current++;
			const abort = new AbortController();
			jobs.current.set(id, abort);
			setUploads((list) => [...list, { id, name: file.name, size: file.size, sent: 0, state: "uploading" }]);
			void (async () => {
				const attached = await filesAction.overlap((ctx) =>
					files.attach({ name: file.name }, withAbortSignal(abort.signal, ctx)),
				);
				if (abort.signal.aborted) return;
				if (attached.kind !== "done") {
					fail(id, attached.kind === "failed" ? attached.error : t("uploadFailed", file.name));
					return;
				}
				const status = await putFile(
					attached.value.url,
					file,
					(sent) => {
						if (!abort.signal.aborted) update(id, { sent });
					},
					abort.signal,
				);
				if (abort.signal.aborted) return;
				if (status !== 200) {
					fail(
						id,
						status === 403
							? t("uploadRefused", file.name)
							: status === 0
								? t("uploadFailed", file.name)
								: `${t("uploadFailed", file.name)} (${status})`,
					);
					return;
				}
				const recorded = await boardAction.overlap((ctx) =>
					write.attach(
						{
							card: card.card,
							name: file.name,
							path: attached.value.path,
							machine: targetMachine,
							size: file.size,
						},
						ctx,
					),
				);
				if (abort.signal.aborted) return;
				if (recorded.kind !== "done") {
					fail(id, recorded.kind === "failed" ? recorded.error : t("uploadFailed", file.name));
					return;
				}
				jobs.current.delete(id);
				drop(id);
			})();
		}
	};

	const cancel = (id: number) => {
		jobs.current.get(id)?.abort();
		jobs.current.delete(id);
		drop(id);
		setNotice(undefined);
	};

	const ready = machineId !== undefined && hold.kind === "ready";
	const full = card.attachments.length >= MAX_ATTACHMENTS;
	const unavailable = machine.kind === "unavailable" || hold.kind === "unavailable" || hold.kind === "failed";
	return (
		<div className={styles.uploadArea}>
			<div className={styles.uploadRow}>
				<input
					className={styles.fileInput}
					data-kanban-attachment-input=""
					multiple
					onChange={(event) => {
						const picked = [...(event.currentTarget.files ?? [])];
						event.currentTarget.value = "";
						start(picked);
					}}
					ref={input}
					type="file"
				/>
				<Button
					density="compact"
					disabled={!ready || full}
					hierarchy="secondary"
					iconStart={<UploadFileIcon />}
					onClick={() => input.current?.click()}
					type="button"
				>
					{t("uploadFiles")}
				</Button>
				{full ? <span className={styles.attachmentNote}>{t("attachmentsFull", MAX_ATTACHMENTS)}</span> : null}
				{unavailable ? <output className={styles.attachmentNote}>{t("uploadUnavailable")}</output> : null}
			</div>
			{notice === undefined ? null : (
				<span className={styles.attachmentError} role="alert">
					{notice}
				</span>
			)}
			{uploads.length === 0 ? null : (
				<ul className={styles.attachments} data-kanban-uploads="">
					{uploads.map((item) => {
						const percent = item.size === 0 ? 0 : Math.min(100, Math.round((item.sent / item.size) * 100));
						return (
							<li
								className={styles.attachment}
								data-kanban-upload={item.id}
								data-state={item.state}
								key={item.id}
							>
								<div className={styles.uploadItem}>
									<span className={styles.attachmentName}>{item.name}</span>
									{item.state === "uploading" ? (
										<>
											<span className={styles.attachmentSize} title={t("uploadingFile", item.name, percent)}>
												{percent}%
											</span>
											<span className={styles.uploadBar}>
												<span style={{ width: `${percent}%` }} />
											</span>
										</>
									) : (
										<span className={styles.attachmentError} role="alert">
											{item.error ?? t("uploadFailed", item.name)}
										</span>
									)}
								</div>
								<IconButton
									aria-label={
										item.state === "uploading" ? t("cancelUpload", item.name) : t("dismissUpload", item.name)
									}
									density="compact"
									hierarchy="tertiary"
									onClick={() => cancel(item.id)}
									type="button"
								>
									<CloseIcon />
								</IconButton>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
