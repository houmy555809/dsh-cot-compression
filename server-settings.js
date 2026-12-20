/**
 * Runtime settings persistence and HTTP helpers for dsh-cot-compress.
 *
 * Runtime overrides live in `<dsh home>/cot-compress-settings.json` and only
 * carry the four user-tunable fields. The row's cordis config stays the base
 * layer; an override wins until it is cleared or the settings are reset.
 * Unknown JSON keys in the file are preserved on every write.
 *
 * The module is dependency-free (node:fs/os/path only) so its validation and
 * response builders can be unit-tested without a DSH process.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** JSON file name inside the Harness home. */
export const SETTINGS_FILENAME = "cot-compress-settings.json";

/** File keys that represent runtime overrides (base config is never persisted here). */
export const SETTINGS_KEYS = Object.freeze(["systemPrompt", "targetRatio", "minReasoningChars", "maxMessages"]);

/** Validation bounds. */
export const SETTINGS_LIMITS = Object.freeze({
	maxPromptChars: 32 * 1024,
	maxBodyBytes: 64 * 1024,
	maxMinReasoningChars: 1_000_000,
	maxMessages: 1000,
});

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Resolve the Harness home for the settings file:
 * profileContext.home first, then $DSH_HOME, then ~/.dsh.
 * @param ctx - plugin context (may expose profileContext or ctx.get('profileContext')).
 * @returns absolute home directory.
 */
export function resolveSettingsHome(ctx) {
	const profileContext =
		typeof ctx?.get === "function" ? ctx.get("profileContext") : ctx?.profileContext;
	if (isRecord(profileContext) && typeof profileContext.home === "string" && profileContext.home.trim().length > 0) {
		return profileContext.home;
	}
	if (typeof process.env.DSH_HOME === "string" && process.env.DSH_HOME.trim().length > 0) {
		return process.env.DSH_HOME;
	}
	return join(homedir(), ".dsh");
}

/** Absolute path of the runtime settings file. */
export function resolveSettingsPath(ctx) {
	return join(resolveSettingsHome(ctx), SETTINGS_FILENAME);
}

/**
 * Validate one POST settings body. Known fields are validated type-and-range;
 * unknown fields are ignored for forward compatibility. `null` on any numeric
 * or prompt field clears that override (falls back to the row config); any
 * absent field is left unchanged. `{reset: true}` clears every override.
 *
 * The custom prompt may be supplied as `customPrompt` (preferred) or
 * `systemPrompt` (the settings-file key); when both are present `customPrompt`
 * wins.
 *
 * @param patch - parsed JSON request body.
 * @returns `{ok: true, reset, set, clear}` or `{ok: false, error}`.
 */
export function validateSettingsPatch(patch) {
	if (!isRecord(patch)) return { ok: false, error: "settings body must be a JSON object" };
	if (Object.hasOwn(patch, "reset") && typeof patch.reset !== "boolean") {
		return { ok: false, error: "reset must be a boolean" };
	}
	if (patch.reset === true) {
		return { ok: true, reset: true, set: {}, clear: [...SETTINGS_KEYS] };
	}
	const set = {};
	const clear = [];
	const customKey = Object.hasOwn(patch, "customPrompt")
		? "customPrompt"
		: Object.hasOwn(patch, "systemPrompt")
			? "systemPrompt"
			: undefined;
	if (customKey !== undefined) {
		const raw = patch[customKey];
		if (raw === null) {
			clear.push("systemPrompt");
		} else if (typeof raw !== "string") {
			return { ok: false, error: "customPrompt must be a string or null" };
		} else if (raw.trim().length === 0) {
			clear.push("systemPrompt");
		} else if (raw.length > SETTINGS_LIMITS.maxPromptChars) {
			return { ok: false, error: `customPrompt must be at most ${SETTINGS_LIMITS.maxPromptChars} characters` };
		} else {
			set.systemPrompt = raw;
		}
	}
	if (Object.hasOwn(patch, "targetRatio")) {
		const value = patch.targetRatio;
		if (value === null) {
			clear.push("targetRatio");
		} else if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) {
			return { ok: false, error: "targetRatio must be a number in (0, 1]" };
		} else {
			set.targetRatio = value;
		}
	}
	if (Object.hasOwn(patch, "minReasoningChars")) {
		const value = patch.minReasoningChars;
		if (value === null) {
			clear.push("minReasoningChars");
		} else if (
			typeof value !== "number" ||
			!Number.isInteger(value) ||
			value < 0 ||
			value > SETTINGS_LIMITS.maxMinReasoningChars
		) {
			return {
				ok: false,
				error: `minReasoningChars must be an integer in [0, ${SETTINGS_LIMITS.maxMinReasoningChars}]`,
			};
		} else {
			set.minReasoningChars = value;
		}
	}
	if (Object.hasOwn(patch, "maxMessages")) {
		const value = patch.maxMessages;
		if (value === null) {
			clear.push("maxMessages");
		} else if (
			typeof value !== "number" ||
			!Number.isInteger(value) ||
			value < 0 ||
			value > SETTINGS_LIMITS.maxMessages
		) {
			return { ok: false, error: `maxMessages must be an integer in [0, ${SETTINGS_LIMITS.maxMessages}]` };
		} else {
			set.maxMessages = value;
		}
	}
	return { ok: true, reset: false, set, clear };
}

/**
 * Merge one validated patch into the current overrides.
 * @param current - current override record (base config not included).
 * @param validation - result of validateSettingsPatch.
 * @returns a new override record.
 */
export function mergeOverrides(current, validation) {
	const next = isRecord(current) ? { ...current } : {};
	if (validation.reset) return {};
	for (const key of validation.clear) delete next[key];
	for (const [key, value] of Object.entries(validation.set)) next[key] = value;
	return next;
}

