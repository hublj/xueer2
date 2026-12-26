import {
  APP_VERSION,
  PI_KERNEL_HANDSHAKE_CONTRACT,
  PI_KERNEL_PACKAGES,
  PI_KERNEL_VERSION,
  PROTOCOL_VERSION,
  SCHEMA_VERSION,
  type KernelCapabilities,
  type KernelHandshakeResult,
  type KernelHealthCheck,
  type KernelHealthReport,
} from "@xueer/shared";
import type { AgentSidecar } from "./agent-sidecar";
import type { HostProcess } from "./host-process";

const DEFAULT_PROBE_TIMEOUT_MS = 5_000;
const REQUIRED_HOST_CAPABILITIES = [
  "tools",
  "sessions",
  "providers",
  "secrets",
  "plugins",
  "permissions",
  "scheduled",
  "artifacts",
  "plans",
  "search",
  "turns",
  "notifications",
] as const;
const REQUIRED_KERNEL_CAPABILITIES: Array<keyof KernelCapabilities> = [
  "agentLoop",
  "tools",
  "sessions",
  "trustedExtensions",
  "piPackages",
];

type HostHandshake = {
  protocolVersion?: number;
  version?: string;
  capabilities?: string[];
};

export type KernelProbeResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type KernelHealthProbes = {
  host: KernelProbeResult<HostHandshake>;
  sidecar: KernelProbeResult<KernelHandshakeResult>;
};

