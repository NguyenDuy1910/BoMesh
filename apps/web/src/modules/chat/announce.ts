/**
 * One polite live region for the chat: a message is said once to assistive technology (conversation_loop.md "Answer
 * reveal": the answer text is never read out piece by piece; how it ended is announced). Created on first use.
 */

let region: HTMLElement | null = null;

export function announce(message: string): void {
  if (typeof document === "undefined") return;
  if (!region) {
    region = document.createElement("div");
    region.className = "sr-only";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
  }
  if (!region.isConnected) document.body.append(region);
  // Cleared first, so the same message said twice is announced twice.
  region.textContent = "";
  const target = region;
  setTimeout(() => {
    target.textContent = message;
  }, 50);
}
