/* Lucide icon helper — icon names from https://lucide.dev/icons */
const DEFAULT_ATTRS = { 'stroke-width': 2, 'aria-hidden': 'true' };

function refreshIcons(root) {
  if (typeof lucide === 'undefined') return;
  lucide.createIcons({ attrs: DEFAULT_ATTRS, root: root || document });
}

function icon(name, size) {
  const sz = size ? ` style="width:${size}px;height:${size}px"` : '';
  return `<i data-lucide="${name}"${sz} aria-hidden="true"></i>`;
}

/**
 * Swap a button's icon at runtime.
 *
 * Icon fonts let you toggle a class on a persistent <i>. lucide does not:
 * createIcons REPLACES the <i data-lucide> with an <svg>, so that <i> is gone
 * after first render and any class toggle lands on nothing. Changing a lucide
 * icon means re-rendering it, not re-classing it.
 *
 * Records the current name on the host as data-tv-icon, which both makes this
 * idempotent (callers fire it from sync functions, not just on change) and
 * gives CSS a hook for per-glyph tweaks — see the play/stop optical nudge.
 */
function setIcon(host, name) {
  if (!host || host.dataset.tvIcon === name) return;
  const cur = host.querySelector('[data-lucide], svg');
  if (!cur) return;
  const next = document.createElement('i');
  next.setAttribute('data-lucide', name);
  next.setAttribute('aria-hidden', 'true');
  cur.replaceWith(next);
  host.dataset.tvIcon = name;
  refreshIcons(host);
}

export { refreshIcons, icon, setIcon };
export const TVIcons = { refresh: refreshIcons, icon, setIcon };

// Everything below is browser-only side effects, guarded so this module can be
// imported outside one. `icon()` is a pure string builder, and the panel
// builders that use it are unit-tested under node — without this guard, merely
// importing them threw on `window is not defined`, which is precisely the
// coupling that made main.js untestable in the first place.
if (typeof window !== 'undefined') {
  // Bridge shim for classic consumers. Remove in Phase C.
  window.TVIcons = TVIcons;
}

if (typeof document !== 'undefined') {
  // Self-init (preserve exactly as found in original IIFE)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => refreshIcons());
  } else {
    refreshIcons();
  }
}
