// The "+" add-layer popover in the nav.
//
// Lifted out of main.js when the streaming-icon entry landed: the menu is pure
// wiring — build markup, bind clicks, delegate — and every entry now delegates
// to a module anyway.
//
// Bootstrap rebuilds the popover's DOM on every show, so the item handlers are
// bound on `shown.bs.popover` rather than once at init. Binding them earlier
// silently does nothing: the elements do not exist yet.

const app = () => window.__tvApp;

// Media entries retired: the Assets rail panel now covers Photo/Video,
// Elements and Icons, and covers them better — it stays open while you browse
// instead of asking which TYPE you want before showing you anything. Text is
// the one thing with no library behind it, so it stays here.
const MENU_HTML = `
  <div class="add-layer-popover">
    <button class="dropdown-item" id="addLayerText"><i class="bi bi-type me-2"></i>Text</button>
    <button class="dropdown-item" id="addLayerAssets"><i class="bi bi-grid-1x2 me-2"></i>Photo, video &amp; more…</button>
  </div>`;

export function initAddLayerMenu() {
  const btn = document.getElementById('addLayerDropdownBtn');
  if (!btn) return;

  const pop = new bootstrap.Popover(btn, {
    html: true,
    content: MENU_HTML,
    placement: 'bottom',
    trigger: 'manual',
    sanitize: false,
  });

  btn.addEventListener('click', e => {
    e.stopPropagation();
    pop.toggle();
  });

  // Close on outside click.
  document.addEventListener('click', e => {
    if (!btn.contains(e.target)) pop.hide();
  }, true);

  btn.addEventListener('shown.bs.popover', () => {
    const hide = () => pop.hide();

    document.getElementById('addLayerText')?.addEventListener('click', () => {
      hide();
      app()?.addTextLayer?.();
    });

    // "Photo, video & more" — Media is the closest single destination now
    // that Assets has split three ways (Media/Elements/Icons); Elements and
    // Icons are one more rail click away, same as any other rail item.
    document.getElementById('addLayerAssets')?.addEventListener('click', () => {
      hide();
      document.getElementById('railMedia')?.click();
    });



  });
}
