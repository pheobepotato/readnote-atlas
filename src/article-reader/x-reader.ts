import { countUse, forgetTranslation } from "./usage";
import type { PageTranslationBlock } from "./translation-dom";
import { translationBlockKey } from "./translation";

export const onX = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
export const xCacheId = "x-reading-v1";

const tweet = '[data-testid="tweetText"]';
const draft = '.public-DraftStyleDefault-block, [data-block="true"]';
const rich = '[data-testid="twitter-article-rich-text-view"]';
const roots = [
  tweet, '[data-testid="twitter-article-title"]', '[data-testid="UserDescription"]',
  draft, `${rich} :is(p, li, blockquote, h1, h2, h3, h4, [role="paragraph"])`
].join(", ");
const skip = [
  'nav', 'aside', 'footer', 'button', 'input', 'textarea', 'select', 'time', 'pre', 'code',
  'script', 'style', 'svg', '[hidden]', '[inert]', '[aria-hidden="true"]',
  '[role="button"]', '[role="navigation"]', '[role="menu"]', '[role="dialog"]',
  '[contenteditable]:not([contenteditable="false"])', '[data-testid="sidebarColumn"]',
  '[data-testid="User-Name"]', '[data-testid="tweet-text-show-more-link"]',
  '.rk-translation', '.rk-note-bubble', '.rk-note-editor'
].join(", ");

