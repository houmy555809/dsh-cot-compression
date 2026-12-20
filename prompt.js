/**
 * Prompt text for reasoning compression. Kept separate from index.js so the
 * prompt can be tuned without touching orchestration or the durable projection
 * schema.
 *
 * PROMPT_VERSION and the prompt-template hash are recorded in every
 * `plugin:cot-compress/apply` event, so a log shows exactly which prompt
 * produced each compressed reasoning block.
 *
 * v4 (default) is v3 plus the "Decision fidelity" block: chosen or remembered
 * values must be recorded as settled decisions and never demoted to "e.g."
 * candidates. The prompt text is filled per reasoning block, so MAXCHARS
 * reflects that block's exact length. The guard/target behaviour is versioned
 * separately as GUARD_VERSION. v5 and v6 are alternative selectable prompts
 * (exact identifiers; token-lean rules), not defaults.
 */

export const PROMPT_VERSION = "cot-compress-v4";

/** Version of the tokenizer-based target/guard strategy (prompt text stays v4). */
export const GUARD_VERSION = "token-guard-v1";

/** Fraction of the original character count the prompt treats as its hard budget. */
export const DEFAULT_TARGET_RATIO = 0.12;

/** Retry target used when the primary note is still oversized for a long input. */
export const DEFAULT_OVERSIZE_RETRY_RATIO = 0.06;

/** Max retained token ratio for long inputs before the guard rejects a note. */
export const DEFAULT_MAX_RETAINED_TOKEN_RATIO = 0.25;

/**
 * v2 prompt, kept for reference / reproducibility. It is NOT used by default;
 * use the `systemPrompt` config to opt in.
 */
export const V2_SYSTEM_PROMPT = [
	"Rewrite the REASONING below as an ultra-compressed private scratch note.",
	"Keep every fact needed to continue the task: numbers, equations, names/ids, file paths, tool/API names, constraints, decisions, errors, uncertainties, and final result.",
	"Delete all wording that is not needed: articles, auxiliaries, particles, pleasantries, restatements, self-talk, meta-commentary, ordinary grammar.",
	"Use telegraphic fragments and symbols. Preserve language. Output ONLY the note, with no markdown, labels, or explanation.",
	"Be as short as possible; aim for <= 15% of input characters while keeping the facts.",
	"",
	"Example (style only):",
	'INPUT: "We need solve this. The user asks for the number of integers from 1 to 1000 divisible by 3 or 5 but not 7. Let A be multiples of 3, B multiples of 5, C multiples of 7. Counts: A=333, B=200, A∩B=66, so A∪B=467. C? Wait C is multiples of 7=142. A∩C=47, B∩C=28, A∩B∩C=9. So |(A∪B)∩C| = 47+28-9=66. Answer 467-66=401. Need final only."',
	'OUTPUT: "A=3|B=5|C=7,A∩B=15,A∩C=21,B∩C=35,A∩B∩C=105. |A|=333,|B|=200,|A∩B|=66=>|A∪B|=467. |C|=142,|A∩C|=47,|B∩C|=28,|A∩B∩C|=9=>|(A∪B)∩C|=66. ans=401."',
	"Now compress the actual REASONING below in the same ultra-terse style. Output only the note.",
].join("\n");

/**
 * v2's generic user wrapper, kept for reference.
 * @param reasoning - reasoning text.
 * @param options - optional targetRatio.
 * @returns the v2 user prompt.
 */
export function buildV2UserPrompt(reasoning, options = {}) {
	const ratio = typeof options.targetRatio === "number" && options.targetRatio > 0 ? options.targetRatio : 0.15;
	return [
		"Compress the assistant reasoning delimited below. Output only the compressed reasoning.",
		"Do not answer or continue the task; only compress the reasoning.",
		"Do not wrap the output in quotes, tags, markdown, or code fences.",
		`\nLength target: at most about ${Math.round(ratio * 100)}% of the original characters. Compression is extreme: prefer fewer tokens whenever no decision-relevant content is lost, but never drop a preserved fact to hit the target.`,
		"",
		"<reasoning_to_compress>",
		reasoning,
		"</reasoning_to_compress>",
	].join("\n");
}

