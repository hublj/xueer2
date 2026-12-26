#!/usr/bin/env node
/**
 * Replace the vendored Pi kernel with another upstream release.
 *
 * Downloads the @earendil-works release group for <version> from the npm
 * registry, stages it, re-applies the delta patches in vendor/pi/delta, swaps
 * the result into vendor/pi/ and updates vendor/pi/upstream.json.
 *
 * If a delta patch no longer applies, the command stops before touching the
 * vendored tree and names the patch that needs a look.
 *
 * Usage:
 *   pnpm kernel:upgrade <version>
 *   node scripts/pi-kernel-upgrade.mjs <version> [--root <dir>]
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

function parseArgs(argv) {
  let root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  let version = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) {
      root = resolve(argv[i + 1]);
      i += 1;
    } else if (!argv[i].startsWith("-")) {
      version = argv[i];
    }
  }
  return { root, version };
}

const { root, version } = parseArgs(process.argv.slice(2));
if (!version || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: pnpm kernel:upgrade <version>   (for example: pnpm kernel:upgrade 1.12.0)");
  process.exit(1);
}

const vendorRoot = join(root, "vendor", "pi");
const manifestPath = join(vendorRoot, "upstream.json");
if (!existsSync(manifestPath)) {
  console.error("Missing vendor/pi/upstream.json");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest.version === version) {
  console.log(`Vendored Pi kernel is already ${version}.`);
  process.exit(0);
}

const stagingRoot = join(vendorRoot, ".staging", version);

async function fetchWithRetry(url, options) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, options);
      if (response.ok) return response;
      lastError = new Error(`HTTP ${response.status}`);
      if (response.status < 500) break;
    } catch (error) {
      lastError = error;
    }
    if (attempt < 3) await new Promise((resolveDelay) => setTimeout(resolveDelay, 1000 * attempt));
  }
  throw lastError;
}

async function downloadPackage(name) {
  try {
    const metaUrl = `https://registry.npmjs.org/@earendil-works%2F${name}/${version}`;
    const metaResponse = await fetchWithRetry(metaUrl, { headers: { accept: "application/json" } });
    const meta = await metaResponse.json();
    const tarballUrl = meta?.dist?.tarball;
    if (!tarballUrl) throw new Error("registry entry has no tarball");
    const tarballResponse = await fetchWithRetry(tarballUrl);
    const tgzPath = join(stagingRoot, `${name}.tgz`);
    writeFileSync(tgzPath, Buffer.from(await tarballResponse.arrayBuffer()));
    const rawDir = join(stagingRoot, `${name}-raw`);
    mkdirSync(rawDir, { recursive: true });
    const tar = spawnSync("tar", ["-xzf", tgzPath, "-C", rawDir], { encoding: "utf8" });
    if (tar.status !== 0) throw new Error(`tar failed: ${tar.stderr || tar.stdout}`);
    rmSync(tgzPath, { force: true });
    const packageDir = join(rawDir, "package");
    if (!existsSync(packageDir)) throw new Error("tarball has no package/ directory");
    const stagedDir = join(stagingRoot, name);
    renameSync(packageDir, stagedDir);
    rmSync(rawDir, { recursive: true, force: true });
    normalizeManifest(join(stagedDir, "package.json"));
  } catch (error) {
    throw new Error(`${name}@${version}: ${error.message}`);
  }
}

// Upstream publishes devDependencies and build scripts in its package manifests.
// A vendored workspace package must not install upstream dev tooling or expose
// an upstream `build` script to `pnpm -r build`.
function normalizeManifest(manifestFile) {
  const pkg = JSON.parse(readFileSync(manifestFile, "utf8"));
  delete pkg.devDependencies;
  delete pkg.scripts;
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (name.startsWith("@earendil-works/")) pkg[field][name] = "workspace:*";
    }
  }
  writeFileSync(manifestFile, `${JSON.stringify(pkg, null, 2)}\n`);
}

try {
  rmSync(stagingRoot, { recursive: true, force: true });
  mkdirSync(stagingRoot, { recursive: true });
  for (const name of manifest.packages) {
    await downloadPackage(name);
  }
  for (const { package: name, patch } of manifest.delta) {
    const directory = `vendor/pi/.staging/${version}/${name}`;
    const applied = spawnSync("git", ["apply", `--directory=${directory}`, `vendor/pi/${patch}`], {
      cwd: root,
      encoding: "utf8",
    });
    if (applied.status !== 0) {
      console.error(`Delta patch vendor/pi/${patch} does not apply cleanly on Pi ${version}:`);
      console.error((applied.stderr || applied.stdout || "").trim());
      console.error("Vendored tree left untouched. Update that patch for the new upstream layout, then rerun.");
      rmSync(stagingRoot, { recursive: true, force: true });
      process.exit(1);
    }
  }
  for (const name of manifest.packages) {
    const target = join(vendorRoot, name);
    rmSync(target, { recursive: true, force: true });
    renameSync(join(stagingRoot, name), target);
  }
  rmSync(stagingRoot, { recursive: true, force: true });
  rmSync(join(vendorRoot, ".staging"), { recursive: true, force: true });
} catch (error) {
  console.error(`Upgrade failed: ${error.message}`);
  console.error("Vendored tree left untouched.");
  rmSync(stagingRoot, { recursive: true, force: true });
  process.exit(1);
}

manifest.version = version;
manifest.updatedAt = new Date().toISOString().slice(0, 10);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

const protocolPath = join(root, "packages", "shared", "src", "protocol.ts");
if (existsSync(protocolPath)) {
  const packageLines = manifest.packages.map((name) => `  "${name}",`).join("\n");
  const nextProtocol = readFileSync(protocolPath, "utf8")
    .replace(
      /export const PI_KERNEL_VERSION = "[^"]+";/,
      `export const PI_KERNEL_VERSION = "${version}";`,
    )
    .replace(
      /export const PI_KERNEL_PACKAGES = \[[\s\S]*?\] as const;/,
      `export const PI_KERNEL_PACKAGES = [\n${packageLines}\n] as const;`,
    );
  writeFileSync(protocolPath, nextProtocol);
}
console.log(`Vendored Pi kernel is now ${version}.`);
console.log("Linking the workspace packages (pnpm install)...");
const install = spawnSync("pnpm", ["install", "--reporter=append-only"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (install.status !== 0) {
  console.error("pnpm install failed; fix the cause and run pnpm install again.");
  process.exit(1);
}
const check = spawnSync(process.execPath, ["scripts/check-pi-kernel.mjs", "--root", root], {
  cwd: root,
  stdio: "inherit",
});
if (check.status !== 0) process.exit(1);
console.log(`Pi kernel ${version} is ready. Run the test suite before shipping.`);