/**
 * Read and sanitize the settings file. Missing files are empty; invalid known
 * values are dropped with a warning while valid overrides survive.
 * @param path - settings JSON path.
 * @returns `{raw, overrides, warning?}` where `raw` preserves unknown keys.
 */
export function loadSettingsFile(path) {
	let raw;
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8"));
		if (!isRecord(parsed)) {
			return { raw: {}, overrides: {}, warning: "settings file is not a JSON object; ignored" };
		}
		raw = parsed;
	} catch (error) {
		if (error && error.code === "ENOENT") return { raw: {}, overrides: {} };
		return { raw: {}, overrides: {}, warning: `settings file could not be read: ${String(error?.message ?? error)}` };
	}
	const overrides = {};
	const warnings = [];
	for (const key of SETTINGS_KEYS) {
		if (!Object.hasOwn(raw, key)) continue;
		const validation = validateSettingsPatch({ [key]: raw[key] });
		if (!validation.ok) {
			warnings.push(`${key}: ${validation.error}`);
			// Do not keep an invalid override alive in the sanitized file object;
			// unknown keys are still preserved above.
			delete raw[key];
			continue;
		}
		if (Object.hasOwn(validation.set, key)) overrides[key] = validation.set[key];
	}
	return warnings.length === 0 ? { raw, overrides } : { raw, overrides, warning: warnings.join("; ") };
}

/**
 * Atomically write the settings file (temp file + rename), creating the home
 * directory when needed. Unknown keys in `raw` are written back untouched.
 * @param path - settings JSON path.
 * @param raw - full file object.
 */
export function writeSettingsFile(path, raw) {
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(temp, `${JSON.stringify(isRecord(raw) ? raw : {}, null, 2)}\n`, { mode: 0o600 });
	renameSync(temp, path);
}

/**
 * Build the GET/POST settings response.
 * @param options - promptVersion, basePrompt (base template for the active
 *   promptVersion before runtime overrides), overrides, and defaults (base
 *   row-config values: effectivePrompt, targetRatio, minReasoningChars, maxMessages).
 */
export function buildSettingsResponse({ promptVersion, basePrompt, overrides, defaults }) {
	const customPrompt =
		typeof overrides?.systemPrompt === "string" && overrides.systemPrompt.length > 0
			? overrides.systemPrompt
			: null;
	return {
		ok: true,
		settings: {
			promptVersion,
			customPrompt,
			systemPrompt: basePrompt,
			effectivePrompt: customPrompt ?? basePrompt,
			targetRatio: typeof overrides?.targetRatio === "number" ? overrides.targetRatio : defaults.targetRatio,
			minReasoningChars:
				typeof overrides?.minReasoningChars === "number"
					? overrides.minReasoningChars
					: defaults.minReasoningChars,
			maxMessages: typeof overrides?.maxMessages === "number" ? overrides.maxMessages : defaults.maxMessages,
		},
		defaults: {
			effectivePrompt: defaults.effectivePrompt ?? basePrompt,
			targetRatio: defaults.targetRatio,
			minReasoningChars: defaults.minReasoningChars,
			maxMessages: defaults.maxMessages,
		},
	};
}

// ---------------------------------------------------------------------------
// HTTP helpers (same-origin fence like dshmarket)
// ---------------------------------------------------------------------------

/** True when an Origin header names exactly the request's Host authority. */
export function isSameOrigin(origin, host) {
	if (typeof origin !== "string" || typeof host !== "string" || origin.length === 0 || host.length === 0) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

/** Mutating requests require an explicit same-origin Origin header. */
export function requestSameOrigin(req) {
	return isSameOrigin(req?.headers?.origin, req?.headers?.host);
}

/** Read-only requests may omit Origin; a present Origin must still match Host. */
export function requestOriginAllowed(req) {
	const origin = req?.headers?.origin;
	if (origin === undefined) return true;
	return isSameOrigin(origin, req?.headers?.host);
}

/** JSON response with no-store caching. */
export function sendJson(res, status, payload) {
	res.writeHead(status, {
		"cache-control": "no-store",
		"content-type": "application/json; charset=utf-8",
	});
	res.end(JSON.stringify(payload));
}

/** Error JSON: `{ok:false, error}`. */
export function sendError(res, status, error) {
	sendJson(res, status, { ok: false, error });
}

/** 405 with the allowed method list. */
export function sendMethodNotAllowed(res, allow) {
	res.writeHead(405, { allow, "content-type": "text/plain; charset=utf-8" });
	res.end(`${allow} only\n`);
}

/**
 * Read a bounded JSON request body.
 * @returns `{ok:true, value}` or `{ok:false, status, error}` (400 invalid JSON, 413 too large).
 */
export async function readBoundedJson(req, maxBytes = SETTINGS_LIMITS.maxBodyBytes) {
	const chunks = [];
	let size = 0;
	let tooLarge = false;
	for await (const chunk of req) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		size += buffer.length;
		if (size > maxBytes) {
			tooLarge = true;
			req.resume?.();
			break;
		}
		chunks.push(buffer);
	}
	if (tooLarge) return { ok: false, status: 413, error: `request body exceeds ${maxBytes} bytes` };
	const text = Buffer.concat(chunks).toString("utf8");
	try {
		return { ok: true, value: JSON.parse(text) };
	} catch {
		return { ok: false, status: 400, error: "invalid JSON body" };
	}
}

/** Read one query-string parameter from a node request URL. */
export function queryParam(req, name) {
	try {
		return new URL(String(req?.url ?? "/"), "http://localhost").searchParams.get(name);
	} catch {
		return null;
	}
}
