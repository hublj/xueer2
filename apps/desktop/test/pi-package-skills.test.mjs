import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";

register(new URL("./helpers/ts-import-hooks.mjs", import.meta.url));
const { createComposerCommandService } = await import("../electron/main/ipc/composer-ipc.ts");

function service(overrides = {}) {
  return createComposerCommandService({
    plugins: { listLoaded: () => [], getSkills: () => [], getCommands: () => [] },
    agentExtensions: { allCommands: () => [] },
    activeUserSkills: async () => [],
    pluginActiveInProject: () => true,
    loadComposerTemplatesCached: async () => [],
    ...overrides,
  });
}

test("composer lists Pi package skills as explicit /skill: commands", async () => {
  const commands = await service({
    loadPiPackageSkills: async () => [
      {
        id: "pi-package/pi-subagents/council-mode",
        name: "council-mode",
        description: "Run a supervisor-mediated advisor council",
      },
    ],
  }).buildComposerCommands("/repo");
  const skill = commands.find(
    (command) => command.kind === "skill" && command.skillId === "pi-package/pi-subagents/council-mode",
  );
  assert.deepEqual(skill, {
    name: "skill:pi-package/pi-subagents/council-mode",
    kind: "skill",
    title: "council-mode",
    description: "Run a supervisor-mediated advisor council",
    skillId: "pi-package/pi-subagents/council-mode",
  });
});

test("a failing Pi package skill lookup does not break the composer command list", async () => {
  const commands = await service({
    loadPiPackageSkills: async () => {
      throw new Error("broken package store");
    },
  }).buildComposerCommands(null);
  assert.ok(commands.length > 0);
});