import { Type } from "typebox";

/**
 * Model-facing declarations for the Pi npm package tools (ADR 0356).
 *
 * Execution is a main-process local tool: the same `@xueer/agent-runtime/pi-packages`
 * service the Plugins page uses handles list, install and remove in Xueer's own
 * Pi agent directory (`~/.xueer/agent`), never `~/.pi`.
 */

const source = Type.String({
  minLength: 1,
  description:
    "npm package spec: name, @scope/name, optional @version, optional npm: prefix, e.g. pi-foo or npm:@scope/pi-foo@1.2.3.",
});

export const piPluginToolParameters: Record<string, Parameters<typeof Type.Object>[0]> = {
  PiPluginList: {},
  PiPluginInstall: { source },
  PiPluginRemove: { source },
};

export const piPluginToolDescriptions: Record<string, string> = {
  PiPluginList:
    "List Pi npm plugins installed in Xueer's own Pi agent directory (~/.xueer/agent): source, name, version, description, whether the package is installed, and how many extension entries it resolves. Read-only.",
  PiPluginInstall:
    "Install one Pi npm plugin (a Pi extension package from npm) into Xueer's own Pi agent directory (~/.xueer/agent) through Pi's package manager. Only npm specs are accepted; npm runs with --ignore-scripts. Installing is the trust decision: the package's extensions load in new sessions, not the current one. The Plugins page lists it under Pi plugins (npm).",
  PiPluginRemove:
    "Uninstall one Pi npm plugin from Xueer's own Pi agent directory (~/.xueer/agent). Pass the package name or the source shown by PiPluginList. New sessions stop loading its extensions; the current session keeps its runtime.",
};