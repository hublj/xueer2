import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildPiChildModelsJson,
  syncPiChildModels,
  type RuntimeProviderConfig,
} from "./pi-child-models.js";

function provider(overrides: Partial<RuntimeProviderConfig> = {}): RuntimeProviderConfig {
  return {
    id: "row-1",
    name: "SenseNova",
    vendorKey: "sensenova1",
    baseUrl: "https://api.sensenova.cn/v1",
    modelId: "sensenova-6.9-flash",
    apiKey: "sk-test",
    authKind: "api_key",
    apiStyle: "openai-completions",
    supportsReasoning: false,
    supportedThinkingLevels: [],
    ...overrides,
  };
}

describe("buildPiChildModelsJson", () => {
  it("keys the provider by vendor key and projects the session model", () => {
    const { providers } = buildPiChildModelsJson([provider()]);
    const entry = providers.sensenova1;
    expect(entry).toBeDefined();
    expect(entry.api).toBe("openai-completions");
    expect(entry.baseUrl).toBe("https://api.sensenova.cn/v1");
    expect(entry.apiKey).toBe("sk-test");
    expect(entry.models).toHaveLength(1);
    expect(entry.models[0].id).toBe("sensenova-6.9-flash");
    expect(entry.models[0].contextWindow).toBeGreaterThan(0);
    expect(entry.models[0].maxTokens).toBeGreaterThan(0);
  });

  it("falls back to the row id when no vendor key is set", () => {
    const { providers } = buildPiChildModelsJson([provider({ vendorKey: undefined })]);
    expect(providers["row-1"]).toBeDefined();
    expect(providers.sensenova1).toBeUndefined();
  });

  it("merges models that share a provider identity", () => {
    const { providers } = buildPiChildModelsJson([
      provider(),
      provider({ modelId: "sensenova-6.9-pro" }),
    ]);
    expect(Object.keys(providers)).toEqual(["sensenova1"]);
    expect(providers.sensenova1.models.map((model) => model.id)).toEqual([
      "sensenova-6.9-flash",
      "sensenova-6.9-pro",
    ]);
  });

  it("skips OAuth rows and gives no-auth rows a usable dummy key", () => {
    const { providers } = buildPiChildModelsJson([
      provider({ id: "oauth-row", vendorKey: "vendor", authKind: "oauth", apiKey: "" }),
      provider({ id: "local-row", vendorKey: "local", authKind: "none", apiKey: "" }),
    ]);
    expect(providers.vendor).toBeUndefined();
    expect(providers.local.apiKey).toBeTruthy();
  });

  it("omits rows with no endpoint so an empty baseUrl never poisons models.json", () => {
    const { providers } = buildPiChildModelsJson([
      provider({ id: "internal-images", vendorKey: "images", baseUrl: "", authKind: "none", apiKey: "" }),
      provider({ id: "blank-base", vendorKey: "blank", baseUrl: "   " }),
      provider(),
    ]);
    expect(providers.images).toBeUndefined();
    expect(providers.blank).toBeUndefined();
    expect(providers.sensenova1).toBeDefined();
    for (const entry of Object.values(providers)) {
      expect(entry.baseUrl).not.toBe("");
    }
  });
});

describe("syncPiChildModels", () => {
  let agentDir: string;

  beforeEach(() => {
    agentDir = mkdtempSync(join(tmpdir(), "xueer-pi-child-models-"));
  });

  afterEach(() => {
    rmSync(agentDir, { recursive: true, force: true });
  });

  it("writes models.json a child Pi registry can read", async () => {
    await syncPiChildModels([provider()], { agentDir });
    const doc = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8"));
    expect(doc.providers.sensenova1.models[0].id).toBe("sensenova-6.9-flash");
    expect(doc.providers.sensenova1.apiKey).toBe("sk-test");
  });

  it("preserves unrelated providers and is idempotent", async () => {
    writeFileSync(
      join(agentDir, "models.json"),
      JSON.stringify({ providers: { ollama: { baseUrl: "http://localhost:11434/v1", models: [] } } }),
      "utf8",
    );
    await syncPiChildModels([provider()], { agentDir });
    const first = readFileSync(join(agentDir, "models.json"), "utf8");
    const doc = JSON.parse(first);
    expect(doc.providers.ollama).toBeDefined();
    expect(doc.providers.sensenova1).toBeDefined();

    await syncPiChildModels([provider()], { agentDir });
    expect(readFileSync(join(agentDir, "models.json"), "utf8")).toBe(first);
  });

  it("drops legacy empty-baseUrl entries that would make Pi reject the whole file", async () => {
    writeFileSync(
      join(agentDir, "models.json"),
      JSON.stringify({
        providers: {
          images: { api: "openai-completions", apiKey: "xueer-local", baseUrl: "", models: [{ id: "gpt6.1-terra" }] },
          ollama: { baseUrl: "http://localhost:11434/v1", models: [] },
        },
      }),
      "utf8",
    );
    await syncPiChildModels([provider()], { agentDir });
    const doc = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8"));
    expect(doc.providers.images).toBeUndefined();
    expect(doc.providers.ollama).toBeDefined();
    expect(doc.providers.sensenova1).toBeDefined();
  });
});