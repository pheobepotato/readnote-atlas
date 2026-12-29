(function() {
	//#region src/shared/ids.ts
	function canonicalizeUrl(rawUrl) {
		const url = new URL(rawUrl);
		url.hash = "";
		return url.toString();
	}
	function stableHash(input) {
		let hash = 14695981039346656037n;
		const prime = 1099511628211n;
		for (const char of input) {
			hash ^= BigInt(char.codePointAt(0) ?? 0);
			hash = BigInt.asUintN(64, hash * prime);
		}
		return hash.toString(16).padStart(16, "0");
	}
	async function sourceIdFromUrl(rawUrl) {
		return `src_${stableHash(canonicalizeUrl(rawUrl))}`;
	}
	//#endregion
	//#region src/shared/annotations.ts
	var STYLE_ORDER = [
		"yellow",
		"blue",
		"pink",
		"green",
		"underline",
		"wavy"
	];
	function uniqueStyles(styles) {
		return STYLE_ORDER.filter((style) => styles.includes(style));
	}
	function annotationIdFromLocation(input) {
		return `ann_${stableHash([
			input.sourceId,
			input.text,
			input.prefix,
			input.suffix
		].join("\n"))}`;
	}
	function createAnnotationRecord(input) {
		const styles = uniqueStyles(input.styles ?? (input.style ? [input.style] : []));
		return {
			id: annotationIdFromLocation(input),
			sourceId: input.sourceId,
			text: input.text,
			prefix: input.prefix,
			suffix: input.suffix,
			styles,
			note: input.note ?? "",
			translation: input.translation ?? "",
			savedAsExcerpt: input.savedAsExcerpt ?? false,
			createdAt: input.createdAt,
			updatedAt: input.createdAt
		};
	}
	function normalizeAnnotationRecord(annotation) {
		const styles = uniqueStyles(annotation.styles ?? (annotation.style ? [annotation.style] : []));
		return {
			...annotation,
			id: annotationIdFromLocation(annotation),
			styles,
			note: annotation.note ?? "",
			translation: annotation.translation ?? "",
			savedAsExcerpt: annotation.savedAsExcerpt ?? false
		};
	}
	function toggleAnnotationStyle(annotation, style, updatedAt = (/* @__PURE__ */ new Date()).toISOString()) {
		const normalized = normalizeAnnotationRecord(annotation);
		const styles = normalized.styles.includes(style) ? normalized.styles.filter((item) => item !== style) : uniqueStyles([...normalized.styles, style]);
		return {
			...normalized,
			styles,
			updatedAt
		};
	}
	function clearAnnotationMarkup(annotation, updatedAt = (/* @__PURE__ */ new Date()).toISOString()) {
		return {
			...normalizeAnnotationRecord(annotation),
			styles: [],
			note: "",
			translation: "",
			updatedAt
		};
	}
	function createExcerptFromAnnotation(annotation, source) {
		return {
			id: `ex_${stableHash([annotation.id, annotation.updatedAt].join("\n"))}`,
			sourceId: annotation.sourceId,
			sourceTitle: source.title,
			sourceUrl: source.url,
			text: annotation.text,
			note: annotation.note,
			translation: annotation.translation,
			createdAt: (/* @__PURE__ */ new Date()).toISOString()
		};
	}
	//#endregion
	//#region src/shared/storage.ts
	var SOURCE_PREFIX = "source:";
	var ANNOTATIONS_PREFIX = "annotations:";
	var TRANSLATIONS_PREFIX = "translations:";
	var EXCERPTS_KEY = "excerpts";
	function sourceKey(sourceId) {
		return `${SOURCE_PREFIX}${sourceId}`;
	}
	function annotationsKey(sourceId) {
		return `${ANNOTATIONS_PREFIX}${sourceId}`;
	}
	function translationsKey(sourceId) {
		return `${TRANSLATIONS_PREFIX}${sourceId}`;
	}
	async function getValue(key) {
		return (await chrome.storage.local.get(key))[key];
	}
	async function setValue(key, value) {
		await chrome.storage.local.set({ [key]: value });
	}
	async function saveSource(source) {
		const key = sourceKey(source.id);
		const existing = await getValue(key);
		const next = {
			...source,
			firstReadAt: existing?.firstReadAt ?? source.firstReadAt
		};
		await setValue(key, next);
		return next;
	}
	async function saveAnnotation(annotation) {
		const key = annotationsKey(annotation.sourceId);
		const existing = await getValue(key) ?? [];
		const normalized = normalizeAnnotationRecord(annotation);
		await setValue(key, [...existing.map(normalizeAnnotationRecord).filter((item) => item.id !== normalized.id), normalized].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
		return normalized;
	}
	function mergeAnnotations(annotations) {
		return annotations.map(normalizeAnnotationRecord).reduce((merged, annotation) => {
			const index = merged.findIndex((item) => item.id === annotation.id);
			if (index === -1) {
				merged.push(annotation);
				return merged;
			}
			const current = merged[index];
			merged[index] = normalizeAnnotationRecord({
				...current,
				styles: Array.from(/* @__PURE__ */ new Set([...current.styles, ...annotation.styles])),
				note: annotation.note || current.note,
				translation: annotation.translation || current.translation,
				savedAsExcerpt: current.savedAsExcerpt || annotation.savedAsExcerpt,
				createdAt: current.createdAt < annotation.createdAt ? current.createdAt : annotation.createdAt,
				updatedAt: current.updatedAt > annotation.updatedAt ? current.updatedAt : annotation.updatedAt
			});
			return merged;
		}, []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}
	async function listAnnotations(sourceId) {
		return mergeAnnotations(await getValue(annotationsKey(sourceId)) ?? []);
	}
	async function deleteAnnotation(sourceId, annotationId) {
		const key = annotationsKey(sourceId);
		await setValue(key, (await getValue(key) ?? []).map(normalizeAnnotationRecord).filter((annotation) => annotation.id !== annotationId));
	}
	async function deleteAnnotations(sourceId) {
		await setValue(annotationsKey(sourceId), []);
	}
	async function saveExcerpt(excerpt) {
		await setValue(EXCERPTS_KEY, [...(await getValue(EXCERPTS_KEY) ?? []).filter((item) => item.id !== excerpt.id), excerpt].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
		return excerpt;
	}
	async function saveTranslations(sourceId, translations, limit) {
		const key = translationsKey(sourceId);
		const existing = await getValue(key) ?? [];
		const byHash = /* @__PURE__ */ new Map();
		for (const translation of existing) byHash.set(translation.textHash, translation);
		for (const translation of translations) byHash.set(translation.textHash, translation);
		const next = Array.from(byHash.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(limit ? -limit : 0);
		await setValue(key, next);
		return next;
	}
	async function listTranslations(sourceId) {
		return await getValue(translationsKey(sourceId)) ?? [];
	}
	//#endregion
	//#region src/shared/extension-lifecycle.ts
	var LIFECYCLE_ERROR_PATTERNS = ["Extension context invalidated", "Could not establish connection. Receiving end does not exist"];
	function isExtensionLifecycleError(error) {
		const message = error instanceof Error ? error.message : String(error ?? "");
		return LIFECYCLE_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
	}
	async function settleExtensionTask(task, reportError = console.error) {
		try {
			await task();
		} catch (error) {
			if (!isExtensionLifecycleError(error)) reportError(error);
		}
	}
	function runExtensionTask(task, reportError = console.error) {
		settleExtensionTask(task, reportError);
	}
	//#endregion
	//#region src/article-reader/positioning.ts
	function computeToolbarPosition(input) {
		const gap = input.gap ?? 8;
		const margin = 8;
		let left = input.selectionEndRect.right + gap;
		let top = input.selectionEndRect.bottom + gap;
		if (left + input.toolbarSize.width > input.viewportSize.width - margin) left = input.selectionEndRect.left - input.toolbarSize.width - gap;
		if (top + input.toolbarSize.height > input.viewportSize.height - margin) top = input.selectionEndRect.top - input.toolbarSize.height - gap;
		return {
			left: Math.max(margin, Math.round(left)),
			top: Math.max(margin, Math.round(top))
		};
	}
	//#endregion
	//#region src/article-reader/rendering.ts
	function styleClass(style) {
		return `rk-${style}`;
	}
	function annotationClassName(annotation, options = {}) {
		const normalized = normalizeAnnotationRecord(annotation);
		return [
			"rk-annotation",
			options.noteMark ?? normalized.note.trim().length > 0 ? "rk-note-mark" : "",
			...normalized.styles.map(styleClass)
		].filter(Boolean).join(" ");
	}
	function orderAnnotationsForRendering(annotations) {
		return [...annotations].map(normalizeAnnotationRecord).sort((first, second) => {
			const lengthDelta = second.text.length - first.text.length;
			if (lengthDelta !== 0) return lengthDelta;
			return first.createdAt.localeCompare(second.createdAt);
		});
	}
	//#endregion
	//#region src/article-reader/text.ts
	function getContextForText(fullText, selectedText, contextChars = 80) {
		const index = fullText.indexOf(selectedText);
		if (index === -1) return {
			prefix: "",
			suffix: ""
		};
		return {
			prefix: fullText.slice(Math.max(0, index - contextChars), index),
			suffix: fullText.slice(index + selectedText.length, index + selectedText.length + contextChars)
		};
	}
	//#endregion
	//#region src/article-reader/translation.ts
	function translationRecordId(sourceId, text) {
		return `tr_${stableHash(`${sourceId}\n${text}`)}`;
	}
	function translationBlockKey(sourceId, text) {
		return stableHash(`${sourceId}\n${text}`);
	}
	function createTranslationRecord(input) {
		const now = input.now ?? (/* @__PURE__ */ new Date()).toISOString();
		const textHash = translationBlockKey(input.sourceId, input.text);
		return {
			id: translationRecordId(input.sourceId, input.text),
			sourceId: input.sourceId,
			textHash,
			text: input.text,
			translation: input.translation,
			createdAt: now,
			updatedAt: now
		};
	}
	function isUsableTranslationText(value) {
		if (typeof value !== "string") return false;
		const text = value.trim();
		return Boolean(text) && text !== "[object Object]";
	}
	function uniqueTranslationBlocks(blocks) {
		return blocks.filter((item, index, all) => all.findIndex((candidate) => candidate.key === item.key) === index);
	}
	function createTranslationBatches(blocks, cachedKeys, options = {}) {
		const firstBatchSize = Math.max(1, options.firstBatchSize ?? 1);
		const batchSize = Math.max(1, options.batchSize ?? 3);
		const pending = blocks.filter((block) => !cachedKeys.has(block.key));
		const batches = [];
		if (pending.length === 0) return batches;
		batches.push(pending.slice(0, firstBatchSize));
		for (let index = firstBatchSize; index < pending.length; index += batchSize) batches.push(pending.slice(index, index + batchSize));
		return batches;
	}
	//#endregion
	//#region src/article-reader/translation-dom.ts
	var excluded = [
		".rk-toolbar",
		".rk-note-editor",
		".rk-note-panel",
		".rk-note-bubble",
		".rk-toast",
		".rk-translation",
		".rk-page-actions",
		"nav",
		"footer",
		"script",
		"style",
		"noscript",
		"template",
		"pre",
		"code",
		"button",
		"input",
		"textarea",
		"select",
		"svg",
		"canvas",
		"iframe",
		"[hidden]",
		"[inert]",
		"[aria-hidden=\"true\"]",
		"[contenteditable]:not([contenteditable=\"false\"])",
		"[role=\"navigation\"]",
		"[role=\"menu\"]",
		"[role=\"dialog\"]"
	].join(", ");
	var blockTags = "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,dt,dd,td,th,caption,div,section,article,main,header,aside,[role=\"heading\"],[role=\"paragraph\"],[role=\"listitem\"]";
	/** Assign each visible text node to one block, rather than guessing from text length. */
	function collectPageTranslationBlocks(sourceId) {
		if (!document.body) return [];
		const parts = /* @__PURE__ */ new Map();
		const view = document.defaultView;
		function visit(element, owner) {
			if (element.matches(excluded)) return;
			if (element.matches("header, aside") && !element.closest("article, main, [role=\"main\"]")) return;
			const style = view?.getComputedStyle(element);
			if (style?.display === "none" || style?.visibility === "hidden" || style?.visibility === "collapse") return;
			for (const node of Array.from(element.childNodes)) if (node.nodeType === Node.TEXT_NODE) {
				const value = node.textContent ?? "";
				if (!parts.has(owner) && value.trim()) parts.set(owner, []);
				parts.get(owner)?.push(value);
			} else if (node instanceof HTMLElement) {
				if (node.matches("br")) parts.get(owner)?.push("\n");
				else {
					const block = node.matches(blockTags);
					const separates = block || node.matches("ul,ol,dl,table,tr");
					const wrapped = node.matches("p") && owner.matches("li, [role=\"listitem\"]");
					if (separates) parts.get(owner)?.push("\n");
					visit(node, block && !wrapped ? node : owner);
					if (separates) parts.get(owner)?.push("\n");
				}
			}
		}
		visit(document.body, document.body);
		return Array.from(parts, ([element, chunks]) => {
			const text = chunks.join("").replace(/\s+/g, " ").trim();
			return {
				element,
				text,
				key: translationBlockKey(sourceId, text)
			};
		}).filter(({ text }) => /\p{L}/u.test(text));
	}
	var translationOwners = /* @__PURE__ */ new WeakMap();
	var translationNodes = /* @__PURE__ */ new WeakMap();
	var containedTranslation = "li,td,th,dt,dd,caption,div,section,article,main,body,header,aside,blockquote,[role=\"listitem\"]";
	function translationElement(element) {
		const known = translationNodes.get(element);
		if (known?.isConnected) return known;
		const candidate = element.matches(containedTranslation) ? element.querySelector(":scope > .rk-translation") : element.nextElementSibling;
		if (!(candidate instanceof HTMLElement) || !candidate.classList.contains("rk-translation")) return null;
		const owner = translationOwners.get(candidate);
		if (owner && owner !== element) return null;
		translationOwners.set(candidate, element);
		translationNodes.set(element, candidate);
		return candidate;
	}
	function ensureTranslationElement(element) {
		const existing = translationElement(element);
		if (existing) return existing;
		const translation = document.createElement("span");
		translation.className = "rk-translation";
		translation.lang = "zh-CN";
		translationOwners.set(translation, element);
		translationNodes.set(element, translation);
		if (element.matches(containedTranslation)) element.insertBefore(translation, element.querySelector(":scope > ul, :scope > ol"));
		else element.after(translation);
		return translation;
	}
	//#endregion
	//#region src/article-reader/usage.ts
	function countUse(id) {
		try {
			if (chrome.runtime?.id) chrome.runtime.sendMessage({
				action: "usageEvent",
				id
			}).catch(() => {});
		} catch {}
	}
	var pending = /* @__PURE__ */ new Map();
	var observer$1 = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
		for (const entry of entries) {
			const element = entry.target;
			clearTimeout(pending.get(element));
			pending.delete(element);
			if (!entry.isIntersecting) continue;
			pending.set(element, window.setTimeout(() => {
				pending.delete(element);
				if (element.isConnected && document.visibilityState === "visible") countUse("xSeen");
				observer$1?.unobserve(element);
			}, 1500));
		}
	});
	function observeTranslation(element) {
		observer$1?.observe(element);
	}
	function forgetTranslation(element) {
		observer$1?.unobserve(element);
		clearTimeout(pending.get(element));
		pending.delete(element);
	}
	//#endregion
	//#region src/article-reader/x-reader.ts
	var onX = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
	var xCacheId = "x-reading-v1";
	var roots = [
		"[data-testid=\"tweetText\"]",
		"[data-testid=\"twitter-article-title\"]",
		"[data-testid=\"UserDescription\"]",
		".public-DraftStyleDefault-block, [data-block=\"true\"]",
		`[data-testid="twitter-article-rich-text-view"] :is(p, li, blockquote, h1, h2, h3, h4, [role="paragraph"])`
	].join(", ");
	var skip = [
		"nav",
		"aside",
		"footer",
		"button",
		"input",
		"textarea",
		"select",
		"time",
		"pre",
		"code",
		"script",
		"style",
		"svg",
		"[hidden]",
		"[inert]",
		"[aria-hidden=\"true\"]",
		"[role=\"button\"]",
		"[role=\"navigation\"]",
		"[role=\"menu\"]",
		"[role=\"dialog\"]",
		"[contenteditable]:not([contenteditable=\"false\"])",
		"[data-testid=\"sidebarColumn\"]",
		"[data-testid=\"User-Name\"]",
		"[data-testid=\"tweet-text-show-more-link\"]",
		".rk-translation",
		".rk-note-bubble",
		".rk-note-editor"
	].join(", ");
	function needsChinese(text) {
		const prose = text.replace(/(?:https?:\/\/|www\.)\S+|[@#$][\p{L}\d_]+/gu, "");
		const latin = prose.match(/\p{Script=Latin}/gu)?.length ?? 0;
		const han = prose.match(/\p{Script=Han}/gu)?.length ?? 0;
		return latin > 0 && latin > han * 2;
	}
	function paragraphs(root) {
		const lines = [];
		let text = "";
		const spans = [];
		function add(node, offset, end) {
			if (end <= offset) return;
			spans.push({
				node,
				start: text.length,
				end: text.length + end - offset,
				offset
			});
			text += node.data.slice(offset, end);
		}
		function finish(after, offset) {
			let start = 0;
			const emit = (end, anchor, position) => {
				const line = text.slice(start, end).replace(/\s+/g, " ").trim();
				const first = spans.find((span) => span.end > start);
				const last = spans.find((span) => span.start < end && span.end >= end) ?? spans.at(-1);
				if (first && last && needsChinese(line)) {
					const range = document.createRange();
					range.setStart(first.node, first.offset + Math.max(0, start - first.start));
					range.setEnd(last.node, last.offset + Math.min(last.end, end) - last.start);
					lines.push({
						text: line,
						range,
						after: anchor,
						offset: position
					});
				}
				start = end;
			};
			if (text.length > 320) {
				const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
				for (const { index } of sentences.segment(text)) {
					if (index - start < 150 || text.length - index < 60) continue;
					const span = spans.find((part) => part.start < index && part.end >= index);
					if (!span || span.node.parentElement?.closest("a, .rk-annotation")) continue;
					emit(index, span.node, span.offset + index - span.start);
				}
			}
			emit(text.length, after, offset);
			text = "";
			spans.length = 0;
		}
		function read(node) {
			if (node instanceof Text) {
				let start = 0;
				for (const match of node.data.matchAll(/\r\n?|\n/g)) {
					add(node, start, match.index);
					start = match.index + match[0].length;
					finish(node, start);
				}
				add(node, start, node.length);
			} else if (node instanceof HTMLElement) {
				if (node !== root) {
					if (node.matches(skip)) return;
					const style = getComputedStyle(node);
					if (style.display === "none" || style.visibility === "hidden") return;
				}
				if (node.matches("br")) finish(node);
				else if (node.matches("img[alt]")) text += node.getAttribute("alt");
				else node.childNodes.forEach(read);
			}
		}
		read(root);
		finish();
		return lines;
	}
	var focusName = "rk-x-original";
	var focused;
	function clearFocus(slot) {
		if (focused !== slot) return;
		CSS.highlights.delete(focusName);
		focused = void 0;
	}
	function prepare(root) {
		const blocks = [];
		const undo = [];
		const style = getComputedStyle(root);
		const clamp = parseInt(style.webkitLineClamp, 10) > 0;
		const lines = paragraphs(root);
		for (const { text, after, offset } of [...lines].reverse()) {
			const slot = document.createElement("span");
			slot.className = "rk-translation";
			slot.dataset.rkX = "";
			slot.hidden = true;
			slot.lang = "zh-CN";
			slot.dir = "ltr";
			slot.translate = false;
			blocks.unshift({
				element: slot,
				text,
				key: translationBlockKey(xCacheId, text)
			});
			if (clamp) {
				slot.style.color = style.color;
				root.after(slot);
			} else if (after?.parentElement && !after.parentElement.closest("a, .rk-annotation")) {
				if (after instanceof Text && offset && offset < after.length) {
					const tail = after.splitText(offset);
					const prefix = after.data;
					undo.push(() => {
						if (after.nextSibling !== tail) return;
						if (after.data === prefix) after.appendData(tail.data);
						tail.remove();
					});
				}
				after.parentElement.insertBefore(slot, after.nextSibling);
			} else root.append(slot);
		}
		if (window.CSS?.highlights) blocks.forEach(({ element }, index) => {
			const { range } = lines[index];
			const previous = blocks[index - 1]?.element;
			if (previous && range.intersectsNode(previous)) range.setStartAfter(previous);
			let dwell;
			const stopDwell = () => window.clearTimeout(dwell);
			undo.push(stopDwell);
			element.addEventListener("pointerenter", () => {
				if (!element.matches(".rk-translation-pending, .rk-translation-error")) dwell = window.setTimeout(() => {
					if (element.isConnected && document.visibilityState === "visible") countUse("xHover");
				}, 700);
				focused = element;
				CSS.highlights.set(focusName, new Highlight(range));
			});
			element.addEventListener("pointerleave", () => {
				stopDwell();
				clearFocus(element);
			});
		});
		return {
			blocks,
			dispose() {
				blocks.forEach(({ element }) => {
					clearFocus(element);
					forgetTranslation(element);
					element.remove();
				});
				undo.reverse().forEach((restore) => restore());
			}
		};
	}
	var mounted = /* @__PURE__ */ new Map();
	var observer;
	var timer;
	function observe() {
		observer?.observe(document.body, {
			childList: true,
			subtree: true,
			characterData: true,
			attributeFilter: [
				"style",
				"hidden",
				"aria-hidden"
			]
		});
	}
	function watchX(refresh) {
		if (observer) return;
		const schedule = () => {
			if (timer !== void 0) return;
			timer = window.setTimeout(() => {
				timer = void 0;
				refresh();
			}, 160);
		};
		observer = new MutationObserver((changes) => {
			const dirty = /* @__PURE__ */ new Set();
			let changed = false;
			for (const change of changes) {
				const target = change.target instanceof Element ? change.target : change.target.parentElement;
				if (!target || target.closest(".rk-translation, .rk-page-actions, .rk-toast")) continue;
				const root = target.closest(roots);
				if (root && (change.type !== "attributes" || root === target)) dirty.add(root);
				for (const node of [...change.addedNodes, ...change.removedNodes]) if (node instanceof HTMLElement && (node.matches(roots) || node.querySelector(roots))) changed = true;
			}
			if (!changed && !dirty.size) return;
			observer?.disconnect();
			for (const [root, group] of mounted) if (!root.isConnected || dirty.has(root)) {
				group.dispose();
				mounted.delete(root);
			}
			observe();
			schedule();
		});
		observe();
		window.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("resize", schedule);
		return () => {
			observer?.disconnect();
			observer = void 0;
			window.removeEventListener("scroll", schedule);
			window.removeEventListener("resize", schedule);
			window.clearTimeout(timer);
			timer = void 0;
			mounted.forEach((group) => group.dispose());
			mounted.clear();
		};
	}
	function canTranslateX() {
		return !/^\/(messages|i\/chat|chat|compose)(\/|$)/.test(location.pathname);
	}
	function collectXBlocks(retry) {
		if (!canTranslateX()) return [];
		const focused = [];
		const status = location.pathname.match(/\/status\/(\d+)/)?.[1];
		const visible = [];
		const nearby = [];
		let candidates = document.querySelectorAll(roots);
		if (!candidates.length && /\/(status|i\/article)\//.test(location.pathname) && !document.querySelector("[data-testid=\"tweet\"]")) candidates = document.querySelectorAll("article:not([data-testid]) > :is(div,p,h1,h2,[role=\"paragraph\"])");
		observer?.disconnect();
		try {
			for (const root of candidates) {
				if (root.closest(skip) || root.querySelector(roots)) continue;
				const rect = root.getBoundingClientRect();
				if (rect.bottom < -100 || rect.top > innerHeight + 300) continue;
				if (root.checkVisibility) {
					if (!root.checkVisibility({ checkVisibilityCSS: true })) continue;
				} else if (getComputedStyle(root).display === "none" || getComputedStyle(root).visibility === "hidden") continue;
				let group = mounted.get(root);
				if (!group) {
					group = prepare(root);
					mounted.set(root, group);
				}
				const inView = rect.top < innerHeight && rect.bottom >= 0;
				const article = root.closest("article");
				const main = status && article?.querySelector("time")?.closest("a")?.pathname.endsWith("/status/" + status);
				const queue = !inView ? nearby : main ? focused : visible;
				for (const block of group.blocks) {
					const slot = block.element;
					if (!slot.textContent || slot.classList.contains("rk-translation-pending") || retry && slot.classList.contains("rk-translation-error")) queue.push(block);
				}
			}
		} finally {
			observe();
		}
		return focused.concat(visible, nearby);
	}
	function isXReadingText(element) {
		return Boolean(element.closest(roots)) && !element.closest(skip);
	}
	//#endregion
	//#region src/article-reader/x-translations.ts
	var concurrency = 3;
	var cacheLimit = 500;
	var writes = Promise.resolve();
	function render(slot, text, state, retry) {
		slot.hidden = false;
		slot.classList.toggle("rk-translation-pending", state === "pending");
		slot.classList.toggle("rk-translation-error", state === "error");
		slot.textContent = text;
		if (!state) observeTranslation(slot);
		if (!retry) return;
		const button = document.createElement("button");
		button.type = "button";
		button.className = "rk-x-retry";
		button.textContent = "Retry";
		button.setAttribute("aria-label", "Retry this paragraph");
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			countUse("retryX");
			retry();
		});
		slot.append(button);
	}
	var XTranslations = class {
		request;
		updateControls;
		queued = /* @__PURE__ */ new Map();
		running = /* @__PURE__ */ new Map();
		cache = /* @__PURE__ */ new Map();
		closed = false;
		ready = writes.then(async () => {
			for (const record of await listTranslations(xCacheId)) if (isUsableTranslationText(record.translation)) this.cache.set(record.textHash, record.translation);
		});
		unwatch = watchX(() => runExtensionTask(() => this.scan(false)));
		drained;
		idle = Promise.resolve();
		constructor(request, updateControls) {
			this.request = request;
			this.updateControls = updateControls;
		}
		get busy() {
			return this.running.size > 0;
		}
		stop() {
			this.closed = true;
			this.unwatch?.();
			this.queued.clear();
			for (const job of this.running.values()) job.controller.abort();
			this.running.clear();
			this.drained?.();
		}
		async translate() {
			await this.scan(true);
			await this.idle;
			await writes;
		}
		async scan(retry) {
			await this.ready;
			if (this.closed) return;
			this.queued.clear();
			for (const { key, text, element } of collectXBlocks(retry)) {
				const cached = this.cache.get(key);
				if (cached) {
					countUse("xCache");
					render(element, cached);
					continue;
				}
				const active = this.running.get(key);
				if (active) {
					if (!active.slots.has(element)) {
						active.slots.add(element);
						this.pending(active, element);
					}
					continue;
				}
				let job = this.queued.get(key);
				if (!job) {
					job = {
						key,
						text,
						slots: /* @__PURE__ */ new Set()
					};
					this.queued.set(key, job);
				}
				job.slots.add(element);
				if (element.classList.contains("rk-translation-error")) render(element, "Queued", "pending");
			}
			for (const job of this.running.values()) {
				for (const slot of job.slots) if (!slot.isConnected) job.slots.delete(slot);
				if (!job.slots.size || !canTranslateX()) job.controller.abort();
				else if (retry && job.slow) this.retry(job);
			}
			this.pump();
		}
		retry(job) {
			if (this.closed || !canTranslateX()) return;
			const active = this.running.get(job.key);
			if (active && active !== job) return;
			active?.controller.abort();
			for (const slot of job.slots) render(slot, "Queued", "pending");
			this.queued = new Map([[job.key, job], ...this.queued]);
			this.pump();
		}
		pending(job, slot) {
			if (job.slow) render(slot, "Still translating", "pending", () => this.retry(job));
			else render(slot, "Translating…", "pending");
		}
		pump() {
			if (this.closed) return;
			if (!canTranslateX()) this.queued.clear();
			for (const [key, job] of this.queued) {
				if (this.running.size >= concurrency) break;
				if (this.running.has(key)) continue;
				this.queued.delete(key);
				if (![...job.slots].some((slot) => slot.isConnected)) continue;
				if (!this.drained) this.idle = new Promise((resolve) => {
					this.drained = resolve;
				});
				const active = {
					...job,
					controller: new AbortController(),
					slow: false
				};
				this.running.set(key, active);
				runExtensionTask(() => this.run(active));
			}
			if (!this.busy) {
				this.drained?.();
				this.drained = void 0;
			}
			this.updateControls();
		}
		async run(job) {
			const { key, text, slots, controller } = job;
			for (const slot of slots) this.pending(job, slot);
			const timer = window.setTimeout(() => {
				job.slow = true;
				for (const slot of slots) this.pending(job, slot);
			}, 6e3);
			try {
				const translation = await this.request(text, controller.signal);
				if (controller.signal.aborted || !canTranslateX()) return;
				if (!translation) {
					for (const slot of slots) render(slot, "Translation paused", "error", () => this.retry(job));
					return;
				}
				for (const slot of slots) render(slot, translation);
				this.cache.set(key, translation);
				if (this.cache.size > cacheLimit) this.cache.delete(this.cache.keys().next().value);
				const record = createTranslationRecord({
					sourceId: xCacheId,
					text,
					translation
				});
				writes = writes.then(async () => {
					await saveTranslations(xCacheId, [record], cacheLimit);
				}).catch(() => {});
			} finally {
				window.clearTimeout(timer);
				this.running.delete(key);
				this.pump();
			}
		}
	};
	//#endregion
	//#region src/article-reader/word-lookup.ts
	var cache = /* @__PURE__ */ new Map();
	var word = /^[a-z]+(?:['’\u2010\u2011-][a-z]+)*$/i;
	function selectedTerm(range, text, bilingual) {
		const term = text.replace(/^[“‘"'(]+|[”’"').,;:!?]+$/g, "").trim();
		const words = term.split(/\s+/);
		if (term.length > 64 || words.length > 5 || !words.every((part) => word.test(part))) return null;
		const node = range.startContainer;
		const parent = node instanceof Element ? node : node.parentElement;
		if (!parent || onX && (!canTranslateX() || !isXReadingText(parent))) return null;
		if (parent.closest("input, textarea, [contenteditable]:not([contenteditable=\"false\"]), pre, code, .rk-translation, .rk-toolbar, .rk-note-editor, .rk-note-panel, .rk-page-actions")) return null;
		let context = "";
		if (node instanceof Text && node === range.endContainer) {
			const start = range.startOffset;
			const fragment = node.data.slice(Math.max(0, start - 140), range.endOffset + 140);
			const index = Math.min(140, start);
			context = new Intl.Segmenter("en", { granularity: "sentence" }).segment(fragment).containing(index)?.segment.trim() ?? "";
		}
		return {
			term,
			context,
			automatic: onX && bilingual && words.length === 1
		};
	}
	function lookup({ term, context }, request) {
		const key = JSON.stringify([term, context]);
		const known = cache.get(key);
		if (known) return known;
		const job = request([term], context).then((values) => values?.[0] ?? "").catch(() => "");
		cache.set(key, job);
		if (cache.size > 100) cache.delete(cache.keys().next().value);
		job.then((result) => {
			if (!result && cache.get(key) === job) cache.delete(key);
		});
		return job;
	}
	function part(tag, className, text) {
		const element = document.createElement(tag);
		element.className = className;
		element.textContent = text;
		return element;
	}
	function mountLookup(toolbar, rect, selection, request) {
		const { term, automatic } = selection;
		const card = part("div", "rk-lookup", "");
		const header = part("div", "rk-lookup-header", "");
		const title = part("strong", "rk-lookup-term", term);
		const phonetic = part("span", "rk-lookup-ipa", "");
		const action = part("button", "rk-lookup-action", "Look up");
		action.type = "button";
		const close = part("button", "rk-lookup-close", "×");
		close.type = "button";
		close.setAttribute("aria-label", "Close word lookup");
		close.addEventListener("click", () => toolbar.remove());
		const definition = part("div", "rk-lookup-definition", "");
		definition.lang = "zh-CN";
		definition.setAttribute("role", "status");
		header.append(title, phonetic, action, close);
		card.append(header, definition);
		toolbar.prepend(card);
		toolbar.classList.add("rk-with-lookup");
		function position() {
			const width = toolbar.offsetWidth;
			const height = toolbar.offsetHeight;
			const center = rect.left + rect.width / 2;
			const above = rect.top - height - 10;
			const top = above >= 8 ? above : Math.min(innerHeight - height - 8, rect.bottom + 10);
			toolbar.style.left = Math.max(8, Math.min(innerWidth - width - 8, center - width / 2)) + "px";
			toolbar.style.top = Math.max(8, top) + "px";
		}
		async function show() {
			if (!toolbar.isConnected) return;
			action.hidden = true;
			definition.setAttribute("aria-busy", "true");
			definition.textContent = "Looking up…";
			position();
			countUse(onX ? automatic && action.textContent !== "Retry" ? "xAuto" : "xLookup" : "webLookup");
			const value = await lookup(selection, request);
			if (!toolbar.isConnected) return;
			definition.setAttribute("aria-busy", "false");
			definition.replaceChildren();
			if (value) {
				const fields = value.split("|").map((field) => field.trim());
				if (fields.length === 3 && fields[2]) {
					const [ipa, pos, meaning] = fields;
					phonetic.textContent = ipa === "-" ? "" : ipa;
					if (pos && pos !== "-") definition.append(part("span", "rk-lookup-pos", pos));
					definition.append(meaning);
				} else definition.textContent = value;
			} else {
				definition.textContent = "Lookup unavailable";
				action.textContent = "Retry";
				action.hidden = false;
			}
			position();
		}
		action.addEventListener("click", () => void show());
		if (automatic) {
			action.hidden = true;
			definition.setAttribute("aria-busy", "true");
			definition.textContent = "Looking up…";
			window.setTimeout(() => void show(), 180);
		}
		position();
	}
	//#endregion
	//#region src/article-reader/index.ts
	var TOOLBAR_WIDTH = 312;
	var TOOLBAR_HEIGHT = 34;
	var currentSource = null;
	var toolbar = null;
	var noteEditor = null;
	var notePanel = null;
	var pendingSelectionText = "";
	var pendingSelectionRect = null;
	var pendingNoteDraft = null;
	var pendingAnnotationId = "";
	var suppressSelectionToolbarUntil = 0;
	function readableText() {
		if (!document.body) return "";
		const clone = document.body.cloneNode(true);
		clone.querySelectorAll(".rk-annotation").forEach((annotation) => {
			annotation.replaceWith(document.createTextNode(annotation.textContent ?? ""));
		});
		clone.querySelectorAll([
			".rk-toolbar",
			".rk-note-editor",
			".rk-note-panel",
			".rk-note-bubble",
			".rk-toast",
			".rk-translation",
			".rk-page-actions",
			".rk-translate-button"
		].join(", ")).forEach((element) => element.remove());
		return clone.innerText.trim();
	}
	function shouldSkipTextNode(node) {
		const parent = node.parentElement;
		if (!parent) return true;
		return Boolean(parent.closest([
			"script",
			"style",
			"textarea",
			"input",
			"select",
			"option",
			".rk-toolbar",
			".rk-note-editor",
			".rk-note-panel",
			".rk-toast",
			".rk-translation",
			".rk-page-actions",
			".rk-translate-button"
		].join(", ")));
	}
	function rectFromDomRect(rect) {
		return {
			left: rect.left,
			top: rect.top,
			right: rect.right,
			bottom: rect.bottom,
			width: rect.width,
			height: rect.height
		};
	}
	function finalSelectionRect(range) {
		const rect = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0).at(-1) ?? range.getBoundingClientRect();
		if (rect.width === 0 && rect.height === 0) return null;
		return rectFromDomRect(rect);
	}
	function removeToolbar() {
		toolbar?.remove();
		toolbar = null;
	}
	function removeNoteEditor() {
		noteEditor?.remove();
		noteEditor = null;
	}
	function removeNotePanel() {
		notePanel?.remove();
		notePanel = null;
	}
	function showToast(message) {
		document.querySelector(".rk-toast")?.remove();
		const toast = document.createElement("div");
		toast.className = "rk-toast";
		toast.setAttribute("role", "status");
		toast.setAttribute("aria-live", "polite");
		document.body.append(toast);
		toast.textContent = message;
		window.setTimeout(() => toast.remove(), 1600);
	}
	function shouldRenderAnnotation(annotation, options = {}) {
		const normalized = normalizeAnnotationRecord(annotation);
		return normalized.styles.length > 0 || normalized.note.trim().length > 0 || options.noteMark === true;
	}
	function appendNoteBubble(after, annotation) {
		if (!annotation.note.trim()) return;
		const bubble = document.createElement("button");
		bubble.type = "button";
		bubble.className = "rk-note-bubble";
		bubble.textContent = "✎";
		bubble.title = annotation.note;
		bubble.addEventListener("click", () => {
			selectAnnotationElement(after, annotation);
			showNotePanel(annotation, bubble.getBoundingClientRect());
		});
		after.after(bubble);
	}
	function selectAnnotationElement(element, annotation) {
		const selection = window.getSelection();
		if (!selection) return;
		const range = document.createRange();
		range.selectNodeContents(element);
		selection.removeAllRanges();
		selection.addRange(range);
		pendingSelectionText = annotation.text;
		pendingSelectionRect = rectFromDomRect(element.getBoundingClientRect());
		pendingAnnotationId = annotation.id;
		suppressSelectionToolbarUntil = Date.now() + 250;
	}
	function wrapFirstTextMatch(annotation, options = {}) {
		const normalized = normalizeAnnotationRecord(annotation);
		const renderOptions = {
			...options,
			noteMark: options.noteMark ?? normalized.note.trim().length > 0
		};
		if (!normalized.text.trim() || !shouldRenderAnnotation(normalized, renderOptions)) return false;
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		let node = walker.nextNode();
		while (node) {
			if (!shouldSkipTextNode(node)) {
				const value = node.nodeValue ?? "";
				const index = value.indexOf(normalized.text);
				if (index !== -1) {
					const before = document.createTextNode(value.slice(0, index));
					const mark = document.createElement("span");
					mark.className = annotationClassName(normalized, renderOptions);
					mark.dataset.annotationId = normalized.id;
					mark.textContent = normalized.text;
					mark.addEventListener("click", (event) => {
						if (selectedText()) return;
						event.stopPropagation();
						selectAnnotationElement(mark, normalized);
						if (normalized.note.trim()) {
							showNotePanel(normalized, mark.getBoundingClientRect());
							return;
						}
						showToolbarForSelection();
					});
					const after = document.createTextNode(value.slice(index + normalized.text.length));
					node.replaceWith(before, mark, after);
					appendNoteBubble(mark, normalized);
					return true;
				}
			}
			node = walker.nextNode();
		}
		return false;
	}
	function clearRenderedAnnotations() {
		document.querySelectorAll(".rk-note-bubble").forEach((bubble) => bubble.remove());
		document.querySelectorAll(".rk-annotation").forEach((annotation) => {
			annotation.replaceWith(document.createTextNode(annotation.textContent ?? ""));
		});
		document.body.normalize();
	}
	async function captureSource() {
		const now = (/* @__PURE__ */ new Date()).toISOString();
		const url = canonicalizeUrl(location.href);
		return saveSource({
			id: await sourceIdFromUrl(url),
			url,
			title: document.title || url,
			siteName: location.hostname,
			capturedText: "",
			firstReadAt: now,
			lastReadAt: now,
			tags: ["reading/source"]
		});
	}
	async function restoreAnnotations(sourceId) {
		clearRenderedAnnotations();
		const annotations = await listAnnotations(sourceId);
		const pendingId = pendingNoteDraft?.sourceId === sourceId ? pendingNoteDraft.id : "";
		if (pendingNoteDraft?.sourceId === sourceId && !annotations.some((annotation) => annotation.id === pendingNoteDraft?.id)) annotations.push(pendingNoteDraft);
		const ordered = orderAnnotationsForRendering(annotations);
		for (const annotation of ordered) wrapFirstTextMatch(annotation, { noteMark: annotation.id === pendingId || annotation.note.trim().length > 0 });
	}
	async function rerenderCurrentAnnotations() {
		if (!currentSource) return;
		await restoreAnnotations(currentSource.id);
	}
	function selectedText() {
		return window.getSelection()?.toString().trim() ?? "";
	}
	function button(className, title, content) {
		const control = document.createElement("button");
		control.type = "button";
		control.className = className;
		control.title = title;
		if (typeof content === "string") control.textContent = content;
		else control.append(content);
		return control;
	}
	function colorDot(style) {
		const dot = document.createElement("span");
		dot.className = `rk-dot rk-dot-${style}`;
		return dot;
	}
	function eraserIcon() {
		const icon = document.createElement("span");
		icon.className = "rk-eraser-icon";
		return icon;
	}
	function wavyIcon() {
		const icon = document.createElement("span");
		icon.className = "rk-wavy-icon";
		icon.textContent = "U";
		return icon;
	}
	function divider() {
		const item = document.createElement("span");
		item.className = "rk-divider";
		return item;
	}
	function placeFloatingElement(element, rect, size) {
		const position = computeToolbarPosition({
			selectionEndRect: rect,
			toolbarSize: size,
			viewportSize: {
				width: window.innerWidth,
				height: window.innerHeight
			},
			gap: 8
		});
		element.style.left = `${position.left + window.scrollX}px`;
		element.style.top = `${position.top + window.scrollY}px`;
	}
	function showToolbarForSelection() {
		removeToolbar();
		removeNoteEditor();
		removeNotePanel();
		const selection = window.getSelection();
		const text = selectedText();
		if (!selection || selection.rangeCount === 0 || text.length === 0) {
			discardPendingNoteDraft();
			pendingSelectionText = "";
			pendingSelectionRect = null;
			pendingAnnotationId = "";
			return;
		}
		const range = selection.getRangeAt(0);
		if ((range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest("textarea, input, [contenteditable]:not([contenteditable=\"false\"])")) return;
		const rect = finalSelectionRect(range);
		if (!rect) return;
		const isAnnotationClickSelection = Boolean(pendingAnnotationId && Date.now() < suppressSelectionToolbarUntil && text === pendingSelectionText);
		if (!isAnnotationClickSelection) pendingAnnotationId = "";
		pendingSelectionText = text;
		pendingSelectionRect = rect;
		toolbar = document.createElement("div");
		toolbar.className = "rk-toolbar";
		toolbar.addEventListener("mousedown", (event) => {
			event.preventDefault();
		});
		for (const style of [
			"yellow",
			"blue",
			"pink"
		]) {
			const control = button("rk-tool", style, colorDot(style));
			control.addEventListener("click", () => {
				runExtensionTask(() => toggleStyleForSelection(style));
			});
			toolbar.append(control);
		}
		toolbar.append(divider());
		const underline = button("rk-tool", "Underline", "U");
		underline.classList.add("rk-underline-tool");
		underline.addEventListener("click", () => {
			runExtensionTask(() => toggleStyleForSelection("underline"));
		});
		toolbar.append(underline);
		const wavy = button("rk-tool rk-wavy-tool", "Wavy underline", wavyIcon());
		wavy.addEventListener("click", () => {
			runExtensionTask(() => toggleStyleForSelection("wavy"));
		});
		toolbar.append(wavy, divider());
		const note = button("rk-tool rk-pen-tool", "Note", "✎");
		note.addEventListener("click", () => {
			if (pendingSelectionRect) runExtensionTask(() => showNoteEditor(null, pendingSelectionRect));
		});
		toolbar.append(note);
		const clear = button("rk-tool rk-clear-tool", "Clear selected", eraserIcon());
		clear.addEventListener("click", () => {
			runExtensionTask(clearAnnotationForSelection);
		});
		toolbar.append(clear);
		const save = button("rk-save-tool", "Save excerpt", "Save");
		save.addEventListener("click", () => {
			runExtensionTask(saveExcerptFromSelection);
		});
		toolbar.append(save);
		document.body.append(toolbar);
		const term = selectedTerm(range, text, translationsVisible && !isAnnotationClickSelection);
		if (term) mountLookup(toolbar, rect, term, requestTranslations);
		else placeFloatingElement(toolbar, rect, {
			width: TOOLBAR_WIDTH,
			height: TOOLBAR_HEIGHT
		});
	}
	async function buildAnnotation(styles = [], note = "") {
		if (!currentSource || !pendingSelectionText) return null;
		const now = (/* @__PURE__ */ new Date()).toISOString();
		const context = getContextForText(readableText(), pendingSelectionText);
		return createAnnotationRecord({
			sourceId: currentSource.id,
			text: pendingSelectionText,
			prefix: context.prefix,
			suffix: context.suffix,
			styles,
			note,
			createdAt: now
		});
	}
	async function findStoredAnnotation(draft) {
		const annotations = await listAnnotations(draft.sourceId);
		if (pendingAnnotationId) {
			const selected = annotations.find((annotation) => annotation.id === pendingAnnotationId);
			if (selected) return selected;
		}
		return annotations.find((annotation) => annotation.id === draft.id) ?? null;
	}
	async function saveOrDeleteAnnotation(annotation) {
		const normalized = normalizeAnnotationRecord(annotation);
		if (normalized.styles.length === 0 && !normalized.note.trim() && !normalized.savedAsExcerpt) {
			await deleteAnnotation(normalized.sourceId, normalized.id);
			return null;
		}
		return saveAnnotation(normalized);
	}
	function resetPendingSelection() {
		window.getSelection()?.removeAllRanges();
		pendingSelectionText = "";
		pendingSelectionRect = null;
		pendingNoteDraft = null;
		pendingAnnotationId = "";
		removeToolbar();
		removeNoteEditor();
		removeNotePanel();
	}
	async function toggleStyleForSelection(style) {
		const draft = await buildAnnotation();
		if (!draft) return null;
		const saved = await saveOrDeleteAnnotation(toggleAnnotationStyle(await findStoredAnnotation(draft) ?? draft, style));
		if (saved?.styles.includes(style)) countUse(style === "underline" || style === "wavy" ? "underline" : "highlight");
		await rerenderCurrentAnnotations();
		resetPendingSelection();
		return saved;
	}
	async function clearAnnotationForSelection() {
		const draft = await buildAnnotation();
		if (!draft) return;
		const existing = await findStoredAnnotation(draft);
		if (existing) {
			await saveOrDeleteAnnotation(clearAnnotationMarkup(existing));
			await rerenderCurrentAnnotations();
			showToast("Cleared");
		}
		resetPendingSelection();
	}
	async function clearAllAnnotationsForCurrentPage() {
		if (!currentSource) return;
		await deleteAnnotations(currentSource.id);
		clearRenderedAnnotations();
		resetPendingSelection();
		showToast("Cleared");
	}
	function discardPendingNoteDraft() {
		if (!pendingNoteDraft) return;
		pendingNoteDraft = null;
		runExtensionTask(rerenderCurrentAnnotations);
	}
	async function deleteNoteFromAnnotation(annotation) {
		await saveOrDeleteAnnotation({
			...(await listAnnotations(annotation.sourceId)).find((item) => item.id === annotation.id) ?? annotation,
			note: "",
			updatedAt: (/* @__PURE__ */ new Date()).toISOString()
		});
		removeNotePanel();
		await rerenderCurrentAnnotations();
		resetPendingSelection();
		showToast("Note deleted");
	}
	function showNotePanel(annotation, rect) {
		removeToolbar();
		removeNoteEditor();
		removeNotePanel();
		const normalized = normalizeAnnotationRecord(annotation);
		const normalizedRect = "toJSON" in rect ? rectFromDomRect(rect) : rect;
		notePanel = document.createElement("div");
		notePanel.className = "rk-note-panel";
		const noteText = document.createElement("div");
		noteText.className = "rk-note-panel-text";
		noteText.textContent = normalized.note.trim() || "No note";
		const actions = document.createElement("div");
		actions.className = "rk-note-panel-actions";
		const edit = button("rk-note-panel-button", "Edit note", "✎");
		edit.addEventListener("click", () => {
			runExtensionTask(() => showNoteEditor(normalized, normalizedRect));
		});
		const remove = button("rk-note-panel-button rk-note-panel-delete", "Delete note", "⌫");
		remove.addEventListener("click", () => {
			runExtensionTask(() => deleteNoteFromAnnotation(normalized));
		});
		actions.append(edit, remove);
		notePanel.append(noteText, actions);
		document.body.append(notePanel);
		placeFloatingElement(notePanel, normalizedRect, {
			width: notePanel.offsetWidth || 260,
			height: notePanel.offsetHeight || 92
		});
	}
	async function showNoteEditor(annotation, rect) {
		removeNoteEditor();
		removeNotePanel();
		const normalizedRect = "toJSON" in rect ? rectFromDomRect(rect) : rect;
		const draft = annotation ?? await buildAnnotation();
		if (!annotation && draft) {
			pendingNoteDraft = draft;
			await rerenderCurrentAnnotations();
		}
		noteEditor = document.createElement("div");
		noteEditor.className = "rk-note-editor";
		const textarea = document.createElement("textarea");
		textarea.placeholder = "Note";
		textarea.value = draft?.note ?? "";
		const done = document.createElement("button");
		done.type = "button";
		done.textContent = "Done";
		done.addEventListener("click", () => {
			runExtensionTask(async () => {
				if (draft) await saveOrDeleteAnnotation({
					...await findStoredAnnotation(draft) ?? draft,
					note: textarea.value,
					updatedAt: (/* @__PURE__ */ new Date()).toISOString()
				});
				else {
					const nextDraft = await buildAnnotation([], textarea.value);
					if (nextDraft) await saveOrDeleteAnnotation({
						...await findStoredAnnotation(nextDraft) ?? nextDraft,
						note: textarea.value,
						updatedAt: (/* @__PURE__ */ new Date()).toISOString()
					});
				}
				if (textarea.value.trim()) countUse("annotation");
				pendingNoteDraft = null;
				await rerenderCurrentAnnotations();
				resetPendingSelection();
			});
		});
		noteEditor.append(textarea, done);
		document.body.append(noteEditor);
		placeFloatingElement(noteEditor, normalizedRect, {
			width: 220,
			height: 132
		});
		textarea.focus();
	}
	async function syncExcerpt(excerpt) {
		try {
			const data = await chrome.runtime.sendMessage({
				action: "syncArticleExcerpt",
				excerpt
			});
			if (!data.success) return "saved";
			if (data.notion === "synced") return "synced";
			return data.obsidian === "synced" ? "obsidian_only" : "saved";
		} catch {
			return "saved";
		}
	}
	async function saveExcerptFromSelection() {
		const draft = await buildAnnotation();
		if (!draft || !currentSource) return;
		const annotation = await saveOrDeleteAnnotation({
			...await findStoredAnnotation(draft) ?? draft,
			savedAsExcerpt: true,
			updatedAt: (/* @__PURE__ */ new Date()).toISOString()
		});
		if (!annotation) return;
		const excerpt = createExcerptFromAnnotation(annotation, {
			title: currentSource.title,
			url: currentSource.url
		});
		await saveExcerpt(excerpt);
		countUse("excerpt");
		const syncStatus = await syncExcerpt(excerpt);
		showToast(syncStatus === "synced" ? "Synced" : syncStatus === "obsidian_only" ? "Obsidian synced" : "Saved");
		resetPendingSelection();
	}
	function insertTranslationAfter(element, text) {
		const translation = ensureTranslationElement(element);
		translation.hidden = !translationsVisible;
		translation.textContent = text;
		translation.classList.remove("rk-translation-pending", "rk-translation-error");
	}
	function markTranslationPending(element) {
		const translation = ensureTranslationElement(element);
		translation.hidden = !translationsVisible;
		translation.classList.remove("rk-translation-error");
		translation.classList.add("rk-translation-pending");
		translation.textContent = "Translating...";
	}
	function markTranslationError(element) {
		const translation = translationElement(element);
		if (!translation) return;
		translation.classList.remove("rk-translation-pending");
		translation.classList.add("rk-translation-error");
		translation.textContent = "Translation paused. Tap Translate to retry.";
	}
	function collectTranslationBlocks(sourceId) {
		return collectPageTranslationBlocks(sourceId);
	}
	async function requestTranslations(paragraphs, context, signal) {
		if (onX && !canTranslateX()) return null;
		const requestId = signal ? crypto.randomUUID() : void 0;
		let timeoutId;
		let cancel;
		try {
			const timeout = new Promise((_resolve, reject) => {
				cancel = () => {
					reject(/* @__PURE__ */ new Error("Translation stopped"));
					if (requestId) runExtensionTask(() => chrome.runtime.sendMessage({
						action: "cancelArticleTranslation",
						requestId
					}));
				};
				signal?.addEventListener("abort", cancel, { once: true });
				timeoutId = window.setTimeout(cancel, signal ? 25e3 : 13e4);
			});
			const data = await Promise.race([timeout, chrome.runtime.sendMessage({
				action: "translateArticle",
				...requestId ? { requestId } : {},
				payload: context !== void 0 ? {
					mode: "lookup",
					source: { context },
					paragraphs
				} : {
					source: {
						title: document.title,
						url: canonicalizeUrl(location.href)
					},
					paragraphs
				}
			})]);
			if (!data.success) return null;
			if (!Array.isArray(data.translations) || data.translations.length !== paragraphs.length) return null;
			return data.translations.map((value) => isUsableTranslationText(value) ? value.trim() : "");
		} catch {
			return null;
		} finally {
			window.clearTimeout(timeoutId);
			if (cancel) signal?.removeEventListener("abort", cancel);
		}
	}
	async function translateBatchWithFallback(batch) {
		const translations = await requestTranslations(batch.map((item) => item.text)) ?? batch.map(() => "");
		if (batch.length === 1) return translations;
		for (let index = 0; index < batch.length; index += 1) {
			if (!translationsVisible) break;
			if (!isUsableTranslationText(translations[index])) {
				const [translation] = await requestTranslations([batch[index].text]) ?? [];
				translations[index] = translation ?? "";
			}
		}
		return translations;
	}
	var activeTranslation = null;
	var translationsVisible = false;
	var xTranslations;
	function updateTranslationControls() {
		const toggle = document.querySelector(".rk-page-actions-toggle");
		if (!toggle) return;
		toggle.setAttribute("aria-pressed", String(translationsVisible));
		const busy = xTranslations?.busy ?? Boolean(activeTranslation);
		toggle.setAttribute("aria-busy", String(translationsVisible && busy));
		const hasTranslation = Boolean(document.querySelector(".rk-translation:not([hidden], .rk-translation-pending, .rk-translation-error)"));
		const failed = translationsVisible && !busy && !hasTranslation && (!onX || !!document.querySelector(".rk-translation-error"));
		toggle.classList.toggle("rk-failed", failed);
		if (failed) toggle.title = "Translation unavailable · open More to retry";
		else if (!translationsVisible) toggle.title = "Show translations — keep notes and highlights";
		else if (onX) toggle.title = "Bilingual reading on · select a word to look it up";
		else toggle.title = activeTranslation ? "Translating — click to show original" : "Hide translations — keep notes and highlights";
	}
	function setTranslationsVisible(visible) {
		translationsVisible = visible;
		if (onX) {
			if (!visible) {
				xTranslations?.stop();
				xTranslations = void 0;
			}
			updateTranslationControls();
			return;
		}
		document.querySelectorAll(".rk-translation").forEach((node) => {
			node.hidden = !visible;
		});
		updateTranslationControls();
	}
	function togglePageTranslation() {
		if (translationsVisible) {
			setTranslationsVisible(false);
			showToast("Original view · notes and highlights kept");
		} else runExtensionTask(translatePage);
	}
	function translatePage() {
		if (!translationsVisible) countUse(onX ? "xRead" : "webRead");
		else countUse("retryMenu");
		setTranslationsVisible(true);
		if (onX) {
			xTranslations ??= new XTranslations(async (text, signal) => (await requestTranslations([text], void 0, signal))?.[0], updateTranslationControls);
			return xTranslations.translate();
		}
		if (!activeTranslation) activeTranslation = translatePageOnce().finally(() => {
			activeTranslation = null;
			updateTranslationControls();
		});
		updateTranslationControls();
		return activeTranslation;
	}
	async function translatePageOnce() {
		if (!currentSource) currentSource = await captureSource();
		const source = currentSource;
		const blocks = collectTranslationBlocks(source.id);
		if (blocks.length === 0) {
			setTranslationsVisible(false);
			showToast("Nothing to translate");
			return;
		}
		const cached = await listTranslations(source.id);
		if (!translationsVisible) return;
		const cachedByKey = new Map(cached.filter((translation) => isUsableTranslationText(translation.translation)).map((translation) => [translation.textHash, translation]));
		const cachedKeys = new Set(cachedByKey.keys());
		const cachedBlockCount = blocks.filter((block) => cachedByKey.has(block.key)).length;
		for (const block of blocks) {
			const translation = cachedByKey.get(block.key)?.translation;
			if (translation) insertTranslationAfter(block.element, translation);
		}
		const batches = createTranslationBatches(uniqueTranslationBlocks(blocks), cachedKeys, {
			firstBatchSize: 1,
			batchSize: 3
		});
		if (batches.length === 0) {
			showToast("Translated");
			return;
		}
		showToast(cachedBlockCount > 0 ? "Continuing translation" : "Translating");
		let translatedCount = cachedBlockCount;
		for (const batch of batches) {
			if (!translationsVisible) break;
			const batchKeys = new Set(batch.map((item) => item.key));
			const occurrences = blocks.filter((item) => batchKeys.has(item.key) && item.element.isConnected);
			occurrences.forEach((item) => markTranslationPending(item.element));
			const translations = await translateBatchWithFallback(batch);
			const records = [];
			translations.forEach((translation, index) => {
				const block = batch[index];
				if (!block || !isUsableTranslationText(translation)) return;
				occurrences.filter((item) => item.key === block.key).forEach((item) => {
					insertTranslationAfter(item.element, translation);
				});
				records.push(createTranslationRecord({
					sourceId: source.id,
					text: block.text,
					translation
				}));
			});
			if (records.length > 0) {
				await saveTranslations(source.id, records);
				const savedKeys = new Set(records.map((record) => record.textHash));
				translatedCount += occurrences.filter((item) => savedKeys.has(item.key)).length;
			}
			batch.forEach((item, index) => {
				if (!isUsableTranslationText(translations[index])) occurrences.filter((block) => block.key === item.key).forEach((block) => markTranslationError(block.element));
			});
		}
		if (!translationsVisible) return;
		if (translatedCount > 0) showToast(`Translated ${Math.min(translatedCount, blocks.length)}/${blocks.length}`);
		else showToast("Translation unavailable · open More to retry");
	}
	function actionIcon(path) {
		const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("aria-hidden", "true");
		const line = document.createElementNS(svg.namespaceURI, "path");
		line.setAttribute("d", path);
		svg.append(line);
		return svg;
	}
	function injectPageActions() {
		if (document.querySelector(".rk-page-actions")) return;
		const actions = document.createElement("div");
		actions.className = "rk-page-actions";
		const toggle = document.createElement("button");
		toggle.type = "button";
		toggle.className = "rk-page-actions-toggle";
		toggle.append(actionIcon("M3 5h12M9 3v2M12.5 5c-.8 4.9-4.4 9.2-9 11M5.5 8c1 2.7 3.3 5.2 6 6.7M12 21l4.7-11L21 21M13.7 17h5.6"));
		toggle.setAttribute("aria-label", "Page translation");
		toggle.setAttribute("aria-pressed", "false");
		toggle.addEventListener("click", togglePageTranslation);
		const tools = document.createElement("button");
		tools.type = "button";
		tools.className = "rk-page-tools-toggle";
		tools.append(actionIcon("m6 9 6 6 6-6"));
		tools.title = "More page tools";
		tools.setAttribute("aria-label", "More page tools");
		tools.setAttribute("aria-expanded", "false");
		const menu = document.createElement("div");
		menu.className = "rk-page-actions-menu";
		function closePageActionsMenu() {
			actions.classList.remove("is-open");
			tools.setAttribute("aria-expanded", "false");
		}
		const translate = document.createElement("button");
		translate.type = "button";
		translate.className = "rk-translate-button";
		translate.textContent = "Retry translation";
		translate.addEventListener("click", () => {
			closePageActionsMenu();
			runExtensionTask(translatePage);
		});
		const clearAll = document.createElement("button");
		clearAll.type = "button";
		clearAll.className = "rk-clear-all-button";
		clearAll.textContent = "Delete page annotations…";
		clearAll.addEventListener("click", () => {
			closePageActionsMenu();
			if (window.confirm("Delete all notes and highlights saved for this page? Translations and notes on other pages will be kept. This cannot be undone.")) runExtensionTask(clearAllAnnotationsForCurrentPage);
		});
		tools.addEventListener("click", () => {
			const open = actions.classList.toggle("is-open");
			tools.setAttribute("aria-expanded", String(open));
		});
		const usage = button("rk-usage", "Local activity and diagnostics", "My usage");
		usage.addEventListener("click", (event) => {
			closePageActionsMenu();
			if (event.isTrusted) runExtensionTask(() => chrome.runtime.sendMessage({ action: "openUsage" }));
		});
		menu.append(translate, usage, clearAll);
		const launcher = document.createElement("div");
		launcher.className = "rk-launcher";
		launcher.append(toggle, tools);
		actions.append(launcher, menu);
		document.body.append(actions);
		updateTranslationControls();
		actions.addEventListener("keydown", (event) => {
			if (event.key === "Escape") {
				closePageActionsMenu();
				tools.focus();
			}
		});
		document.addEventListener("pointerdown", (event) => {
			if (!actions.contains(event.target)) closePageActionsMenu();
		});
	}
	async function bootstrap() {
		if (!document.body || location.protocol.startsWith("chrome") || location.hostname === "youtube.com" || location.hostname.endsWith(".youtube.com")) return;
		currentSource = await captureSource();
		injectPageActions();
		await restoreAnnotations(currentSource.id);
		document.addEventListener("mouseup", (event) => {
			const target = event.target;
			if (target?.closest?.(".rk-toolbar, .rk-note-editor, .rk-note-panel, .rk-note-bubble")) return;
			const annotationMark = target?.closest?.(".rk-annotation");
			window.setTimeout(() => {
				if (Date.now() < suppressSelectionToolbarUntil) return;
				if (annotationMark && !selectedText()) return;
				showToolbarForSelection();
			}, 0);
		});
		document.addEventListener("keyup", (event) => {
			if (event.key === "Escape") {
				discardPendingNoteDraft();
				removeToolbar();
				removeNoteEditor();
				removeNotePanel();
				return;
			}
			if (event.target?.closest?.(".rk-toolbar, .rk-note-editor, .rk-note-panel")) return;
			if (event.key === "Shift" || event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") window.setTimeout(showToolbarForSelection, 0);
		});
		document.addEventListener("scroll", () => {
			discardPendingNoteDraft();
			removeToolbar();
			removeNoteEditor();
			removeNotePanel();
		}, { passive: true });
		chrome.runtime.onMessage.addListener((message) => {
			if (message?.type === "rk:translate-page") runExtensionTask(translatePage);
		});
	}
	runExtensionTask(bootstrap);
	//#endregion
})();
