/**
 * Electron IPC for Pi npm packages (ADR 0356).
 *
 * Packages live in Xueer's own Pi agent directory (`~/.xueer/agent`) and are
 * managed through Pi's `DefaultPackageManager` (see
 * `@xueer/agent-runtime/pi-packages`). The npm executable chosen in the
 * plugin import flow is reused when available; installs never run lifecycle
 * scripts.
 */
import {
  installPiPackage,
  listPiPackages,
  removePiPackage,
  setPiPackageEnabled,
  type PiPackagesOptions,
} from "@xueer/agent-runtime/pi-packages";
import {
  ErrorCodes,
  IPC,
  normalizePiPackageSource,
  type PiPackageInstallResult,
  type PiPackageListResult,
  type PiPackageRemoveResult,
  type PiPackageSetEnabledResult,
} from "@xueer/shared";

type PiPackagesService = {
  list: typeof listPiPackages;
  install: typeof installPiPackage;
  remove: typeof removePiPackage;
  setEnabled: typeof setPiPackageEnabled;
};

export type PiPackagesIpcDeps = {
  handle: (channel: string, fn: (...args: any[]) => Promise<any>) => void;
  getNpmPath: () => string | undefined;
  /** Test seam at the service boundary; production uses the agent-runtime module. */
  service?: PiPackagesService;
  /** Called after an install, remove, or toggle changed the stored package set. */
  onChanged?: () => void;
};

function invalidArgument(message: string): Error {
  return Object.assign(new Error(message), { errorCode: ErrorCodes.INVALID_ARGUMENT });
}

function requireSource(input: unknown): string {
  const raw = typeof input === "object" && input !== null && "source" in input
    ? (input as { source?: unknown }).source
    : undefined;
  const source = typeof raw === "string" ? raw.trim() : "";
  if (!source) throw invalidArgument("package name required");
  try {
    return normalizePiPackageSource(source);
  } catch (error) {
    throw invalidArgument(error instanceof Error ? error.message : String(error));
  }
}

function requireEnabled(input: unknown): boolean {
  const raw = typeof input === "object" && input !== null && "enabled" in input
    ? (input as { enabled?: unknown }).enabled
    : undefined;
  if (typeof raw !== "boolean") throw invalidArgument("enabled must be a boolean");
  return raw;
}

export function registerPiPackagesIpc(deps: PiPackagesIpcDeps): void {
  const service: PiPackagesService = deps.service ?? {
    list: listPiPackages,
    install: installPiPackage,
    remove: removePiPackage,
    setEnabled: setPiPackageEnabled,
  };
  const options = (): PiPackagesOptions => {
    const npmPath = deps.getNpmPath();
    return npmPath ? { npmCommand: [npmPath] } : {};
  };

  deps.handle(IPC.invoke.piPackagesList, async (): Promise<PiPackageListResult> => {
    return service.list(options());
  });

  deps.handle(
    IPC.invoke.piPackagesInstall,
    async (input: unknown): Promise<PiPackageInstallResult> => {
      const source = requireSource(input);
      const result = await service.install(source, options());
      deps.onChanged?.();
      return result;
    },
  );

  deps.handle(
    IPC.invoke.piPackagesRemove,
    async (input: unknown): Promise<PiPackageRemoveResult> => {
      const source = requireSource(input);
      const result = await service.remove(source, options());
      if (result.removed) deps.onChanged?.();
      return result;
    },
  );

  deps.handle(
    IPC.invoke.piPackagesSetEnabled,
    async (input: unknown): Promise<PiPackageSetEnabledResult> => {
      const source = requireSource(input);
      const enabled = requireEnabled(input);
      const result = await service.setEnabled(source, enabled, options());
      deps.onChanged?.();
      return result;
    },
  );
}