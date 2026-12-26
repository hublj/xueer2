#!/usr/bin/env node
/**
 * Materialize the vendored Pi kernel's upstream dist files in a fresh checkout.
 *
 * The repository tracks only each vendored package's manifest and README; the
 * compiled dist trees come from the official npm release group and are ignored
 * by the generic dist/ rule. Local checkouts already have them from
 * `pnpm kernel:upgrade`. CI and clean clones run this before `pnpm install` to
 * download the same release, re-apply the recorded delta patches, and copy
 * only the dist trees into vendor/pi/<package>.
 *
 * Usage:
 *   node scripts/pi-kernel-hydrate.mjs
 *   node scripts/pi-kernel-hydrate.mjs --root <dir>
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

function parseRoot(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) return resolve(argv[i + 1]);
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), "..");
}

const root = parseRoot(process.argv.slice(2));
const vendorRoot = join(root, "vendor", "pi");
const manifestPath = join(vendorRoot, "upstream.json");
if (!existsSync(manifestPath)) {
  console.error("Missing vendor/pi/upstream.json");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const version = manifest.version;

const missing = manifest.packages.filter((name) => !existsSync(join(vendorRoot, name, "dist")));
if (missing.length === 0) {
  console.log(`Vendored Pi kernel ${version}: dist already present.`);
  process.exit(0);
}

const stagingRoot = join(vendorRoot, ".staging", version);

async function fetchWithRetry(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: "application/json" } });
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
    const meta = await (await fetchWithRetry(metaUrl)).json();
    const tarballUrl = meta?.dist?.tarball;
    if (!tarballUrl) throw new Error("registry entry has no tarball");
    const tarballResponse = await fetchWithRetry(tarballUrl);
    const tgz = Buffer.from(await tarballResponse.arrayBuffer());
    const rawDir = join(stagingRoot, `${name}-raw`);
    mkdirSync(rawDir, { recursive: true });
    // Feed the archive over stdin and unpack with cwd=rawDir: GNU tar on
    // Windows parses a drive-letter path such as D:\... as a remote host.
    const tar = spawnSync("tar", ["-xzf", "-"], {
      cwd: rawDir,
      input: tgz,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    if (tar.status !== 0) throw new Error(`tar failed: ${tar.stderr || tar.stdout}`);
    const packageDir = join(rawDir, "package");
    if (!existsSync(packageDir)) throw new Error("tarball has no package/ directory");
    renameSync(packageDir, join(stagingRoot, name));
    rmSync(rawDir, { recursive: true, force: true });
  } catch (error) {
    throw new Error(`${name}@${version}: ${error.message}`);
  }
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
      throw new Error(
        `delta patch vendor/pi/${patch} does not apply: ${(applied.stderr || applied.stdout || "").trim()}`,
      );
    }
  }
  for (const name of manifest.packages) {
    const source = join(stagingRoot, name, "dist");
    if (!existsSync(source)) throw new Error(`${name}@${version}: tarball has no dist/ directory`);
    const target = join(vendorRoot, name, "dist");
    rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true });
  }
  rmSync(join(vendorRoot, ".staging"), { recursive: true, force: true });
  console.log(`Vendored Pi kernel ${version}: dist materialized.`);
} catch (error) {
  console.error(`Pi kernel hydrate failed: ${error.message}`);
  rmSync(join(vendorRoot, ".staging"), { recursive: true, force: true });
  process.exit(1);
}