import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizePiPackageSource } from "@xueer/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installPiPackage,
  listPiPackages,
  loadPiPackageSkill,
  removePiPackage,
  resolvePiPackageExtensions,
  resolvePiPackageResources,
  setPiPackageEnabled,
  withNpmScriptsDisabled,
} from "./pi-packages.js";

/**
 * Fake npm CLI run through `[process.execPath, script]`. It refuses calls
 * without `--ignore-scripts`, materializes a package under the requested
 * `--prefix`, and removes it again. `evil` specs declare an extension outside
 * the package so the resolver's containment guard can be exercised.
 */
const FAKE_NPM = `
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
if (!argv.includes("--ignore-scripts")) {
  console.error("missing --ignore-scripts");
  process.exit(9);
}
const command = argv.find((arg) => arg === "install" || arg === "uninstall");
const prefixIndex = argv.indexOf("--prefix");
const prefix = prefixIndex >= 0 ? argv[prefixIndex + 1] : undefined;
if (!command || !prefix) {
  console.error("unexpected args", argv);
  process.exit(8);
}
const specs = argv.filter(
  (arg, index) =>
    arg !== command &&
    arg !== "--ignore-scripts" &&
    arg !== "--prefix" &&
    index !== prefixIndex + 1 &&
    !arg.startsWith("--"),
);
const nameFrom = (spec) => {
  const body = spec.startsWith("npm:") ? spec.slice(4) : spec;
  if (body.startsWith("@")) {
    const at = body.indexOf("@", body.indexOf("/") + 1);
    return at > 0 ? body.slice(0, at) : body;
  }
  const at = body.indexOf("@");
  return at > 0 ? body.slice(0, at) : body;
};
const pkgPath = join(prefix, "package.json");
const root = existsSync(pkgPath)
  ? JSON.parse(readFileSync(pkgPath, "utf8"))
  : { name: "pi-extensions", private: true };

if (command === "install") {
  root.dependencies = { ...(root.dependencies ?? {}) };
  for (const spec of specs) {
    const name = nameFrom(spec);
    const dir = join(prefix, "node_modules", name);
    mkdirSync(dir, { recursive: true });
    const escaped = name.includes("evil");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name,
        version: "1.2.3",
        description: "fake pi package",
        pi: {
          extensions: [escaped ? "../../../escaped.js" : "index.js"],
          ...(escaped ? {} : { skills: ["./skills"], prompts: ["./prompts"] }),
        },
      }),
    );
    writeFileSync(join(dir, "index.js"), "export default function () {}\\n");
    if (!escaped) {
      mkdirSync(join(dir, "skills", "demo-skill"), { recursive: true });
      writeFileSync(
        join(dir, "skills", "demo-skill", "SKILL.md"),
        "---\\nname: demo-skill\\ndescription: Demo skill from pi-demo\\n---\\n\\n# Demo\\n\\nFollow the demo.\\n",
      );
      mkdirSync(join(dir, "prompts"), { recursive: true });
      writeFileSync(
        join(dir, "prompts", "demo-prompt.md"),
        "---\\ndescription: Demo prompt from pi-demo\\nargument-hint: \\\"<topic>\\\"\\n---\\n\\nDo the demo for $1.\\n",
      );
    }
    root.dependencies[name] = "^1.2.3";
  }
  writeFileSync(pkgPath, JSON.stringify(root, null, 2));
  process.exit(0);
}

for (const spec of specs) {
  const name = nameFrom(spec);
  rmSync(join(prefix, "node_modules", name), { recursive: true, force: true });
  if (root.dependencies) delete root.dependencies[name];
}
writeFileSync(pkgPath, JSON.stringify(root, null, 2));
process.exit(0);
`;

