import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register(new URL("./helpers/ts-import-hooks.mjs", import.meta.url));
const { composeKernelHealth, checkKernelHealth } = await import("../electron/main/kernel-health.ts");
const {
  APP_VERSION,
  PI_KERNEL_HANDSHAKE_CONTRACT,
  PI_KERNEL_PACKAGES,
  PI_KERNEL_VERSION,
  PROTOCOL_VERSION,
} = await import("@xueer/shared");

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const hostCapabilities = [
  "tools", "sessions", "providers", "secrets", "plugins", "permissions",
  "scheduled", "artifacts", "plans", "search", "turns", "notifications",
];

function goodProbes() {
  return {
    host: {
      ok: true,
      value: {
        protocolVersion: PROTOCOL_VERSION,
        version: APP_VERSION,
        capabilities: [...hostCapabilities],
      },
    },
    sidecar: {
      ok: true,
      value: {
        ok: true,
        contract: PI_KERNEL_HANDSHAKE_CONTRACT,
        appVersion: APP_VERSION,
        kernel: {
          name: "pi",
          version: PI_KERNEL_VERSION,
          packages: [...PI_KERNEL_PACKAGES],
        },
        capabilities: {
          agentLoop: true,
          tools: true,
          sessions: true,
          trustedExtensions: true,
          piPackages: true,
        },
      },
    },
  };
}

test("healthy probes report all four version checks passing", () => {
  const report = composeKernelHealth(goodProbes(), "2026-12-26T00:00:00.000Z");
  assert.equal(report.ok, true);
  assert.equal(report.appVersion, APP_VERSION);
  assert.equal(report.protocolVersion, PROTOCOL_VERSION);
  assert.equal(report.hostVersion, APP_VERSION);
  assert.equal(report.kernel.version, PI_KERNEL_VERSION);
  assert.equal(report.kernel.source, "bundled");
  assert.deepEqual(report.kernel.packages, [...PI_KERNEL_PACKAGES]);
  assert.deepEqual(report.checks.map((check) => check.id), [
    "source",
    "version",
    "capabilities",
    "handshake",
  ]);
  assert.ok(report.checks.every((check) => check.ok));
  assert.equal(report.detail, "all 4 checks passed");
  assert.equal(report.checkedAt, "2026-12-26T00:00:00.000Z");
});

test("unavailable host or sidecar fails version, capabilities and handshake", () => {
  const report = composeKernelHealth(
    {
      host: { ok: false, error: "host-core is not running" },
      sidecar: { ok: false, error: "agent-runtime is not running" },
    },
    "2026-12-26T00:00:00.000Z",
  );
  assert.equal(report.ok, false);
  assert.equal(report.hostVersion, null);
  const byId = Object.fromEntries(report.checks.map((check) => [check.id, check]));
  assert.equal(byId.source.ok, true);
  assert.equal(byId.version.ok, false);
  assert.match(byId.version.detail, /agent runtime unavailable/);
  assert.equal(byId.capabilities.ok, false);
  assert.match(byId.capabilities.detail, /host-core unavailable · agent runtime unavailable/);
  assert.equal(byId.handshake.ok, false);
  assert.match(byId.handshake.detail, /host-core: host-core is not running/);
  assert.match(byId.handshake.detail, /agent-runtime: agent-runtime is not running/);
  assert.equal(report.detail, "3/4 checks failed: version, capabilities, handshake");
});