function needsChinese(text: string): boolean {
  const prose = text.replace(/(?:https?:\/\/|www\.)\S+|[@#$][\p{L}\d_]+/gu, "");
  const latin = prose.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const han = prose.match(/\p{Script=Han}/gu)?.length ?? 0;
  return latin > 0 && latin > han * 2;
}

type Paragraph = { text: string; range: Range; after?: Node; offset?: number };

// X can put a whole thread-length post in one text node, or split a single
// sentence across links, emoji and spans. Only real line breaks end a line.
function paragraphs(root: HTMLElement): Paragraph[] {
  const lines: Paragraph[] = [];
  let text = "";
  const spans: { node: Text; start: number; end: number; offset: number }[] = [];
  function add(node: Text, offset: number, end: number) {
    if (end <= offset) return;
    spans.push({ node, start: text.length, end: text.length + end - offset, offset });
    text += node.data.slice(offset, end);
  }
  function finish(after?: Node, offset?: number) {
    let start = 0;
    const emit = (end: number, anchor?: Node, position?: number) => {
      const line = text.slice(start, end).replace(/\s+/g, " ").trim();
      const first = spans.find(span => span.end > start);
      const last = spans.find(span => span.start < end && span.end >= end) ?? spans.at(-1);
      if (first && last && needsChinese(line)) {
        const range = document.createRange();
        range.setStart(first.node, first.offset + Math.max(0, start - first.start));
        range.setEnd(last.node, last.offset + Math.min(last.end, end) - last.start);
        lines.push({ text: line, range, after: anchor, offset: position });
      }
      start = end;
    };
    // Don't break links or cut a sentence just to fit a fixed character count.
    if (text.length > 320) {
      const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
      for (const { index } of sentences.segment(text)) {
        if (index - start < 150 || text.length - index < 60) continue;
        const span = spans.find(part => part.start < index && part.end >= index);
        if (!span || span.node.parentElement?.closest("a, .rk-annotation")) continue;
        emit(index, span.node, span.offset + index - span.start);
      }
    }
    emit(text.length, after, offset);
    text = "";
    spans.length = 0;
  }
  function read(node: Node) {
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

const focusName = "rk-x-original";
let focused: HTMLElement | undefined;

function clearFocus(slot: HTMLElement) {
  if (focused !== slot) return;
  CSS.highlights.delete(focusName);
  focused = undefined;
}

type Group = { blocks: PageTranslationBlock[]; dispose: () => void };

function prepare(root: HTMLElement): Group {
  const blocks: PageTranslationBlock[] = [];
  const undo: Array<() => void> = [];
  const style = getComputedStyle(root);
  const clamp = parseInt(style.webkitLineClamp, 10) > 0;
  // Insert from the end to preserve earlier offsets and the site's link nodes.
  const lines = paragraphs(root);
  for (const { text, after, offset } of [...lines].reverse()) {
    const slot = document.createElement("span");
    slot.className = "rk-translation";
    slot.dataset.rkX = "";
    slot.hidden = true;
    slot.lang = "zh-CN";
    slot.dir = "ltr";
    slot.translate = false;
    blocks.unshift({ element: slot, text, key: translationBlockKey(xCacheId, text) });
    if (clamp) {
      // The native line clamp would otherwise hide both the ending and Show more.
      slot.style.color = style.color;
      root.after(slot);
    } else if (after?.parentElement && !after.parentElement.closest("a, .rk-annotation")) {
      if (after instanceof Text && offset && offset < after.length) {
        const tail = after.splitText(offset);
        const prefix = after.data;
        undo.push(() => {
          // React may have replaced the original text while we were translating.
          if (after.nextSibling !== tail) return;
          if (after.data === prefix) after.appendData(tail.data);
          tail.remove();
        });
      }
      after.parentElement.insertBefore(slot, after.nextSibling);
    } else {
      root.append(slot);
    }
  }
  // Live ranges follow splitText. At an exact split the start can stay on
  // the preceding text node, so exclude the previous translation explicitly.
  if (window.CSS?.highlights) {
    blocks.forEach(({ element }, index) => {
      const { range } = lines[index];
      const previous = blocks[index - 1]?.element;
      if (previous && range.intersectsNode(previous)) range.setStartAfter(previous);
      let dwell: number | undefined;
      const stopDwell = () => window.clearTimeout(dwell);
      undo.push(stopDwell);
      element.addEventListener("pointerenter", () => {
        if (!element.matches(".rk-translation-pending, .rk-translation-error")) {
          dwell = window.setTimeout(() => {
            if (element.isConnected && document.visibilityState === "visible") countUse("xHover");
          }, 700);
        }
        focused = element;
        CSS.highlights.set(focusName, new Highlight(range));
      });
      element.addEventListener("pointerleave", () => { stopDwell(); clearFocus(element); });
    });
  }
  return {
    blocks,
    dispose() {
      blocks.forEach(({ element }) => {
        clearFocus(element);
        forgetTranslation(element);
        element.remove();
      });
      undo.reverse().forEach(restore => restore());
    }
  };
}

// Keep only mounted posts. Discard slots on edits so a late model response
// cannot land on a different post in a recycled timeline cell.
const mounted = new Map<HTMLElement, Group>();
let observer: MutationObserver | undefined;
let timer: number | undefined;

function observe() {
  observer?.observe(document.body, {
    childList: true, subtree: true, characterData: true, attributeFilter: ["style", "hidden", "aria-hidden"]
  });
}

export function watchX(refresh: () => void) {
  if (observer) return;
  const schedule = () => {
    if (timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      refresh();
    }, 160);
  };
  observer = new MutationObserver(changes => {
    const dirty = new Set<HTMLElement>();
    let changed = false;
    for (const change of changes) {
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      if (!target || target.closest(".rk-translation, .rk-page-actions, .rk-toast")) continue;
      const root = target.closest<HTMLElement>(roots);
      if (root && (change.type !== "attributes" || root === target)) dirty.add(root);
      for (const node of [...change.addedNodes, ...change.removedNodes]) {
        if (node instanceof HTMLElement && (node.matches(roots) || node.querySelector(roots))) changed = true;
      }
    }
    if (!changed && !dirty.size) return;
    observer?.disconnect();
    for (const [root, group] of mounted) {
      if (!root.isConnected || dirty.has(root)) {
        group.dispose();
        mounted.delete(root);
      }
    }
    observe();
    schedule();
  });
  observe();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  return () => {
    observer?.disconnect();
    observer = undefined;
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.clearTimeout(timer);
    timer = undefined;
    mounted.forEach(group => group.dispose());
    mounted.clear();
  };
}

export function canTranslateX(): boolean {
  return !/^\/(messages|i\/chat|chat|compose)(\/|$)/.test(location.pathname);
}

export function collectXBlocks(retry: boolean): PageTranslationBlock[] {
  if (!canTranslateX()) return [];
  const focused: PageTranslationBlock[] = [];
  const status = location.pathname.match(/\/status\/(\d+)/)?.[1];
  const visible: PageTranslationBlock[] = [];
  const nearby: PageTranslationBlock[] = [];
  let candidates = document.querySelectorAll<HTMLElement>(roots);
  // Older standalone articles have plain divs, without Draft.js markers.
  if (!candidates.length && /\/(status|i\/article)\//.test(location.pathname) && !document.querySelector('[data-testid="tweet"]')) {
    candidates = document.querySelectorAll<HTMLElement>('article:not([data-testid]) > :is(div,p,h1,h2,[role="paragraph"])');
  }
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
      const article = root.closest('article');
      const main = status && article?.querySelector('time')?.closest('a')?.pathname.endsWith('/status/' + status);
      const queue = !inView ? nearby : main ? focused : visible;
      for (const block of group.blocks) {
        const slot = block.element;
        if (!slot.textContent || slot.classList.contains("rk-translation-pending") ||
            (retry && slot.classList.contains("rk-translation-error"))) queue.push(block);
      }
    }
  } finally {
    observe();
  }
  return focused.concat(visible, nearby);
}

export function isXReadingText(element: Element): boolean {
  return Boolean(element.closest(roots)) && !element.closest(skip);
}
