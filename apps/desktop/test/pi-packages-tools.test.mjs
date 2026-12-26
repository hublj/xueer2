import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";

register(new URL("./helpers/ts-import-hooks.mjs", import.meta.url));
const { registerPiPackagesTools } = await import("../electron/main/pi-packages-tools.ts");

function setup(overrides = {}) {
  const tools = new Map();
  const calls = [];
  const changes = [];
  const listResult = {
    agentDir: "/agent",
    packages: [
      {
        source: "npm:pi-foo",
        name: "pi-foo",
        version: "1.2.3",
        description: "Fixture Pi plugin",
        installed: true,
        extensions: 2,
      },
    ],
    failures: [],
  };
  const service = {
    list: async (options) => {
      calls.push({ op: "list", options });
      return listResult;
    },
    install: async (source, options) => {
      calls.push({ op: "install", source, options });
      return { ...listResult, source };
    },
    remove: async (source, options) => {
      calls.push({ op: "remove", source, options });
      return { ...listResult, source, removed: true };
    },
    ...overrides,
  };
  registerPiPackagesTools(
    { setLocalTool: (name, handler) => tools.set(name, handler) },
    {
      getNpmPath: () => "/opt/node/npm",
      onChanged: () => changes.push("changed"),
      service: overrides.service ?? service,
    },
  );
  return { tools, calls, changes, listResult };
}

const invoke = (tools, name, args = {}) =>
  tools.get(name)({
    sessionId: "s",
    toolCallId: "call-1",
    args,
    signal: new AbortController().signal,
  });

test("registers the three Pi plugin tools and renders the store for the model", async () => {
  const { tools, calls, listResult } = setup();
  listResult.failures.push({ source: "npm:pi-broken", message: "not installed" });
  assert.deepEqual([...tools.keys()], [
    "PiPluginList",
    "PiPluginInstall",
    "PiPluginRemove",
  ]);

  const result = await invoke(tools, "PiPluginList");
  assert.equal(result.ok, true);
  assert.match(result.content, /Store: \/agent/);
  assert.match(result.content, /- pi-foo v1\.2\.3 \[npm:pi-foo\] 2 extension\(s\) - Fixture Pi plugin/);
  assert.match(result.content, /! npm:pi-broken: not installed/);
  assert.deepEqual(calls, [{ op: "list", options: { npmCommand: ["/opt/node/npm"] } }]);
});

test("install normalizes the source, uses the chosen npm path, and announces the change", async () => {
  const { tools, calls, changes } = setup();
  const result = await invoke(tools, "PiPluginInstall", { source: " npm:@scope/pi-foo@1.2.3 " });
  assert.equal(result.ok, true);
  assert.match(result.content, /Installed npm:@scope\/pi-foo@1\.2\.3\./);
  assert.match(result.content, /New sessions load its extensions automatically/);
  assert.deepEqual(changes, ["changed"]);
  assert.deepEqual(calls, [
    {
      op: "install",
      source: "npm:@scope/pi-foo@1.2.3",
      options: { npmCommand: ["/opt/node/npm"] },
    },
  ]);
});

test("remove reports configured and not-configured packages, announcing only real removals", async () => {
  const removed = setup();
  const ok = await invoke(removed.tools, "PiPluginRemove", { source: "pi-foo" });
  assert.equal(ok.ok, true);
  assert.match(ok.content, /Removed npm:pi-foo\./);
  assert.deepEqual(removed.changes, ["changed"]);
  assert.deepEqual(removed.calls, [
    { op: "remove", source: "npm:pi-foo", options: { npmCommand: ["/opt/node/npm"] } },
  ]);

  const absent = setup({
    service: {
      list: async () => ({ agentDir: "/agent", packages: [], failures: [] }),
      install: async () => {
        throw new Error("not used");
      },
      remove: async (source, options) => {
        absent.calls.push({ op: "remove", source, options });
        return { agentDir: "/agent", packages: [], failures: [], source, removed: false };
      },
    },
  });
  const missing = await invoke(absent.tools, "PiPluginRemove", { source: "pi-bar" });
  assert.equal(missing.ok, true);
  assert.match(missing.content, /Not configured: npm:pi-bar\./);
  assert.deepEqual(absent.changes, []);
});

test("rejects unsupported or missing sources before calling the service", async () => {
  const { tools, calls, changes } = setup();
  for (const source of ["", "   ", "git:github.com/user/repo", "https://example.com/x.tgz", "--prefix", "pi foo", undefined]) {
    for (const name of ["PiPluginInstall", "PiPluginRemove"]) {
      const result = await invoke(tools, name, source === undefined ? {} : { source });
      assert.equal(result.ok, false);
      assert.equal(result.isError, true);
      assert.match(result.content, new RegExp(`^${name}:`));
    }
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(changes, []);
});

test("reports service failures to the model without announcing a change", async () => {
  const { tools, changes } = setup({
    service: {
      list: async () => {
        throw new Error("npm unavailable");
      },
      install: async () => {
        throw new Error("network blocked");
      },
      remove: async () => {
        throw new Error("store busy");
      },
    },
  });
  const listed = await invoke(tools, "PiPluginList");
  assert.equal(listed.ok, false);
  assert.match(listed.content, /^PiPluginList: npm unavailable$/);
  const installed = await invoke(tools, "PiPluginInstall", { source: "pi-foo" });
  assert.equal(installed.ok, false);
  assert.equal(installed.isError, true);
  assert.match(installed.content, /^PiPluginInstall: network blocked$/);
  const removed = await invoke(tools, "PiPluginRemove", { source: "pi-foo" });
  assert.match(removed.content, /^PiPluginRemove: store busy$/);
  assert.deepEqual(changes, []);
});