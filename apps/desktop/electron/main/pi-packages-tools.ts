/**
 * Agent tools for Pi npm plugins (ADR 0356).
 *
 * These are main-process local tools because the Pi package store and Pi's
 * package manager live here, beside the Plugins page IPC. They call the same
 * `@xueer/agent-runtime/pi-packages` service as the front end, so an install
 * made by the agent lands in Xueer's own `~/.xueer/agent` directory and shows
 * up under "Pi plugins (npm)" on the Plugins page.
 *
 * The sidecar host-authorises install/remove before calling any handler, so
 * these tools follow the normal permission flow instead of bypassing it.
 */
import {
  installPiPackage,
  listPiPackages,
  removePiPackage,
  type PiPackagesOptions,
} from "@xueer/agent-runtime/pi-packages";
import {
  normalizePiPackageSource,
  type PiPackageListResult,
} from "@xueer/shared";
import type { AgentSidecar, LocalToolResult } from "./agent-sidecar";

type PiPackagesService = {
  list: typeof listPiPackages;
  install: typeof installPiPackage;
  remove: typeof removePiPackage;
};

export type PiPackagesToolDeps = {
  getNpmPath: () => string | undefined;
  /** Called after an install or remove changed the stored package set. */
  onChanged?: () => void;
  /** Test seam at the service boundary; production uses the agent-runtime module. */
  service?: PiPackagesService;
};

function failure(content: string): LocalToolResult {
  return { ok: false, isError: true, content };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireSource(
  toolName: string,
  args: unknown,
): { source: string } | { error: LocalToolResult } {
  const raw =
    typeof args === "object" && args !== null && "source" in args
      ? (args as { source?: unknown }).source
      : undefined;
  const source = typeof raw === "string" ? raw.trim() : "";
  if (!source) {
    return {
      error: failure(
        `${toolName}: \`source\` is required (npm package name, e.g. pi-foo).`,
      ),
    };
  }
  try {
    return { source: normalizePiPackageSource(source) };
  } catch (error) {
    return { error: failure(`${toolName}: ${errorMessage(error)}`) };
  }
}

/** Render the package store for a model, not as a terminal table. */
export function formatPiPackagesForModel(result: PiPackageListResult): string {
  const lines = [`Store: ${result.agentDir}`];
  if (result.packages.length === 0) {
    lines.push("No Pi plugins are installed.");
  } else {
    lines.push(`${result.packages.length} configured Pi plugin(s):`);
    for (const pkg of result.packages) {
      const version = pkg.version ? ` v${pkg.version}` : "";
      const state = pkg.installed
        ? `${pkg.extensions} extension(s)`
        : "not installed";
      const description = pkg.description ? ` - ${pkg.description}` : "";
      lines.push(`- ${pkg.name}${version} [${pkg.source}] ${state}${description}`);
    }
  }
  for (const item of result.failures) {
    lines.push(`! ${item.source ? `${item.source}: ` : ""}${item.message}`);
  }
  return lines.join("\n");
}

export function registerPiPackagesTools(
  sidecar: Pick<AgentSidecar, "setLocalTool">,
  deps: PiPackagesToolDeps,
): void {
  const service: PiPackagesService = deps.service ?? {
    list: listPiPackages,
    install: installPiPackage,
    remove: removePiPackage,
  };
  const options = (): PiPackagesOptions => {
    const npmPath = deps.getNpmPath();
    return npmPath ? { npmCommand: [npmPath] } : {};
  };

  sidecar.setLocalTool("PiPluginList", async () => {
    try {
      return {
        ok: true,
        content: formatPiPackagesForModel(await service.list(options())),
      };
    } catch (error) {
      return failure(`PiPluginList: ${errorMessage(error)}`);
    }
  });

  sidecar.setLocalTool("PiPluginInstall", async ({ args }) => {
    const prepared = requireSource("PiPluginInstall", args);
    if ("error" in prepared) return prepared.error;
    try {
      const result = await service.install(prepared.source, options());
      deps.onChanged?.();
      return {
        ok: true,
        content: [
          `Installed ${result.source}.`,
          formatPiPackagesForModel(result),
          "The Plugins page lists it under Pi plugins (npm). New sessions load its extensions automatically; this session keeps its current runtime.",
        ].join("\n"),
      };
    } catch (error) {
      return failure(`PiPluginInstall: ${errorMessage(error)}`);
    }
  });

  sidecar.setLocalTool("PiPluginRemove", async ({ args }) => {
    const prepared = requireSource("PiPluginRemove", args);
    if ("error" in prepared) return prepared.error;
    try {
      const result = await service.remove(prepared.source, options());
      if (result.removed) deps.onChanged?.();
      return {
        ok: true,
        content: [
          result.removed
            ? `Removed ${result.source}.`
            : `Not configured: ${result.source}.`,
          formatPiPackagesForModel(result),
          "New sessions stop loading its extensions; this session keeps its current runtime.",
        ].join("\n"),
      };
    } catch (error) {
      return failure(`PiPluginRemove: ${errorMessage(error)}`);
    }
  });
}