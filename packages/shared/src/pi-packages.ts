/**
 * Pi packages installed through Pi's own package manager (ADR 0356).
 *
 * Xueer keeps its own Pi agent directory (`~/.xueer/agent`), so installing a
 * Pi npm package never reads or rewrites `~/.pi`. The persisted source list
 * lives in Pi's `settings.json` (`packages`); every enabled user-scope
 * extension entry the package resolves is loaded as a trusted extension in
 * the agent sidecar, beside plugin-contributed extensions.
 */
export type PiPackageInfo = {
  /** Source persisted in Pi settings, e.g. `npm:pi-foo` or `npm:@scope/pkg@1.0.0`. */
  source: string;
  /** Installed `package.json` name, falling back to the parsed npm spec. */
  name: string;
  version?: string;
  description?: string;
  /** True when Pi resolves an installed directory for this package. */
  installed: boolean;
  /** False when the package is installed but turned off in Pi settings. */
  enabled: boolean;
  /** Enabled user-scope extension entries Pi resolves from this package. */
  extensions: number;
};

export type PiPackageFailure = {
  source: string;
  message: string;
};

export type PiPackageListResult = {
  /** Xueer's own Pi agent directory that holds the package store. */
  agentDir: string;
  packages: PiPackageInfo[];
  failures: PiPackageFailure[];
};

export type PiPackageInstallResult = PiPackageListResult & {
  source: string;
};

export type PiPackageRemoveResult = PiPackageListResult & {
  source: string;
  /** True when the package was listed in Pi settings and has been removed. */
  removed: boolean;
};

export type PiPackageSetEnabledResult = PiPackageListResult & {
  source: string;
  enabled: boolean;
};

/**
 * Normalize a user-entered Pi plugin source to `npm:<spec>`.
 *
 * Only npm packages are accepted; git, http(s), file paths, flags, whitespace
 * and control characters are rejected before anything reaches npm or Pi's
 * package manager.
 */
export function normalizePiPackageSource(input: string): string {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) throw new Error("package name required");
  if (/[\s\0]/.test(raw)) throw new Error("package name must not contain spaces");
  if (raw.startsWith("-")) throw new Error("package name must not start with '-'");
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(raw);
  if (scheme && scheme[1].toLowerCase() !== "npm") {
    throw new Error("only npm packages are supported (use npm:<package>)");
  }
  const spec = raw.startsWith("npm:") ? raw.slice("npm:".length) : raw;
  if (
    !spec ||
    spec.startsWith(".") ||
    spec.startsWith("/") ||
    spec.startsWith("\\") ||
    /^[a-zA-Z]:[\\/]/.test(spec)
  ) {
    throw new Error("only npm packages are supported (use npm:<package>)");
  }
  const npmSpec = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:@[a-zA-Z0-9._~^<>=*|:-]+)?$/i;
  if (!npmSpec.test(spec)) {
    throw new Error(`invalid npm package spec: ${raw}`);
  }
  return `npm:${spec}`;
}