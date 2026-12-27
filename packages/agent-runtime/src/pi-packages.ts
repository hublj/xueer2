/**
 * Pi package management (ADR 0356).
 *
 * Xueer calls Pi's own `DefaultPackageManager` so Pi packages are installed,
 * listed and removed exactly the way Pi expects: the source list lives in
 * `<agentDir>/settings.json` under `packages`, npm packages install under
 * `<agentDir>/npm`, and `pi.extensions` is resolved by Pi's own rules.
 *
 * The store is Xueer's own Pi agent directory (`~/.xueer/agent`), never
 * `~/.pi`, so the user's Pi CLI setup stays untouched.
 *
 * Security boundary: only npm sources are accepted (shared
 * `normalizePiPackageSource`), npm runs with `--ignore-scripts`, and an
 * extension entry is handed to the agent sidecar only when its real path is
 * inside the agent directory.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import {
  DefaultPackageManager,
  SettingsManager,
  loadSkills,
  parseFrontmatter,
  stripFrontmatter,
  type PackageSource,
} from "@earendil-works/pi-coding-agent";
import {
  normalizePiPackageSource,
  type PiPackageFailure,
  type PiPackageInfo,
  type PiPackageInstallResult,
  type PiPackageListResult,
  type PiPackageRemoveResult,
  type PiPackageSetEnabledResult,
} from "@xueer/shared";
import type { TrustedExtensionSpec } from "./extensions/types.js";

export type PiPackagesOptions = {
  /** Pi agent directory. Defaults to `XUEER_PI_AGENT_DIR` or `~/.xueer/agent`. */
  agentDir?: string;
  /** Directory used for settings lookup. Only user-scope packages are read or written. */
  cwd?: string;
  /**
   * npm executable plus leading command arguments, e.g. `[npmPath]`.
   * `--ignore-scripts` is appended to those arguments before Pi adds its own.
   */
  npmCommand?: string[];
};

export function defaultPiPackagesAgentDir(): string {
  const override = process.env.XUEER_PI_AGENT_DIR?.trim();
  return override ? resolve(override) : join(homedir(), ".xueer", "agent");
}

/** Append `--ignore-scripts` to the configured npm command so installs never run lifecycle scripts. */
export function withNpmScriptsDisabled(command: readonly string[]): string[] {
  const base = command.length > 0 ? [...command] : ["npm"];
  if (base.includes("--ignore-scripts")) return base;
  return [...base, "--ignore-scripts"];
}

type PiManager = {
  manager: DefaultPackageManager;
  settingsManager: SettingsManager;
  agentDir: string;
};

function createPiManager(options: PiPackagesOptions): PiManager {
  const agentDir = resolve(options.agentDir ?? defaultPiPackagesAgentDir());
  const cwd = resolve(options.cwd ?? agentDir);
  // `projectTrusted: false` keeps `<cwd>/.pi/settings.json` out of this flow:
  // only packages explicitly installed in Xueer's own agent directory count.
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
  const npmCommand = withNpmScriptsDisabled(options.npmCommand ?? ["npm"]);
  // The instance override is deliberate: Pi's manager reads npmCommand from
  // SettingsManager, and this keeps lifecycle scripts off without persisting
  // an npm setting the user did not ask for.
  settingsManager.getNpmCommand = () => [...npmCommand];
  const manager = new DefaultPackageManager({ cwd, agentDir, settingsManager });
  return { manager, settingsManager, agentDir };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isInsideDir(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
}

type InstalledPackageIdentity = {
  name?: string;
  version?: string;
  description?: string;
};

function readPackageIdentity(directory: string | undefined): InstalledPackageIdentity | undefined {
  if (!directory) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
    return {
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      version: typeof parsed.version === "string" ? parsed.version : undefined,
      description: typeof parsed.description === "string" ? parsed.description : undefined,
    };
  } catch {
    return undefined;
  }
}

