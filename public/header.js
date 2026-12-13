// The app header. index.html ships an empty <header id="appHeader"
// data-header="editor"> and this module fills it. Rendering is synchronous at
// module evaluation, and the script tag must come BEFORE any page script that
// queries header ids — main.js reads #hint at top level. Deferred module
// scripts run in document order, so tag placement is what guarantees this.

import { refreshIcons } from './icons.js';

const esc = s => String(s).replace(/[&<>"]/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
));

// No inline sizing: styles.css owns the icon scale via --tv-icon. Inline
// width/height here would win over the stylesheet and silently opt this
// component out of any future change to that scale.
const ico = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;

/* ---------------------------------------------------------------- actions */
/* The buttons to the left of the account menu. `ink` is the one filled
   button a page is allowed — the others are ghosts. */

const ACTIONS = {
  // Sits LEFT of Feedback and carries an animated gradient border until it is
  // clicked once. The quick-start modal used to be forced on every new visitor;
  // this is how it becomes findable instead of unavoidable. `tv-glow-cta` is
  // removed for good on first click — see help-guide.js.
  gettingStarted: () => `
      <button type="button" class="btn tv-btn-ghost btn-sm d-none d-sm-inline-flex align-items-center gap-2 tv-glow-cta"
              id="gettingStartedBtn" data-bs-toggle="modal" data-bs-target="#helpModal">
        ${ico('circle-help')}<span>Getting started</span>
      </button>`,

  // Editor-only, and icon-only: these two are recognised by their glyphs and
  // sit next to each other, so labels would cost width for nothing.
  //
  // They live in the header rather than on the floating toolbar because they
  // are GLOBAL — undo applies to the scene, not to whatever happens to be
  // selected. On a per-object bar they would vanish exactly when they are
  // most wanted, which is right after deleting the object. The header is the
  // only chrome that is always present, which is what makes it the right
  // home; the ACTIONS system just makes it cheap.
  //
  // Same disabled-until-main.js-says-otherwise contract as preview/download,
  // and the same ids they had in the toolbar, so main.js's existing enable
  // and click wiring needs no changes at all.
  undo: () => `
      <button type="button" class="btn tv-btn-ghost btn-sm d-none d-sm-inline-flex align-items-center"
              id="undoBtn" data-bs-toggle="tooltip" data-bs-placement="bottom" title="Undo (Cmd/Ctrl+Z)" aria-label="Undo" disabled>
        ${ico('undo-2')}
      </button>`,
  redo: () => `
      <button type="button" class="btn tv-btn-ghost btn-sm d-none d-sm-inline-flex align-items-center"
              id="redoBtn" data-bs-toggle="tooltip" data-bs-placement="bottom" title="Redo (Cmd/Ctrl+Shift+Z)" aria-label="Redo" disabled>
        ${ico('redo-2')}
      </button>`,
  // Grouped with undo/redo because all three act on the DOCUMENT rather than
  // on a selection, so they read as one set — and it is a document action,
  // not a scene SETTING, which is why it lives here rather than in the Scene
  // panel. Destructive, but it opens a confirm modal rather than firing,
  // which is what makes it safe beside a button people click quickly.
  //
  // Keeps the id it had in the retired toolbar row so main.js's export-time
  // lock and mobile-editor's reference to it both keep working untouched.
  newScene: () => `
      <button type="button" class="btn tv-btn-ghost btn-sm d-none d-sm-inline-flex align-items-center"
              id="resetLayoutBtn" data-bs-toggle="tooltip" data-bs-placement="bottom" title="Reset to a blank scene">New scene</button>`,

  // Editor-only. Both are disabled until a scene can actually be played or
  // exported; main.js owns that. data-tv-icon seeds icons.setIcon's marker so
  // the play/stop swap knows what is currently rendered.
  preview: () => `
      <button type="button" class="btn tv-btn-ghost btn-sm d-none d-sm-inline-flex align-items-center gap-2"
              id="navPreviewBtn" aria-label="Preview" data-tv-icon="play" disabled>
        ${ico('play')}<span class="nav-preview-label">Preview</span>
      </button>`,
  download: () => `
      <button type="button" class="btn tv-btn-ink btn-sm d-none d-sm-inline-flex align-items-center gap-2"
              id="navDownloadBtn" aria-label="Download" disabled>
        ${ico('download')}<span>Download</span>
      </button>`,
};

