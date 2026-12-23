// Public pages start with build-time HTML. On the homepage, the snapshot is
// already the real desktop/mobile landing layout, including the original CSS.
// Do not reveal a loading splash or unrelated app while the session resolves.
const MAX_WAIT_MS = 8000;
const MOBILE_QUERY = "(max-width: 1024px)";

function reveal() {
  document.getElementById("prerender")?.remove();
  document.getElementById("prerender-style")?.remove();
  document.documentElement.classList.remove("has-prerender", "has-home-prerender");
}

function handOffHome(root) {
  const ready = () => {
    if (!root || root.querySelector(".app-splash")) return false;
    const layout = window.matchMedia(MOBILE_QUERY).matches
      ? root.querySelector(".mobile-landing")
      : root.querySelector("#cortexa-ai-crm-landing");
    return !!layout?.querySelector("h1");
  };
  let queued = false;
  let complete = false;
  const check = () => {
    if (queued || complete || !ready()) return;
    queued = true;
    // Recheck after React commits and lays out the same responsive variant.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      queued = false;
      if (!ready()) return;
      complete = true;
      observer.disconnect();
      window.removeEventListener("resize", check);
      reveal();
    }));
  };
  // No arbitrary timeout that would expose a spinner on slow authentication.
  // If JS fails, the static landing content and its native links stay visible.
  const observer = new MutationObserver(check);
  observer.observe(root, { childList: true, subtree: true, attributes: true });
  window.addEventListener("resize", check, { passive: true });
  check();
}

export function handOffPrerender() {
  if (typeof document === "undefined" || !document.getElementById("prerender")) return;
  const root = document.getElementById("root");
  if (!root) return;
  if (document.documentElement.classList.contains("has-home-prerender")) {
    handOffHome(root);
    return;
  }
  // Keep the previous handoff behavior for non-home public pages.
  const started = performance.now();
  const ready = () => !root.querySelector(".app-splash") && (root.querySelector("h1") || root.children.length > 0);
  const tick = () => {
    if (performance.now() - started > MAX_WAIT_MS) return reveal();
    if (ready()) {
      requestAnimationFrame(() => requestAnimationFrame(reveal));
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
