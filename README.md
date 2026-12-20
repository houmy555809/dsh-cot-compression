# dsh-cot-compress

A DeepSeek Harness (DSH) plugin that shortens completed assistant reasoning
before it is sent back as context, so later requests carry a compact note
instead of the full chain of thought. The session log stays intact: only the
model-visible projection changes, and every edit is recorded as a durable
`plugin:cot-compress/apply` event.

The package includes a browser UI for DSH Web:

- **Before/after view** — expanding a compressed thought shows two columns:
  the original reasoning on the left and the compressed note the model
  currently sees on the right.
- **Settings** — edit the compressor prompt and `targetRatio`,
  `minReasoningChars`, and `maxMessages`, saved live.
- **Backfill** — compress all previous reasoning in the open session with
  visible progress, failure reasons, and retry.

## Requirements

- DeepSeek Harness `0.2.1-rc.2` (the package's `peerDependencies` pin the
  session API it projects).
- A DSH profile that can reach a model route, by default
  `deepseek-official/deepseek-flash` with thinking disabled for the compressor
  call. The compression call uses whichever model is configured below; it does
  not consume an agent turn.

## Install

From a local checkout or an unpacked tarball, using the DSH CLI:

```sh
dsh plugin --profile web add /path/to/dsh-cot-compress
# or, from a packed tarball:
dsh plugin --profile web add ./dsh-cot-compress-0.4.1.tgz
```

`add` installs the package into the profile, appends it to the profile's
bundle list, and loads the row described by `cordis.patch.yml`. The row is
enabled by default. To use it in another profile, replace `web` (for example
with a headless profile). After changing a linked local checkout, reload the
profile (the profile manifest or patch file is watched); a browser refresh
loads a client change.

To uninstall:

```sh
dsh plugin --profile web remove dsh-cot-compress
```

If the package is installed but you want a no-code run, pass a patch overlay
that disables the row. `disable.patch.yml` in this package does exactly that:

```sh
dsh --profile <name> --patch /path/to/dsh-cot-compress/disable.patch.yml ...
```

Launcher flags such as `--profile` and `--patch` must come before the task or
other app arguments. Disabling the plugin leaves existing sessions readable:
projection records are skipped and the model sees the original reasoning
again. Existing sessions remain valid if the package is removed.

## Use

Open a session in DSH Web. A `CoT 压缩` pill appears in the composer dock with
the number of compressed reasoning messages; click it to open the settings
dialog.

### Settings

- **Compression prompt** — the system prompt used for compression. It may use
  `{PCT}`, `{CHARS}`, `{MAXCHARS}`, and `{TRACE}` placeholders; the per-trace
  budget is filled automatically. Leave it blank, or use `填入默认提示词`, to
  fall back to the built-in template.
- **`targetRatio`** — target output length as a fraction of the input
  characters (greater than 0 and at most 1). The prompt's hard character budget
  is derived from it.
- **`minReasoningChars`** — messages whose total reasoning is shorter are
  skipped (default 4000). They do not consume the automatic `maxMessages`
  budget.
- **`maxMessages`** — compress the first K eligible messages per compression
  segment (default 4; 0 disables automatic compression).

**保存设置** applies changes to the next compression; **恢复默认** removes the
runtime overrides and returns to the row's configured defaults. Settings are
global and persist as `cot-compress-settings.json` inside the DSH home
directory (`$DSH_HOME`, falling back to `~/.dsh`). Existing compressed notes
are never rewritten by a settings change.

### Compress all previous reasoning

The dialog's **压缩全部历史推理** processes every uncompressed reasoning-bearing
message currently in the session's model-visible history. It ignores the
automatic `maxMessages` / `minReasoningChars` limits and runs in the
background with a bounded queue (four jobs per session by default), so a long
session does not issue all requests at once.

Progress is counted against the session snapshot at the moment you clicked, so
messages that arrive while the batch runs do not make the bar appear stuck.
When the queue drains:

- **已完成** — every target was compressed.
- **跳过** (`too-short`, `shadowed`) — deterministic outcomes where the original
  stays as-is: the reasoning is already too short to shorten further, or the
  message left the model-visible history (for example after compaction) before
  its turn. The dialog lists the targets and does not retry them.
- **失败** (`oversize`, `timeout`, `error`) — a real retryable failure from a
  compression request, a token-budget guard, or a request timeout. The dialog
  shows the error and offers **重试失败**, which requeues only the failed and
  not-yet-attempted targets.

An interrupted batch (for example a page reload or a plugin reload) leaves its
remaining targets uncompressed; run the action again to pick them up. The
per-run queue and its outcome list live in the running host process.

### After subagents and compaction

The automatic first-K budget resets at segment boundaries, so compression does
not stop after a long session or a delegation:

- a seeded child (subagent/fork) gets its own budget after its inherited seed;
- a parent gets a fresh budget after launching a subagent;
- successful compaction starts a new budget for the messages after it;
- the first appearance of a new Agent Teams member starts a new budget.

Inherited messages before a seed boundary keep their own segment. Failed
compaction does not reset the budget.

## Configuration

Set fields under the `cot-compress` row in the profile's `cordis.patch.yml`, or
in a `--patch` overlay. Override only what you need; defaults apply to omitted
fields.