export type KernelHealthDeps = {
  getHost: () => HostProcess | null;
  getSidecar: () => AgentSidecar | null;
  timeoutMs?: number;
  now?: () => Date;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function probe<T>(
  label: string,
  call: (() => Promise<T>) | null,
  timeoutMs: number,
): Promise<KernelProbeResult<T>> {
  if (!call) return { ok: false, error: `${label} is not running` };
  try {
    return { ok: true, value: await withTimeout(call(), timeoutMs, `${label} handshake`) };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

/**
 * Fold the two live handshake results into the read-only report Settings →
 * Version renders. Pure so the check semantics can be tested without starting
 * either process.
 */
export function composeKernelHealth(
  probes: KernelHealthProbes,
  checkedAt: string,
): KernelHealthReport {
  const { host, sidecar } = probes;
  const hostValue = host.ok ? host.value : null;
  const sidecarValue = sidecar.ok ? sidecar.value : null;
  const hostError = host.ok ? "unknown error" : host.error;
  const sidecarError = sidecar.ok ? "unknown error" : sidecar.error;

  const hostProtocolOk = hostValue?.protocolVersion === PROTOCOL_VERSION;
  const hostCaps = new Set(hostValue?.capabilities ?? []);
  const missingHostCaps = REQUIRED_HOST_CAPABILITIES.filter((name) => !hostCaps.has(name));

  const kernel = sidecarValue?.kernel;
  const kernelVersionOk =
    kernel?.name === "pi"
    && kernel.version === PI_KERNEL_VERSION
    && sidecarValue?.appVersion === APP_VERSION;
  const packagesListed =
    Array.isArray(kernel?.packages)
    && kernel.packages.length === PI_KERNEL_PACKAGES.length
    && PI_KERNEL_PACKAGES.every((name) => kernel.packages.includes(name));
  const kernelCaps = sidecarValue?.capabilities;
  const missingKernelCaps = kernelCaps
    ? REQUIRED_KERNEL_CAPABILITIES.filter((name) => kernelCaps[name] !== true)
    : [...REQUIRED_KERNEL_CAPABILITIES];
  const contractOk = sidecarValue?.contract === PI_KERNEL_HANDSHAKE_CONTRACT;

  const sourceCheck: KernelHealthCheck = {
    id: "source",
    ok: PI_KERNEL_PACKAGES.length > 0,
    detail: `bundled · @earendil-works/pi-* ×${PI_KERNEL_PACKAGES.length}`,
  };

  const versionCheck: KernelHealthCheck = sidecarValue
    ? {
        id: "version",
        ok: Boolean(kernelVersionOk && packagesListed),
        detail:
          kernelVersionOk && packagesListed
            ? `Pi ${PI_KERNEL_VERSION} · app ${APP_VERSION}`
            : `expected Pi ${PI_KERNEL_VERSION} / app ${APP_VERSION}; runtime reported Pi ${kernel?.version ?? "unknown"} / app ${sidecarValue.appVersion ?? "unknown"}`,
      }
    : {
        id: "version",
        ok: false,
        detail: `Pi ${PI_KERNEL_VERSION} · agent runtime unavailable (${sidecarError})`,
      };

  const hostCapabilityText = hostValue
    ? missingHostCaps.length > 0
      ? `host-core missing: ${missingHostCaps.join(", ")}`
      : `host-core ${REQUIRED_HOST_CAPABILITIES.length}/${REQUIRED_HOST_CAPABILITIES.length}`
    : "host-core unavailable";
  const kernelCapabilityText = sidecarValue
    ? missingKernelCaps.length > 0
      ? `runtime missing: ${missingKernelCaps.join(", ")}`
      : `runtime ${REQUIRED_KERNEL_CAPABILITIES.length}/${REQUIRED_KERNEL_CAPABILITIES.length}`
    : "agent runtime unavailable";
  const capabilitiesCheck: KernelHealthCheck = {
    id: "capabilities",
    ok: Boolean(
      hostValue
      && hostProtocolOk
      && missingHostCaps.length === 0
      && sidecarValue
      && missingKernelCaps.length === 0,
    ),
    detail: `${hostCapabilityText} · ${kernelCapabilityText}`,
  };

  const hostHandshakeText = hostValue
    ? hostProtocolOk
      ? `host-core ${hostValue.version ?? "?"} (protocol ${hostValue.protocolVersion})`
      : `host-core protocol mismatch: expected ${PROTOCOL_VERSION}, got ${hostValue.protocolVersion ?? "unknown"}`
    : `host-core: ${hostError}`;
  const sidecarHandshakeText = sidecarValue
    ? contractOk
      ? `agent-runtime ${sidecarValue.contract}`
      : `agent-runtime contract mismatch: expected ${PI_KERNEL_HANDSHAKE_CONTRACT}, got ${sidecarValue.contract ?? "unknown"}`
    : `agent-runtime: ${sidecarError}`;
  const handshakeCheck: KernelHealthCheck = {
    id: "handshake",
    ok: Boolean(hostValue && hostProtocolOk && sidecarValue && contractOk),
    detail: `${hostHandshakeText} · ${sidecarHandshakeText}`,
  };

  const checks = [sourceCheck, versionCheck, capabilitiesCheck, handshakeCheck];
  const failed = checks.filter((check) => !check.ok);
  return {
    ok: failed.length === 0,
    appVersion: APP_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    hostVersion: hostValue?.version ?? null,
    hostProtocolVersion: hostValue?.protocolVersion ?? null,
    kernel: {
      name: "pi",
      version: PI_KERNEL_VERSION,
      source: "bundled",
      packages: [...PI_KERNEL_PACKAGES],
    },
    checks,
    detail:
      failed.length === 0
        ? `all ${checks.length} checks passed`
        : `${failed.length}/${checks.length} checks failed: ${failed.map((check) => check.id).join(", ")}`,
    checkedAt,
  };
}

/**
 * Run a fresh handshake against host-core and the agent-runtime sidecar.
 * Reads only: never mutates settings, plugins, or sessions.
 */
export async function checkKernelHealth(deps: KernelHealthDeps): Promise<KernelHealthReport> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const host = deps.getHost();
  const sidecar = deps.getSidecar();
  const [hostProbe, sidecarProbe] = await Promise.all([
    probe(
      "host-core",
      host
        ? () => host.call<HostHandshake>("app.handshake", { protocolVersion: PROTOCOL_VERSION })
        : null,
      timeoutMs,
    ),
    probe(
      "agent-runtime",
      sidecar
        ? () => sidecar.call<KernelHandshakeResult>("sidecar.handshake", { protocolVersion: PROTOCOL_VERSION })
        : null,
      timeoutMs,
    ),
  ]);
  return composeKernelHealth(
    { host: hostProbe, sidecar: sidecarProbe },
    (deps.now?.() ?? new Date()).toISOString(),
  );
}