/** Find the nearest directory with a package.json, without leaving `root`. */
function findPackageRoot(start: string, root: string): string | undefined {
  let current = safeRealpath(start);
  while (isInsideDir(root, current)) {
    if (existsSync(join(current, "package.json"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

function packageNameFromSource(source: string): string {
  const spec = source.startsWith("npm:") ? source.slice("npm:".length) : source;
  if (spec.startsWith("@")) {
    const at = spec.indexOf("@", spec.indexOf("/") + 1);
    return at > 0 ? spec.slice(0, at) : spec;
  }
  const at = spec.indexOf("@");
  return at > 0 ? spec.slice(0, at) : spec;
}

function packageSettingSource(entry: PackageSource): string {
  return typeof entry === "string" ? entry : entry.source;
}

const PACKAGE_RESOURCE_FIELDS = ["extensions", "skills", "prompts", "themes"] as const;

/** `autoload: false` with no resource patterns is Pi's fully-disabled form. */
function isPackageSettingEnabled(entry: PackageSource): boolean {
  if (typeof entry === "string") return true;
  if (entry.autoload !== false) return true;
  return PACKAGE_RESOURCE_FIELDS.some(
    (field) => Array.isArray(entry[field]) && (entry[field]?.length ?? 0) > 0,
  );
}

function findConfiguredPackageIndex(
  packages: readonly PackageSource[],
  source: string,
): number {
  const exact = packages.findIndex((entry) => packageSettingSource(entry) === source);
  if (exact >= 0) return exact;
  const targetName = packageNameFromSource(source);
  return packages.findIndex((entry) => {
    const entrySource = packageSettingSource(entry);
    return entrySource.startsWith("npm:") && packageNameFromSource(entrySource) === targetName;
  });
}

async function listWithManager(
  manager: DefaultPackageManager,
  settingsManager: SettingsManager,
  agentDir: string,
): Promise<PiPackageListResult> {
  const configured = manager
    .listConfiguredPackages()
    .filter((pkg) => pkg.scope === "user");
  const enabledBySource = new Map<string, boolean>();
  for (const entry of settingsManager.getGlobalSettings().packages ?? []) {
    enabledBySource.set(packageSettingSource(entry), isPackageSettingEnabled(entry));
  }
  const failures: PiPackageFailure[] = [];
  const extensionCounts = new Map<string, number>();
  try {
    const resolved = await manager.resolve(async () => "skip");
    for (const resource of resolved.extensions) {
      if (!resource.enabled) continue;
      if (resource.metadata.origin !== "package" || resource.metadata.scope !== "user") continue;
      extensionCounts.set(
        resource.metadata.source,
        (extensionCounts.get(resource.metadata.source) ?? 0) + 1,
      );
    }
    for (const failure of resolved.installFailures ?? []) {
      if (failure.scope !== "user") continue;
      failures.push({ source: failure.source, message: failure.message });
    }
  } catch (error) {
    failures.push({ source: "", message: errorMessage(error) });
  }

  const packages: PiPackageInfo[] = configured.map((pkg) => {
    const identity = readPackageIdentity(pkg.installedPath);
    return {
      source: pkg.source,
      name: identity?.name ?? packageNameFromSource(pkg.source),
      ...(identity?.version ? { version: identity.version } : {}),
      ...(identity?.description ? { description: identity.description } : {}),
      installed: Boolean(pkg.installedPath),
      enabled: enabledBySource.get(pkg.source) ?? true,
      extensions: extensionCounts.get(pkg.source) ?? 0,
    };
  });
  packages.sort((a, b) => a.name.localeCompare(b.name));
  return { agentDir, packages, failures };
}

/**
 * User-scope extension entries installed through Pi packages in Xueer's agent
 * directory. Each entry becomes a trusted extension spec for a new session.
 */
export async function resolvePiPackageExtensions(
  options: PiPackagesOptions = {},
): Promise<TrustedExtensionSpec[]> {
  const { manager, agentDir } = createPiManager(options);
  if (!existsSync(join(agentDir, "settings.json"))) return [];
  const resolved = await manager.resolve(async () => "skip");
  const root = safeRealpath(agentDir);
  const seen = new Set<string>();
  const entriesByPackage = new Map<
    string,
    { label: string; packageRoot: string; entries: string[] }
  >();
  for (const resource of resolved.extensions) {
    if (!resource.enabled) continue;
    if (resource.metadata.origin !== "package" || resource.metadata.scope !== "user") continue;
    const entry = safeRealpath(resource.path);
    if (!isInsideDir(root, entry) || seen.has(entry)) continue;
    let isFile = false;
    try {
      isFile = statSync(entry).isFile();
    } catch {
      continue;
    }
    if (!isFile) continue;
    seen.add(entry);
    const packageRoot = resource.metadata.packageRoot
      ? safeRealpath(resource.metadata.packageRoot)
      : findPackageRoot(dirname(entry), root);
    if (!packageRoot || !isInsideDir(root, packageRoot)) continue;
    const identity = readPackageIdentity(packageRoot);
    const key = packageRoot;
    const label = identity?.name ?? packageNameFromSource(resource.metadata.source);
    const group = entriesByPackage.get(key) ?? { label, packageRoot, entries: [] };
    group.entries.push(entry);
    entriesByPackage.set(key, group);
  }

  const specs: TrustedExtensionSpec[] = [];
  for (const group of entriesByPackage.values()) {
    for (const entry of group.entries) {
      const label =
        group.entries.length === 1
          ? group.label
          : `${group.label}/${basename(entry, extname(entry))}`;
      specs.push({
        id: `pi-package:${entry}`,
        entry,
        label,
        source: "user",
        root: group.packageRoot,
      });
    }
  }
  return specs;
}

/** One skill document carried by an installed Pi package (pi.skills / skills/). */
export type PiPackageSkill = {
  /** Xueer skill id: `pi-package/<package name>/<skill name>`. */
  id: string;
  /** Skill name parsed from frontmatter by Pi's own skill loader. */
  name: string;
  description: string;
  /** Absolute path of the markdown document inside the agent directory. */
  path: string;
  /** Package source string from settings.json, e.g. `npm:pi-subagents@0.91.0`. */
  source: string;
  /** Pi's `disable-model-invocation`: explicit `/skill:` use only, hidden from the catalog. */
  disableModelInvocation: boolean;
};

/** One prompt template carried by an installed Pi package (pi.prompts / prompts/). */
export type PiPackagePrompt = {
  name: string;
  description: string;
  content: string;
  argumentHint?: string;
  path: string;
  source: string;
};

export type PiPackageResources = {
  skills: PiPackageSkill[];
  prompts: PiPackagePrompt[];
};

function piPackageSkillId(source: string, skillName: string): string {
  return `pi-package/${packageNameFromSource(source)}/${skillName}`;
}

function templateDescription(frontmatter: Record<string, unknown>, body: string): string {
  if (typeof frontmatter.description === "string" && frontmatter.description.trim()) {
    return frontmatter.description;
  }
  const firstLine = body.split("\n").find((line) => line.trim());
  if (!firstLine) return "";
  return firstLine.length > 60 ? `${firstLine.slice(0, 60)}...` : firstLine;
}

/**
 * Skills and prompt templates installed Pi packages bring besides their
 * extension entry files. Pi's `DefaultPackageManager.resolve()` already knows
 * every resource a package declares (`pi.skills`, `pi.prompts`, default
 * folders); Xueer only used to read `extensions` from it. Paths are confined
 * to the agent directory exactly like extension entries, and only user-scope
 * packages count (ADR 0356).
 */
export async function resolvePiPackageResources(
  options: PiPackagesOptions = {},
): Promise<PiPackageResources> {
  const { manager, agentDir } = createPiManager(options);
  if (!existsSync(join(agentDir, "settings.json"))) return { skills: [], prompts: [] };
  const resolved = await manager.resolve(async () => "skip");
  const root = safeRealpath(agentDir);
  const inside = (path: string): string | undefined => {
    const real = safeRealpath(path);
    return isInsideDir(root, real) ? real : undefined;
  };

  const skillSourceByPath = new Map<string, string>();
  for (const resource of resolved.skills) {
    if (!resource.enabled) continue;
    if (resource.metadata.origin !== "package" || resource.metadata.scope !== "user") continue;
    const path = inside(resource.path);
    if (path) skillSourceByPath.set(path, resource.metadata.source);
  }
  const skills: PiPackageSkill[] = [];
  if (skillSourceByPath.size > 0) {
    const loaded = loadSkills({
      cwd: agentDir,
      agentDir,
      skillPaths: [...skillSourceByPath.keys()],
      includeDefaults: false,
    });
    for (const skill of loaded.skills) {
      const path = safeRealpath(skill.filePath);
      const source = skillSourceByPath.get(path);
      if (!source) continue;
      skills.push({
        id: piPackageSkillId(source, skill.name),
        name: skill.name,
        description: skill.description ?? "",
        path,
        source,
        disableModelInvocation: skill.disableModelInvocation === true,
      });
    }
  }

  const prompts: PiPackagePrompt[] = [];
  const seenPromptNames = new Set<string>();
  for (const resource of resolved.prompts) {
    if (!resource.enabled) continue;
    if (resource.metadata.origin !== "package" || resource.metadata.scope !== "user") continue;
    const path = inside(resource.path);
    if (!path || !path.toLowerCase().endsWith(".md")) continue;
    const name = basename(path, extname(path));
    if (seenPromptNames.has(name)) continue;
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    let parsed: { frontmatter: Record<string, unknown>; body: string };
    try {
      parsed = parseFrontmatter<Record<string, unknown>>(raw);
    } catch {
      continue;
    }
    const content = parsed.body.trim();
    if (!content) continue;
    seenPromptNames.add(name);
    const argumentHint = parsed.frontmatter["argument-hint"];
    prompts.push({
      name,
      description: templateDescription(parsed.frontmatter, content),
      content,
      ...(typeof argumentHint === "string" && argumentHint ? { argumentHint } : {}),
      path,
      source: resource.metadata.source,
    });
  }

  return { skills, prompts };
}

/**
 * Read one package skill document on demand for the `Skill` tool. Returns
 * undefined when the id is not an installed Pi package skill, so callers can
 * keep their existing lookup order unchanged.
 */
export async function loadPiPackageSkill(
  id: string,
  options: PiPackagesOptions = {},
): Promise<{ id: string; name: string; body: string; location: string } | undefined> {
  if (!id.startsWith("pi-package/")) return undefined;
  const { skills } = await resolvePiPackageResources(options);
  const skill = skills.find((item) => item.id === id);
  if (!skill) return undefined;
  let raw: string;
  try {
    raw = readFileSync(skill.path, "utf8");
  } catch {
    return undefined;
  }
  const body = stripFrontmatter(raw).trim();
  if (!body) return undefined;
  return { id: skill.id, name: skill.name, body, location: skill.path };
}

let mutationQueue: Promise<unknown> = Promise.resolve();

/** Installs and settings writes run one at a time so npm and settings.json never race. */
function enqueuePiPackageMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(task, task);
  mutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function listPiPackages(
  options: PiPackagesOptions = {},
): Promise<PiPackageListResult> {
  const { manager, settingsManager, agentDir } = createPiManager(options);
  return listWithManager(manager, settingsManager, agentDir);
}

export async function installPiPackage(
  source: string,
  options: PiPackagesOptions = {},
): Promise<PiPackageInstallResult> {
  const normalized = normalizePiPackageSource(source);
  return enqueuePiPackageMutation(async () => {
    const { manager, settingsManager, agentDir } = createPiManager(options);
    mkdirSync(agentDir, { recursive: true });
    await manager.installAndPersist(normalized, { local: false });
    return { ...(await listWithManager(manager, settingsManager, agentDir)), source: normalized };
  });
}

export async function removePiPackage(
  source: string,
  options: PiPackagesOptions = {},
): Promise<PiPackageRemoveResult> {
  const normalized = normalizePiPackageSource(source);
  return enqueuePiPackageMutation(async () => {
    const { manager, settingsManager, agentDir } = createPiManager(options);
    const removed = await manager.removeAndPersist(normalized, { local: false });
    return {
      ...(await listWithManager(manager, settingsManager, agentDir)),
      source: normalized,
      removed,
    };
  });
}

/**
 * Turn an installed Pi package off or back on without uninstalling it.
 *
 * Off persists Pi's own filtered form `{source, autoload:false}`, which loads
 * no resources; on restores the original source string so all resources load
 * again on the next session.
 */
export async function setPiPackageEnabled(
  source: string,
  enabled: boolean,
  options: PiPackagesOptions = {},
): Promise<PiPackageSetEnabledResult> {
  const normalized = normalizePiPackageSource(source);
  return enqueuePiPackageMutation(async () => {
    const { manager, settingsManager, agentDir } = createPiManager(options);
    const packages = [...(settingsManager.getGlobalSettings().packages ?? [])];
    const index = findConfiguredPackageIndex(packages, normalized);
    if (index < 0) {
      throw new Error(`Pi plugin is not installed: ${normalized}`);
    }
    const current = packages[index];
    const currentSource = packageSettingSource(current);
    if (isPackageSettingEnabled(current) !== enabled) {
      packages[index] = enabled ? currentSource : { source: currentSource, autoload: false };
      settingsManager.setPackages(packages);
      await settingsManager.flush();
    }
    const listed = await listWithManager(manager, settingsManager, agentDir);
    return { ...listed, source: normalized, enabled };
  });
}