/* ------------------------------------------------------------------- menu */
/* Menu entries are data. `id` marks an <li> that page code unhides; `hidden`
   is the default state for those. */

const DIVIDER = { divider: true };

const MENUS = {
  editor: [
    { btn: 'saveMyTemplateBtn', label: 'Save as template' },
    { href: '/?panel=templates&tab=mine', label: 'My templates' },
    DIVIDER,
    { btn: 'whatsNewBtn', label: 'What\'s new', badge: 'whatsNewDot' },
    { btn: 'helpBtn', label: 'Help', bs: { toggle: 'modal', target: '#helpModal' } },
    DIVIDER,
    // AGPL-3.0 §13 — the running version's source must be offered to its users.
    { href: '/source', label: 'Source code', blank: true },
  ],
};

function menuItem(it) {
  const liAttrs = `${it.li ? ` id="${it.li}"` : ''}${it.li && it.hidden ? ' hidden' : ''}`;
  if (it.divider) return `<li${liAttrs}><hr class="dropdown-divider"></li>`;

  const hid = !it.li && it.hidden ? ' hidden' : '';
  let inner;
  if (it.btn) {
    const bs = it.bs ? ` data-bs-toggle="${it.bs.toggle}" data-bs-target="${it.bs.target}"` : '';
    const cls = `dropdown-item${it.danger ? ' text-danger' : ''}` +
      (it.badge ? ' d-flex align-items-center justify-content-between' : '');
    const badge = it.badge ? ` <span class="whats-new-dot" id="${it.badge}" hidden></span>` : '';
    inner = `<button type="button" class="${cls}" id="${it.btn}"${bs}${hid}>${esc(it.label)}${badge}</button>`;
  } else {
    const tgt = it.blank ? ' target="_blank" rel="noopener"' : '';
    const id = it.id ? ` id="${it.id}"` : '';
    inner = `<a class="dropdown-item"${id} href="${it.href}"${tgt}${hid}>${esc(it.label)}</a>`;
  }
  return `<li${liAttrs}>${inner}</li>`;
}

/* ---------------------------------------------------------------- variants */

const VARIANTS = {
  // No 'feedback' or 'templates' actions: both live on the editor's rail.
  editor: { hint: true, actions: ['undo', 'redo', 'newScene', 'gettingStarted', 'preview', 'download'], menu: 'editor' },
};

export function headerMarkup(variant) {
  const v = VARIANTS[variant] || VARIANTS.editor;
  return `
    <div class="d-flex align-items-center gap-3 gap-lg-4">
      <a class="d-flex align-items-center gap-2 text-decoration-none" href="/">
        <img src="/assets/trackvis-logo.svg" alt="TrackVis" class="tv-brand-logo">
      </a>
      ${v.hint ? '<span class="nav-hint d-none d-md-inline" id="hint" role="status" aria-live="polite"></span>' : ''}
    </div>
    <div class="d-flex align-items-center gap-2 gap-lg-3" id="headerNav">
      ${v.actions.map(a => ACTIONS[a]()).join('')}
      <div class="dropdown" id="authDropdown" hidden>
        <button type="button" class="btn tv-btn-ghost btn-sm d-flex align-items-center gap-2"
                id="authBtn" data-bs-toggle="dropdown" aria-expanded="false">
          <span class="d-none d-sm-inline" id="authLabel">Menu</span>
          ${ico('chevron-down')}
        </button>
        <ul class="dropdown-menu dropdown-menu-end tv-account-menu">
          ${MENUS[v.menu].map(menuItem).join('')}
        </ul>
      </div>
    </div>`;
}

export function renderHeader(el) {
  const host = el || document.getElementById('appHeader');
  if (!host) return null;
  host.className = 'd-flex align-items-center justify-content-between px-3 px-lg-4 py-2';
  host.innerHTML = headerMarkup(host.dataset.header);
  refreshIcons(host);
  return host;
}

renderHeader();

