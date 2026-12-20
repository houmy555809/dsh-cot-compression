/**
 * dsh-cot-compress — compress the reasoning content of the first K completed
 * assistant messages so later model requests see compressed reasoning.
 *
 * Mechanism (see README.md for evidence and rationale):
 *
 *  - The durable rewrite is an *ignorable plugin record*
 *    `plugin:cot-compress/apply` (appended with `appendPluginRecord`). It
 *    carries the exact replacement reasoning text and the replay-state
 *    decision, so replay is deterministic and independent of current config.
 *  - A pure message projection registered with
 *    `ctx.sessions.registerMessageProjection` interprets that record. It only
 *    replaces `reasoning` block text (and optionally drops
 *    `source.replayState`); message id/source identity is preserved.
 *  - An ignorable record is the only custom event form DSH accepts on reopen:
 *    an unknown non-ignorable event type makes a persisted session
 *    unreadable. A build without this plugin simply skips the record and
 *    model requests see the original reasoning.
 *  - Compression is started asynchronously after `assistant/message`, never
 *    blocks turn completion, runs through `ctx.llm.stream` (not the agent
 *    loop), and is awaited (bounded) at `agent/pre-step`, at `session/flush`,
 *    and during plugin disposal so the next request and a resumed process see
 *    the compressed reasoning. Every failure is contained: no turn error, no
 *    retry loop.
 */
import { createHash } from "node:crypto";
import { appendPluginRecord } from "@deepseek-ai/dsh-session";
import {
	DEFAULT_MAX_RETAINED_TOKEN_RATIO,
	DEFAULT_OVERSIZE_RETRY_RATIO,
	DEFAULT_TARGET_RATIO,
	GUARD_VERSION,
	PROMPT_VERSION,
	USER_PROMPT_TEMPLATE,
	buildCompressionPrompt,
	buildCompressionUserPrompt,
	buildOversizeRetryPrompt,
	fallbackPromptForVersion,
	normalizePromptVersion,
	promptBudget,
	promptTemplateForVersion,
} from "./prompt.js";
import { TOKENIZER_ID, countTokens } from "./tokenizer.js";
import {
	SETTINGS_KEYS,
	buildSettingsResponse,
	loadSettingsFile,
	mergeOverrides,
	queryParam,
	readBoundedJson,
	requestOriginAllowed,
	requestSameOrigin,
	resolveSettingsPath,
	sendError,
	sendJson,
	sendMethodNotAllowed,
	validateSettingsPatch,
	writeSettingsFile,
} from "./server-settings.js";

export const name = "cot-compress";
export const inject = ["sessions", "llm"];

/** Durable log event type. Must satisfy the `plugin:` record grammar. */
export const EVENT_TYPE = "plugin:cot-compress/apply";
/** Durable event data schema version. */
export const EVENT_VERSION = 1;

/** Config defaults; every value can be overridden in cordis.patch.yml `config`. */
export const DEFAULTS = Object.freeze({
	enabled: true,
	/** Selectable primary prompt variant: "cot-compress-v4" (default), "cot-compress-v5" (v4 + Exact identifiers), or "cot-compress-v6" (v5 + Token-lean rules + style example). */
	promptVersion: PROMPT_VERSION,
	provider: "deepseek-official",
	model: "deepseek-flash",
	reasoningEffort: "off",
	/** Compress the first K eligible assistant messages (0 disables). */
	maxMessages: 4,
	/** Bounded parallel compression jobs per session (automatic and compress-all). */
	maxConcurrency: 4,
	/** When true, only assistant messages carrying tool calls count and compress. */
	onlyToolCallMessages: false,
	/** Skip messages whose total reasoning is shorter than this many characters (they do not consume the maxMessages budget). Default 4000. */
	minReasoningChars: 4000,
	/** Target ratio passed to the prompt (0 omits the explicit target). Default 0.12. */
	targetRatio: DEFAULT_TARGET_RATIO,
	/** Retry target when a long input's primary note is still oversized. */
	oversizeRetryRatio: DEFAULT_OVERSIZE_RETRY_RATIO,
	/** For inputs >= oversizeGuardMinInputTokens, reject notes above this token ratio and retry. */
	maxRetainedTokenRatio: DEFAULT_MAX_RETAINED_TOKEN_RATIO,
	/** Oversize guard applies only to inputs at least this many V4.1 tokens (short notes compress poorly). */
	oversizeGuardMinInputTokens: 1000,
	/** Retry once at oversizeRetryRatio when a long note is oversize/not shorter. */
	retryOversize: true,
	/** Base output token cap for one compression call (raised dynamically for long inputs, capped by maxOutputTokensCap). */
	maxOutputTokens: 4096,
	/** Hard ceiling for the dynamic output token cap. */
	maxOutputTokensCap: 8192,
	/** Upper bound for one compression request (aborted when exceeded). */
	timeoutMs: 60_000,
	/** Sampling temperature for the compression call. */
	temperature: 0,
	/** Wait (bounded) for pending compression before the next agent step. */
	waitForCompression: true,
	/** Bound for the agent/pre-step wait. */
	waitTimeoutMs: 15_000,
	/** Wait (bounded) for pending compression when a session is flushed. */
	waitOnFlush: true,
	/** Bound for the session/flush wait. */
	flushTimeoutMs: 10_000,
	/** Wait (bounded) for pending compression while the plugin is disposed. */
	flushOnDispose: true,
	/** Bound for the disposal wait. */
	disposeFlushMs: 4_000,
	/** Drop `source.replayState` from rewritten messages (semantically stale). */
	stripReplayState: true,
	/** Reject a compression that is not shorter than the original. */
	requireShorter: true,
	/** Retry once with the conservative fallback prompt when the primary output is empty or suspiciously short. */
	retryWithFallback: true,
	/** Below this output/input char ratio (for inputs >= 400 chars), a primary result is treated as suspiciously short and retried. */
	minOutputRatio: 0.02,
	/** Custom system prompt overriding prompt.js (hashed into events). */
	systemPrompt: undefined,
});

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIndex(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
}

function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** An output-quality failure (empty, truncated, suspiciously short) eligible for the safe fallback retry. */
class CompressionQualityError extends Error {}

function deepFreeze(value) {
	if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const key of Object.keys(value)) deepFreeze(value[key]);
	}
	return value;
}

function nonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function integerOption(value, fallback, min) {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.trunc(value)) : fallback;
}

/**
 * Resolve row config with defaults. Exported for unit tests of promptVersion
 * selection and default preservation; apply() is the only production caller.
 */
