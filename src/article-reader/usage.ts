// Only fixed event names cross the boundary. The worker checks consent and
// rejects unknown counters. Reading must still work during extension reloads.
export function countUse(id: string) {
  try {
    if (chrome.runtime?.id) void chrome.runtime.sendMessage({action: "usageEvent", id}).catch(() => {});
  } catch { /* extension unloaded */ }
}

// Count exposure once per mounted translation, not every prefetch on scroll.
const pending = new Map<Element, number>();
const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
  for (const entry of entries) {
    const element = entry.target;
    clearTimeout(pending.get(element));
    pending.delete(element);
    if (!entry.isIntersecting) continue;
    pending.set(element, window.setTimeout(() => {
      pending.delete(element);
      if (element.isConnected && document.visibilityState === "visible") countUse("xSeen");
      observer?.unobserve(element);
    }, 1500));
  }
});

export function observeTranslation(element: Element) {
  observer?.observe(element);
}

export function forgetTranslation(element: Element) {
  observer?.unobserve(element);
  clearTimeout(pending.get(element));
  pending.delete(element);
}
