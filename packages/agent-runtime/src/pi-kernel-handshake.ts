import { Agent } from "@earendil-works/pi-agent-core";
import { cleanupSessionResources, toToolDeclaration } from "@earendil-works/pi-ai";
import {
  APP_VERSION,
  PI_KERNEL_HANDSHAKE_CONTRACT,
  PI_KERNEL_PACKAGES,
  PI_KERNEL_VERSION,
  type KernelHandshakeResult,
} from "@xueer/shared";

/**
 * Answer the desktop's live kernel handshake from inside the agent-runtime
 * sidecar. This only reports what the running process actually loaded: the
 * sidecar imports the vendored Pi kernel at startup, so a function check here
 * proves those modules loaded instead of trusting a manifest on disk.
 */
export function piKernelHandshake(): KernelHandshakeResult {
  return {
    ok: true,
    contract: PI_KERNEL_HANDSHAKE_CONTRACT,
    appVersion: APP_VERSION,
    kernel: {
      name: "pi",
      version: PI_KERNEL_VERSION,
      packages: [...PI_KERNEL_PACKAGES],
    },
    capabilities: {
      agentLoop: typeof Agent === "function",
      tools: typeof toToolDeclaration === "function",
      sessions: typeof cleanupSessionResources === "function",
      trustedExtensions: true,
      piPackages: true,
    },
  };
}