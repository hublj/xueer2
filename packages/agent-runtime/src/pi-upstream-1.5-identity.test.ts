import {
  formatUserAgent,
  getIdentityHeaders,
  mergeClientIdentity,
  PI_ATTRIBUTION,
} from "@earendil-works/pi-ai";
import { PI_KERNEL_VERSION } from "@xueer/shared";
import { describe, expect, it } from "vitest";
import { DESKTOP_AGENT_IDENTITY } from "./agent-identity.js";

describe("Pi client identity", () => {
  it("clears agent-core attribution while retaining pi-ai's detailed User-Agent", () => {
    const identity = mergeClientIdentity(
      { attribution: PI_ATTRIBUTION },
      DESKTOP_AGENT_IDENTITY,
    );

    expect(identity?.attribution).toBeNull();
    expect(formatUserAgent(identity).startsWith(`pi/${PI_KERNEL_VERSION} (`)).toBe(true);
    expect(formatUserAgent(identity).endsWith(" pi-ai")).toBe(true);
    for (const target of [
      { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" },
      { provider: "nvidia", baseUrl: "https://integrate.api.nvidia.com/v1" },
      { provider: "opencode", baseUrl: "https://opencode.ai/zen/v1" },
    ]) {
      // Pi 1.12 only appends the client token to first-party pi.dev requests.
      const headers = getIdentityHeaders(target, identity);
      expect(Object.keys(headers)).toEqual(["User-Agent"]);
      expect(headers["User-Agent"]?.startsWith(`pi/${PI_KERNEL_VERSION} (`)).toBe(true);
      expect(headers["User-Agent"]?.endsWith(" pi-ai")).toBe(false);
    }
    const firstParty = getIdentityHeaders(
      { provider: "radius", baseUrl: "https://radius.pi.dev" },
      identity,
    );
    expect(firstParty["User-Agent"]).toBe(formatUserAgent(identity));
  });
});
