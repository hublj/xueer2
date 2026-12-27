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
    "Pi plugin market tool. List Pi npm plugins installed in Xueer's own Pi agent directory (~/.xueer/agent): source, name, version, description, whether the package is installed, and how many extension entries it resolves. This is separate from Xueer's built-in plugin market. Read-only.",
  PiPluginInstall:
    "Pi plugin market tool. Install one Pi npm plugin (a Pi extension package from npm) into Xueer's own Pi agent directory (~/.xueer/agent) through Pi's package manager. Only npm specs are accepted; npm runs with --ignore-scripts. Installing is the trust decision: the package's extensions load in new sessions, not the current one. The Plugins page lists it under Pi plugins (npm). Separate from Xueer's built-in plugin market.",
  PiPluginRemove:
    "Pi plugin market tool. Uninstall one Pi npm plugin from Xueer's own Pi agent directory (~/.xueer/agent). Pass the package name or the source shown by PiPluginList. New sessions stop loading its extensions; the current session keeps its runtime.",
};

/**
 * Model-facing declaration of Xueer's two independent plugin markets (ADR 0356).
 * Lives beside the Pi npm plugin tool declarations so the model routes plugin
 * requests to the right market instead of assuming only the built-in one exists.
 */
export const PLUGIN_MARKETS_GUIDANCE =
  "Plugin markets: Xueer has two separate plugin markets that coexist and do not overlap. " +
  "(1) Xueer's built-in plugin market (Plugins page -> 插件市场) installs Xueer plugins (panels, floating windows, tools, themes, MCP integrations, background services, .piplug packages). " +
  "(2) The Pi plugin market (Plugins page -> Pi 插件（npm）) installs Pi extension packages from npm, such as pi-subagents or pi-web-access, into ~/.xueer/agent; it has no built-in catalog, so install by npm package name. " +
  "For Pi npm plugins use PiPluginList, PiPluginInstall, and PiPluginRemove (they are on-demand tools: activate them with ToolSearch first, and list installed Pi plugins before installing or removing). " +
  "Never route a Pi npm package to Xueer's built-in market or a Xueer plugin to PiPluginInstall. " +
  "When the user asks to install or browse plugins without naming a market, state that both markets exist and ask which one they mean.";