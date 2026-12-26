import type { ClientIdentity } from "@earendil-works/pi-ai";

/** Preserve pi-ai's detailed User-Agent without opting requests into pi attribution headers. */
export const DESKTOP_AGENT_IDENTITY: ClientIdentity = {
  attribution: null,
  // Pi 1.12 defaults agent loops to the `pi-agent-core` client token; keep
  // the desktop's existing pi-ai User-Agent on first-party requests too.
  client: "pi-ai",
};