export function resolveConfig(raw) {
	const source = isRecord(raw) ? raw : {};
	const pick = (key) => (Object.hasOwn(source, key) ? source[key] : undefined);
	return {
		enabled: pick("enabled") !== false,
		promptVersion: normalizePromptVersion(pick("promptVersion")),
		provider: nonEmptyString(pick("provider")) ? pick("provider") : DEFAULTS.provider,
		model: nonEmptyString(pick("model")) ? pick("model") : DEFAULTS.model,
		reasoningEffort: nonEmptyString(pick("reasoningEffort")) ? pick("reasoningEffort") : DEFAULTS.reasoningEffort,
		maxMessages: integerOption(pick("maxMessages"), DEFAULTS.maxMessages, 0),
		maxConcurrency: Math.min(64, integerOption(pick("maxConcurrency"), DEFAULTS.maxConcurrency, 1)),
		onlyToolCallMessages: pick("onlyToolCallMessages") === true,
		minReasoningChars: integerOption(pick("minReasoningChars"), DEFAULTS.minReasoningChars, 0),
		targetRatio:
			typeof pick("targetRatio") === "number" && Number.isFinite(pick("targetRatio"))
				? Math.min(1, Math.max(0, pick("targetRatio")))
				: DEFAULTS.targetRatio,
		oversizeRetryRatio:
			typeof pick("oversizeRetryRatio") === "number" && Number.isFinite(pick("oversizeRetryRatio"))
				? Math.min(1, Math.max(0, pick("oversizeRetryRatio")))
				: DEFAULTS.oversizeRetryRatio,
		maxRetainedTokenRatio:
			typeof pick("maxRetainedTokenRatio") === "number" && Number.isFinite(pick("maxRetainedTokenRatio"))
				? Math.min(1, Math.max(0, pick("maxRetainedTokenRatio")))
				: DEFAULTS.maxRetainedTokenRatio,
		oversizeGuardMinInputTokens: integerOption(
			pick("oversizeGuardMinInputTokens"),
			DEFAULTS.oversizeGuardMinInputTokens,
			0,
		),
		retryOversize: pick("retryOversize") !== false,
		maxOutputTokens: integerOption(pick("maxOutputTokens"), DEFAULTS.maxOutputTokens, 1),
		maxOutputTokensCap: integerOption(
			pick("maxOutputTokensCap"),
			Math.max(DEFAULTS.maxOutputTokensCap, integerOption(pick("maxOutputTokens"), DEFAULTS.maxOutputTokens, 1)),
			1,
		),
		timeoutMs: integerOption(pick("timeoutMs"), DEFAULTS.timeoutMs, 1),
		temperature:
			typeof pick("temperature") === "number" && Number.isFinite(pick("temperature"))
				? pick("temperature")
				: DEFAULTS.temperature,
		waitForCompression: pick("waitForCompression") !== false,
		waitTimeoutMs: integerOption(pick("waitTimeoutMs"), DEFAULTS.waitTimeoutMs, 0),
		waitOnFlush: pick("waitOnFlush") !== false,
		flushTimeoutMs: integerOption(pick("flushTimeoutMs"), DEFAULTS.flushTimeoutMs, 0),
		flushOnDispose: pick("flushOnDispose") !== false,
		disposeFlushMs: integerOption(pick("disposeFlushMs"), DEFAULTS.disposeFlushMs, 0),
		stripReplayState: pick("stripReplayState") !== false,
		requireShorter: pick("requireShorter") !== false,
		retryWithFallback: pick("retryWithFallback") !== false,
		minOutputRatio:
			typeof pick("minOutputRatio") === "number" && Number.isFinite(pick("minOutputRatio"))
				? Math.min(1, Math.max(0, pick("minOutputRatio")))
				: DEFAULTS.minOutputRatio,
		systemPrompt: nonEmptyString(pick("systemPrompt")) ? pick("systemPrompt") : undefined,
	};
}