/** v3 system prompt template. Placeholders: {PCT}, {MAXCHARS}. */
export const SYSTEM_PROMPT_TEMPLATE = `You are a lossless reasoning compressor. Rewrite the assistant reasoning trace supplied by the user into a much shorter telegraphic note. The note replaces the original in the model's later context, so the later model must still be able to follow the same reasoning and reach the same conclusions.

Output rules:
- Output ONLY the compressed trace. No preamble, no title, no meta-commentary, no markdown fences, no quotes.
- Never return an empty response. If the input is already short, return a minimally shortened version of it (or the original unchanged) rather than nothing.
- Hard length budget: at most {PCT}% of the input's character count, i.e. at most {MAXCHARS} characters. Shorter is fine if the facts survive. Do not pad. A response longer than this budget is a failure; cut until within budget.
- Telegraphic style: drop articles, auxiliaries, pronouns, filler, and other function words; use fragments, abbreviations, and symbols (→, =, +, ?, !, vs); broken grammar is expected and fine.
- Keep the original logical order.

Preserve explicitly and compactly:
- every number, name, entity, constraint, and given fact;
- every intermediate result, case split, and decision that affects the outcome;
- every final answer or conclusion (solved value, owner, count, chosen code);
- unresolved branches, assumptions, and caveats.

You may drop:
- filler, restatements, hedging, resolved self-corrections, repeated reasoning, abandoned exploration, and commentary about the task or the act of thinking;
- cumulative arithmetic chains that merely re-check an already computed value, while keeping the inputs and the intermediate values needed later.

Do not solve the task further, add facts, or change any value. Meaning matters more than grammar.

Decision fidelity (important):
- Preserve decisions as settled choices. If the trace picks, chooses, sets, remembers, or commits to a specific value (number, code, path, test name, plan), mark it explicitly as a decision, e.g. \`chosen 4102\` or \`=> 4445\`; NEVER demote it to an "e.g." example, an open candidate, or a question. If a value is still only being considered, mark it as tentative (\`?\`).
- Keep any instruction to remember/keep a value for later, and state the remembered value as settled.`;

/**
 * v5 prompt version. Its prompt text is the v4 template verbatim plus the
 * "Exact identifiers" block below. v4's template and hash are untouched.
 */
export const V5_PROMPT_VERSION = "cot-compress-v5";

/**
 * v5 addendum: identifiers, API routes, URLs, paths, names, and literal errors
 * must be copied character-for-character and never folded together. The
 * failing regression case was folding `/api/snapshot/save` and
 * `/api/snapshot/list` into `POST /api/snapshot` / `GET {snapshots}`.
 */
export const EXACT_IDENTIFIER_ADDENDUM = `

Exact identifiers (important):
- Copy identifiers character-for-character; never translate, abbreviate, normalize, reorder, pluralize, or paraphrase them.
- This includes API routes and URLs (e.g. \`/api/snapshot/save\`), file paths, function/class/test/command names, flag names, environment variables, config keys, and literal error messages or strings.
- Never fold or merge distinct identifiers: \`/api/snapshot/save\` and \`/api/snapshot/list\` are different routes, and both must survive when both appear.
- If an identifier is uncertain in the trace, mark it \`?\` rather than guessing.`;

/** v5 system template = v4 template verbatim + Exact identifiers block. */
export const V5_SYSTEM_PROMPT_TEMPLATE = SYSTEM_PROMPT_TEMPLATE + EXACT_IDENTIFIER_ADDENDUM;

/**
 * v6 addendum: token-lean rules + a short style example.
 * Text is embedded so the installed bundle has no runtime dependency on an
 * external prompt file.
 */
export const V6_TOKEN_LEAN_ADDENDUM = `
Token-lean (important):
- Identifier checklist: every distinct class/type/function/helper/field/param/route/path/enum/flag/constant/test/error string in the trace must appear at least once, exactly as written; dedupe repeated mentions only. Do not replace specific names with "existing shapes/helpers" or drop names you think are internal: keep e.g. new and referenced class names, \`old_helper\`, \`_attr\`, \`ENUM.VALUE\`, \`--flag\`, route/page/menu names, completion helpers. Group related names in one compact list if needed. Before answering, scan the trace's CamelCase/snake_case/route/flag tokens and add any that are missing.
- Do not restate the task/spec/README/DESIGN or code already in context; drop only prose that merely repeats them. This never licenses dropping an identifier: every distinct identifier still appears once. Derived facts, inspected behavior, decisions, and open questions belong in the note.
- State conclusions directly: \`A=B\`, \`X→Y\`, \`if C: D else E\`. Drop labels and self-talk (\`Symptom1:\`, \`Concern:\`, \`Test:\`, \`OK\`, \`Hmm\`, \`Wait\`, \`Let's\`, \`I think\`, \`maybe\`); keep genuine \`?\` and hidden-test caveats.
- Keep hypotheses, tentative mappings (\`x→y?\`), open questions, and plan items; uncertainty is content, not filler.
- Fold repeated conditions; write tests as compact cases (\`register a,b; a10; advance20→a30,b20,global20\`).
- Define a short alias once for a long identifier repeated 3+ times (\`wm=watermark\`, \`ms=max_snapshots\`) and reuse it; the definition keeps the exact name. Never alias routes, paths, field names, or literal errors.
- Prefer newlines/spaces between items; no bullets, markdown, backticks, bold, or blank lines; avoid \`; \` and \`, \` when a line break works.
- Prefer the shorter clear word form (base/singular; \`API\` not \`APIs\`); never shorten identifiers, paths, numbers, or literals.
- Group by topic; lead with the decision/result; one-line \`Plan:\` only if steps remain.

Style example (identifiers kept, prose folded):
Input: "Spec: widgets freeze on clone. clone() copies created_at. Routes: POST /api/widget/clone→{id}, GET /api/widget/list→{snapshots}. Evict oldest unnamed; none unnamed→break. OK, next edit clone.py and test."
Note: "clone() copies created_at (spec: freeze on clone→bug?); routes: POST /api/widget/clone→{id}, GET /api/widget/list→{snapshots}; evict oldest unnamed, none unnamed→break; Plan: edit clone.py,test."
`;

