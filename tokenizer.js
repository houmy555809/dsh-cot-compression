/**
 * Official DeepSeek V4.1 BPE tokenizer wrapper.
 *
 * The tokenizer assets are vendored so the plugin can count tokens offline:
 *   - vendor/hf-tokenizers.mjs: @huggingface/tokenizers 0.2.0 (MIT, pure JS)
 *   - assets/deepseek-v41-tokenizer.json: DeepSeek V4.1 tokenizer
 *     (from deepseek-ai/deepseek-recipe static/tokenizers/v41, MIT).
 *
 * A single Tokenizer instance is created lazily and reused. Counting is used
 * for prompt budgets, apply-event evidence, and oversized-output validation.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Tokenizer } from "./vendor/hf-tokenizers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TOKENIZER_PATH = join(here, "assets", "deepseek-v41-tokenizer.json");
export const TOKENIZER_ID = "deepseek-v41";

let cachedPath;
let cachedTokenizer;

/** Load and cache the tokenizer at `path` (defaults to bundled V4.1). */
export function loadTokenizer(path = DEFAULT_TOKENIZER_PATH) {
	if (cachedTokenizer !== undefined && cachedPath === path) return cachedTokenizer;
	const json = JSON.parse(readFileSync(path, "utf8"));
	const tokenizer = new Tokenizer(json, {});
	cachedPath = path;
	cachedTokenizer = tokenizer;
	return tokenizer;
}

/** Count tokens for a string with the bundled (or configured) tokenizer. */
export function countTokens(text, path = DEFAULT_TOKENIZER_PATH) {
	if (typeof text !== "string") return 0;
	if (text.length === 0) return 0;
	return loadTokenizer(path).encode(text).ids.length;
}
