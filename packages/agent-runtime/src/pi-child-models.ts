/**
 * Materialize Xueer's resolved provider bindings into the Pi agent directory
 * so Pi npm packages that spawn child Pi sessions (e.g. pi-subagents) resolve
 * the same models and credentials the built-in subagents use.
 *
 * A Pi child session builds its own model registry from `<agentDir>/models.json`
 * and `auth.json`; it cannot see Xueer's host-core provider database. Without
 * this bridge a child rejects the parent's `provider/model` with
 * "Unknown subagent model ... in the active Pi model registry".
 *
 * The projection reuses `buildProviderModel`, so the wire api, base URL and
 * model metadata are exactly what the session runtime itself uses. The provider
 * key matches `model.provider` (`vendorKey || row id`), which is the prefix a
 * child receives in its inherited or pinned `provider/model` string.
 *
 * Security boundary: only the Xueer-owned agent directory is written, never
 * `~/.pi`. API keys are stored as Pi's own `models.json` `apiKey` literals —
 * the same trust boundary as Pi's `auth.json`. OAuth vendor rows carry no
 * static key and are skipped; a child cannot refresh them on its own.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Model, Api } from "@earendil-works/pi-ai";
import {
  buildProviderModel,
  type RuntimeProviderConfig,
} from "./provider-binding.js";
import { defaultPiPackagesAgentDir } from "./pi-packages.js";

export type { RuntimeProviderConfig } from "./provider-binding.js";

export type PiChildModelsOptions = {
  /** Pi agent directory. Defaults to `XUEER_PI_AGENT_DIR` or `~/.xueer/agent`. */
  agentDir?: string;
};

/** Same provider identity the session runtime projects onto `model.provider`. */
function childProviderId(provider: RuntimeProviderConfig): string {
  return provider.extensionAgentKey
    ? provider.id
    : provider.vendorKey?.trim() || provider.id;
}

/** A static credential a child can use without a host round-trip. */
function childApiKey(provider: RuntimeProviderConfig): string | undefined {
  if (provider.authKind === "oauth") return undefined;
  if (provider.authKind === "none") return "xueer-local";
  const key = provider.apiKey?.trim();
  return key ? key : undefined;
}

/** Curated model fields Pi's `models.json` custom model entries understand. */
function serializeModel(model: Model<Api>): Record<string, unknown> {
  const entry: Record<string, unknown> = { id: model.id, api: model.api };
  if (model.name) entry.name = model.name;
  if (typeof model.reasoning === "boolean") entry.reasoning = model.reasoning;
  if (Array.isArray(model.input) && model.input.length > 0) entry.input = [...model.input];
  if (typeof model.contextWindow === "number" && model.contextWindow > 0) {
    entry.contextWindow = model.contextWindow;
  }
  if (typeof model.maxTokens === "number" && model.maxTokens > 0) entry.maxTokens = model.maxTokens;
  if (model.cost) entry.cost = model.cost;
  if (model.compat) entry.compat = model.compat;
  if (model.headers && Object.keys(model.headers).length > 0) entry.headers = model.headers;
  if (model.thinkingLevelMap) entry.thinkingLevelMap = model.thinkingLevelMap;
  return entry;
}

type PiChildProviderEntry = {
  baseUrl?: string;
  api: string;
  apiKey: string;
  models: Record<string, unknown>[];
};

/**
 * Build the `providers` map for `models.json` from resolved provider bindings.
 * Providers sharing an identity merge their models; rows without a usable
 * static credential or endpoint are omitted so a child never sees an
 * unauthenticated or unreachable pin.
 */
export function buildPiChildModelsJson(
  providers: readonly RuntimeProviderConfig[],
): { providers: Record<string, PiChildProviderEntry> } {
  const out: Record<string, PiChildProviderEntry> = {};
  for (const provider of providers) {
    const apiKey = childApiKey(provider);
    if (!apiKey) continue;
    const id = childProviderId(provider);
    const model = buildProviderModel(provider);
    // A child reaches the provider over HTTP, so a binding with no endpoint
    // (host-internal providers such as image generation) is not child-usable.
    // Writing `baseUrl: ""` would also make Pi reject the whole models.json.
    const baseUrl = typeof model.baseUrl === "string" ? model.baseUrl.trim() : "";
    if (!baseUrl) continue;
    const entry = out[id] ?? { api: model.api, apiKey, models: [] };
    entry.baseUrl = baseUrl;
    entry.api = model.api;
    entry.apiKey = apiKey;
    if (!entry.models.some((existing) => existing.id === model.id)) {
      entry.models.push(serializeModel(model));
    }
    out[id] = entry;
  }
  return { providers: out };
}

function readExistingDocument(file: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or malformed file: start from an empty document.
  }
  return {};
}

let syncQueue: Promise<unknown> = Promise.resolve();

/**
 * Merge the managed provider entries into `<agentDir>/models.json`, preserving
 * any unrelated providers the user configured by hand. Writes are serialized
 * and atomic; an unchanged document is left untouched.
 */
export async function syncPiChildModels(
  providers: readonly RuntimeProviderConfig[],
  options: PiChildModelsOptions = {},
): Promise<void> {
  const agentDir = resolve(options.agentDir ?? defaultPiPackagesAgentDir());
  const run = async (): Promise<void> => {
    const { providers: managed } = buildPiChildModelsJson(providers);
    const file = join(agentDir, "models.json");
    const existing = readExistingDocument(file);
    const existingProviders =
      existing.providers && typeof existing.providers === "object" && !Array.isArray(existing.providers)
        ? (existing.providers as Record<string, unknown>)
        : {};
    // Pi's ModelConfig rejects the entire document when any provider carries an
    // empty baseUrl. Earlier syncs projected host-internal providers that way,
    // so drop those legacy entries on merge; a valid hand-written provider stays.
    const preserved: Record<string, unknown> = {};
    for (const [id, entry] of Object.entries(existingProviders)) {
      if (entry && typeof entry === "object" && (entry as { baseUrl?: unknown }).baseUrl === "") continue;
      preserved[id] = entry;
    }
    const merged = {
      ...existing,
      providers: { ...preserved, ...managed },
    };
    const next = `${JSON.stringify(merged, null, 2)}\n`;
    let current = "";
    try {
      current = readFileSync(file, "utf8");
    } catch {
      // File does not exist yet.
    }
    if (current === next) return;
    mkdirSync(agentDir, { recursive: true });
    const tmp = join(agentDir, `.models-${randomUUID()}.tmp`);
    writeFileSync(tmp, next, "utf8");
    renameSync(tmp, file);
  };
  const next = syncQueue.then(run, run);
  syncQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}