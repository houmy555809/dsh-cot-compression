window.__ModuleLoader__.load({
	id: "dsh-cot-compress",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let React = require("react");
		const h = React.createElement;

		// ── CoT compress (web client) ─────────────────────────────────────────
		// 1) Replaces `conversation.chat.reasoning.body`: when an expanded
		//    reasoning block has a recorded compression, show two columns
		//    (压缩前 / 压缩后); every other block delegates to the official
		//    `conversation.chat.reasoning.content` Factory unchanged.
		// 2) Adds a composer-dock pill ("CoT 压缩") that opens a settings modal:
		//    prompt template, targetRatio, minReasoningChars, maxMessages, plus
		//    a "compress all prior reasoning" action with live progress.
		// Host routes under /dsh-cot-compress are same-origin JSON endpoints.
		const CSS = `
.cc-pill{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:999px;padding:2px 10px;font-family:inherit;font-size:12px;line-height:20px;cursor:pointer;user-select:none;transition:border-color .15s,color .15s,background .15s}
.cc-pill:hover{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.cc-pill:focus-visible{outline:2px solid var(--dsw-alias-border-l4);outline-offset:2px}
.cc-pill-label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.cc-pill:hover .cc-pill-label{color:var(--dsw-alias-label-primary)}
.cc-pill-count{font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.cc-pill-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary);animation:cc-pulse 1s ease-in-out infinite}
@keyframes cc-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.cc-cmp{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:start;min-width:0;margin:2px 0 4px}
.cc-col{box-sizing:border-box;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.cc-col-head{display:flex;align-items:center;gap:8px;box-sizing:border-box;min-height:32px;padding:6px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent)}
.cc-col-label{font-size:11px;font-weight:600;line-height:18px;letter-spacing:.02em;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.cc-col-meta{margin-left:auto;font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap}
.cc-col-ratio{font-size:10px;font-weight:600;line-height:16px;padding:0 6px;border-radius:999px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-label-secondary) 12%,transparent)}
.cc-col-ratio-good{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}
.cc-col-ratio-warn{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent)}
.cc-col-body{min-width:0;padding:10px 12px;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(21px + var(--dsh-content-font-delta-secondary,0px))}
.cc-col-body>*{min-width:0;max-width:100%}
.cc-fallback-text{white-space:pre-wrap;overflow-wrap:anywhere}
.cc-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:24px;background:color-mix(in srgb,#000 55%,transparent);pointer-events:auto}
.cc-modal{box-sizing:border-box;display:flex;flex-direction:column;width:min(760px,calc(100vw - 48px));max-height:calc(100vh - 48px);overflow:hidden;pointer-events:auto;outline:none;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg,16px);--dsw-elevation-stroke-color:var(--dsw-alias-border-l2);box-shadow:var(--dsw-elevation-prominent,0 24px 64px rgba(0,0,0,.45))}
.cc-modal-head{flex:none;display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 20px 12px}
.cc-modal-title{font-size:17px;font-weight:700;line-height:24px;letter-spacing:.1px;color:var(--dsw-alias-label-primary)}
.cc-modal-sub{margin-top:3px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.cc-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-tertiary);font-family:inherit;font-size:20px;line-height:1;cursor:pointer;transition:background .15s,color .15s}
.cc-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.cc-modal-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 20px 4px}
.cc-section{padding:14px 0 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.cc-section:first-child{border-top:none;padding-top:4px}
.cc-section.cc-batch{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,12px);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 55%,transparent);padding:12px 14px 14px;margin:2px 0 14px}
.cc-sec-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.cc-sec-title{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}
.cc-sec-desc{margin:0 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.cc-badge{display:inline-flex;align-items:center;box-sizing:border-box;height:18px;padding:0 7px;border-radius:999px;font-size:10px;font-weight:600;line-height:18px;white-space:nowrap;color:var(--dsw-alias-label-secondary);background:color-mix(in srgb,var(--dsw-alias-label-secondary) 10%,transparent)}
.cc-badge-accent{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent)}
.cc-badge-error{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent)}
.cc-prompt{display:block;box-sizing:border-box;width:100%;min-height:190px;max-height:45vh;resize:vertical;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,8px);outline:none;background:var(--dsw-specific-input-major,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;line-height:1.6;transition:border-color .15s}
.cc-prompt::placeholder{color:var(--dsw-alias-label-caption)}
.cc-prompt:focus,.cc-input:focus{border-color:var(--dsw-alias-border-l4);box-shadow:0 0 0 2px var(--dsw-alias-interactive-bg-hover-accent)}
.cc-prompt:disabled,.cc-input:disabled{opacity:.55;cursor:not-allowed}
.cc-link{border:none;background:none;padding:2px 0;font-family:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);cursor:pointer;white-space:nowrap}
.cc-link:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.cc-link:disabled{opacity:.45;cursor:default}
.cc-params{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.cc-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.cc-field-label{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.cc-input-wrap{position:relative;display:flex;align-items:center}
.cc-input{box-sizing:border-box;width:100%;height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,8px);outline:none;background:var(--dsw-specific-input-major,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;font-variant-numeric:tabular-nums;line-height:20px;transition:border-color .15s}
.cc-input-wrap .cc-input{padding-right:40px}
.cc-unit{position:absolute;right:10px;font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;pointer-events:none}
.cc-field-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.cc-field-error{color:var(--dsw-alias-state-error-primary)}
.cc-input-error{border-color:var(--dsw-alias-state-error-primary)}
.cc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;height:32px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;font-weight:500;line-height:18px;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,color .15s,opacity .15s}
.cc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.cc-btn:disabled{opacity:.45;cursor:not-allowed}
.cc-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}
.cc-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}
.cc-btn-ghost{border-color:transparent;color:var(--dsw-alias-label-secondary)}
.cc-btn-ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.cc-btn:focus-visible,.cc-close:focus-visible,.cc-link:focus-visible{outline:2px solid var(--dsw-alias-border-l4);outline-offset:2px}
.cc-batch-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px}
.cc-batch-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.cc-progress{margin-top:10px}
.cc-progress-track{height:6px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-layer-3,var(--dsw-alias-bg-layer-2))}
.cc-progress-fill{height:100%;border-radius:999px;background:var(--dsw-alias-state-success-primary);transition:width .3s ease}
.cc-progress-fill-warn{background:var(--dsw-alias-state-warn-primary)}
.cc-progress-failed{color:var(--dsw-alias-state-error-primary)}
.cc-progress-skipped{color:var(--dsw-alias-label-tertiary)}
.cc-skipped{margin-top:8px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm,8px);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 55%,transparent)}
.cc-skipped-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
.cc-skipped-title{font-size:11px;font-weight:600;line-height:16px;color:var(--dsw-alias-label-secondary)}
.cc-progress-meta{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cc-progress-meta strong{color:var(--dsw-alias-label-secondary);font-weight:600}
.cc-progress-msg{margin-top:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cc-progress-err{color:var(--dsw-alias-state-error-primary)}
.cc-progress-ok{color:var(--dsw-alias-state-success-primary)}
.cc-failures{margin-top:10px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 22%,var(--dsw-alias-border-l1));border-radius:var(--dsw-radius-sm,8px);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,transparent)}
.cc-failures-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.cc-failures-title{font-size:11px;font-weight:600;line-height:16px;color:var(--dsw-alias-label-secondary)}
.cc-failure-list{display:flex;flex-direction:column;gap:4px}
.cc-failure{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.cc-failure-seq{flex:none;font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:10px;line-height:16px;padding:0 5px;border-radius:4px;color:var(--dsw-alias-label-tertiary);background:color-mix(in srgb,var(--dsw-alias-label-secondary) 10%,transparent);font-variant-numeric:tabular-nums}
.cc-failure-reason{min-width:0;overflow-wrap:anywhere}
.cc-spinner{flex:none;width:12px;height:12px;border:1.5px solid color-mix(in srgb,currentColor 30%,transparent);border-top-color:currentColor;border-radius:50%;animation:cc-spin .8s linear infinite}
@keyframes cc-spin{to{transform:rotate(360deg)}}
.cc-loading{display:flex;align-items:center;justify-content:center;gap:8px;min-height:180px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.cc-load-error{display:flex;flex-direction:column;align-items:center;gap:10px;padding:32px 16px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.cc-load-error .cc-progress-msg{margin-top:0;max-width:420px;overflow-wrap:anywhere}
.cc-modal-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.cc-foot-left{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
.cc-foot-right{display:flex;align-items:center;gap:8px;margin-left:auto}
.cc-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.cc-note-ok{color:var(--dsw-alias-state-success-primary)}
.cc-note-error{color:var(--dsw-alias-state-error-primary)}
@media (max-width:560px){
.cc-backdrop{padding:12px}
.cc-modal{width:calc(100vw - 24px);max-height:calc(100vh - 24px)}
.cc-modal-head{padding:14px 14px 10px}
.cc-modal-body{padding:0 14px 4px}
.cc-modal-foot{padding:10px 14px 14px}
}
`;

		const ENDPOINT = "/dsh-cot-compress";
		const CONTENT_FACTORY = "conversation.chat.reasoning.content";
		const COMPRESSION_TTL = 8000;
		const STORE_SESSION_ID = "dsh-cot-compress";

		function formatInt(n) {
			return String(Math.round(Number.isFinite(n) ? n : 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
		}

		function describeError(error, fallback) {
			if (error && typeof error.message === "string" && error.message !== "") return error.message;
			if (typeof error === "string" && error !== "") return error;
			return fallback || "请求失败";
		}

		function errorFromBody(body, fallback) {
			if (!body || typeof body !== "object") return fallback;
			const e = body.error;
			if (typeof e === "string" && e !== "") return e;
			if (e && typeof e === "object" && typeof e.message === "string" && e.message !== "") return e.message;
			if (typeof body.message === "string" && body.message !== "") return body.message;
			return fallback;
		}

		function numberOr(value, fallback) {
			if (typeof value === "number" && Number.isFinite(value)) return value;
			if (typeof value === "string" && value.trim() !== "") {
				const n = Number(value);
				if (Number.isFinite(n)) return n;
			}
			return fallback;
		}

		function toText(value, fallback) {
			return String(numberOr(value, fallback));
		}

		// promptVersion may be "cot-compress-v4" or "v4"; the badge shows just "v4".
		function versionLabelOf(value) {
			const raw = typeof value === "string" ? value.trim() : "";
			if (raw === "") return "";
			const trailing = /(?:^|[-_/])v(\d+(?:\.\d+)*)$/i.exec(raw);
			if (trailing) return "v" + trailing[1];
			const digits = /^(\d+(?:\.\d+)*)$/.exec(raw);
			if (digits) return "v" + digits[1];
			return raw;
		}

		function shortenText(text, max) {
			const value = typeof text === "string" ? text : String(text == null ? "" : text);
			if (value.length <= max) return value;
			return value.slice(0, Math.max(0, max - 1)) + "…";
		}

		/** Human-readable failure reason for the batch failure list. */
		function failureReason(failure) {
			const entry = failure && typeof failure === "object" ? failure : {};
			const code = typeof entry.code === "string" && entry.code !== "" ? entry.code : "error";
			const detail = typeof entry.error === "string" && entry.error !== "" ? shortenText(entry.error, 200) : "";
			if (code === "too-short") return "原文过短，无法再压短";
			if (code === "oversize") return "超长，重试后仍超出目标";
			if (code === "timeout") return "压缩请求超时";
			if (code === "shadowed") return "已被压缩/移出上下文";
			if (code === "error") return detail ? "压缩请求失败：" + detail : "压缩请求失败";
			return (detail ? "压缩失败：" + detail : "压缩失败") + "（" + code + "）";
		}

		function normalizeFailures(raw) {
			let items = [];
			if (Array.isArray(raw)) {
				items = raw;
			} else if (raw && typeof raw === "object") {
				items = Object.keys(raw).map((key) => {
					const value = raw[key];
					if (!value || typeof value !== "object") return null;
					const copy = Object.assign({}, value);
					if (copy.seq === undefined) copy.seq = numberOr(key, null);
					return copy;
				});
			}
			const out = [];
			for (const item of items) {
				if (!item || typeof item !== "object") continue;
				const seq = numberOr(item.seq, null);
				if (seq === null) continue;
				out.push({
					seq: seq,
					code: typeof item.code === "string" && item.code !== "" ? item.code : "error",
					error: typeof item.error === "string" ? item.error : "",
					at: numberOr(item.at, null),
				});
			}
			out.sort((left, right) => left.seq - right.seq);
			return out;
		}

		function normalizeStatus(body) {
			const src = body && typeof body === "object" ? body : {};
			const total = Math.max(0, Math.round(numberOr(src.total, 0)));
			const compressed = Math.max(0, Math.min(total, Math.round(numberOr(src.compressed, 0))));
			const fallbackRemaining = Math.max(0, total - compressed);
			const remaining = Math.max(0, Math.round(numberOr(src.remaining, fallbackRemaining)));
			const failures = normalizeFailures(src.failures);
			const failed = Math.max(failures.length, Math.round(numberOr(src.failed, failures.length)));
			const skips = normalizeFailures(src.skips);
			const skipped = Math.max(skips.length, Math.round(numberOr(src.skipped, skips.length)));
			return {
				total: total,
				compressed: compressed,
				remaining: remaining,
				running: src.running === true,
				failed: Math.max(0, failed),
				failures: failures,
				skipped: Math.max(0, skipped),
				skips: skips,
				throughSeq: numberOr(src.throughSeq, null),
			};
		}

		function normalizeSettings(body) {
			const src = body && typeof body === "object" ? body : {};
			const s = src.settings && typeof src.settings === "object" ? src.settings : {};
			const d = src.defaults && typeof src.defaults === "object" ? src.defaults : {};
			const hasDefaultsPrompt = typeof d.effectivePrompt === "string";
			const rawCustomPrompt = s.customPrompt;
			const customPrompt = typeof rawCustomPrompt === "string" ? rawCustomPrompt : null;
			// Host contract is string|null; tolerate an older boolean flag too.
			const isCustomPrompt = customPrompt !== null || rawCustomPrompt === true;
			const effectivePrompt =
				typeof s.effectivePrompt === "string"
					? s.effectivePrompt
					: typeof s.systemPrompt === "string"
						? s.systemPrompt
						: hasDefaultsPrompt
							? d.effectivePrompt
							: "";
			return {
				settings: {
					promptVersion: s.promptVersion === undefined || s.promptVersion === null ? "" : String(s.promptVersion),
					customPrompt: customPrompt,
					isCustomPrompt: isCustomPrompt,
					systemPrompt: typeof s.systemPrompt === "string" ? s.systemPrompt : null,
					effectivePrompt: effectivePrompt,
					targetRatio: numberOr(s.targetRatio, numberOr(d.targetRatio, 0.12)),
					minReasoningChars: numberOr(s.minReasoningChars, numberOr(d.minReasoningChars, 4000)),
					maxMessages: numberOr(s.maxMessages, numberOr(d.maxMessages, 4)),
				},
				defaults: {
					effectivePrompt: hasDefaultsPrompt ? d.effectivePrompt : null,
					targetRatio: numberOr(d.targetRatio, numberOr(s.targetRatio, 0.12)),
					minReasoningChars: numberOr(d.minReasoningChars, numberOr(s.minReasoningChars, 4000)),
					maxMessages: numberOr(d.maxMessages, numberOr(s.maxMessages, 4)),
				},
			};
		}

		function formFromSettings(norm) {
			const s = norm.settings;
			return {
				prompt: s.effectivePrompt || "",
				targetRatio: toText(s.targetRatio, 0.12),
				minReasoningChars: toText(s.minReasoningChars, 4000),
				maxMessages: toText(s.maxMessages, 4),
			};
		}

		function validateForm(form) {
			const errors = {};
			const ratioRaw = String(form.targetRatio == null ? "" : form.targetRatio).trim();
			const ratio = Number(ratioRaw);
			if (ratioRaw === "" || !Number.isFinite(ratio)) errors.targetRatio = "请输入大于 0 且不超过 1 的数字";
			else if (ratio <= 0 || ratio > 1) errors.targetRatio = "目标压缩比需大于 0 且不超过 1";
			const minRaw = String(form.minReasoningChars == null ? "" : form.minReasoningChars).trim();
			const min = Number(minRaw);
			if (minRaw === "" || !Number.isFinite(min) || !Number.isInteger(min) || min < 0 || min > 1000000) {
				errors.minReasoningChars = "请输入 0 到 1,000,000 之间的整数";
			}
			const maxRaw = String(form.maxMessages == null ? "" : form.maxMessages).trim();
			const max = Number(maxRaw);
			if (maxRaw === "" || !Number.isFinite(max) || !Number.isInteger(max) || max < 0 || max > 1000) {
				errors.maxMessages = "请输入 0 到 1,000 之间的整数";
			}
			return {
				errors: errors,
				values: { targetRatio: ratio, minReasoningChars: min, maxMessages: max },
			};
		}

		function cachedSettingsForm(body) {
			return formFromSettings(normalizeSettings(body));
		}

		function applySettingsBody(body, setForm, setBaseline) {
			const norm = normalizeSettings(body);
			setBaseline(norm);
			setForm(cachedSettingsForm(body));
			return norm;
		}

		// ---- original/compressed reasoning pairs (host /pairs endpoint) ----
		function buildCompressionMap(pairs) {
			const toOriginal = new Map();
			const fromOriginal = new Map();
			const ambiguousToOriginal = new Set();
			const ambiguousFromOriginal = new Set();
			// original text -> { seq, compressed } (one pair per compressed target block)
			const owners = new Map();

			for (const pair of pairs || []) {
				if (!pair || typeof pair !== "object") continue;
				const original = pair.original;
				const compressed = pair.compressed;
				if (typeof original !== "string" || original.length === 0) continue;
				if (typeof compressed !== "string" || compressed.length === 0) continue;

				const previousOriginal = toOriginal.get(compressed);
				if (previousOriginal !== undefined && previousOriginal !== original) {
					ambiguousToOriginal.add(compressed);
				} else {
					toOriginal.set(compressed, original);
				}

				const owner = owners.get(original);
				if (!owner) {
					owners.set(original, { seq: pair.seq, compressed: compressed });
					fromOriginal.set(original, compressed);
				} else if (owner.seq === pair.seq) {
					owner.compressed = compressed;
					fromOriginal.set(original, compressed);
				} else if (owner.compressed !== compressed) {
					ambiguousFromOriginal.add(original);
				}
			}
			for (const text of ambiguousToOriginal) toOriginal.delete(text);
			for (const text of ambiguousFromOriginal) fromOriginal.delete(text);
			return { toOriginal: toOriginal, fromOriginal: fromOriginal };
		}

		function resolveCompression(map, text) {
			if (!map || typeof text !== "string" || text.length === 0) return null;
			const original = map.toOriginal.get(text);
			if (original !== undefined) return { original: original, compressed: text };
			const compressed = map.fromOriginal.get(text);
			if (compressed !== undefined) return { original: text, compressed: compressed };
			return null;
		}

		function renderOfficial(renderFactorySlot, text, running) {
			if (typeof renderFactorySlot === "function") {
				return renderFactorySlot(CONTENT_FACTORY, { text: text, running: running });
			}
			return h("div", { className: "cc-fallback-text" }, text);
		}

		const inject = ["slots"];

		function apply(ctx) {
			ctx.effect(() => {
				const tag = document.createElement("style");
				tag.dataset.plugin = STORE_SESSION_ID;
				tag.dataset.pluginCss = STORE_SESSION_ID;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return () => { tag.remove(); };
			}, STORE_SESSION_ID + ": styles");

			// ---- same-origin host routes ----
			async function requestJson(path, init) {
				const options = Object.assign({ cache: "no-store", credentials: "same-origin" }, init || {});
				const res = await fetch(ENDPOINT + path, options);
				let body = null;
				try { body = await res.json(); } catch (e) { body = null; }
				if (!res.ok) throw new Error(errorFromBody(body, "请求失败（HTTP " + res.status + "）"));
				if (body && body.ok === false) throw new Error(errorFromBody(body, "请求失败"));
				return body || {};
			}

			function getSettings() {
				return requestJson("/settings");
			}

			function postSettings(payload) {
				return requestJson("/settings", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(payload),
				});
			}

			function getStatus(sessionId, throughSeq) {
				let path = "/status?sessionId=" + encodeURIComponent(sessionId);
				const bound = typeof throughSeq === "number" && Number.isFinite(throughSeq) ? throughSeq : null;
				if (bound !== null) path += "&throughSeq=" + encodeURIComponent(String(bound));
				return requestJson(path);
			}

			function compressAll(sessionId) {
				return requestJson("/compress-all", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ sessionId: sessionId }),
				});
			}

			// ---- shared UI store: dock opens, overlay renders ----
			const listeners = new Set();
			let store = { open: false, sessionId: null };
			function setStore(patch) {
				let changed = false;
				for (const key in patch) {
					if (patch[key] !== store[key]) { changed = true; break; }
				}
				if (!changed) return;
				store = Object.assign({}, store, patch);
				for (const fn of Array.from(listeners)) {
					try { fn(); } catch (e) { /* listener errors are isolated */ }
				}
			}
			function subscribeStore(fn) {
				listeners.add(fn);
				return () => listeners.delete(fn);
			}
			function getStore() {
				return store;
			}
			function useStore() {
				return React.useSyncExternalStore(subscribeStore, getStore, getStore);
			}
			function getStoreSessionId() {
				return store.sessionId;
			}
			function useStoreSessionId() {
				return React.useSyncExternalStore(subscribeStore, getStoreSessionId, getStoreSessionId);
			}

			// ---- host /pairs -> compression map cache ----
			const compressionCache = new Map();
			const compressionListeners = new Set();
			let compressionEpoch = 0;

			async function fetchCompressionMap(sessionId) {
				const body = await requestJson("/pairs?sessionId=" + encodeURIComponent(sessionId));
				return buildCompressionMap(Array.isArray(body.pairs) ? body.pairs : []);
			}

			function loadCompressionMap(sessionId, force) {
				const now = Date.now();
				const entry = compressionCache.get(sessionId);
				if (!force && entry && entry.promise) return entry.promise;
				if (!force && entry && entry.map && now - entry.at < COMPRESSION_TTL) return Promise.resolve(entry.map);
				if (force && entry && entry.promise && now - entry.promiseAt < 1200) return entry.promise;
				const epoch = compressionEpoch;
				let promise;
				promise = fetchCompressionMap(sessionId).then(
					(map) => {
						if (epoch === compressionEpoch) {
							const cur = compressionCache.get(sessionId);
							if (!cur || cur.promise === promise) {
								compressionCache.set(sessionId, { at: Date.now(), map: map, promise: null, promiseAt: 0 });
							}
						}
						return map;
					},
					(error) => {
						if (epoch === compressionEpoch) {
							const cur = compressionCache.get(sessionId);
							if (cur && cur.promise === promise) {
								if (cur.map) compressionCache.set(sessionId, { at: cur.at, map: cur.map, promise: null, promiseAt: 0 });
								else compressionCache.delete(sessionId);
							}
						}
						throw error;
					}
				);
				compressionCache.set(sessionId, {
					at: entry && entry.map ? entry.at : 0,
					map: entry && entry.map ? entry.map : null,
					promise: promise,
					promiseAt: now,
				});
				return promise;
			}

			function invalidateCompressionMaps() {
				compressionEpoch += 1;
				compressionCache.clear();
				for (const fn of Array.from(compressionListeners)) {
					try { fn(); } catch (e) { /* ignore */ }
				}
			}

			function subscribeCompressionMaps(fn) {
				compressionListeners.add(fn);
				return () => compressionListeners.delete(fn);
			}

			function useCompressionMapping(sessionId, text, enabled) {
				const [state, setState] = React.useState(() => ({
					sessionId: sessionId,
					text: text,
					mapping: enabled && sessionId && typeof text === "string" ? cachedMapping(sessionId, text) : null,
				}));
				const [revision, setRevision] = React.useState(0);

				React.useEffect(() => subscribeCompressionMaps(() => setRevision((v) => v + 1)), []);

				React.useEffect(() => {
					if (!enabled || !sessionId || typeof text !== "string" || text.length === 0) {
						setState({ sessionId: sessionId, text: text, mapping: null });
						return undefined;
					}
					let alive = true;
					const now = Date.now();
					const entry = compressionCache.get(sessionId);
					const hit = entry && entry.map ? resolveCompression(entry.map, text) : null;
					if (hit) {
						setState({ sessionId: sessionId, text: text, mapping: hit });
						if (now - entry.at > COMPRESSION_TTL) {
							// Show the cached pairing immediately, then refresh in the background.
							loadCompressionMap(sessionId, true).then(
								(map) => { if (alive) setState({ sessionId: sessionId, text: text, mapping: resolveCompression(map, text) }); },
								() => {}
							);
						}
						return () => { alive = false; };
					}
					if (entry && entry.map && now - entry.at <= 1500) {
						// Fresh cache and this block is not a compression target.
						setState({ sessionId: sessionId, text: text, mapping: null });
						return () => { alive = false; };
					}
					loadCompressionMap(sessionId, !!(entry && entry.map)).then(
						(map) => {
							if (!alive) return;
							setState({ sessionId: sessionId, text: text, mapping: resolveCompression(map, text) });
						},
						() => {
							if (alive) setState({ sessionId: sessionId, text: text, mapping: null });
						}
					);
					return () => { alive = false; };
				}, [sessionId, text, enabled, revision]);

				return state.sessionId === sessionId && state.text === text ? state.mapping : null;
			}

			function cachedMapping(sessionId, text) {
				const entry = compressionCache.get(sessionId);
				if (!entry || !entry.map) return null;
				return resolveCompression(entry.map, text);
			}

			// ---- status polling (pill + modal) ----
			// `throughSeq` (optional) freezes the denominator at the batch snapshot.
			// The dock omits it so the pill keeps showing current session totals.
			function useSessionStatus(sessionId, enabled, throughSeq) {
				const requestedThroughSeq =
					typeof throughSeq === "number" && Number.isFinite(throughSeq) ? throughSeq : null;
				const [status, setStatus] = React.useState(null);
				const [error, setError] = React.useState(null);
				const [nonce, setNonce] = React.useState(0);
				React.useEffect(() => {
					if (!enabled || !sessionId) return undefined;
					let alive = true;
					let timer = null;
					function schedule(delay) {
						timer = window.setTimeout(tick, delay);
					}
					function tick() {
						getStatus(sessionId, requestedThroughSeq).then(
							(body) => {
								if (!alive) return;
								const next = normalizeStatus(body);
								next.sessionId = sessionId;
								next.requestedThroughSeq = requestedThroughSeq;
								if (next.throughSeq === null) next.throughSeq = requestedThroughSeq;
								setStatus(next);
								setError(null);
								schedule(next.running ? 1000 : 4000);
							},
							(error) => {
								if (!alive) return;
								setError(describeError(error, "无法获取压缩进度"));
								schedule(6000);
							}
						);
					}
					tick();
					return () => {
						alive = false;
						if (timer !== null) window.clearTimeout(timer);
					};
				}, [sessionId, enabled, nonce, requestedThroughSeq]);
				return {
					status:
						status &&
						status.sessionId === sessionId &&
						status.requestedThroughSeq === requestedThroughSeq
							? status
							: null,
					error: error,
					refresh: () => setNonce((n) => n + 1),
				};
			}

			// ---- two-column expanded reasoning body ----
			function TwoColumnReasoning(props) {
				const original = props.original || "";
				const compressed = props.compressed || "";
				const ratio = original.length > 0 ? Math.round((compressed.length / original.length) * 100) : null;
				return h(
					"div",
					{ className: "cc-cmp", role: "group", "aria-label": "压缩前后推理对比" },
					h(
						"div",
						{ className: "cc-col" },
						h(
							"div",
							{ className: "cc-col-head" },
							h("span", { className: "cc-col-label" }, "压缩前"),
							h("span", { className: "cc-col-meta" }, formatInt(original.length) + " 字符")
						),
						h("div", { className: "cc-col-body" }, renderOfficial(props.renderFactorySlot, original, false))
					),
					h(
						"div",
						{ className: "cc-col" },
						h(
							"div",
							{ className: "cc-col-head" },
							h("span", { className: "cc-col-label" }, "压缩后"),
							ratio === null
								? null
								: h(
										"span",
										{
											className:
												"cc-col-ratio" +
												(ratio < 100 ? " cc-col-ratio-good" : ratio > 100 ? " cc-col-ratio-warn" : ""),
											title: "压缩后字符数约为压缩前的 " + ratio + "%",
										},
										ratio + "%"
									),
							h("span", { className: "cc-col-meta" }, formatInt(compressed.length) + " 字符")
						),
						h("div", { className: "cc-col-body" }, renderOfficial(props.renderFactorySlot, compressed, false))
					)
				);
			}

			function ReasoningBody(props) {
				const text = typeof props.text === "string" ? props.text : "";
				const running = props.running === true;
				// The Session-scoped Slot injects sessionId; fall back to the dock's
				// current Session when an older host does not forward it.
				const storeSessionId = useStoreSessionId();
				const sessionId = props.sessionId || storeSessionId;
				const mapping = useCompressionMapping(sessionId, text, !running);
				if (!mapping || running) {
					return renderOfficial(props.renderFactorySlot, text, running);
				}
				return h(TwoColumnReasoning, {
					original: mapping.original,
					compressed: mapping.compressed,
					renderFactorySlot: props.renderFactorySlot,
				});
			}

			// ---- composer dock pill ----
			function CompressDock(props) {
				const sessionId = props.sessionId;
				const statusState = useSessionStatus(sessionId, !!sessionId);
				const status = statusState.status;
				const running = !!(status && status.running);

				React.useEffect(() => {
					const previous = getStore().sessionId;
					const patch = { sessionId: sessionId || null };
					if (previous && previous !== sessionId) patch.open = false;
					setStore(patch);
					return () => {
						if (getStore().sessionId === sessionId) setStore({ open: false });
					};
				}, [sessionId]);

				// A finished/fresh compression changes what expanded rows should show.
				const compressedNow = status ? status.compressed : null;
				const lastCompressedRef = React.useRef({ sessionId: null, compressed: null });
				React.useEffect(() => {
					const prev = lastCompressedRef.current;
					if (
						prev.sessionId === sessionId &&
						prev.compressed !== null &&
						compressedNow !== null &&
						compressedNow > prev.compressed
					) {
						invalidateCompressionMaps();
					}
					lastCompressedRef.current = { sessionId: sessionId, compressed: compressedNow };
				}, [sessionId, compressedNow]);

				return h(
					"button",
					{
						type: "button",
						className: "cc-pill",
						onClick: () => setStore({ open: true }),
						title: "CoT 压缩设置与历史推理压缩",
						"aria-haspopup": "dialog",
					},
					h("span", { className: "cc-pill-label" }, "CoT 压缩"),
					status && status.total > 0
						? h("span", { className: "cc-pill-count" }, status.compressed + "/" + status.total)
						: null,
					running ? h("span", { className: "cc-pill-dot", "aria-hidden": "true" }) : null
				);
			}

			// ---- small form pieces ----
			function NumberField(props) {
				const errorId = "cc-" + props.id + "-hint";
				return h(
					"label",
					{ className: "cc-field", htmlFor: "cc-" + props.id },
					h("span", { className: "cc-field-label" }, props.label),
					h(
						"span",
						{ className: "cc-input-wrap" },
						h("input", {
							id: "cc-" + props.id,
							type: "number",
							className: "cc-input" + (props.error ? " cc-input-error" : ""),
							value: props.value,
							onChange: (e) => props.onChange(e.target.value),
							step: props.step,
							min: props.min,
							max: props.max,
							disabled: props.disabled,
							inputMode: props.step === "1" ? "numeric" : "decimal",
							"aria-invalid": props.error ? "true" : undefined,
							"aria-describedby": errorId,
						}),
						props.unit ? h("span", { className: "cc-unit" }, props.unit) : null
					),
					h(
						"span",
						{ className: "cc-field-hint" + (props.error ? " cc-field-error" : ""), id: errorId },
						props.error || props.hint
					)
				);
			}

			// ---- settings + batch-compress modal ----
			function CompressModal() {
				const snap = useStore();
				const open = snap.open === true;
				const sessionId = snap.sessionId || null;

				const [phase, setPhase] = React.useState("idle");
				const [reload, setReload] = React.useState(0);
				const [loadError, setLoadError] = React.useState(null);
				const [baseline, setBaseline] = React.useState(null);
				const [form, setForm] = React.useState({
					prompt: "",
					targetRatio: "",
					minReasoningChars: "",
					maxMessages: "",
				});
				const [errors, setErrors] = React.useState({});
				const [saving, setSaving] = React.useState(false);
				const [resetting, setResetting] = React.useState(false);
				const [savingError, setSavingError] = React.useState(null);
				const [notice, setNotice] = React.useState(null);
				const [batch, setBatch] = React.useState({ busy: false, error: null, result: null });
				// A batch discovered its target snapshot at click time; poll the status
				// for that `throughSeq` so new messages cannot grow the denominator.
				const batchThroughSeq =
					batch.result && typeof batch.result.throughSeq === "number" ? batch.result.throughSeq : null;
				const statusState = useSessionStatus(sessionId, open, batchThroughSeq);
				const status = statusState.status;
				const cardRef = React.useRef(null);
				const locked = phase !== "ready" || saving || resetting;

				// Open: fetch current settings and clear transient messages.
				React.useEffect(() => {
					if (!open) return undefined;
					let alive = true;
					setPhase("loading");
					setLoadError(null);
					setSavingError(null);
					setNotice(null);
					setErrors({});
					setBatch({ busy: false, error: null, result: null });
					getSettings().then(
						(body) => {
							if (!alive) return;
							applySettingsBody(body, setForm, setBaseline);
							setPhase("ready");
						},
						(error) => {
							if (!alive) return;
							setLoadError(describeError(error, "读取设置失败"));
							setPhase("error");
						}
					);
					return () => { alive = false; };
				}, [open, reload]);

				// Focus the dialog on open and restore the previous focus on close.
				React.useEffect(() => {
					if (!open) return undefined;
					const previous = typeof document !== "undefined" ? document.activeElement : null;
					const frame = window.requestAnimationFrame(() => {
						if (cardRef.current) cardRef.current.focus();
					});
					return () => {
						window.cancelAnimationFrame(frame);
						if (previous && typeof previous.focus === "function" && document.contains(previous)) {
							try { previous.focus(); } catch (e) { /* ignore */ }
						}
					};
				}, [open]);

				// Esc closes; Tab stays inside the dialog.
				React.useEffect(() => {
					if (!open) return undefined;
					const onKey = (event) => {
						if (event.key === "Escape") {
							event.preventDefault();
							event.stopPropagation();
							setStore({ open: false });
							return;
						}
						if (event.key !== "Tab" || !cardRef.current) return;
						const candidates = cardRef.current.querySelectorAll(
							'button:not([disabled]),textarea:not([disabled]),input:not([disabled]),[href]'
						);
						const focusables = Array.prototype.filter.call(candidates, (el) => el.getClientRects().length > 0);
						if (focusables.length === 0) return;
						const first = focusables[0];
						const last = focusables[focusables.length - 1];
						const active = document.activeElement;
						if (event.shiftKey) {
							if (active === first || active === cardRef.current) {
								event.preventDefault();
								last.focus();
							}
						} else if (active === last) {
							event.preventDefault();
							first.focus();
						}
					};
					document.addEventListener("keydown", onKey, true);
					return () => document.removeEventListener("keydown", onKey, true);
				}, [open]);

				React.useEffect(() => {
					if (!notice) return undefined;
					const timer = window.setTimeout(() => setNotice(null), 3200);
					return () => window.clearTimeout(timer);
				}, [notice]);

				const close = () => setStore({ open: false });
				const defaultPrompt = baseline && typeof baseline.defaults.effectivePrompt === "string" ? baseline.defaults.effectivePrompt : null;
				// `null` clears the custom template so compression falls back to the
				// base system template; compare against that base, not only the
				// built-in default shown by the "填入默认提示词" helper.
				const basePrompt =
					baseline && typeof baseline.settings.systemPrompt === "string" && baseline.settings.systemPrompt !== ""
						? baseline.settings.systemPrompt
						: defaultPrompt;
				const promptVersion =
					baseline && baseline.settings.promptVersion !== "" ? baseline.settings.promptVersion : "";
				const versionLabel = versionLabelOf(promptVersion);
				const isCustomPrompt = !!(baseline && baseline.settings.isCustomPrompt);
				const canFillDefault =
					phase === "ready" && defaultPrompt !== null && form.prompt !== defaultPrompt && !locked;

				const setField = (key, value) => {
					setForm((previous) => {
						const next = Object.assign({}, previous);
						next[key] = value;
						return next;
					});
					setNotice(null);
					setSavingError(null);
					setErrors((previous) => {
						if (!previous || !previous[key]) return previous || {};
						const next = Object.assign({}, previous);
						delete next[key];
						return next;
					});
				};

				const fillDefaultPrompt = () => {
					if (defaultPrompt === null) return;
					setField("prompt", defaultPrompt);
				};

				const save = async () => {
					if (locked) return;
					const checked = validateForm(form);
					setErrors(checked.errors);
					if (Object.keys(checked.errors).length > 0) {
						setNotice(null);
						setSavingError("请先修正标红的参数");
						return;
					}
					setSaving(true);
					setSavingError(null);
					setNotice(null);
					let systemPrompt = form.prompt;
					if (systemPrompt.trim() === "") systemPrompt = null;
					else if (basePrompt !== null && systemPrompt === basePrompt) systemPrompt = null;
					try {
						const body = await postSettings({
							systemPrompt: systemPrompt,
							targetRatio: checked.values.targetRatio,
							minReasoningChars: checked.values.minReasoningChars,
							maxMessages: checked.values.maxMessages,
						});
						applySettingsBody(body, setForm, setBaseline);
						setErrors({});
						setSaving(false);
						setNotice({ kind: "ok", text: "设置已保存" });
					} catch (error) {
						setSaving(false);
						setSavingError(describeError(error, "保存失败"));
					}
				};

				const reset = async () => {
					if (locked) return;
					setResetting(true);
					setSavingError(null);
					setNotice(null);
					try {
						const body = await postSettings({ reset: true });
						applySettingsBody(body, setForm, setBaseline);
						setErrors({});
						setResetting(false);
						setNotice({ kind: "ok", text: "已恢复默认设置" });
					} catch (error) {
						setResetting(false);
						setSavingError(describeError(error, "恢复默认失败"));
					}
				};

				const running = !!(status && status.running);
				const canCompress = !!sessionId && !batch.busy && !running;
				const compressNow = async () => {
					if (!sessionId || batch.busy || running) return;
					setBatch({ busy: true, error: null, result: null });
					try {
						const body = await compressAll(sessionId);
						setBatch({
							busy: false,
							error: null,
							result: {
								total: Math.max(0, Math.round(numberOr(body.total, 0))),
								queued: Math.max(0, Math.round(numberOr(body.queued, 0))),
								alreadyCompressed: Math.max(0, Math.round(numberOr(body.alreadyCompressed, 0))),
								throughSeq: numberOr(body.throughSeq, null),
							},
						});
						// New apply records may exist as soon as the job runs.
						invalidateCompressionMaps();
						statusState.refresh();
					} catch (error) {
						setBatch({ busy: false, error: describeError(error, "发起压缩失败"), result: null });
					}
				};

				if (!open) return null;

				const total = status ? status.total : 0;
				const compressed = status ? status.compressed : 0;
				const remaining = status ? status.remaining : 0;
				const failedCount = status ? status.failed : 0;
				const skippedCount = status ? status.skipped : 0;
				const batchLabel = batch.busy
					? "提交中…"
					: running
						? "压缩中…"
						: failedCount > 0
							? "重试失败"
							: "压缩全部历史推理";
				const failures = status && Array.isArray(status.failures) ? status.failures : [];
				const skips = status && Array.isArray(status.skips) ? status.skips : [];
				const snapshotTotal =
					batch.result && typeof batch.result.total === "number" ? batch.result.total : null;
				// The batch snapshot is the run's target; clamp so a shadowed target that
				// the Host excludes from totals cannot push the bar past 100%.
				const targetTotal = snapshotTotal !== null ? snapshotTotal : total;
				// Completed work = compressed + failed + skipped. `too-short`/`shadowed`
				// targets are deterministic non-errors the Host reports as skipped, so
				// they count as processed for the progress bar (never as failures).
				const completed = Math.max(0, Math.min(targetTotal, compressed + failedCount + skippedCount));
				const percent = targetTotal > 0 ? Math.max(0, Math.min(100, Math.round((completed / targetTotal) * 100))) : 0;
				const showProgress =
					!!status &&
					(targetTotal > 0 || running || compressed > 0 || remaining > 0 || failedCount > 0 || skippedCount > 0);
				const queueEnded = !!status && !running && !batch.busy;
				const endedWithFailures =
					queueEnded && (failedCount > 0 || (batch.result !== null && remaining > 0 && skippedCount === 0));
				const skippedOnly =
					queueEnded && failedCount === 0 && skippedCount > 0 && batch.result !== null;

				let stateText;
				if (running) {
					stateText =
						"正在压缩，剩余 " + formatInt(remaining) + " 条…" +
						(failedCount > 0 ? "（已失败 " + formatInt(failedCount) + " 条）" : "") +
						(skippedCount > 0 ? "（已跳过 " + formatInt(skippedCount) + " 条）" : "");
				} else if (batch.busy) {
					stateText = "正在提交…";
				} else if (endedWithFailures) {
					stateText =
						"队列已结束：" + formatInt(failedCount) + " 条失败，" + formatInt(remaining) + " 条未压缩";
				} else if (skippedOnly) {
					stateText =
						"处理完成：" + formatInt(skippedCount) + " 条跳过（原文过短或已移出上下文，保留原文）";
				} else if (remaining === 0 && targetTotal > 0) {
					stateText = "全部完成";
				} else {
					stateText = "剩余 " + formatInt(remaining) + " 条";
				}

				const batchNodes = [];
				if (batch.error) {
					batchNodes.push(
						h("div", { className: "cc-progress-msg cc-progress-err", role: "alert", key: "batch-error" }, batch.error)
					);
				}
				if (statusState.error) {
					batchNodes.push(
						h("div", { className: "cc-progress-msg cc-progress-err", role: "status", key: "status-error" }, statusState.error)
					);
				}
				if (showProgress) {
					batchNodes.push(
						h(
							"div",
							{ className: "cc-progress", key: "progress" },
							h(
								"div",
								{
									className: "cc-progress-track",
									role: "progressbar",
									"aria-label": "历史推理压缩进度",
									"aria-valuemin": 0,
									"aria-valuemax": targetTotal > 0 ? targetTotal : 100,
									"aria-valuenow": targetTotal > 0 ? completed : 0,
								},
								h("div", {
									className: "cc-progress-fill" + (queueEnded && failedCount > 0 ? " cc-progress-fill-warn" : ""),
									style: { width: percent + "%" },
								})
							),
							h(
								"div",
								{ className: "cc-progress-meta" },
								h(
									"span",
									null,
									"已压缩 ",
									h("strong", null, formatInt(compressed)),
									" / ",
									formatInt(targetTotal),
									" 条",
									failedCount > 0
										? h("span", { className: "cc-progress-failed" }, " · 失败 " + formatInt(failedCount) + " 条")
										: null,
									skippedCount > 0
										? h("span", { className: "cc-progress-skipped" }, " · 跳过 " + formatInt(skippedCount) + " 条")
										: null
								),
								h("span", null, stateText)
							)
						)
					);
					if (batch.result && snapshotTotal !== null) {
						batchNodes.push(
							h(
								"div",
								{ className: "cc-progress-msg", key: "snapshot-note" },
								snapshotTotal !== total
									? "本次批次目标 " + formatInt(snapshotTotal) + " 条；当前快照 " + formatInt(total) +
										" 条（移出上下文的目标可能不计数）。"
									: "本次批次目标 " + formatInt(snapshotTotal) +
										" 条；进度按点击时的会话快照统计，新增消息不计入本次进度。"
							)
						);
					}
				} else if (!status && !statusState.error && !batch.result) {
					batchNodes.push(h("div", { className: "cc-progress-msg", key: "checking" }, "正在查询当前会话的压缩进度…"));
				} else if (status && targetTotal === 0 && remaining === 0 && failedCount === 0 && skippedCount === 0 && !running) {
					batchNodes.push(h("div", { className: "cc-progress-msg", key: "empty" }, "当前会话暂无可压缩的历史推理。"));
				}
				if (failedCount > 0) {
					const shown = failures.slice(0, 8);
					const missing = Math.max(0, failedCount - shown.length);
					const failureNodes = shown.map((failure, index) => {
						const reason = failureReason(failure);
						return h(
							"div",
							{
								className: "cc-failure",
								key: "failure-" + failure.seq + "-" + index,
								title: reason,
							},
							h("span", { className: "cc-failure-seq" }, "#" + failure.seq),
							h("span", { className: "cc-failure-reason" }, shortenText(reason, 160))
						);
					});
					batchNodes.push(
						h(
							"div",
							{ className: "cc-failures", key: "failures", role: "status" },
							h(
								"div",
								{ className: "cc-failures-head" },
								h("span", { className: "cc-failures-title" }, "失败明细"),
								h("span", { className: "cc-badge cc-badge-error" }, formatInt(failedCount) + " 条失败")
							),
							shown.length > 0
								? h("div", { className: "cc-failure-list" }, failureNodes)
								: h(
										"div",
										{ className: "cc-progress-msg" },
										"服务端未返回失败明细（共 " + formatInt(failedCount) + " 条失败）。"
									),
							missing > 0
								? h("div", { className: "cc-progress-msg" }, "另有 " + formatInt(missing) + " 条失败未列出。")
								: null,
							!running && !batch.busy
								? h("div", { className: "cc-progress-msg" }, "可点击“重试失败”重新压缩失败的任务。")
								: null
						)
					);
				}
				if (skippedCount > 0) {
					const shownSkips = skips.slice(0, 8);
					const missingSkips = Math.max(0, skippedCount - shownSkips.length);
					batchNodes.push(
						h(
							"div",
							{ className: "cc-skipped", key: "skipped", role: "status" },
							h(
								"div",
								{ className: "cc-skipped-head" },
								h("span", { className: "cc-skipped-title" }, "已跳过（保留原文，不重试）"),
								h("span", { className: "cc-badge" }, formatInt(skippedCount) + " 条跳过")
							),
							shownSkips.length > 0
								? h(
										"div",
										{ className: "cc-failure-list" },
										shownSkips.map((skip, index) => {
											const reason = failureReason(skip);
											return h(
												"div",
												{ className: "cc-failure", key: "skip-" + skip.seq + "-" + index, title: reason },
												h("span", { className: "cc-failure-seq" }, "#" + skip.seq),
												h("span", { className: "cc-failure-reason" }, shortenText(reason, 160))
											);
										})
									)
								: null,
							missingSkips > 0
								? h("div", { className: "cc-progress-msg" }, "另有 " + formatInt(missingSkips) + " 条跳过未列出。")
								: null
						)
					);
				}
				if (batch.result) {
					batchNodes.push(
						h(
							"div",
							{ className: "cc-progress-msg", key: "batch-result" },
							"本次已排队 " + formatInt(batch.result.queued) + " 条" +
								(batch.result.alreadyCompressed > 0
									? "，此前已压缩 " + formatInt(batch.result.alreadyCompressed) + " 条"
									: "") +
								"（共 " + formatInt(batch.result.total) + " 条）"
						)
					);
				}

				const formNodes = [];
				if (phase === "loading" || phase === "idle") {
					formNodes.push(
						h(
							"div",
							{ className: "cc-loading", role: "status", key: "loading" },
							h("span", { className: "cc-spinner", "aria-hidden": "true" }),
							"正在读取压缩设置…"
						)
					);
				} else if (phase === "error") {
					formNodes.push(
						h(
							"div",
							{ className: "cc-load-error", role: "alert", key: "load-error" },
							h("div", null, "读取压缩设置失败"),
							h("div", { className: "cc-progress-msg cc-progress-err" }, loadError || "请求失败"),
							h(
								"button",
								{
									type: "button",
									className: "cc-btn",
									onClick: () => setReload((n) => n + 1),
								},
								"重试"
							)
						)
					);
				} else {
					formNodes.push(
						h(
							"section",
							{ className: "cc-section", key: "prompt" },
							h(
								"div",
								{ className: "cc-sec-head" },
								h(
									"div",
									{ className: "cc-sec-title" },
									"压缩提示词",
									versionLabel
										? h("span", { className: "cc-badge", title: promptVersion || undefined }, versionLabel)
										: null,
									isCustomPrompt
										? h("span", { className: "cc-badge cc-badge-accent" }, "自定义")
										: h("span", { className: "cc-badge" }, "默认")
								),
								h(
									"button",
									{
										type: "button",
										className: "cc-link",
										onClick: fillDefaultPrompt,
										disabled: !canFillDefault,
									},
									"填入默认提示词"
								)
							),
							h(
								"div",
								{ className: "cc-sec-desc", id: "cc-prompt-desc" },
								"压缩器生成“压缩后推理”时使用的系统提示词。留空保存将恢复内置默认模板；会话日志中的原始推理不会被改写。"
							),
							h("textarea", {
								id: "cc-prompt",
								className: "cc-prompt",
								value: form.prompt,
								onChange: (e) => setField("prompt", e.target.value),
								spellCheck: false,
								disabled: locked,
								"aria-label": "压缩提示词",
								"aria-describedby": "cc-prompt-desc",
							})
						),
						h(
							"section",
							{ className: "cc-section", key: "params" },
							h(
								"div",
								{ className: "cc-sec-head" },
								h("div", { className: "cc-sec-title" }, "压缩参数")
							),
							h(
								"div",
								{ className: "cc-params" },
								h(NumberField, {
									id: "ratio",
									label: "目标压缩比",
									hint: "压缩后长度占原文的目标比例，大于 0 且不超过 1；0.12 约等于 12%。",
									value: form.targetRatio,
									onChange: (value) => setField("targetRatio", value),
									error: errors.targetRatio,
									step: "0.01",
									min: "0.01",
									max: "1",
									disabled: locked,
								}),
								h(NumberField, {
									id: "min-chars",
									label: "最小推理字符数",
									hint: "推理字符数低于该值的消息会被跳过（0–1,000,000）。",
									value: form.minReasoningChars,
									onChange: (value) => setField("minReasoningChars", value),
									error: errors.minReasoningChars,
									step: "100",
									min: "0",
									max: "1000000",
									unit: "字符",
									disabled: locked,
								}),
								h(NumberField, {
									id: "max-messages",
									label: "最多压缩消息数",
									hint: "每个会话最多压缩前 K 条符合条件的推理（0–1,000）。",
									value: form.maxMessages,
									onChange: (value) => setField("maxMessages", value),
									error: errors.maxMessages,
									step: "1",
									min: "0",
									max: "1000",
									unit: "条",
									disabled: locked,
								})
							)
						),
						h(
							"section",
							{ className: "cc-section cc-batch", key: "batch" },
							h(
								"div",
								{ className: "cc-sec-head" },
								h(
									"div",
									{ className: "cc-sec-title" },
									"批量压缩",
									h("span", { className: "cc-badge" }, "当前会话")
								)
							),
							h(
								"div",
								{ className: "cc-sec-desc" },
								"把当前会话已有的历史消息推理全部交给压缩器处理，不受上方“最小推理字符数”和“最多压缩消息数”的限制；新消息生成完成后也会自动压缩。"
							),
							h(
								"div",
								{ className: "cc-batch-bar" },
								h(
									"button",
									{
										type: "button",
										className: "cc-btn cc-btn-primary",
										onClick: compressNow,
										disabled: !canCompress,
									},
									batch.busy || running ? h("span", { className: "cc-spinner", "aria-hidden": "true" }) : null,
									batchLabel
								),
								sessionId
									? h("span", { className: "cc-batch-note" }, "只处理当前会话")
									: h("span", { className: "cc-batch-note" }, "未选择会话")
							),
							batchNodes
						)
					);
				}

				return h(
					"div",
					{
						className: "cc-backdrop",
						onMouseDown: (event) => {
							if (event.target === event.currentTarget) close();
						},
					},
					h(
						"div",
						{
							className: "cc-modal",
							role: "dialog",
							"aria-modal": "true",
							"aria-labelledby": "cc-modal-title",
							tabIndex: -1,
							ref: cardRef,
						},
						h(
							"div",
							{ className: "cc-modal-head" },
							h(
								"div",
								null,
								h("div", { className: "cc-modal-title", id: "cc-modal-title" }, "CoT 压缩设置"),
								h(
									"div",
									{ className: "cc-modal-sub" },
									"压缩历史推理，减少后续请求的输入 token。会话日志仍保留原文。"
								)
							),
							h(
								"button",
								{ type: "button", className: "cc-close", "aria-label": "关闭", title: "关闭", onClick: close },
								"×"
							)
						),
						h("div", { className: "cc-modal-body" }, formNodes),
						h(
							"div",
							{ className: "cc-modal-foot" },
							h(
								"div",
								{ className: "cc-foot-left" },
								h(
									"button",
									{
										type: "button",
										className: "cc-btn cc-btn-ghost",
										onClick: reset,
										disabled: locked,
									},
									resetting ? "恢复中…" : "恢复默认"
								),
								notice
									? h(
											"span",
											{
												className: "cc-note cc-note-" + notice.kind,
												role: "status",
												"aria-live": "polite",
											},
											notice.text
										)
									: null,
								savingError
									? h("span", { className: "cc-note cc-note-error", role: "alert" }, savingError)
									: null
							),
							h(
								"div",
								{ className: "cc-foot-right" },
								h(
									"button",
									{ type: "button", className: "cc-btn cc-btn-ghost", onClick: close },
									"关闭"
								),
								h(
									"button",
									{
										type: "button",
										className: "cc-btn cc-btn-primary",
										onClick: save,
										disabled: locked,
									},
									saving ? "保存中…" : "保存设置"
								)
							)
						)
					)
				);
			}

			// ---- slot registrations ----
			ctx.slots.inject("conversation.chat.reasoning.body", () =>
				ctx.slots.register(
					{
						name: "conversation.chat.reasoning.body",
						priority: 50,
						inject: (sessionId) => ({ sessionId: sessionId }),
					},
					(props) => h(ReasoningBody, props)
				)
			);

			ctx.slots.inject("conversation.composer.dock", () =>
				ctx.slots.register(
					{ name: "conversation.composer.dock", id: "cot-compress", order: 2 },
					(props) => h(CompressDock, props)
				)
			);

			ctx.slots.inject("shell.overlay", () =>
				ctx.slots.register(
					{ name: "shell.overlay", id: "cot-compress-modal", order: 20 },
					() => h(CompressModal, null)
				)
			);
		}

		exports.inject = inject;
		exports.apply = apply;
		return module.exports;
	},
});
