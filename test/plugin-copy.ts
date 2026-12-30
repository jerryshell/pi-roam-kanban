// Copies the plugin without node_modules, tests or git data to a temporary directory for testServer. See AGENTS.md,
// section 7, for why tests use a temporary copy.

import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(new URL("../", import.meta.url));

let copied: Promise<string> | undefined;

/** The plugin folder copied to a temporary directory outside this repository. */
export function pluginCopy(): Promise<string> {
	copied ??= mkdtemp(join(tmpdir(), "pi-roam-kanban-")).then(async (dir) => {
		await cp(SOURCE, dir, {
			recursive: true,
			filter: (path) => {
				const rel = relative(SOURCE, path);
				return !rel.startsWith("node_modules") && !rel.startsWith("test") && !rel.startsWith(".git");
			},
		});
		return dir;
	});
	return copied;
}

/** Removes the copied plugin folder. */
export async function removePluginCopy(): Promise<void> {
	const dir = await copied;
	copied = undefined;
	if (dir !== undefined) await rm(dir, { recursive: true, force: true });
}
