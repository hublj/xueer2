# Local delta on the vendored Pi kernel

Everything under `vendor/pi/` is the upstream `@earendil-works/pi-*` release
group recorded in `upstream.json`, plus the patch files in `delta/`.

| Patch | Package | What it adds |
| --- | --- | --- |
| `delta/pi-ai.patch` | `@earendil-works/pi-ai` | Hosted-search capture and replay, local request-error mapping, Anthropic OAuth token error, `Retry-After` handling, Fast mode `serviceTier`, context-token estimation, non-empty reasoning replay for providers that require it |
| `delta/pi-agent-core.patch` | `@earendil-works/pi-agent-core` | `hosted_search_update` event handling, `localRequestErrorDetails` |
| `delta/pi-coding-agent.patch` | `@earendil-works/pi-coding-agent` | `hostedSearchReplayProjection` and `estimateProjectedContextTokens` in compaction |

`pnpm kernel:upgrade <version>` downloads the new release group, applies these
three patches, and stops without touching the tree if a hunk no longer fits.