let root: string;
let agentDir: string;
let fakeNpm: string;
let npmCommand: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pi-packages-"));
  agentDir = join(root, "agent");
  fakeNpm = join(root, "fake-npm.mjs");
  writeFileSync(fakeNpm, FAKE_NPM);
  npmCommand = [process.execPath, fakeNpm];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("normalizePiPackageSource", () => {
  it("accepts bare and npm-prefixed package specs", () => {
    expect(normalizePiPackageSource("pi-foo")).toBe("npm:pi-foo");
    expect(normalizePiPackageSource("npm:pi-foo")).toBe("npm:pi-foo");
    expect(normalizePiPackageSource("  npm:@scope/pi-foo@1.2.3 ")).toBe("npm:@scope/pi-foo@1.2.3");
    expect(normalizePiPackageSource("pi-foo@latest")).toBe("npm:pi-foo@latest");
  });

  it("rejects non-npm sources, flags, paths, and whitespace", () => {
    expect(() => normalizePiPackageSource("")).toThrow();
    expect(() => normalizePiPackageSource("git:github.com/user/repo")).toThrow(/only npm/);
    expect(() => normalizePiPackageSource("https://example.com/pkg.tgz")).toThrow(/only npm/);
    expect(() => normalizePiPackageSource("./local-plugin")).toThrow(/only npm/);
    expect(() => normalizePiPackageSource("C:\\\\plugins\\\\x")).toThrow(/only npm/);
    expect(() => normalizePiPackageSource("--prefix")).toThrow();
    expect(() => normalizePiPackageSource("npm:pi-foo --evil")).toThrow();
  });
});

describe("withNpmScriptsDisabled", () => {
  it("appends --ignore-scripts once", () => {
    expect(withNpmScriptsDisabled(["npm"])).toEqual(["npm", "--ignore-scripts"]);
    expect(withNpmScriptsDisabled(["npm", "--ignore-scripts"])).toEqual([
      "npm",
      "--ignore-scripts",
    ]);
    expect(withNpmScriptsDisabled([])).toEqual(["npm", "--ignore-scripts"]);
  });
});

