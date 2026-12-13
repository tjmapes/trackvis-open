// Generic drill-down navigation for a panel: a root grid of tiles, each
// opening a sub-view behind a back button. One controller, reused by every
// panel that needs this shape — Elements/Graphics today, Stage D's nested
// settings panels and Shapes' own category grid later — so the show/hide
// and history logic is written once rather than copy-pasted per panel (see
// ROADMAP.md "Rail reorg" for why this exists).
//
// DOM contract, all scoped inside one root element:
//   [data-drill-view="name"]   one per view, exactly one visible at a time
//   [data-drill-goto="name"]   anywhere inside the active view, pushes "name"
//   [data-drill-back]          pops one level; back to the initial view at
//                              the bottom of the stack does nothing
//
// No DOM, no fetch, no layer-model knowledge — this only ever toggles
// visibility and reads data-attributes, so the same instance works whether
// the views hold a Bootstrap grid of thumbnails or a settings form.

export function initDrillDown(root, { initial } = {}) {
  if (!root) return null;
  const views = new Map(
    [...root.querySelectorAll('[data-drill-view]')].map(el => [el.dataset.drillView, el])
  );
  const start = initial && views.has(initial) ? initial : views.keys().next().value;
  const stack = [start];

  function render() {
    const current = stack[stack.length - 1];
    views.forEach((el, name) => {
      const active = name === current;
      el.classList.toggle('active', active);
      el.hidden = !active;
    });
    root.dispatchEvent(new CustomEvent('drilldown:change', { detail: { view: current, depth: stack.length } }));
  }

  function goto(name) {
    if (!views.has(name) || stack[stack.length - 1] === name) return;
    stack.push(name);
    render();
  }

  function back() {
    if (stack.length <= 1) return;
    stack.pop();
    render();
  }

  function reset() {
    stack.length = 1;
    render();
  }

  // Delegated, so views can be rebuilt/replaced (e.g. a category's item grid
  // repopulated from a fetch) without re-binding listeners.
  root.addEventListener('click', e => {
    const gotoBtn = e.target.closest('[data-drill-goto]');
    if (gotoBtn && root.contains(gotoBtn)) { goto(gotoBtn.dataset.drillGoto); return; }
    const backBtn = e.target.closest('[data-drill-back]');
    if (backBtn && root.contains(backBtn)) back();
  });

  render();
  return { goto, back, reset, current: () => stack[stack.length - 1], depth: () => stack.length };
}
