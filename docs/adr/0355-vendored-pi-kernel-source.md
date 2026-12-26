# ADR 0355: Vendor the Pi kernel source so a kernel upgrade is copy-and-test

- Status: Accepted (2.0, xueer2)
- Date: 2026-12-26
- Related: ADR 0002, ADR 0353, `docs/spec/02-architecture/06-pi-runtime-dependency-boundary.md`

## Context

Xueer runs on the Pi kernel: `@earendil-works/pi-ai`,
`@earendil-works/pi-agent-core`, `@earendil-works/pi-coding-agent`, and the
rest of its release group. Today the kernel is consumed as pinned npm packages
at one exact version plus three pnpm patches that carry this project's
modifications into Pi's shipped `dist` code.

Every kernel upgrade therefore re-opens the same work: the pinned version sits
in two manifests, two check scripts, a hash test, the workspace patch map, and
exact-version release-age exclusions; and each patch has to be manually rebased
onto the next upstream build output. The 1.5.0 and 1.5.2 adoptions each spent
most of their effort on that rebase. The friction is not the version number.
It is that our changes live inside code we do not own and cannot carry forward
by copying.

The owner's requirement is the opposite of a version lock. The kernel is an
engine: when Pi's upstream ships a new release, it must be replaceable in
minutes without writing code. Everything else in the product is already
finished and stays unchanged. Upstream here means the Pi project's own releases
(`earendil-works/pi`), not this repository's git remote.

This decision applies to the `xueer2` copy of the repository. The original
`nivalis` checkout keeps its current dependency arrangement untouched.

## Decision

### 1. The Pi kernel source lives in this repository

The Pi kernel's released package trees are copied into the repository under
`vendor/pi/<package>/` and become workspace packages under their original names
(`@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`,
`@earendil-works/pi-coding-agent`, `@earendil-works/pi-mcp`, and the rest of
the release group). Workspace resolution points every existing
`@earendil-works/...` import — including the deep subpath imports — at the
vendored tree, and the vendored packages depend on each other through
`workspace:*`. Callers, types, and package scripts stay as they are.

`vendor/pi/upstream.json` records the upstream release the tree was taken from
(version, source, package list, delta list). Upstream-supplied
`devDependencies` and `scripts` are stripped from the vendored manifests so
pnpm neither installs Pi's dev tooling nor runs Pi's build scripts in this
workspace.

### 2. No Pi version pins, patches, or release-age exclusions

The three pnpm patches, their workspace `patchedDependencies` entries, the
exact-version `minimumReleaseAgeExclude` list, and the hard-coded `1.5.2`
constants in the Pi dependency checks are removed. `check:pi-patches` and
`check:pi-dependencies` are replaced by `check:pi-kernel`: the vendored tree
matches its manifest, the audited delta markers are present, and no Pi package
resolves from the npm registry.

### 3. Local modifications live as delta patches on the vendored tree

What this project changes in Pi stays as the three patch files under
`vendor/pi/delta/` (`pi-ai`, `pi-agent-core`, `pi-coding-agent`), listed in
`vendor/pi/LOCAL-DELTA.md`, already applied to the vendored tree. Moving those
changes out of the kernel into desktop-owned adapters remains the direction for
shrinking the delta; the vendored layout and its upgrade command do not wait on
that reduction.

### 4. Upgrading is one command

`pnpm kernel:upgrade <version>` downloads the given upstream release group from
the npm registry, strips upstream `devDependencies` and `scripts`, rewrites the
release-group cross-dependencies to `workspace:*`, applies the delta patches in
`vendor/pi/delta/`, swaps the staged packages into `vendor/pi/`, updates
`vendor/pi/upstream.json`, runs `pnpm install`, and runs `check:pi-kernel`.
When a delta patch no longer applies to the new upstream code, the command
stops before touching the vendored tree and names that patch. No upgrade
silently drops a local behavior.

## Consequences

- Changing the kernel version is one command plus the test suite, not a patch
  rebase and a hunt for version constants.
- Pi code is versioned and reviewed with the product; the difference between
  upstream and the vendored tree is always visible.
- The repository carries the Pi kernel source (about 32 MB) and its build
  output must keep working with our toolchain.
- Upstream changes arrive only when the owner runs the upgrade; nothing
  updates in the background.
- The original `nivalis` checkout is unaffected. No host protocol, database
  schema, IPC contract, plugin SDK contract, or user-visible behavior changes.

## Alternatives

- **Keep npm packages and rebase patches per release** — rejected: this is the
  current arrangement, and every upgrade costs manual patch work.
- **Fork Pi on GitHub and depend on the fork** — rejected: upgrades would still
  go through package publishing and a second repository; the project's own
  remote is not part of the owner's workflow.
- **Rewrite the agent loop in-house** — rejected: it discards the kernel and
  the work already built on it.