// Runs browser tests from a temporary copy of the plugin with this repository's node_modules linked in. See AGENTS.md,
// section 7, for why tests use a temporary copy.

import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "pi-roam-kanban-page-"));
try {
	await cp(root, dir, {
		recursive: true,
		filter: (path) => {
			const rel = relative(root, path);
			return rel !== "node_modules" && !rel.startsWith("node_modules/") && !rel.startsWith(".git");
		},
	});
	await symlink(join(root, "node_modules"), join(dir, "node_modules"), "dir");
	const child = spawn(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			"test/*.test.tsx",
		],
		{ cwd: dir, stdio: "inherit", env: process.env },
	);
	process.exitCode = await new Promise((resolve, reject) => {
		child.once("error", reject);
		child.once("exit", (code, signal) => resolve(code ?? (signal === null ? 1 : 1)));
	});
} finally {
	await rm(dir, { recursive: true, force: true });
}
