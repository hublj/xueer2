# ADR 0356: Pi npm packages are a second trusted-extension source

- Status: Accepted (2.0, xueer2)
- Date: 2026-12-26
- Related: ADR 0214, ADR 0215, ADR 0244, ADR 0355,
  `docs/spec/07-plugins/16-trusted-extensions.md`

## Context

Xueer's own plugin system and the upstream plugin marketplace stay as they
are, but Pi itself also installs extensions as npm packages through
`DefaultPackageManager` (`pi install npm:<package>`). The owner wants the same
capability in Xueer: one entry to install and uninstall a Pi package, with both
plugin systems coexisting.

Today the only trusted-extension source is a Xueer plugin's
`contributes.agentExtensions`; `discoverTrustedExtensions` is not wired into
session launch and D007 forbids auto-importing `~/.pi`. Pi packages also need a
store to install into: Xueer's native Pi sessions already use
`~/.xueer/agent` as their `agentDir`, while the Pi CLI uses `~/.pi/agent`.

## Decision

### 1. Pi's own package manager, Xueer's own agent directory

`@xueer/agent-runtime/pi-packages` calls Pi's `DefaultPackageManager` and
`SettingsManager`. The store is `<agentDir>` = `~/.xueer/agent` (override:
`XUEER_PI_AGENT_DIR`), never `~/.pi`. Installed sources are persisted in Pi's
format, `<agentDir>/settings.json` → `packages`, and npm packages install
under `<agentDir>/npm`; other settings keys are preserved. Only user-scope
packages are read or written — `SettingsManager.create(..., {
projectTrusted: false })` keeps `<project>/.pi/settings.json` out — and
`resolve()` is always called with a skip handler so a session launch never
triggers an npm install.

### 2. Install boundary

Only npm sources are accepted (`normalizePiPackageSource` in
`@xueer/shared`): bare `name`, `@scope/name`, optional `@version`, or the
`npm:` prefix. Git, http(s), local paths, flags, whitespace and control
characters are rejected before anything reaches npm or Pi.

npm runs with `--ignore-scripts` appended to the configured npm command
(`npm` from PATH for the CLI, the npm executable chosen in the plugin import
flow in the desktop when set); no lifecycle scripts run. Install and remove
are serialized in the module so npm and `settings.json` never race.

### 3. Loaded as trusted extensions, beside plugin contributions

At session launch, `resolvePiPackageExtensions()` resolves enabled user-scope
extension entries from Pi packages and maps each real file inside the agent
directory to a `TrustedExtensionSpec` with `source: "user"` and id
`pi-package:<realpath>`. Entries whose real path leaves the agent directory,
or that are not files, are dropped. The list is appended after
plugin-contributed extensions and deduplicated by entry path; the existing
`TrustedExtensionRunner` in the agent sidecar loads them unchanged. Plugin
contributions, project scope, and the upstream plugin marketplace are not
touched. Installing is the explicit trust decision; there is no separate
enable toggle. A changed set is a different runtime match, so existing
sessions keep their runtime and new sessions load the package.

Pi packages also carry skills (`pi.skills` / `skills/`) and prompt templates
(`pi.prompts` / `prompts/`). `resolvePiPackageResources()` reads the same
enabled user-scope package graph for both, confined to the agent directory
like extension entries. Package skills join the session skill catalog and the
`Skill` tool as `pi-package/<package name>/<skill name>` (a skill marked
`disable-model-invocation` is hidden from the model catalog and only reachable
through its explicit `/skill:` command). Package prompt templates join the
composer `/` menu and slash expansion, with project and user templates winning
a name clash. Bodies are read on demand; package themes and custom UI stay out
of scope for now.

### 4. Entry points

- Plugins page (installed tab): a `PiPackagesPanel` section above the Xueer
  plugin list lists installed packages, installs an npm package by name, and
  uninstalls one. IPC: `piPackagesList`, `piPackagesInstall`,
  `piPackagesRemove` (`apps/desktop/electron/main/pi-packages-ipc.ts`).
- CLI: `pnpm pi:add <package>`, `pnpm pi:remove <package>`, `pnpm pi:list`
  (`scripts/pi-packages.mjs`), using the built agent-runtime service.
- Agent tools: `PiPluginList`, `PiPluginInstall`, `PiPluginRemove`
  (`apps/desktop/electron/main/pi-packages-tools.ts`, declared in
  `packages/agent-runtime/src/pi-plugin-tools.ts`). They call the same service,
  are deferred behind `ToolSearch`, and exist only in Agent mode. All three
  are main-process local tools authorised by host-core before the handler runs:
  `PiPluginList` is low risk and auto-allowed; install/remove are high risk
  and follow the normal approval flow. A successful install or remove emits
  `pluginChanged` with reason `piPackages`, so an open Pi plugins panel
  refreshes without being reopened. When these three tools are exposed, the
  runtime's operation prompt includes `PLUGIN_MARKETS_GUIDANCE` so the model
  knows Xueer's built-in plugin market and the Pi npm plugin market are two
  independent markets and routes plugin requests to the right one (and asks
  the user which market they mean when unspecified).

## Consequences

- Pi packages install, list and remove with Pi's own semantics, so Pi-format
  `pi.extensions` packages work without a second registry or manifest format.
- Extension entries, skills, and prompt templates of an installed package all
  load; a package that ships e.g. a `council` prompt and a `council-mode` skill
  behaves like it does under the Pi CLI.
- The user's Pi CLI (`~/.pi`) is untouched, and Xueer does not auto-import it.
- Lifecycle scripts never run during install, and extension entries must stay
  inside Xueer's agent directory.
- The service depends on `DefaultPackageManager` / `SettingsManager` exported
  from the vendored `@earendil-works/pi-coding-agent`. If a kernel upgrade
  changes those APIs, this module is the only adapter to adjust.
- Scope is deliberately narrow: npm packages only, user scope only, no update
  command, no progress streaming from npm, and no per-package toggle.
- The agent shares the owner's trust boundary: install/remove stay behind the
  host permission gate (an approval card in `ask` / `accept-edits`), while
  listing stays read-only and silent.
- `resolve()` walks package metadata on each session launch; with no packages
  configured it is an empty pass.

## Alternatives

- **CLI only** — works, but the Plugins page is where the owner expects to see
  and remove installed plugins; the IPC handler is a thin wrapper over the
  same service, so both entry points share one contract.
- **Own installer/settings format** — duplicates Pi's source parsing, install
  root and `pi.extensions` resolution, and would drift on kernel upgrades.
- **Import packages as Xueer plugins** (reuse `pluginImportExtension`) —
  would copy third-party code into Xueer plugin directories and lose Pi's
  settings/npm layout; the owner explicitly wanted both systems to coexist.
- **Read `~/.pi/agent` directly** — would make Xueer depend on the Pi CLI's
  state and violate D007.