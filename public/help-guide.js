// The quick-start modal, and the button that reopens it.
//
// Two separate pieces of memory here on purpose, because they answer different
// questions:
//
//   HELP_SEEN_KEY  — has this browser been shown the modal automatically? Set
//                    when the modal closes, so the auto-open happens exactly
//                    once per browser and never again.
//
//   CTA_KEY        — has the user ever CLICKED "Getting started"? Controls the
//                    animated border on that button. Deliberately NOT the same
//                    key: the auto-shown modal is dismissed within seconds by
//                    most people, and if the glow died with it the button would
//                    never once be seen glowing — which is the whole point of
//                    moving guidance out of a forced modal and into the header.

const HELP_SEEN_KEY = 'trackvis-help-seen';
const CTA_KEY = 'trackvis-help-cta-used';

function read(key) {
  try { return localStorage.getItem(key) === '1'; } catch (_) { return false; }
}
function write(key) {
  try { localStorage.setItem(key, '1'); } catch (_) { /* private mode: just re-prompt */ }
}

function initHelpGuide() {
  const modalEl = document.getElementById('helpModal');
  if (!modalEl) return;

  let lastFocus = null;

  // Marked seen on SHOW, not on dismiss.
  //
  // Tying this to dismissal is what made the modal follow people around. Its
  // "Templates" button was an <a href="/?panel=templates">, so the page
  // unloaded before any close event could fire, the key was never written, and
  // the freshly loaded page opened the modal again — anyone who took the
  // modal's own advice got it on every single visit. Dismissal is simply not a
  // reliable moment: a navigation, a closed tab, or a background tab where CSS
  // transitions never complete all skip it.
  //
  // Showing it is the reliable moment, and it is also the honest one: the
  // promise is "auto-open once", and it has been kept the instant it opens.
  modalEl.addEventListener('show.bs.modal', () => {
    lastFocus = document.activeElement;
    write(HELP_SEEN_KEY);
  });

  // Opens the panel directly rather than navigating. `data-bs-dismiss` on the
  // button closes the modal; this drives the rail button, the same
  // remote-control approach the rest of the app uses, so there is still exactly
  // one owner of "open Templates" and the scene stays where it is.
  document.getElementById('helpOpenTemplates')?.addEventListener('click', () => {
    document.getElementById('railTemplates')?.click();
  });

  modalEl.addEventListener('hidden.bs.modal', () => {
    // Focus goes back where it came from, or the keyboard user is dropped at
    // the top of the document with no idea what they just closed.
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  });

  // The header is rendered by header.js, which may not have run yet.
  const wireCta = () => {
    const btn = document.getElementById('gettingStartedBtn');
    if (!btn) return false;
    if (read(CTA_KEY)) {
      btn.classList.remove('tv-glow-cta');
    } else {
      btn.addEventListener('click', () => {
        write(CTA_KEY);
        btn.classList.remove('tv-glow-cta');
      }, { once: true });
    }
    return true;
  };
  if (!wireCta()) requestAnimationFrame(wireCta);

  // Auto-open exactly once per browser. Everyone else reaches it from the
  // header button, which is why that button glows until it has been used.
  if (!read(HELP_SEEN_KEY)) {
    requestAnimationFrame(() => {
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
  }
}

export { initHelpGuide };

// Bridge shim for classic consumers. Remove in Phase C.
window.initHelpGuide = initHelpGuide;
