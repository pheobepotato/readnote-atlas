import { countUse, observeTranslation } from "./usage";
import { runExtensionTask } from "../shared/extension-lifecycle";
import { listTranslations, saveTranslations } from "../shared/storage";
import { createTranslationRecord, isUsableTranslationText, type TranslationBlock } from "./translation";
import { canTranslateX, collectXBlocks, watchX, xCacheId } from "./x-reader";

type Job = TranslationBlock & { slots: Set<HTMLElement> };
type Running = Job & { controller: AbortController; slow: boolean };
type Request = (text: string, signal: AbortSignal) => Promise<string | undefined>;

const concurrency = 3;
const cacheLimit = 500;
// Storage merges via read-modify-write. Serialize only the writes, never the
// network requests, even if the user quickly switches off and back on.
let writes = Promise.resolve();

function render(slot: HTMLElement, text: string, state?: "pending" | "error", retry?: () => void) {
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
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    countUse("retryX");
    retry();
  });
  slot.append(button);
}

export class XTranslations {
  private queued = new Map<string, Job>();
  private running = new Map<string, Running>();
  private cache = new Map<string, string>();
  private closed = false;
  private ready = writes.then(async () => {
    for (const record of await listTranslations(xCacheId)) {
      if (isUsableTranslationText(record.translation)) this.cache.set(record.textHash, record.translation);
    }
  });
  private unwatch = watchX(() => runExtensionTask(() => this.scan(false)));
  private drained?: () => void;
  private idle = Promise.resolve();

  constructor(private request: Request, private updateControls: () => void) {}

  get busy() { return this.running.size > 0; }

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

  private async scan(retry: boolean) {
    await this.ready;
    if (this.closed) return;
    // Rebuild only unstarted work in viewport order. A slow paragraph must
    // never block newly mounted posts or cause duplicate requests on scroll.
    this.queued.clear();
    for (const {key, text, element} of collectXBlocks(retry)) {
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
        job = {key, text, slots: new Set()};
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

  private retry(job: Job) {
    if (this.closed || !canTranslateX()) return;
    const active = this.running.get(job.key);
    if (active && active !== job) return;
    active?.controller.abort();
    for (const slot of job.slots) render(slot, "Queued", "pending");
    this.queued = new Map([[job.key, job], ...this.queued]);
    this.pump();
  }

  private pending(job: Running, slot: HTMLElement) {
    if (job.slow) render(slot, "Still translating", "pending", () => this.retry(job));
    else render(slot, "Translating…", "pending");
  }

  private pump() {
    if (this.closed) return;
    if (!canTranslateX()) this.queued.clear();
    for (const [key, job] of this.queued) {
      if (this.running.size >= concurrency) break;
      if (this.running.has(key)) continue;
      this.queued.delete(key);
      if (![...job.slots].some(slot => slot.isConnected)) continue;
      if (!this.drained) this.idle = new Promise(resolve => { this.drained = resolve; });
      const active = { ...job, controller: new AbortController(), slow: false };
      this.running.set(key, active);
      runExtensionTask(() => this.run(active));
    }
    if (!this.busy) {
      this.drained?.();
      this.drained = undefined;
    }
    this.updateControls();
  }

  private async run(job: Running) {
    const {key, text, slots, controller} = job;
    for (const slot of slots) this.pending(job, slot);
    const timer = window.setTimeout(() => {
      job.slow = true;
      for (const slot of slots) this.pending(job, slot);
    }, 6000);
    try {
      const translation = await this.request(text, controller.signal);
      if (controller.signal.aborted || !canTranslateX()) return;
      if (!translation) {
        for (const slot of slots) render(slot, "Translation paused", "error", () => this.retry(job));
        return;
      }
      for (const slot of slots) render(slot, translation);
      this.cache.set(key, translation);
      if (this.cache.size > cacheLimit) this.cache.delete(this.cache.keys().next().value!);
      const record = createTranslationRecord({sourceId: xCacheId, text, translation});
      writes = writes.then(async () => {
        await saveTranslations(xCacheId, [record], cacheLimit);
      }).catch(() => { /* A storage failure must not stall visible translations. */ });
    } finally {
      window.clearTimeout(timer);
      this.running.delete(key);
      this.pump();
    }
  }
}
