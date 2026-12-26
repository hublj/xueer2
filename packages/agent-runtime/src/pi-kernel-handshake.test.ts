import { describe, expect, it } from "vitest";
import {
  APP_VERSION,
  PI_KERNEL_HANDSHAKE_CONTRACT,
  PI_KERNEL_PACKAGES,
  PI_KERNEL_VERSION,
} from "@xueer/shared";
import { piKernelHandshake } from "./pi-kernel-handshake.js";

describe("piKernelHandshake", () => {
  it("reports the loaded Pi kernel, app version and live capabilities", () => {
    const reply = piKernelHandshake();
    expect(reply.ok).toBe(true);
    expect(reply.contract).toBe(PI_KERNEL_HANDSHAKE_CONTRACT);
    expect(reply.appVersion).toBe(APP_VERSION);
    expect(reply.kernel).toEqual({
      name: "pi",
      version: PI_KERNEL_VERSION,
      packages: [...PI_KERNEL_PACKAGES],
    });
    expect(reply.capabilities).toEqual({
      agentLoop: true,
      tools: true,
      sessions: true,
      trustedExtensions: true,
      piPackages: true,
    });
  });
});