test("version, contract and protocol mismatches are named in the report", () => {
  const probes = goodProbes();
  probes.host.value.protocolVersion = 99;
  probes.host.value.capabilities = ["tools"];
  probes.sidecar.value.contract = "xueer-agent-runtime/0";
  probes.sidecar.value.kernel.version = "0.0.0";
  probes.sidecar.value.capabilities = { ...probes.sidecar.value.capabilities, agentLoop: false };

  const report = composeKernelHealth(probes, "2026-12-26T00:00:00.000Z");
  assert.equal(report.ok, false);
  const byId = Object.fromEntries(report.checks.map((check) => [check.id, check]));
  assert.equal(byId.version.ok, false);
  assert.match(byId.version.detail, new RegExp(`expected Pi ${PI_KERNEL_VERSION}`));
  assert.match(byId.version.detail, /runtime reported Pi 0\.0\.0/);
  assert.equal(byId.capabilities.ok, false);
  assert.match(byId.capabilities.detail, /host-core missing: sessions, providers/);
  assert.match(byId.capabilities.detail, /runtime missing: agentLoop/);
  assert.equal(byId.handshake.ok, false);
  assert.match(byId.handshake.detail, /host-core protocol mismatch: expected 11, got 99/);
  assert.match(byId.handshake.detail, /contract mismatch: expected xueer-agent-runtime\/1/);
});

test("checkKernelHealth performs fresh host and sidecar handshakes", async () => {
  const calls = [];
  const report = await checkKernelHealth({
    getHost: () => ({
      call: async (method, params) => {
        calls.push({ target: "host", method, params });
        return {
          protocolVersion: PROTOCOL_VERSION,
          version: APP_VERSION,
          capabilities: [...hostCapabilities],
        };
      },
    }),
    getSidecar: () => ({
      call: async (method, params) => {
        calls.push({ target: "sidecar", method, params });
        return goodProbes().sidecar.value;
      },
    }),
    now: () => new Date("2026-12-26T01:02:03.000Z"),
  });
  assert.equal(report.ok, true);
  assert.equal(report.checkedAt, "2026-12-26T01:02:03.000Z");
  assert.deepEqual(calls, [
    { target: "host", method: "app.handshake", params: { protocolVersion: PROTOCOL_VERSION } },
    { target: "sidecar", method: "sidecar.handshake", params: { protocolVersion: PROTOCOL_VERSION } },
  ]);
});

test("a silent handshake times out instead of hanging the settings page", async () => {
  const report = await checkKernelHealth({
    getHost: () => ({ call: () => new Promise(() => undefined) }),
    getSidecar: () => null,
    timeoutMs: 10,
    now: () => new Date("2026-12-26T01:02:03.000Z"),
  });
  assert.equal(report.ok, false);
  const byId = Object.fromEntries(report.checks.map((check) => [check.id, check]));
  assert.match(byId.handshake.detail, /host-core handshake timed out/);
  assert.match(byId.handshake.detail, /agent-runtime is not running/);
});

test("Settings exposes a Version destination backed by the kernel health IPC", () => {
  const nav = read("../src/lib/settings-search.ts");
  assert.match(nav, /id: "version"[\s\S]*?labelKey: "kernelHealth\.nav"[\s\S]*?group: "system"/);
  assert.match(nav, /"kernelHealth\.checks\.handshake"/);

  const page = read("../src/features/settings/SettingsPage.tsx");
  assert.match(page, /version: <IconShield size=\{14\} \/>/);

  const destination = read("../src/features/settings/SettingsDestinationContent.tsx");
  assert.match(destination, /\{tab === "version" && <VersionSettings \/>\}/);

  const view = read("../src/features/settings/pages/VersionSettings.tsx");
  assert.match(view, /api\.kernelHealth\(\)/);
  assert.match(view, /t\("kernelHealth\.checksTitle"\)/);
  assert.match(view, /t\("kernelHealth\.refresh"\)/);
  for (const id of ["source", "version", "capabilities", "handshake"]) {
    assert.match(view, new RegExp(`kernelHealth\\.checks\\.${id}`));
    assert.match(view, new RegExp(`kernelHealth\\.checkDescriptions\\.${id}`));
  }

  const mainIpc = read("../electron/main/ipc/app-ipc.ts");
  assert.match(mainIpc, /handle\(IPC\.invoke\.appKernelHealth,[\s\S]*?checkKernelHealth\(\{ getHost, getSidecar \}\)/);
});