```yaml
- id: cot-compress
  config:
    enabled: true
    provider: deepseek-official
    model: deepseek-flash
    maxMessages: 4
    minReasoningChars: 4000
    targetRatio: 0.12
    maxConcurrency: 4
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` makes the row a no-op. Prefer `disable.patch.yml` for a clean overlay. |
| `provider`, `model` | `deepseek-official`, `deepseek-flash` | Route for the compression call only. |
| `reasoningEffort` | `off` | Compression calls do not think; the compressor returns plain text. |
| `promptVersion` | `cot-compress-v4` | Built-in prompt variant. `cot-compress-v5` adds exact-identifier preservation; `cot-compress-v6` adds token-lean rules. Unknown values fall back to v4. |
| `systemPrompt` | — | Custom system prompt template; overrides the built-in template. |
| `maxMessages` | `4` | First K eligible messages per segment. `0` disables automatic compression. |
| `minReasoningChars` | `4000` | Total reasoning length below which a message is not eligible (it does not use a K slot). |
| `onlyToolCallMessages` | `false` | If true, only messages with tool calls are eligible. |
| `targetRatio` | `0.12` | Hard character-budget fraction (`PCT = round(ratio*100)`, `MAXCHARS = max(40, floor(chars*ratio))`). |
| `maxConcurrency` | `4` | Parallel compression jobs per session; 1–64. |
| `oversizeRetryRatio` | `0.06` | Retry target when a long input's note is still over budget. |
| `maxRetainedTokenRatio` | `0.25` | Maximum retained token ratio for guarded (long) inputs. |
| `oversizeGuardMinInputTokens` | `1000` | Inputs shorter than this are not subject to the oversize guard. |
| `retryOversize` | `true` | Retry once with explicit length feedback; keep the original if still over budget. |
| `maxOutputTokens` / `maxOutputTokensCap` | `4096` / `8192` | Output caps for one compression request. |
| `temperature` | `0` | Sampling temperature for compression. |
| `timeoutMs` | `60000` | Abort one compression request after this long. |
| `waitForCompression` / `waitTimeoutMs` | `true` / `15000` | Start missing compressions and wait (bounded) before the next model step. |
| `waitOnFlush` / `flushTimeoutMs` | `true` / `10000` | Persist in-flight compression before a session flush/exit. |
| `flushOnDispose` / `disposeFlushMs` | `true` / `4000` | Bounded wait for in-flight work on plugin disposal. |
| `stripReplayState` | `true` | Remove stale per-block replay state from projected messages; recorded per event. |
| `requireShorter` | `true` | Reject a rewrite that is not shorter than the original in characters and tokens. |
| `retryWithFallback` / `minOutputRatio` | `true` / `0.02` | Retry output-quality failures with a conservative fallback prompt. |

The `CoT 压缩` dialog overrides `targetRatio`, `minReasoningChars`,
`maxMessages`, and the prompt at runtime; those overrides are not written into
the row config.

## How it works

- **Durable projection.** On each compressed message the plugin appends one
  ignorable `plugin:cot-compress/apply` record containing the block edits, the
  prompt version/hash, and configuration actually used. A pure message
  projection registered with DSH applies those records to the messages sent to
  the model. Because the definition is durable, replay, resume, and fork
  produce the same projection without re-running compression.
- **Session log preserved.** Original reasoning stays in the session log and
  is what the before/after view reads. Only the model-visible projection is
  shortened. Compression failures never modify the log and never break a turn.
- **Asynchronous with a bounded wait.** Compression starts after an assistant
  message completes. The next model step waits briefly for pending work so the
  compressed note is visible immediately when it finishes in time; remaining
  work is picked up later (or on resume) if it does not.
- **Safe fallbacks.** A conservative fallback prompt is used for empty,
  truncated, or suspiciously short primary output. Long inputs whose note is
  still too large are retried once at a smaller target or rejected, keeping
  the original. Notes that are not shorter than the original are rejected.
- **Browser half.** `client.js` is loaded by the DSH Web client through
  `dsh.client`; the host registers loopback-only, same-origin JSON routes under
  `/dsh-cot-compress/` for settings, the split view's original/compressed
  pairs, batch compression, and progress. Headless and SDK sessions do not
  mount those routes and need no browser.

## Data, privacy, and licensing

- The plugin sends reasoning text to the model route you configure for the
  compression call. With the default route this is `deepseek-flash` on
  `deepseek-official`; reasoning from messages eligible for compression is
  included in that request. No other destination, analytics, or telemetry is
  added by this package.
- The bundle contains the official DeepSeek V4.1 tokenizer
  (`assets/deepseek-v41-tokenizer.json`, license in
  `assets/LICENSE-deepseek-tokenizer.txt`) and a vendored pure-JS BPE
  tokenizer (`vendor/hf-tokenizers.mjs`, Apache-2.0, license in
  `vendor/LICENSE-hf-tokenizers.txt`).
- `index.js`, `client.js`, `server-settings.js`, `prompt.js`, `tokenizer.js`,
  locale files, and patch/config files are MIT-licensed; see `LICENSE`.

## Limitations

- The browser UI is available in DSH Web (platform `web`); other surfaces get
  automatic compression only.
- Because edits are projection-only, compressed notes keep exact original
  message structure (block order and identity). For very long reasoning, the
  note is a lossy summary: identifiers, numbers, and decisions are preserved
  as far as the prompt and token guard allow.
- Batch progress and failure details are in-process state: reloading the host
  or plugin drops queued work and its outcome list, and the next run
  rediscovers what remains. A run that is interrupted is not resumed
  automatically.
- The default prompt and targets are a general-purpose balance; adjust
  `targetRatio`, `minReasoningChars`, and the prompt to suit your workload.