describe("pi packages", () => {
  it("installs into the Xueer agent dir, persists the source, and resolves extensions", async () => {
    const installed = await installPiPackage("pi-demo", { agentDir, npmCommand });
    expect(installed.source).toBe("npm:pi-demo");
    expect(installed.failures).toEqual([]);
    expect(installed.packages).toEqual([
      {
        source: "npm:pi-demo",
        name: "pi-demo",
        version: "1.2.3",
        description: "fake pi package",
        installed: true,
        enabled: true,
        extensions: 1,
      },
    ]);

    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    expect(settings.packages).toEqual(["npm:pi-demo"]);

    const listed = await listPiPackages({ agentDir, npmCommand });
    expect(listed.packages.map((pkg) => pkg.name)).toEqual(["pi-demo"]);

    const specs = await resolvePiPackageExtensions({ agentDir, npmCommand });
    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({
      label: "pi-demo",
      source: "user",
      entry: expect.stringContaining(join("node_modules", "pi-demo", "index.js")),
      root: expect.stringContaining(join("node_modules", "pi-demo")),
    });

    const removed = await removePiPackage("pi-demo", { agentDir, npmCommand });
    expect(removed.removed).toBe(true);
    expect(removed.packages).toEqual([]);
    expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual([]);
    expect(existsSync(join(agentDir, "npm", "node_modules", "pi-demo"))).toBe(false);
    expect(await resolvePiPackageExtensions({ agentDir, npmCommand })).toEqual([]);
  });

  it("removes a versioned source by bare package name", async () => {
    await installPiPackage("pi-demo@1.2.3", { agentDir, npmCommand });
    const listed = await listPiPackages({ agentDir, npmCommand });
    expect(listed.packages[0]?.source).toBe("npm:pi-demo@1.2.3");
    const removed = await removePiPackage("pi-demo", { agentDir, npmCommand });
    expect(removed.removed).toBe(true);
    expect(removed.packages).toEqual([]);
  });

  it("keeps other settings.json fields when persisting packages", async () => {
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({ theme: "dark", packages: [] }, null, 2),
    );
    await installPiPackage("npm:pi-keep", { agentDir, npmCommand });
    const settings = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    expect(settings.theme).toBe("dark");
    expect(settings.packages).toEqual(["npm:pi-keep"]);
  });

  it("drops package extensions that resolve outside the agent directory", async () => {
    writeFileSync(join(root, "escaped.js"), "export default function () {}\\n");
    await installPiPackage("pi-evil", { agentDir, npmCommand });
    const specs = await resolvePiPackageExtensions({ agentDir, npmCommand });
    expect(specs).toEqual([]);
  });

  it("can turn an installed package off and back on without uninstalling it", async () => {
    await installPiPackage("pi-demo", { agentDir, npmCommand });
    expect(await resolvePiPackageExtensions({ agentDir, npmCommand })).toHaveLength(1);

    const disabled = await setPiPackageEnabled("npm:pi-demo", false, {
      agentDir,
      npmCommand,
    });
    expect(disabled.enabled).toBe(false);
    expect(disabled.packages[0]).toMatchObject({
      source: "npm:pi-demo",
      installed: true,
      enabled: false,
      extensions: 0,
    });
    expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual([
      { source: "npm:pi-demo", autoload: false },
    ]);
    expect(await resolvePiPackageExtensions({ agentDir, npmCommand })).toEqual([]);
    expect(existsSync(join(agentDir, "npm", "node_modules", "pi-demo"))).toBe(true);

    const enabled = await setPiPackageEnabled("pi-demo", true, { agentDir, npmCommand });
    expect(enabled.enabled).toBe(true);
    expect(enabled.packages[0]).toMatchObject({ enabled: true, extensions: 1 });
    expect(JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")).packages).toEqual([
      "npm:pi-demo",
    ]);
    expect(await resolvePiPackageExtensions({ agentDir, npmCommand })).toHaveLength(1);
  });

  it("resolves skills and prompt templates carried by an installed package", async () => {
    await installPiPackage("pi-demo", { agentDir, npmCommand });
    const resources = await resolvePiPackageResources({ agentDir, npmCommand });
    expect(resources.skills).toEqual([
      {
        id: "pi-package/pi-demo/demo-skill",
        name: "demo-skill",
        description: "Demo skill from pi-demo",
        path: expect.stringContaining(
          join("node_modules", "pi-demo", "skills", "demo-skill", "SKILL.md"),
        ),
        source: "npm:pi-demo",
        disableModelInvocation: false,
      },
    ]);
    expect(resources.prompts).toEqual([
      {
        name: "demo-prompt",
        description: "Demo prompt from pi-demo",
        content: "Do the demo for $1.",
        argumentHint: "<topic>",
        path: expect.stringContaining(join("node_modules", "pi-demo", "prompts", "demo-prompt.md")),
        source: "npm:pi-demo",
      },
    ]);

    const skill = await loadPiPackageSkill("pi-package/pi-demo/demo-skill", {
      agentDir,
      npmCommand,
    });
    expect(skill).toEqual({
      id: "pi-package/pi-demo/demo-skill",
      name: "demo-skill",
      body: "# Demo\n\nFollow the demo.",
      location: expect.stringContaining(join("node_modules", "pi-demo", "skills", "demo-skill", "SKILL.md")),
    });
    expect(await loadPiPackageSkill("pi-package/pi-demo/missing", { agentDir, npmCommand })).toBeUndefined();
    expect(await loadPiPackageSkill("someone-else/skill", { agentDir, npmCommand })).toBeUndefined();
  });

  it("hides skills and prompts of a disabled package, and drops them on removal", async () => {
    await installPiPackage("pi-demo", { agentDir, npmCommand });
    await setPiPackageEnabled("npm:pi-demo", false, { agentDir, npmCommand });
    expect(await resolvePiPackageResources({ agentDir, npmCommand })).toEqual({
      skills: [],
      prompts: [],
    });
    expect(await loadPiPackageSkill("pi-package/pi-demo/demo-skill", { agentDir, npmCommand }))
      .toBeUndefined();

    await setPiPackageEnabled("npm:pi-demo", true, { agentDir, npmCommand });
    expect((await resolvePiPackageResources({ agentDir, npmCommand })).skills).toHaveLength(1);
    await removePiPackage("pi-demo", { agentDir, npmCommand });
    expect(await resolvePiPackageResources({ agentDir, npmCommand })).toEqual({
      skills: [],
      prompts: [],
    });
  });

  it("fails before running npm for unsupported sources and leaves settings untouched", async () => {
    await expect(
      installPiPackage("git:github.com/user/repo", { agentDir, npmCommand }),
    ).rejects.toThrow(/only npm/);
    expect(existsSync(join(agentDir, "settings.json"))).toBe(false);
  });
});