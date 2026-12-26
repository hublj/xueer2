import { build } from "esbuild";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const outputDir = join(packageRoot, "dist-bundle");

const resizeWorkerBanner = [
  "import { createRequire as __piCreateRequire } from 'node:module';",
  "import { fileURLToPath as __piFileURLToPath } from 'node:url';",
  "import { dirname as __piDirname } from 'node:path';",
  "const require = __piCreateRequire(import.meta.url);",
  "const __dirname = __piDirname(__piFileURLToPath(import.meta.url));",
].join(" ");
const banner = "import { createRequire as __piCreateRequire } from 'node:module'; const require = __piCreateRequire(import.meta.url);";

async function bundleImageResizeAssets(directory) {
  const codingAgentEntry = fileURLToPath(
    import.meta.resolve("@earendil-works/pi-coding-agent"),
  );
  const codingAgentRequire = createRequire(codingAgentEntry);
  const photonEntry = codingAgentRequire.resolve("@silvia-odwyer/photon-node");
  const chunksDirectory = join(directory, "chunks");
  await mkdir(chunksDirectory, { recursive: true });
  await build({
    entryPoints: [join(dirname(codingAgentEntry), "utils/image-resize-worker.js")],
    bundle: true,
    platform: "node",
    format: "esm",
    minify: true,
    outfile: join(chunksDirectory, "image-resize-worker.js"),
    banner: { js: resizeWorkerBanner },
  });
  await copyFile(
    join(dirname(photonEntry), "photon_rs_bg.wasm"),
    join(chunksDirectory, "photon_rs_bg.wasm"),
  );
}

export async function writeBundlePackageManifest(directory) {
  await writeFile(
    join(directory, "package.json"),
    `${JSON.stringify({ type: "module" }, null, 2)}\n`,
  );
}

async function writeHostPiPackageManifest(stagingDir) {
  const hostDir = join(stagingDir, "host-pi");
  const manifestPath = join(packageRoot, "../../vendor/pi/pi-coding-agent/package.json");
  let version = "0.0.0";
  try {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (typeof manifest.version === "string" && manifest.version.trim()) {
      version = manifest.version;
    }
  } catch {
    // Version is informational; the plugin loader only requires the package name and entry.
  }
  await mkdir(hostDir, { recursive: true });
  await writeFile(
    join(hostDir, "package.json"),
    `${JSON.stringify(
      {
        name: "@earendil-works/pi-coding-agent",
        version,
        type: "module",
        main: "./index.js",
        exports: { ".": "./index.js" },
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Materialize the vendored kernel's resolved dependency tree next to host-pi so
 * detached/background Pi runners (pi-subagents async runs and workflows, and any
 * official Pi plugin that spawns a background child) resolve the host SDK peer
 * packages (`pi-agent-core`, `pi-ai`, `pi-tui`, `typebox`, ...) from
 * `host-pi/node_modules`. The in-process extension loader keeps using the bundled
 * `host-pi/index.js`; this tree only serves separate runner processes.
 */
async function writeHostPiPeerPackages(stagingDir) {
  const sourceModules = join(packageRoot, "../../vendor/pi/pi-coding-agent/node_modules");
  const hostModules = join(stagingDir, "host-pi", "node_modules");
  await cp(sourceModules, hostModules, {
    recursive: true,
    dereference: true,
    filter: (source) => !source.includes(".bin") && !source.endsWith(".map"),
  });
}

export async function bundleAgentRuntime(outputDir = join(packageRoot, "dist-bundle"), options = {}) {
  const { hostPeers = false } = options;
  await mkdir(dirname(outputDir), { recursive: true });
  const stagingDir = await mkdtemp(join(dirname(outputDir), ".dist-bundle-stage-"));
  const backupDir = join(dirname(outputDir), `.dist-bundle-backup-${randomUUID()}`);
  let previousOutputMoved = false;

  try {
    await build({
      entryPoints: {
        sidecar: join(packageRoot, "src/sidecar.ts"),
        "host-pi/index": join(packageRoot, "src/host-pi.ts"),
      },
      bundle: true,
      platform: "node",
      format: "esm",
      minify: true,
      splitting: true,
      outdir: stagingDir,
      entryNames: "[dir]/[name]",
      chunkNames: "chunks/[name]-[hash]",
      define: { PI_BUNDLED_NODE: "true" },
      banner: { js: banner },
    });

    await bundleImageResizeAssets(stagingDir);
    await writeBundlePackageManifest(stagingDir);
    await writeHostPiPackageManifest(stagingDir);
    // Materializing the host SDK peer tree is slow (~124 MB); only the shipped
    // release bundle needs it, so the CLI opts in and fast asset tests skip it.
    if (hostPeers) await writeHostPiPeerPackages(stagingDir);

    try {
      await rename(outputDir, backupDir);
      previousOutputMoved = true;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        // A first build has no previous output to preserve.
      } else {
        throw error;
      }
    }

    try {
      await rename(stagingDir, outputDir);
    } catch (error) {
      if (previousOutputMoved) {
        try {
          await rename(backupDir, outputDir);
          previousOutputMoved = false;
        } catch (restoreError) {
          throw new AggregateError(
            [error, restoreError],
            "Could not install the new sidecar bundle or restore the previous bundle",
          );
        }
      }
      throw error;
    }

    if (previousOutputMoved) {
      await rm(backupDir, { recursive: true });
      previousOutputMoved = false;
    }
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
    if (!previousOutputMoved) await rm(backupDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bundleAgentRuntime(undefined, { hostPeers: true });
}
