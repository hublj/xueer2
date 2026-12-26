import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import { IPC } from "../../../packages/shared/src/protocol.ts";

register(new URL("./helpers/ts-import-hooks.mjs", import.meta.url));
const { registerPiPackagesIpc } = await import("../electron/main/pi-packages-ipc.ts");

function setup(overrides = {}) {
  const handlers = new Map();
  const calls = [];
  const listResult = { agentDir: "/agent", packages: [], failures: [] };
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
  registerPiPackagesIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    getNpmPath: () => "/opt/node/npm",
    service: overrides.service ?? service,
  });
  return { handlers, calls };
}

test("registers list, install, and remove channels and passes the chosen npm path", async () => {
  const { handlers, calls } = setup();
  assert.deepEqual([...handlers.keys()], [
    IPC.invoke.piPackagesList,
    IPC.invoke.piPackagesInstall,
    IPC.invoke.piPackagesRemove,
  ]);

  await handlers.get(IPC.invoke.piPackagesList)();
  await handlers.get(IPC.invoke.piPackagesInstall)({ source: "npm:@scope/pi-foo@1.2.3" });
  await handlers.get(IPC.invoke.piPackagesRemove)({ source: " pi-foo " });

  assert.deepEqual(calls, [
    { op: "list", options: { npmCommand: ["/opt/node/npm"] } },
    { op: "install", source: "npm:@scope/pi-foo@1.2.3", options: { npmCommand: ["/opt/node/npm"] } },
    { op: "remove", source: "npm:pi-foo", options: { npmCommand: ["/opt/node/npm"] } },
  ]);
});

test("falls back to Pi's default npm when no path is chosen", async () => {
  const handlers = new Map();
  const calls = [];
  registerPiPackagesIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    getNpmPath: () => undefined,
    service: {
      list: async (options) => {
        calls.push(options);
        return { agentDir: "/agent", packages: [], failures: [] };
      },
      install: async () => {
        throw new Error("not used");
      },
      remove: async () => {
        throw new Error("not used");
      },
    },
  });
  await handlers.get(IPC.invoke.piPackagesList)();
  assert.deepEqual(calls, [{}]);
});

test("rejects unsupported sources with INVALID_ARGUMENT before calling the service", async () => {
  const { handlers, calls } = setup();
  const install = handlers.get(IPC.invoke.piPackagesInstall);
  const remove = handlers.get(IPC.invoke.piPackagesRemove);

  for (const source of ["", "git:github.com/user/repo", "https://example.com/x.tgz", "--prefix", "pi foo"]) {
    await assert.rejects(
      () => install({ source }),
      (error) => error.errorCode === "INVALID_ARGUMENT",
    );
  }
  await assert.rejects(
    () => remove({}),
    (error) => error.errorCode === "INVALID_ARGUMENT",
  );
  assert.deepEqual(calls, []);
});

test("announces install and real remove changes on onChanged", async () => {
  const changes = [];
  const handlers = new Map();
  const listResult = { agentDir: "/agent", packages: [], failures: [] };
  registerPiPackagesIpc({
    handle: (channel, fn) => handlers.set(channel, fn),
    getNpmPath: () => undefined,
    onChanged: () => changes.push("changed"),
    service: {
      list: async () => listResult,
      install: async (source) => ({ ...listResult, source }),
      remove: async (source) => ({
        ...listResult,
        source,
        removed: source === "npm:pi-foo",
      }),
    },
  });
  await handlers.get(IPC.invoke.piPackagesInstall)({ source: "pi-foo" });
  await handlers.get(IPC.invoke.piPackagesRemove)({ source: "pi-foo" });
  await handlers.get(IPC.invoke.piPackagesRemove)({ source: "pi-absent" });
  await assert.rejects(() => handlers.get(IPC.invoke.piPackagesInstall)({ source: "git:github.com/u/r" }));
  assert.deepEqual(changes, ["changed", "changed"]);
});