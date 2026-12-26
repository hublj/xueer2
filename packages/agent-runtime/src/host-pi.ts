/**
 * Disk-loadable host Pi SDK surface for Pi packages that spawn child sessions.
 *
 * The sidecar runs from a bundled tree without `node_modules`, so a package
 * such as pi-subagents cannot resolve `@earendil-works/pi-coding-agent` from
 * its install directory. The runtime bundle writes this entry as a tiny
 * package with the Pi kernel's own package name and exports; the launcher
 * points pi-subagents at it through its host-SDK override.
 */
export * from "@earendil-works/pi-coding-agent";