/** v6 prompt version: v5 (Exact identifiers) + Token-lean rules + style example. */
export const V6_PROMPT_VERSION = "cot-compress-v6";

/** v6 system template = v5 template verbatim + Token-lean addendum. */
export const V6_SYSTEM_PROMPT_TEMPLATE = V5_SYSTEM_PROMPT_TEMPLATE + V6_TOKEN_LEAN_ADDENDUM;

/** Selectable prompt variants, keyed by the exact `promptVersion` config value. */
export const PROMPT_VERSIONS = Object.freeze({
	[PROMPT_VERSION]: SYSTEM_PROMPT_TEMPLATE,
	[V5_PROMPT_VERSION]: V5_SYSTEM_PROMPT_TEMPLATE,
	[V6_PROMPT_VERSION]: V6_SYSTEM_PROMPT_TEMPLATE,
});

/** Whether a value is one of the selectable promptVersion identifiers. */
export function isPromptVersion(value) {
	return typeof value === "string" && Object.hasOwn(PROMPT_VERSIONS, value);
}

/** Normalize a configured promptVersion; unknown/absent values fall back to the default (v4). */
export function normalizePromptVersion(value) {
	return isPromptVersion(value) ? value : PROMPT_VERSION;
}

/** Resolve a promptVersion to its system template (unknown values fall back to v4). */
export function promptTemplateForVersion(version) {
	return PROMPT_VERSIONS[normalizePromptVersion(version)];
}

/** v3 user wrapper template. Placeholders: {PCT}, {CHARS}, {MAXCHARS}, {TRACE}. */
export const USER_PROMPT_TEMPLATE = `Compress the following reasoning trace to at most {PCT}% of its {CHARS} characters (≤ {MAXCHARS} characters). Output only the compressed trace.

<trace>
{TRACE}
</trace>`;

/**
 * Conservative fallback used once when the primary prompt returns empty,
 * truncated, or suspiciously short output. It is tuned for safety (keep every
 * fact, accept a less extreme ratio), not for the best ratio.
 */
export const FALLBACK_PROMPT_VERSION = "cot-compress-safe-v1";

export const FALLBACK_SYSTEM_PROMPT = [
	"You are a lossless chain-of-thought compressor.",
	"Compress the assistant reasoning to a short token count while preserving all decision-relevant semantics: every fact, number, variable, constraint, hypothesis, calculation, plan, tool call name/argument, dead end, correction, uncertainty, and conclusion.",
	"Delete filler, pleasantries, repetition, meta-commentary about writing reasoning, articles, auxiliaries, and other function words; telegraphic ungrammatical fragments are allowed and encouraged.",
	"Do not add facts, do not solve the problem anew, do not add commentary or markdown. Output only the compressed reasoning.",
	"Aim for at most about 35% of the original reasoning's tokens; shorter is better if semantics survive.",
].join("\n");

/** v5 fallback prompt identity: the safe prompt plus the Exact identifiers block. */
export const FALLBACK_PROMPT_VERSION_V5 = "cot-compress-safe-v1-exact-identifiers";

/** v5 safe fallback system prompt. */
export const FALLBACK_SYSTEM_PROMPT_V5 = FALLBACK_SYSTEM_PROMPT + EXACT_IDENTIFIER_ADDENDUM;

/**
 * Select the safe fallback prompt for the configured promptVersion.
 * v4 keeps the historical safe fallback verbatim (hash unchanged); v5 appends
 * the Exact identifiers block so the fallback path cannot fold identifiers
 * either. Unknown versions normalize to v4.
 * @param version - selected promptVersion.
 * @returns `{ version, system }`.
 */
export function fallbackPromptForVersion(version) {
	// v5 and v6 both use the exact-identifier safe fallback: at minimum v6's
	// fallback must carry the Exact identifiers block, not revert to v1.
	const normalized = normalizePromptVersion(version);
	return normalized === V5_PROMPT_VERSION || normalized === V6_PROMPT_VERSION
		? { version: FALLBACK_PROMPT_VERSION_V5, system: FALLBACK_SYSTEM_PROMPT_V5 }
		: { version: FALLBACK_PROMPT_VERSION, system: FALLBACK_SYSTEM_PROMPT };
}

