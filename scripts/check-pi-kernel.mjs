#!/usr/bin/env node
/**
 * Verify the vendored Pi kernel.
 *
 * - every package listed in vendor/pi/upstream.json exists at the recorded version
 * - the delta patches exist and the audited behavior markers are present in the tree
 * - pnpm resolves the Pi packages from vendor/pi, never from the npm registry
 *
 * Usage:
 *   node scripts/check-pi-kernel.mjs
 *   node scripts/check-pi-kernel.mjs --root <dir>
 *   pnpm check:pi-kernel
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  let out = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) {
      out = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return out;
}

const root = parseArgs(process.argv.slice(2));
const vendorRoot = join(root, "vendor", "pi");
const failures = [];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

const manifestPath = join(vendorRoot, "upstream.json");
if (!existsSync(manifestPath)) {
  console.error("Missing vendor/pi/upstream.json");
  process.exit(1);
}
const manifest = readJson(manifestPath);
const version = manifest.version;

for (const name of manifest.packages) {
  const manifestFile = join(vendorRoot, name, "package.json");
  if (!existsSync(manifestFile)) {
    failures.push(`missing vendored package vendor/pi/${name}`);
    continue;
  }
  const pkg = readJson(manifestFile);
  if (pkg.name !== `@earendil-works/${name}`) {
    failures.push(`vendor/pi/${name} is ${pkg.name}, expected @earendil-works/${name}`);
  }
  if (pkg.version !== version) {
    failures.push(`vendor/pi/${name} is version ${pkg.version}, manifest says ${version}`);
  }
}

const protocolPath = join(root, "packages", "shared", "src", "protocol.ts");
if (!existsSync(protocolPath)) {
  failures.push("missing packages/shared/src/protocol.ts");
} else {
  const protocol = readFileSync(protocolPath, "utf8");
  if (!protocol.includes(`export const PI_KERNEL_VERSION = "${version}";`)) {
    failures.push(`packages/shared/src/protocol.ts PI_KERNEL_VERSION does not match manifest version ${version}`);
  }
  const listed = protocol.match(/export const PI_KERNEL_PACKAGES = \[([\s\S]*?)\] as const;/);
  if (!listed) {
    failures.push("packages/shared/src/protocol.ts is missing PI_KERNEL_PACKAGES");
  } else {
    const names = [...listed[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    if (JSON.stringify(names) !== JSON.stringify(manifest.packages)) {
      failures.push("packages/shared/src/protocol.ts PI_KERNEL_PACKAGES does not match vendor/pi/upstream.json");
    }
  }
}

for (const { patch } of manifest.delta) {
  if (!existsSync(join(vendorRoot, patch))) failures.push(`missing delta patch vendor/pi/${patch}`);
}

const markers = [
  ["pi-agent-core/dist/agent-loop.js", "hosted_search_update"],
  ["pi-agent-core/dist/agent.js", "localRequestErrorDetails"],
  ["pi-ai/dist/utils/hosted-search.js", "hostedSearchReplayProjection"],
  ["pi-ai/dist/utils/local-request-error.js", "localRequestErrorDetails"],
  ["pi-ai/dist/auth/oauth/anthropic.js", "AnthropicOAuthTokenError"],
  ["pi-ai/dist/auth/oauth/anthropic.js", "Retry-After"],
  ["pi-coding-agent/dist/core/compaction/compaction.js", "estimateProjectedContextTokens"],
  ["pi-coding-agent/dist/core/compaction/utils.js", "hostedSearchReplayProjection"],
];
for (const [file, text] of markers) {
  const full = join(vendorRoot, ...file.split("/"));
  if (!existsSync(full) || !readFileSync(full, "utf8").includes(text)) {
    failures.push(`vendored ${file} lost audited marker "${text}"`);
  }
}

const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
if (!/^[ \t]+-[ \t]+vendor\/pi\/\*[ \t]*$/m.test(workspace)) {
  failures.push("pnpm-workspace.yaml does not include vendor/pi/*");
}
if (workspace.includes("@earendil-works/")) {
  failures.push("pnpm-workspace.yaml still mentions a @earendil-works package");
}

const lockfile = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
if (/@earendil-works\/pi-[a-z-]+@\d/.test(lockfile)) {
  failures.push("pnpm-lock.yaml still resolves a Pi package from the npm registry");
}

const installed = [
  ["packages/agent-runtime/node_modules/@earendil-works/pi-agent-core", "pi-agent-core"],
  ["packages/agent-runtime/node_modules/@earendil-works/pi-ai", "pi-ai"],
  ["packages/agent-runtime/node_modules/@earendil-works/pi-coding-agent", "pi-coding-agent"],
  ["apps/desktop/node_modules/@earendil-works/pi-ai", "pi-ai"],
  ["apps/desktop/node_modules/@earendil-works/pi-mcp", "pi-mcp"],
];
const vendorReal = realpathSync(vendorRoot) + sep;
for (const [linkPath, name] of installed) {
  const full = join(root, ...linkPath.split("/"));
  if (!existsSync(full)) {
    failures.push(`not installed: ${linkPath} (run pnpm install)`);
    continue;
  }
  const target = realpathSync(full) + sep;
  if (!target.startsWith(vendorReal)) {
    failures.push(`${linkPath} resolves to ${target}, expected inside vendor/pi`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
process.stdout.write(`Vendored Pi kernel ${version} is in place and linked from vendor/pi.\n`);