/** Conservative cleanup of the compressor's output. Never invents content. */
function cleanCompressedText(raw) {
	let text = raw.trim();
	const fenced = /^```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/u.exec(text);
	if (fenced !== null) text = fenced[1].trim();
	const openTag = /^<reasoning(?:_to_compress)?>[ \t]*\r?\n?/u;
	const closeTag = /\r?\n?[ \t]*<\/reasoning(?:_to_compress)?>$/u;
	text = text.replace(openTag, "").replace(closeTag, "").trim();
	return text;
}

/** Keep only finite numeric usage fields that are safe to persist as JSON. */
function usageSnapshot(usage) {
	if (!isRecord(usage)) return undefined;
	const out = {};
	for (const key of [
		"inputTokens",
		"outputTokens",
		"totalTokens",
		"cacheReadTokens",
		"cacheWriteTokens",
		"reasoningTokens",
	]) {
		const value = usage[key];
		if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
	}
	return Object.keys(out).length === 0 ? undefined : out;
}

function mergeUsage(target, next) {
	const snapshot = usageSnapshot(next);
	if (snapshot === undefined) return target;
	const out = { ...(target ?? {}) };
	for (const [key, value] of Object.entries(snapshot)) out[key] = (out[key] ?? 0) + value;
	return out;
}

// ---------------------------------------------------------------------------
// pure message projection (durable replay definition)
// ---------------------------------------------------------------------------

/**
 * Apply the exact reasoning replacements recorded by one
 * `plugin:cot-compress/apply` event.
 *
 * Durable shape:
 *   { version: 1, stripReplayState: boolean, targets: [
 *       { seq, blocks: [{ index, text }] } ] }
 *
 * Only reasoning block text changes. Message id and source identity are
 * preserved; when the event records `stripReplayState: true`, the semantically
 * stale `source.replayState` (per-block signatures) is removed from the
 * projected message. The decision lives in the event, so replay does not
 * depend on the current plugin config.
 */
export const cotCompressProjection = {
	type: EVENT_TYPE,
	project(event, context) {
		const data = event.data;
		if (!isRecord(data)) throw new Error("cot-compress: event data must be an object");
		if (data["version"] !== EVENT_VERSION) {
			throw new Error(`cot-compress: unsupported event data version ${String(data["version"])}`);
		}
		const stripReplayState = data["stripReplayState"];
		if (typeof stripReplayState !== "boolean") {
			throw new Error("cot-compress: stripReplayState must be a boolean");
		}
		const targets = data["targets"];
		if (!Array.isArray(targets) || targets.length === 0) {
			throw new Error("cot-compress: data must contain a nonempty targets array");
		}
		const messages = new Map();
		const nodes = new Set(context.nodes);
		for (const target of targets) {
			if (!isRecord(target)) throw new Error("cot-compress: each target must be an object");
			const seq = target["seq"];
			const blocks = target["blocks"];
			if (!isIndex(seq)) throw new Error("cot-compress: target seq must be a non-negative safe integer");
			if (!Array.isArray(blocks) || blocks.length === 0) {
				throw new Error("cot-compress: each target must contain a nonempty blocks array");
			}
			if (messages.has(seq)) throw new Error(`cot-compress: duplicate target seq ${seq}`);
			if (!nodes.has(seq)) throw new Error(`cot-compress: target seq ${seq} is not a current surface node`);
			const source = context.events[seq - context.baseSeq];
			if (source?.type !== "assistant/message") {
				throw new Error(`cot-compress: target seq ${seq} must be an assistant/message`);
			}
			const original = context.messages.get(seq) ?? source.data.message;
			if (!isRecord(original) || original.role !== "assistant" || !Array.isArray(original.content)) {
				throw new Error(`cot-compress: target seq ${seq} does not hold an assistant message`);
			}
			const edits = new Map();
			let previous = -1;
			for (const block of blocks) {
				if (!isRecord(block)) throw new Error("cot-compress: each block edit must be an object");
				const index = block["index"];
				const text = block["text"];
				if (!isIndex(index)) throw new Error("cot-compress: block index must be a non-negative safe integer");
				if (index <= previous) throw new Error("cot-compress: block indexes must be strictly increasing");
				previous = index;
				if (typeof text !== "string" || text.length === 0) {
					throw new Error("cot-compress: compressed text must be a nonempty string");
				}
				if (edits.has(index)) throw new Error(`cot-compress: duplicate block index ${index} for seq ${seq}`);
				const current = original.content[index];
				if (current?.type !== "reasoning") {
					throw new Error(`cot-compress: block ${index} of seq ${seq} is not a reasoning block`);
				}
				edits.set(index, text);
			}
			const content = original.content.map((block, index) => {
				if (!edits.has(index)) return block;
				return deepFreeze({ ...block, text: edits.get(index) });
			});
			let projectedSource = isRecord(original.source) ? { ...original.source } : original.source;
			if (stripReplayState && isRecord(projectedSource) && Object.hasOwn(projectedSource, "replayState")) {
				const { replayState: _dropped, ...rest } = projectedSource;
				projectedSource = rest;
			}
			messages.set(seq, deepFreeze({ ...original, content, source: projectedSource }));
		}
		return messages;
	},
};

// ---------------------------------------------------------------------------
// pure segment / selection helpers (exported for unit tests)
// ---------------------------------------------------------------------------

/**
 * Whether a session event starts a new automatic K-budget segment.
 *
 * Boundaries:
 *  - `session/end-seed`: a seeded child/fork ends its inherited prefix; live
 *    messages after it must get a fresh K instead of being crowded out by
 *    inherited messages.
 *  - `subagent/descriptor`: a child's own descriptor, written inside its
 *    initial turn.
 *  - `subagent/catalog`: a parent's new-child catalog entry, so the parent's
 *    first K messages after launching a child compress.
 *  - `compaction/summary`: the successful compaction summary boundary.
 *  - `compaction/end` without `error`: a successful compaction close.
 * (`team/member` is handled in scanSessionEvents: only the first event for a
 * new member id is a boundary, so provisioning→active/failed updates do not
 * reset the budget again.)
 * @param event - session log event.
 */
export function isSegmentBoundary(event) {
	switch (event?.type) {
		case "session/end-seed":
		case "subagent/descriptor":
		case "subagent/catalog":
		case "compaction/summary":
			return true;
		case "compaction/end":
			return event.data?.error === undefined;
		default:
			return false;
	}
}

/**
 * Collect the target sequences already covered by `plugin:cot-compress/apply`
 * records. Any target in any apply record counts as compressed.
 * @param events - session events in seq order.
 * @returns Set of assistant-message seqs with a compression record.
 */
export function collectCompressedSeqs(events) {
	const compressed = new Set();
	for (const event of events ?? []) {
		if (event?.type !== EVENT_TYPE) continue;
		const targets = event.data?.targets;
		if (!Array.isArray(targets)) continue;
		for (const target of targets) {
			if (isRecord(target) && isIndex(target.seq)) compressed.add(target.seq);
		}
	}
	return compressed;
}

/**
 * Build original/compressed reasoning pairs from the durable log for the live
 * split view.
 *
 * - The **latest** apply event (last in log) covering a target seq wins; only
 *   the edits in that latest target's `blocks` are reported.
 * - `original` is the raw reasoning block text from the assistant/message
 *   event at `seq` (never the projected/compressed message), at `edit.index`.
 * - All apply targets are included regardless of current surface membership,
 *   so pairs still work for messages shadowed by compaction.
 * - Edits whose assistant event, content index, reasoning block, or
 *   original/compressed text is missing or not a string are skipped.
 *
 * @param events - session events in seq order.
 * @returns `[{seq, index, original, compressed}]` sorted by seq, then index.
 */
export function collectCompressionPairs(events) {
	const list = events ?? [];
	const assistantBySeq = new Map();
	for (const event of list) {
		if (isRecord(event) && event.type === "assistant/message" && isIndex(event.seq)) {
			assistantBySeq.set(event.seq, event);
		}
	}
	/** Latest apply target per target seq. */
	const latest = new Map();
	for (const event of list) {
		if (!isRecord(event) || event.type !== EVENT_TYPE) continue;
		const targets = event.data?.targets;
		if (!Array.isArray(targets)) continue;
		for (const target of targets) {
			if (!isRecord(target) || !isIndex(target.seq) || !Array.isArray(target.blocks)) continue;
			latest.set(target.seq, target);
		}
	}
	const pairs = [];
	for (const [seq, target] of latest) {
		const assistant = assistantBySeq.get(seq);
		const content = assistant?.data?.message?.content;
		if (!Array.isArray(content)) continue;
		for (const edit of target.blocks) {
			if (!isRecord(edit)) continue;
			const index = edit.index;
			const compressed = edit.text;
			if (!isIndex(index) || typeof compressed !== "string") continue;
			const block = content[index];
			if (!isRecord(block) || block.type !== "reasoning" || typeof block.text !== "string") continue;
			pairs.push({ seq, index, original: block.text, compressed });
		}
	}
	pairs.sort((left, right) => left.seq - right.seq || left.index - right.index);
	return pairs;
}

/** Error tagged with a stable failure code for the status/pairs UI. */
function failureError(code, message) {
	const error = new Error(message);
	error.failureCode = code;
	return error;
}

/**
 * Classify one compression failure into the status contract codes:
 * `too-short` (requireShorter/not shorter), `oversize` (token guard / retry
 * still over budget), `timeout` (timeout/abort), `shadowed` (target no longer
 * on the current surface), else `error`.
 * @param error - thrown value.
 * @returns one of `too-short | oversize | timeout | shadowed | error`.
 */
export function classifyFailure(error) {
	if (error !== null && typeof error === "object" && typeof error.failureCode === "string") {
		return error.failureCode;
	}
	if (error !== null && typeof error === "object") {
		const name = typeof error.name === "string" ? error.name : "";
		const code = typeof error.code === "string" ? error.code : "";
		if (name === "AbortError" || code === "ABORT_ERR") return "timeout";
	}
	const message = String(error?.message ?? error);
	if (/shadowed|no longer on the current surface|not on the current surface|not in .*surface/iu.test(message)) {
		return "shadowed";
	}
	if (/not shorter/iu.test(message)) return "too-short";
	if (/oversize|over budget|exceeded the hard length budget/iu.test(message)) return "oversize";
	if (/timed out|timeout|aborted|abort/iu.test(message)) return "timeout";
	return "error";
}

/** Maximum event seq in a snapshot (0 when empty). */
export function maxEventSeq(events) {
	let max = 0;
	for (const event of events ?? []) {
		if (isRecord(event) && isIndex(event.seq) && event.seq > max) max = event.seq;
	}
	return max;
}

/**
 * Failure codes that are not retryable errors: the target is already too short
 * to shorten further, or it left the current surface before its turn. They are
 * reported separately as `skipped`; retrying a too-short target repeats the
 * same outcome and a shadowed target can never receive an apply record.
 */
export const SKIPPED_FAILURE_CODES = Object.freeze(new Set(["too-short", "shadowed"]));

/** Whether a recorded failure code should be reported as skipped, not failed. */
export function isSkippedFailureCode(code) {
	return SKIPPED_FAILURE_CODES.has(code);
}

/**
 * Pure scan of a session's events for reasoning-bearing surface assistant
 * messages and the compressible candidates.
 *
 * Automatic mode (`allMode=false`) resets the K budget at each segment boundary
 * and applies `minReasoningChars` / `onlyToolCallMessages`; `eligibleOrdinal`
 * is segment-local and `globalEligibleOrdinal` counts across segments.
 * All mode (`allMode=true`) ignores boundaries, `maxMessages`,
 * `minReasoningChars`, and `onlyToolCallMessages`; every uncompressed
 * reasoning-bearing surface message is a candidate.
 *
 * @param events - session events in seq order.
 * @param surfaceNodes - current surface node seqs (only these are considered).
 * @param compressedSeqs - seqs already carrying an apply record (Set/iterable).
 * @param settings - `{minReasoningChars, maxMessages, onlyToolCallMessages}`.
 * @param allMode - true for compress-all.
 * @returns `{items, candidates, total, compressedCount}`; `items` includes
 *   every reasoning-bearing surface message (eligible or not).
 */
export function scanSessionEvents(events, surfaceNodes, compressedSeqs, settings, allMode = false) {
	const surface = surfaceNodes instanceof Set ? surfaceNodes : new Set(surfaceNodes ?? []);
	const compressed = compressedSeqs instanceof Set ? compressedSeqs : new Set(compressedSeqs ?? []);
	const minReasoningChars =
		typeof settings?.minReasoningChars === "number" && Number.isFinite(settings.minReasoningChars)
			? settings.minReasoningChars
			: 0;
	const maxMessages =
		typeof settings?.maxMessages === "number" && Number.isFinite(settings.maxMessages)
			? settings.maxMessages
			: Number.POSITIVE_INFINITY;
	const onlyToolCallMessages = settings?.onlyToolCallMessages === true;
	const items = [];
	const candidates = [];
	let segment = 1;
	let assistantOrdinal = 0;
	let segmentEligibleOrdinal = 0;
	let globalEligibleOrdinal = 0;
	const seenTeamMembers = new Set();
	for (const event of events ?? []) {
		if (!isRecord(event)) continue;
		if (!allMode) {
			let boundary = isSegmentBoundary(event);
			if (event.type === "team/member") {
				const memberId = event.data?.member?.id;
				if (typeof memberId === "string") {
					if (seenTeamMembers.has(memberId)) {
						boundary = false;
					} else {
						seenTeamMembers.add(memberId);
						boundary = true;
					}
				}
			}
			if (boundary) {
				segment += 1;
				segmentEligibleOrdinal = 0;
				continue;
			}
		}
		if (event.type !== "assistant/message") continue;
		if (!surface.has(event.seq)) continue;
		const message = event.data?.message;
		if (!isRecord(message) || message.role !== "assistant" || !Array.isArray(message.content)) continue;
		const blocks = [];
		let reasoningChars = 0;
		let visibleTextChars = 0;
		const toolCallNames = [];
		for (const [index, block] of message.content.entries()) {
			if (block?.type === "reasoning" && typeof block.text === "string" && block.text.trim().length > 0) {
				blocks.push({ index, text: block.text });
				reasoningChars += block.text.length;
			} else if (block?.type === "tool-call") {
				toolCallNames.push(typeof block.name === "string" ? block.name : "?");
			} else if (block?.type === "text" && typeof block.text === "string") {
				visibleTextChars += block.text.length;
			}
		}
		if (blocks.length === 0) continue;
		assistantOrdinal += 1;
		const hadToolCalls = toolCallNames.length > 0;
		const baseItem = {
			seq: event.seq,
			turn: event.data.turn,
			step: event.data.step,
			blocks,
			assistantOrdinal,
			segment: allMode ? 1 : segment,
			hadToolCalls,
			toolCallCount: toolCallNames.length,
			toolCallNames,
			reasoningChars,
			visibleTextChars,
			compressed: compressed.has(event.seq),
		};
		const eligible = allMode
			? true
			: (!onlyToolCallMessages || hadToolCalls) && reasoningChars >= minReasoningChars;
		if (!eligible) {
			items.push({ ...baseItem, eligible: false, eligibleOrdinal: null, globalEligibleOrdinal: null });
			continue;
		}
		segmentEligibleOrdinal += 1;
		globalEligibleOrdinal += 1;
		const item = {
			...baseItem,
			eligible: true,
			eligibleOrdinal: segmentEligibleOrdinal,
			globalEligibleOrdinal,
		};
		items.push(item);
		if (!allMode && segmentEligibleOrdinal > maxMessages) continue;
		if (item.compressed) continue;
		candidates.push(item);
	}
	const compressedCount = items.reduce((count, item) => count + (item.compressed ? 1 : 0), 0);
	return { items, candidates, total: items.length, compressedCount };
}

// ---------------------------------------------------------------------------
// plugin runtime
// ---------------------------------------------------------------------------

/**
 * Plugin entry.
 * @param ctx - cordis plugin context (injects sessions, llm).
 * @param rawConfig - row config.
 */
export function apply(ctx, rawConfig) {
	const cfg = resolveConfig(rawConfig);
	if (!cfg.enabled) return;

	const log = ctx.logger ?? console;
	// Base prompt from the row config; runtime settings (below) may override the
	// prompt template, target ratio, minimum reasoning length, and K. The
	// effective prompt/hash is recomputed per compression so live changes apply
	// to the next compression.
	const baseSystemPrompt = cfg.systemPrompt ?? promptTemplateForVersion(cfg.promptVersion);
	const fallbackPrompt = fallbackPromptForVersion(cfg.promptVersion);
	const fallbackPromptHash = createHash("sha256")
		.update(fallbackPrompt.system)
		.update("\0")
		.update(fallbackPrompt.version)
		.digest("hex")
		.slice(0, 16);
	const settingsPath = resolveSettingsPath(ctx);
	const settingsDefaults = {
		effectivePrompt: baseSystemPrompt,
		targetRatio: cfg.targetRatio,
		minReasoningChars: cfg.minReasoningChars,
		maxMessages: cfg.maxMessages,
	};
	let settingsRaw = {};
	let overrides = {};
	try {
		const loaded = loadSettingsFile(settingsPath);
		settingsRaw = loaded.raw;
		overrides = loaded.overrides;
		if (loaded.warning !== undefined) log.warn?.(`cot-compress: ${loaded.warning} (${settingsPath})`);
	} catch (error) {
		log.warn?.(`cot-compress: could not load runtime settings from ${settingsPath}: ${String(error?.message ?? error)}`);
	}

	/** Effective prompt/settings snapshot for one compression or scan. */
	function currentEffective() {
		const customPrompt =
			typeof overrides.systemPrompt === "string" && overrides.systemPrompt.length > 0 ? overrides.systemPrompt : null;
		const effectivePrompt = customPrompt ?? baseSystemPrompt;
		const promptHash = createHash("sha256")
			.update(effectivePrompt)
			.update("\0")
			.update(USER_PROMPT_TEMPLATE)
			.update("\0")
			.update(cfg.promptVersion)
			.digest("hex")
			.slice(0, 16);
		return {
			promptVersion: cfg.promptVersion,
			customPrompt,
			systemPrompt: baseSystemPrompt,
			effectivePrompt,
			promptHash,
			targetRatio: typeof overrides.targetRatio === "number" ? overrides.targetRatio : cfg.targetRatio,
			minReasoningChars:
				typeof overrides.minReasoningChars === "number" ? overrides.minReasoningChars : cfg.minReasoningChars,
			maxMessages: typeof overrides.maxMessages === "number" ? overrides.maxMessages : cfg.maxMessages,
			onlyToolCallMessages: cfg.onlyToolCallMessages,
			fallbackPrompt,
			fallbackPromptHash,
		};
	}

	function settingsResponse() {
		return buildSettingsResponse({
			promptVersion: cfg.promptVersion,
			basePrompt: baseSystemPrompt,
			overrides,
			defaults: settingsDefaults,
		});
	}

	/** Validate, persist, and apply one settings patch live. */
	function applySettingsPatch(patch) {
		const validation = validateSettingsPatch(patch);
		if (!validation.ok) return { ok: false, status: 400, error: validation.error };
		const nextOverrides = mergeOverrides(overrides, validation);
		const nextRaw = { ...settingsRaw };
		if (validation.reset) {
			for (const key of SETTINGS_KEYS) delete nextRaw[key];
		} else {
			for (const key of validation.clear) delete nextRaw[key];
			for (const [key, value] of Object.entries(validation.set)) nextRaw[key] = value;
		}
		try {
			writeSettingsFile(settingsPath, nextRaw);
		} catch (error) {
			return { ok: false, status: 500, error: `settings write failed: ${String(error?.message ?? error)}` };
		}
		settingsRaw = nextRaw;
		overrides = nextOverrides;
		return { ok: true };
	}

	/** sessionId -> { attempted, inflight, running, queue, disposed } */
	const states = new Map();

	function stateFor(session) {
		if (ctx.sessions.get(session.id) !== session) return undefined;
		let state = states.get(session.id);
		if (state === undefined) {
			state = {
				attempted: new Set(),
				inflight: new Map(),
				running: new Set(),
				queue: [],
				failures: new Map(),
				disposed: false,
			};
			states.set(session.id, state);
		}
		return state.disposed ? undefined : state;
	}

	const onEvent = (session, event) => {
		if (event.type !== "assistant/message") return;
		// Defer out of the session/event publication (never append reentrantly).
		queueMicrotask(() => {
			void ensureCompression(session, false);
		});
	};

	const onDisposed = (session) => {
		const state = states.get(session.id);
		if (state !== undefined) {
			state.disposed = true;
			// Resolve queued jobs so any in-flight wait settles promptly; running
			// jobs finish on their own (their append fails once the session is gone).
			for (const job of state.queue) {
				state.inflight.delete(job.seq);
				job.resolve();
			}
			state.queue.length = 0;
		}
		states.delete(session.id);
	};

	/** Scan one live session with the current effective settings. */
	function scanSession(session, eff, allMode = false) {
		const events = session.snapshotEvents();
		return scanSessionEvents(events, session.surface.nodes, collectCompressedSeqs(events), eff, allMode);
	}

	/** Start one job (or return the existing queued/running promise) under the bounded scheduler. */
	function enqueueJob(session, state, candidate, allMode) {
		const existing = state.inflight.get(candidate.seq);
		if (existing !== undefined) return existing;
		let resolveJob;
		const promise = new Promise((resolve) => {
			resolveJob = resolve;
		});
		state.inflight.set(candidate.seq, promise);
		state.attempted.add(candidate.seq);
		// A queued retry clears this seq's recorded failure; a later failure
		// records a fresh entry in pumpJobs.
		state.failures.delete(candidate.seq);
		state.queue.push({ seq: candidate.seq, candidate, allMode, resolve: resolveJob });
		pumpJobs(session, state);
		return promise;
	}

	/** Run queued jobs up to cfg.maxConcurrency for one session. */
	function pumpJobs(session, state) {
		if (state.disposed) return;
		while (state.running.size < cfg.maxConcurrency && state.queue.length > 0) {
			const job = state.queue.shift();
			state.running.add(job.seq);
			Promise.resolve()
				.then(() => compressOne(session, job.candidate, job.allMode))
				.then(
					() => {
						state.failures.delete(job.seq);
					},
					(error) => {
						const code = classifyFailure(error);
						const message = String(error?.message ?? error).slice(0, 300);
						state.failures.set(job.seq, { seq: job.seq, code, error: message, at: Date.now() });
						log.warn?.(
							`cot-compress: compression failed for session "${session.id}" seq ${job.seq} [${code}]: ${message}`,
						);
					},
				)
				.finally(() => {
					state.running.delete(job.seq);
					state.inflight.delete(job.seq);
					job.resolve();
					pumpJobs(session, state);
				});
		}
	}

	/**
	 * Start compression for missing eligible automatic-mode candidates and
	 * optionally wait (bounded) until the started work settles.
	 */
	async function ensureCompression(session, wait, waitMs) {
		const state = stateFor(session);
		if (state === undefined) return;
		const eff = currentEffective();
		let scan;
		try {
			scan = scanSession(session, eff, false);
		} catch (error) {
			log.warn?.(`cot-compress: scan failed for session "${session.id}": ${String(error)}`);
			return;
		}
		if (scan.candidates.length === 0) return;
		const pending = [];
		for (const candidate of scan.candidates) {
			let task = state.inflight.get(candidate.seq);
			if (task === undefined) {
				if (state.attempted.has(candidate.seq)) continue;
				task = enqueueJob(session, state, candidate, false);
			}
			pending.push(task);
		}
		if (!wait || pending.length === 0) return;
		await settleBounded(pending, waitMs ?? cfg.waitTimeoutMs);
	}

	/** Await every task, but never longer than `ms`; tasks keep running. */
	async function settleBounded(tasks, ms) {
		if (tasks.length === 0) return;
		let timer;
		const timeout = new Promise((resolve) => {
			timer = setTimeout(resolve, Math.max(0, ms));
			timer.unref?.();
		});
		try {
			await Promise.race([Promise.allSettled(tasks), timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Compress every reasoning block of one assistant message and append one
	 * apply record. Effective runtime settings/prompt hash are snapshotted at
	 * the start of this compression so live settings changes apply to the next
	 * compression (including queued compress-all jobs when they start).
	 */
	async function compressOne(session, candidate, allMode = false) {
		// A queued target may be shadowed by compaction while waiting for a
		// concurrency slot. Never call the LLM or append an apply for it.
		if (!session.surface.nodes.includes(candidate.seq)) {
			throw failureError("shadowed", `target seq ${candidate.seq} is no longer on the current surface`);
		}
		const eff = currentEffective();
		const startedAt = Date.now();
		const edits = [];
		let usage;
		let llmFinish;
		let totalBefore = 0;
		let totalAfter = 0;
		let totalTokensBefore = 0;
		let totalTokensAfter = 0;
		let attemptsTotal = 0;
		let fallbackUsed = false;
		let oversizeRetryUsed = false;
		const attemptErrors = [];
		for (const block of candidate.blocks) {
			const result = await compressBlock(block.text, eff);
			edits.push({ index: block.index, text: result.text });
			totalBefore += block.text.length;
			totalAfter += result.text.length;
			totalTokensBefore += result.inputTokens;
			totalTokensAfter += result.outputTokens;
			usage = mergeUsage(usage, result.usage);
			llmFinish = result.finish;
			attemptsTotal += result.attempts;
			fallbackUsed ||= result.fallbackUsed;
			oversizeRetryUsed ||= result.oversizeRetryUsed;
			for (const message of result.errors) attemptErrors.push(message);
		}
		if (cfg.requireShorter && (totalAfter >= totalBefore || totalTokensAfter >= totalTokensBefore)) {
			throw failureError(
				"too-short",
				`compressed text is not shorter (${totalAfter} >= ${totalBefore} chars, ${totalTokensAfter} >= ${totalTokensBefore} tokens); keeping original`,
			);
		}
		const durationMs = Date.now() - startedAt;
		const data = {
			version: EVENT_VERSION,
			createdAt: Date.now(),
			promptVersion: eff.promptVersion,
			promptHash: eff.promptHash,
			guardVersion: GUARD_VERSION,
			tokenizer: TOKENIZER_ID,
			fallbackPromptVersion: eff.fallbackPrompt.version,
			fallbackPromptHash: eff.fallbackPromptHash,
			targetRatio: eff.targetRatio,
			allMode,
			oversizeRetryUsed,
			stripReplayState: cfg.stripReplayState,
			config: {
				promptVersion: eff.promptVersion,
				provider: cfg.provider,
				model: cfg.model,
				reasoningEffort: cfg.reasoningEffort,
				maxMessages: eff.maxMessages,
				onlyToolCallMessages: cfg.onlyToolCallMessages,
				minReasoningChars: eff.minReasoningChars,
				maxOutputTokens: cfg.maxOutputTokens,
				maxOutputTokensCap: cfg.maxOutputTokensCap,
				temperature: cfg.temperature,
				requireShorter: cfg.requireShorter,
				retryWithFallback: cfg.retryWithFallback,
				retryOversize: cfg.retryOversize,
				oversizeRetryRatio: cfg.oversizeRetryRatio,
				maxRetainedTokenRatio: cfg.maxRetainedTokenRatio,
				oversizeGuardMinInputTokens: cfg.oversizeGuardMinInputTokens,
				minOutputRatio: cfg.minOutputRatio,
				tokenizer: TOKENIZER_ID,
			},
			targets: [
				{
					seq: candidate.seq,
					blocks: edits,
					turn: candidate.turn,
					step: candidate.step,
					assistantOrdinal: candidate.assistantOrdinal,
					eligibleOrdinal: candidate.eligibleOrdinal,
					segment: candidate.segment,
					globalEligibleOrdinal: candidate.globalEligibleOrdinal,
					hadToolCalls: candidate.hadToolCalls,
					toolCallCount: candidate.toolCallCount,
					toolCallNames: candidate.toolCallNames,
					reasoningBlocks: candidate.blocks.length,
					reasoningCharsBefore: totalBefore,
					reasoningCharsAfter: totalAfter,
					reasoningTokensBefore: totalTokensBefore,
					reasoningTokensAfter: totalTokensAfter,
					visibleTextChars: candidate.visibleTextChars,
					oversizeRetryUsed,
					durationMs,
					llm: {
						provider: cfg.provider,
						model: cfg.model,
						finish: llmFinish,
						attempts: attemptsTotal,
						fallbackUsed,
						...(attemptErrors.length === 0 ? {} : { attemptErrors }),
						...(usage === undefined ? {} : { usage }),
					},
				},
			],
		};
		await appendApply(session, data);
		log.info?.(
			`cot-compress: session "${session.id}" seq ${candidate.seq} reasoning ${totalBefore} -> ${totalAfter} chars, ${totalTokensBefore} -> ${totalTokensAfter} tokens` +
				(oversizeRetryUsed ? " (oversize retry)" : "") +
				(candidate.hadToolCalls ? ` (tool calls: ${candidate.toolCallCount})` : ""),
		);
	}

	/** Output cap for one attempt; the prompt target, not this cap, is the budget. */
	function maxTokensFor(original, targetRatio) {
		const ratio = targetRatio > 0 ? targetRatio : 0.15;
		const estimated = Math.ceil((original.length / 4) * ratio * 2.5);
		return Math.min(cfg.maxOutputTokensCap, Math.max(cfg.maxOutputTokens, estimated));
	}

	/** True when a long input's note is too close to the original token count. */
	function isOversize(inputTokens, outputTokens) {
		return (
			inputTokens >= cfg.oversizeGuardMinInputTokens &&
			cfg.maxRetainedTokenRatio > 0 &&
			outputTokens > inputTokens * cfg.maxRetainedTokenRatio
		);
	}

	/**
	 * Run one prompt plan, count its tokens, and reject empty/truncated/short
	 * outputs as quality failures. Transport/timeout errors are not retried.
	 */
	async function runAttempt(original, inputTokens, label, targetRatio, prompt) {
		const plan = { maxTokens: maxTokensFor(original, targetRatio) };
		const result = await compressText(prompt, plan);
		const outputTokens = countTokens(result.text);
		if (
			original.length >= 400 &&
			cfg.minOutputRatio > 0 &&
			result.text.length < original.length * cfg.minOutputRatio
		) {
			throw new CompressionQualityError(
				`compressed output suspiciously short (${result.text.length} chars < ${Math.round(cfg.minOutputRatio * 100)}% of ${original.length})`,
			);
		}
		return { ...result, label, targetRatio, inputTokens, outputTokens };
	}

	/**
	 * Compress one reasoning block.
	 *
	 * Strategy (token-guard-v1):
	 *   1. Primary: the selected prompt variant (v4 default; v5 = v4 + Exact
	 *      identifiers; v6 = v5 + Token-lean rules + style example) at
	 *      cfg.targetRatio (default 0.07 chars).
	 *   2. For long inputs (>= oversizeGuardMinInputTokens), if the note is
	 *      still > maxRetainedTokenRatio (default 0.25) or did not reduce the
	 *      token count, retry once at oversizeRetryRatio (default 0.06) with
	 *      explicit feedback naming the previous length. The retry keeps the
	 *      selected prompt variant (v5 keeps its Exact identifiers block; v6
	 *      keeps Exact identifiers + Token-lean rules). If
	 *      the retry is still oversized, keep the original (never replace it
	 *      with a near-verbatim note).
	 *   3. For empty/truncated/suspiciously-short primary results, retain the
	 *      version-aware conservative safe fallback prompt (target >= 35% chars;
	 *      v5 and v6 fallbacks also carry the Exact identifiers block).
	 */
	async function compressBlock(original, eff) {
		const inputTokens = countTokens(original);
		const targetRatio = eff.targetRatio;
		const errors = [];
		const guardApplies = inputTokens >= cfg.oversizeGuardMinInputTokens;

		let primary;
		try {
			const prompt = buildCompressionPrompt(original, {
				targetRatio: eff.targetRatio,
				systemPrompt: eff.effectivePrompt,
				promptVersion: eff.promptVersion,
			});
			primary = await runAttempt(original, inputTokens, "primary", eff.targetRatio, prompt);
		} catch (error) {
			if (!(error instanceof CompressionQualityError)) throw error;
			errors.push(`primary: ${String(error?.message ?? error)}`);
		}

		if (primary !== undefined) {
			const oversize = isOversize(inputTokens, primary.outputTokens);
			const noTokenGain = inputTokens > 0 && primary.outputTokens >= inputTokens;
			if (guardApplies && (oversize || noTokenGain)) {
				if (cfg.retryOversize) {
					const retryRatio = Math.max(
						0.02,
						Math.min(cfg.oversizeRetryRatio || 0.06, targetRatio || 0.06),
					);
					try {
						const prompt = buildOversizeRetryPrompt(original, {
							targetRatio: retryRatio,
							previousChars: primary.text.length,
							previousBudget: promptBudget(original, targetRatio).maxChars,
							systemPrompt: eff.effectivePrompt,
							promptVersion: eff.promptVersion,
						});
						const retry = await runAttempt(original, inputTokens, "oversize-retry", retryRatio, prompt);
						if (!isOversize(inputTokens, retry.outputTokens) && retry.outputTokens < inputTokens) {
							errors.push(
								`primary: oversize (${primary.outputTokens}/${inputTokens} tokens); retried at ${retryRatio}`,
							);
							return {
								...retry,
								usage: mergeUsage(primary.usage, retry.usage),
								attempts: 2,
								fallbackUsed: false,
								oversizeRetryUsed: true,
								errors,
							};
						}
						errors.push(
							`oversize-retry: still oversize (${retry.outputTokens}/${inputTokens} tokens)`,
						);
					} catch (error) {
						if (!(error instanceof CompressionQualityError)) throw error;
						errors.push(`oversize-retry: ${String(error?.message ?? error)}`);
					}
				} else {
					errors.push(`primary: oversize (${primary.outputTokens}/${inputTokens} tokens)`);
				}
				throw failureError("oversize", `compression failed: ${errors.join("; ")}`);
			}
			return { ...primary, attempts: 1, fallbackUsed: false, oversizeRetryUsed: false, errors };
		}

		if (cfg.retryWithFallback) {
			try {
				const fallbackRatio = Math.max(targetRatio, 0.35);
				const prompt = {
					// Version-aware safe fallback: v4 = historical safe prompt;
					// v5/v6 = safe prompt + Exact identifiers block (v6 uses v5's).
					system: eff.fallbackPrompt.system,
					user: buildCompressionUserPrompt(original, { targetRatio: fallbackRatio }),
				};
				const fallback = await runAttempt(original, inputTokens, "fallback", fallbackRatio, prompt);
				return { ...fallback, attempts: 2, fallbackUsed: true, oversizeRetryUsed: false, errors };
			} catch (error) {
				if (!(error instanceof CompressionQualityError)) throw error;
				errors.push(`fallback: ${String(error?.message ?? error)}`);
			}
		}
		throw new Error(`compression failed: ${errors.join("; ")}`);
	}

	/** One compression request through ctx.llm.stream, no agent loop involved. */
	async function compressText(prompt, plan) {
		const controller = new AbortController();
		const timer = setTimeout(
			() => controller.abort(new Error(`cot-compress: compression timed out after ${cfg.timeoutMs} ms`)),
			cfg.timeoutMs,
		);
		timer.unref?.();
		try {
			const options = {
				provider: cfg.provider,
				model: cfg.model,
				reasoningEffort: cfg.reasoningEffort,
				messages: [
					{
						role: "user",
						content: [
							{
								type: "text",
								text: prompt.user,
							},
						],
					},
				],
				system: prompt.system,
				maxTokens: plan.maxTokens,
				signal: controller.signal,
			};
			if (cfg.temperature !== undefined) options.temperature = cfg.temperature;
			let delta = "";
			const textBlocks = [];
			let usage;
			let finish;
			for await (const chunk of ctx.llm.stream(options)) {
				switch (chunk.type) {
					case "text-delta":
						delta += chunk.text;
						break;
					case "block-end":
						if (chunk.block?.type === "text") textBlocks.push(chunk.block.text);
						break;
					case "usage":
						usage = chunk.usage;
						break;
					case "finish":
						finish = chunk.reason;
						break;
					default:
						break;
				}
			}
			if (finish === undefined) throw new Error("compression produced no finish chunk");
			if (finish.kind === "error") {
				throw new Error(
					`compression request failed: ${finish.failure?.code ?? "ERROR"} ${finish.failure?.message ?? ""}`.trim(),
				);
			}
			if (finish.kind === "aborted") throw failureError("timeout", "compression request aborted");
			if (finish.kind === "max-tokens") {
				throw new CompressionQualityError("compression output hit max-tokens; refusing a truncated rewrite");
			}
			const raw = textBlocks.length > 0 ? textBlocks.join("") : delta;
			const text = cleanCompressedText(raw);
			if (text.length === 0) throw new CompressionQualityError("compression produced empty text");
			return { text, usage, finish: finish.kind };
		} finally {
			clearTimeout(timer);
		}
	}

	/** Append the durable record; retry only the documented reentrancy rejection. */
	async function appendApply(session, data) {
		let lastError;
		for (let attempt = 0; attempt < 5; attempt += 1) {
			if (ctx.sessions.get(session.id) !== session) {
				throw new Error("session is no longer live; compression not recorded");
			}
			// The projection requires every target seq to be on the current
			// surface. A target shadowed while the request was in flight must not
			// get an apply record (re-checked on every retry attempt).
			for (const target of data.targets ?? []) {
				if (!isRecord(target) || !isIndex(target.seq) || !session.surface.nodes.includes(target.seq)) {
					throw failureError(
						"shadowed",
						`target seq ${isRecord(target) ? target.seq : "?"} is no longer on the current surface; apply not recorded`,
					);
				}
			}
			try {
				return appendPluginRecord(session, EVENT_TYPE, data);
			} catch (error) {
				lastError = error;
				if (!/reenter/iu.test(String(error?.message ?? ""))) throw error;
				await delay(5 * (attempt + 1));
			}
		}
		throw lastError;
	}

	// ---- registrations -----------------------------------------------------
	// Pure projection: interpret the durable apply records on live creation,
	// restore, and fork.
	const disposeProjection = ctx.sessions.registerMessageProjection(cotCompressProjection);

	ctx.on("session/event", onEvent);
	ctx.on("session/disposed", onDisposed);

	// The next model step must see compressed history: wait (bounded) for
	// pending work and pick up any missing eligible messages (e.g. after a
	// previous process exited before recording its compression).
	ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
		const decision = await next();
		if (signal?.aborted) return decision;
		if (decision?.kind === "reject") return decision;
		try {
			await ensureCompression(agent.session, cfg.waitForCompression);
		} catch (error) {
			log.warn?.(`cot-compress: pre-step wait failed: ${String(error)}`);
		}
		return decision;
	});

	// A durability checkpoint (including the headless runner's final flush
	// before exit) waits for in-flight compression so the apply record reaches
	// the session log before the process shuts down.
	ctx.on("session/flush", async (session) => {
		if (!cfg.waitOnFlush) return;
		const state = states.get(session.id);
		if (state === undefined || state.inflight.size === 0) return;
		await settleBounded([...state.inflight.values()], cfg.flushTimeoutMs);
	});

	// Last resort: keep the process alive (bounded) for pending compression
	// while the application disposes. Cross-process correctness does not rely
	// on this hook: agent/pre-step recompresses missing messages after resume.
	ctx.effect(
		() => async () => {
			if (cfg.flushOnDispose) {
				const all = [];
				for (const state of states.values()) all.push(...state.inflight.values());
				await settleBounded(all, cfg.disposeFlushMs);
			}
			// Settle any jobs still queued so their waiters do not hang past
			// teardown; running jobs finish on their own.
			for (const state of states.values()) {
				state.disposed = true;
				for (const job of state.queue) {
					state.inflight.delete(job.seq);
					job.resolve();
				}
				state.queue.length = 0;
			}
			await disposeProjection();
		},
		"cot-compress lifecycle",
	);

	// ---- optional web routes (settings / compress-all / status) -------------
	// Registered only when a webServer is mounted; headless/sdk compositions
	// skip this block. Mutating routes require a same-origin Origin header
	// (dshmarket-style Host/Origin fence); read-only routes reject a present
	// cross-origin Origin but allow an absent one.
	ctx.inject(["webServer"], (webCtx) => {
		const register = (path, methodLabel, handler) => {
			webCtx.effect(
				() => webCtx.webServer.register({ kind: "exact", path, handler }),
				`cot-compress: ${methodLabel} ${path}`,
			);
		};

		register("/dsh-cot-compress/settings", "GET/POST", async (req, res) => {
			try {
				if (req.method === "GET") {
					if (!requestOriginAllowed(req)) return sendError(res, 403, "cross-origin request rejected");
					sendJson(res, 200, settingsResponse());
					return;
				}
				if (req.method === "POST") {
					if (!requestSameOrigin(req)) return sendError(res, 403, "same-origin Origin header required");
					const parsed = await readBoundedJson(req);
					if (!parsed.ok) return sendError(res, parsed.status, parsed.error);
					const result = applySettingsPatch(parsed.value);
					if (!result.ok) return sendError(res, result.status ?? 400, result.error);
					sendJson(res, 200, settingsResponse());
					return;
				}
				return sendMethodNotAllowed(res, "GET, POST");
			} catch (error) {
				log.warn?.(`cot-compress: settings route failed: ${String(error?.message ?? error)}`);
				return sendError(res, 500, "settings request failed");
			}
		});

		register("/dsh-cot-compress/compress-all", "POST", async (req, res) => {
			try {
				if (req.method !== "POST") return sendMethodNotAllowed(res, "POST");
				if (!requestSameOrigin(req)) return sendError(res, 403, "same-origin Origin header required");
				const parsed = await readBoundedJson(req);
				if (!parsed.ok) return sendError(res, parsed.status, parsed.error);
				if (!isRecord(parsed.value) || !nonEmptyString(parsed.value.sessionId)) {
					return sendError(res, 400, "body must be a JSON object with a non-empty sessionId");
				}
				const session = ctx.sessions.get(parsed.value.sessionId);
				const state = session === undefined ? undefined : stateFor(session);
				if (session === undefined || state === undefined) return sendError(res, 404, "session is not live");
				// All-mode: ignore boundaries, maxMessages, minReasoningChars, and
				// onlyToolCallMessages; skip compressed messages; retry previously
				// failed ones (clear the in-process attempted guard and recorded
				// failure before queueing). `throughSeq` snapshots the batch's
				// target universe so later status polls do not grow as the session
				// appends new events.
				const events = session.snapshotEvents();
				const scan = scanSessionEvents(
					events,
					session.surface.nodes,
					collectCompressedSeqs(events),
					currentEffective(),
					true,
				);
				const throughSeq = maxEventSeq(events);
				let queued = 0;
				for (const candidate of scan.candidates) {
					// Deterministic non-errors are not requeued: retrying `too-short`
					// repeats the same result, and a `shadowed` target can never get an
					// apply record. Real failures (and never-attempted targets) are.
					const prior = state.failures.get(candidate.seq);
					if (prior !== undefined && isSkippedFailureCode(prior.code)) continue;
					if (state.inflight.has(candidate.seq)) {
						queued += 1;
						continue;
					}
					state.failures.delete(candidate.seq);
					state.attempted.delete(candidate.seq);
					enqueueJob(session, state, candidate, true);
					queued += 1;
				}
				sendJson(res, 200, {
					ok: true,
					total: scan.total,
					queued,
					alreadyCompressed: scan.compressedCount,
					throughSeq,
				});
				return;
			} catch (error) {
				log.warn?.(`cot-compress: compress-all route failed: ${String(error?.message ?? error)}`);
				return sendError(res, 500, "compress-all request failed");
			}
		});

		register("/dsh-cot-compress/status", "GET", async (req, res) => {
			try {
				if (req.method !== "GET") return sendMethodNotAllowed(res, "GET");
				if (!requestOriginAllowed(req)) return sendError(res, 403, "cross-origin request rejected");
				const sessionId = queryParam(req, "sessionId");
				if (!nonEmptyString(sessionId)) return sendError(res, 400, "query parameter sessionId is required");
				const session = ctx.sessions.get(sessionId);
				if (session === undefined) return sendError(res, 404, "session not found");
				const throughRaw = queryParam(req, "throughSeq");
				let throughSeq = null;
				if (throughRaw !== null) {
					if (!/^(0|[1-9]\d*)$/u.test(throughRaw)) {
						return sendError(res, 400, "query parameter throughSeq must be a non-negative integer");
					}
					const parsed = Number(throughRaw);
					if (!Number.isSafeInteger(parsed)) {
						return sendError(res, 400, "query parameter throughSeq must be a non-negative integer");
					}
					throughSeq = parsed;
				}
				// `throughSeq` filters the target universe to events/nodes <= N so a
				// batch's own denominator does not grow while the session appends.
				// Failures are filtered by target seq independently of the current
				// surface (a shadowed target must stay visible as `shadowed`).
				const scan = scanSession(session, currentEffective(), true);
				const items = throughSeq === null ? scan.items : scan.items.filter((item) => item.seq <= throughSeq);
				const total = items.length;
				const compressed = items.reduce((count, item) => count + (item.compressed ? 1 : 0), 0);
				const state = states.get(session.id);
				const failureList = [...(state?.failures?.values() ?? [])]
					.filter((failure) => throughSeq === null || failure.seq <= throughSeq)
					.sort((left, right) => left.seq - right.seq);
				// `too-short` and `shadowed` are deterministic non-errors reported as
				// `skipped`; only real failures count as `failed` and are retried.
				const skippedList = failureList.filter((failure) => isSkippedFailureCode(failure.code));
				const failedList = failureList.filter((failure) => !isSkippedFailureCode(failure.code));
				const failures = failedList.slice(0, 100).map((failure) => ({
					seq: failure.seq,
					code: failure.code,
					error: failure.error,
					at: failure.at,
				}));
				const skips = skippedList.slice(0, 100).map((failure) => ({
					seq: failure.seq,
					code: failure.code,
					error: failure.error,
					at: failure.at,
				}));
				const runningCount = state?.running?.size ?? 0;
				sendJson(res, 200, {
					ok: true,
					total,
					compressed,
					remaining: total - compressed,
					failed: failedList.length,
					skipped: skippedList.length,
					failures,
					skips,
					throughSeq,
					// Client contract: `running` is a boolean (any queued/running
					// compression for this session); `runningCount` is the number
					// executing right now, bounded by maxConcurrency.
					running: (state?.inflight?.size ?? 0) > 0,
					runningCount,
				});
				return;
			} catch (error) {
				log.warn?.(`cot-compress: status route failed: ${String(error?.message ?? error)}`);
				return sendError(res, 500, "status request failed");
			}
		});

		register("/dsh-cot-compress/pairs", "GET", async (req, res) => {
			try {
				if (req.method !== "GET") return sendMethodNotAllowed(res, "GET");
				if (!requestOriginAllowed(req)) return sendError(res, 403, "cross-origin request rejected");
				const sessionId = queryParam(req, "sessionId");
				if (!nonEmptyString(sessionId)) return sendError(res, 400, "query parameter sessionId is required");
				const session = ctx.sessions.get(sessionId);
				if (session === undefined) return sendError(res, 404, "session not found");
				sendJson(res, 200, { ok: true, pairs: collectCompressionPairs(session.snapshotEvents()) });
				return;
			} catch (error) {
				log.warn?.(`cot-compress: pairs route failed: ${String(error?.message ?? error)}`);
				return sendError(res, 500, "pairs request failed");
			}
		});
	});
}