/**
 * Appended to the primary prompt when the first attempt was still over budget.
 * It names the oversize failure and tells the model which whole clauses it may
 * drop while preserving facts, decisions, and final answers.
 */
export const OVERSIZE_RETRY_SYSTEM_ADDENDUM =
	"IMPORTANT: A previous attempt at this compression exceeded the hard length budget. " +
	"You MUST fit within the budget this time; going over budget is a hard failure. " +
	"Delete whole clauses if needed: keep facts, numbers, names, decisions, constraints, and final answers; " +
	"drop derivation steps, repeated checks, code excerpts, and exploratory branches. " +
	"Never copy long stretches of the original.";

/** Compute the per-trace character budget used by the v3 templates. */
export function promptBudget(reasoning, targetRatio) {
	const ratio = typeof targetRatio === "number" && targetRatio > 0 ? targetRatio : DEFAULT_TARGET_RATIO;
	const chars = reasoning.length;
	return {
		ratio,
		pct: Math.round(ratio * 100),
		chars,
		// A floor keeps the budget sensible for tiny inputs.
		maxChars: Math.max(40, Math.floor(chars * ratio)),
	};
}

function fillTemplate(template, values) {
	let out = template;
	for (const [key, value] of Object.entries(values)) out = out.split(`{${key}}`).join(String(value));
	return out;
}

/**
 * Build the system prompt for one reasoning block (fills {PCT}, {MAXCHARS}).
 * @param reasoning - reasoning text; its length determines MAXCHARS.
 * @param options - targetRatio, optional systemPrompt template override, and
 *   optional promptVersion (defaults to v4; v5 appends the Exact identifiers block).
 */
export function buildCompressionSystemPrompt(reasoning, options = {}) {
	const budget = promptBudget(reasoning, options.targetRatio);
	const template =
		typeof options.systemPrompt === "string" && options.systemPrompt.trim().length > 0
			? options.systemPrompt
			: promptTemplateForVersion(options.promptVersion);
	return fillTemplate(template, { PCT: budget.pct, MAXCHARS: budget.maxChars });
}

/**
 * Build the user wrapper for one reasoning block (fills {PCT}, {CHARS}, {MAXCHARS}, {TRACE}).
 * @param reasoning - reasoning text, wrapped verbatim in <trace>.
 * @param options - targetRatio.
 */
export function buildCompressionUserPrompt(reasoning, options = {}) {
	const budget = promptBudget(reasoning, options.targetRatio);
	return fillTemplate(USER_PROMPT_TEMPLATE, {
		PCT: budget.pct,
		CHARS: budget.chars,
		MAXCHARS: budget.maxChars,
		TRACE: reasoning,
	});
}

/**
 * Build the one-shot retry prompt used when the primary note is still
 * oversized (or otherwise unusable) for a long input. It keeps the primary
 * system prompt and appends the oversize addendum, and replaces the user
 * wrapper with explicit feedback naming the previous output/budget.
 *
 * @param reasoning - the original reasoning text (re-wrapped verbatim).
 * @param options - targetRatio for the retry, previousChars, previousBudget,
 *   optional systemPrompt override, and optional promptVersion (v4 default;
 *   v5 keeps the Exact identifiers block plus the oversize addendum).
 * @returns `{ system, user, budget }`.
 */
export function buildOversizeRetryPrompt(reasoning, options = {}) {
	const budget = promptBudget(reasoning, options.targetRatio);
	const base = buildCompressionSystemPrompt(reasoning, options);
	const user = [
		`Your previous compression of this trace was ${options.previousChars ?? "over budget"} characters, over the ${options.previousBudget ?? "previous"}-character budget.`,
		`Compress it again, much more aggressively, to at most ${budget.pct}% of its ${budget.chars} characters (≤ ${budget.maxChars} characters).`,
		"",
		"<trace>",
		reasoning,
		"</trace>",
	].join("\n");
	return { system: `${base}\n\n${OVERSIZE_RETRY_SYSTEM_ADDENDUM}`, user, budget };
}

/**
 * Build both prompts for one reasoning block.
 * @param reasoning - reasoning text.
 * @param options - targetRatio, optional systemPrompt template override, and
 *   optional promptVersion (defaults to v4; v5 uses the Exact identifiers template).
 * @returns `{ system, user, budget }`.
 */
export function buildCompressionPrompt(reasoning, options = {}) {
	return {
		system: buildCompressionSystemPrompt(reasoning, options),
		user: buildCompressionUserPrompt(reasoning, options),
		budget: promptBudget(reasoning, options.targetRatio),
	};
}
