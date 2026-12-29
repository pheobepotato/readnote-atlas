import { countUse } from "./usage";
import type { RectLike } from "./positioning";
import { canTranslateX, isXReadingText, onX } from "./x-reader";

type Lookup = { term: string; context: string; automatic: boolean };
type Request = (paragraphs: string[], context: string) => Promise<string[] | null>;

const cache = new Map<string, Promise<string>>();
const word = /^[a-z]+(?:['’\u2010\u2011-][a-z]+)*$/i;

export function selectedTerm(range: Range, text: string, bilingual: boolean): Lookup | null {
  const term = text.replace(/^[“‘"'(]+|[”’"').,;:!?]+$/g, "").trim();
  const words = term.split(/\s+/);
  if (term.length > 64 || words.length > 5 || !words.every(part => word.test(part))) return null;
  const node = range.startContainer;
  const parent = node instanceof Element ? node : node.parentElement;
  if (!parent || (onX && (!canTranslateX() || !isXReadingText(parent)))) return null;
  if (parent.closest('input, textarea, [contenteditable]:not([contenteditable="false"]), pre, code, .rk-translation, .rk-toolbar, .rk-note-editor, .rk-note-panel, .rk-page-actions')) return null;

  // Keep the local sentence only. Don't include the page URL, title or neighboring posts.
  let context = "";
  if (node instanceof Text && node === range.endContainer) {
    const start = range.startOffset;
    const fragment = node.data.slice(Math.max(0, start - 140), range.endOffset + 140);
    const index = Math.min(140, start);
    const segments = new Intl.Segmenter("en", { granularity: "sentence" }).segment(fragment);
    context = segments.containing(index)?.segment.trim() ?? "";
  }
  return { term, context, automatic: onX && bilingual && words.length === 1 };
}

function lookup({ term, context }: Lookup, request: Request): Promise<string> {
  const key = JSON.stringify([term, context]);
  const known = cache.get(key);
  if (known) return known;
  const job = request([term], context).then(values => values?.[0] ?? "").catch(() => "");
  cache.set(key, job);
  if (cache.size > 100) cache.delete(cache.keys().next().value!);
  void job.then(result => { if (!result && cache.get(key) === job) cache.delete(key); });
  return job;
}

function part<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

// Keep the annotation actions in the same popover and preserve the browser selection.
export function mountLookup(toolbar: HTMLElement, rect: RectLike, selection: Lookup, request: Request) {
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
    countUse(onX ? (automatic && action.textContent !== "Retry" ? "xAuto" : "xLookup") : "webLookup");
    const value = await lookup(selection, request);
    if (!toolbar.isConnected) return;
    definition.setAttribute("aria-busy", "false");
    definition.replaceChildren();
    if (value) {
      // An older companion may return just a plain Chinese translation.
      const fields = value.split("|").map(field => field.trim());
      if (fields.length === 3 && fields[2]) {
        const [ipa, pos, meaning] = fields;
        phonetic.textContent = ipa === "-" ? "" : ipa;
        if (pos && pos !== "-") definition.append(part("span", "rk-lookup-pos", pos));
        definition.append(meaning);
      } else {
        definition.textContent = value;
      }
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
