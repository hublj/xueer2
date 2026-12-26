#!/usr/bin/env node
/**
 * Pi npm package CLI (ADR 0356).
 *
 *   pnpm pi:add npm:pi-foo
 *   pnpm pi:remove pi-foo
 *   pnpm pi:list
 *
 * Calls the compiled agent-runtime Pi package service against Xueer's own Pi
 * agent dir (`~/.xueer/agent`, or XUEER_PI_AGENT_DIR when set). Installs run
 * npm with `--ignore-scripts`; new sessions load installed extensions.
 */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const [command, ...rest] = process.argv.slice(2);
const modulePath = fileURLToPath(new URL("../packages/agent-runtime/dist/pi-packages.js", import.meta.url));
if (!existsSync(modulePath)) {
  console.error("Pi package service is not built yet. Run `pnpm build:js` once, then retry.");
  process.exit(1);
}
const service = await import(pathToFileURL(modulePath).href);

function printList(result) {
  console.log(`Store: ${result.agentDir}`);
  if (result.packages.length === 0) console.log("No Pi plugins installed.");
  for (const pkg of result.packages) {
    const version = pkg.version ? ` v${pkg.version}` : "";
    const state = pkg.installed ? `${pkg.extensions} extension(s)` : "not installed";
    console.log(`- ${pkg.name}${version}  [${pkg.source}]  ${state}`);
  }
  for (const failure of result.failures) {
    console.error(`! ${failure.source ? `${failure.source}: ` : ""}${failure.message}`);
  }
}

function positional() {
  return rest.filter((arg) => !arg.startsWith("--")).join(" ").trim();
}

if (command === "list" || command === "ls") {
  try {
    printList(await service.listPiPackages());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else if (command === "add" || command === "install") {
  const spec = positional();
  if (!spec) {
    console.error("Usage: pnpm pi:add <npm package>");
    process.exit(2);
  }
  try {
    const result = await service.installPiPackage(spec);
    console.log(`Installed ${result.source}`);
    printList(result);
    console.log("New sessions load it automatically.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else if (command === "remove" || command === "uninstall" || command === "rm") {
  const spec = positional();
  if (!spec) {
    console.error("Usage: pnpm pi:remove <npm package>");
    process.exit(2);
  }
  try {
    const result = await service.removePiPackage(spec);
    console.log(result.removed ? `Removed ${result.source}` : `Not configured: ${result.source}`);
    printList(result);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else {
  console.error("Usage: pnpm pi:add <npm package> | pnpm pi:remove <npm package> | pnpm pi:list");
  process.exit(2);
}