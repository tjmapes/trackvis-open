/* TrackVis mobile editor — Tier-1 action bar + Tier-2 focused panels */
export {};

const app = document.querySelector('.app');
if (app) {
  const tv = () => window.__tvApp;
  const real = (id) => document.getElementById(id);
  const isMobile = () => window.innerWidth <= 920;

  function haptic() { if (navigator.vibrate) navigator.vibrate(6); }
  function getMobileStatusText() {
    const appState = tv();
    const hintText = (appState?.hint?.textContent || '').trim();
    if (hintText) return hintText;
    const exportTitle = (appState?.genBtn?.title || '').trim();
    return appState?.genBtn?.disabled && exportTitle ? exportTitle : '';
  }
  function syncMobileStatusText() {
    const text = getMobileStatusText();
    const mobileStatus = real('mobileStatus');
    if (mobileStatus) mobileStatus.textContent = text;
    const mHint = real('mobileHint');
    if (mHint) mHint.textContent = text;
  }

  function snapRangeValue(range) {
    const min = parseFloat(range.min);
    const max = parseFloat(range.max);
    const step = parseFloat(range.step) || 1;
    const snapped = Math.round((parseFloat(range.value) - min) / step) * step + min;
    const clamped = Math.max(min, Math.min(max, snapped));
    range.value = String(clamped);
    return clamped;
  }

  const SWATCHES = ['#ffffff', '#000000', '#1a1918', '#e5484d', '#f5a623', '#f8e71c', '#7ed321', '#4a90e2', '#9013fe', '#ff2d92', '#50e3c2', '#b0b0b0'];
  const getActionMap = () => window.TVEditorSchema?.ACTIONS || {};

  // ---- Export sheet (Tier 0 only) ----
  (function initExportSheet() {
    const sheet = document.querySelector('.controls-col');
    const scrim = document.getElementById('sheetScrim');
    const sheetClose = document.getElementById('sheetClose');
    const sheetHandle = document.getElementById('sheetHandle');
    if (!sheet) return;

    let activeSheet = null;
    const GROUP_IDS = ['animationSection', 'mobileExportPanel'];

    function showGroup(groupId) {
      document.querySelectorAll('.panel .control-group').forEach(g => g.classList.remove('sheet-active'));
      const group = document.getElementById(groupId);
      if (group) group.classList.add('sheet-active');
      document.querySelectorAll('.mtool').forEach(b => b.classList.toggle('active', b.dataset.sheet === groupId));
      const panel = document.querySelector('.panel');
      if (panel) panel.scrollTop = 0;
    }

    function openSheet(groupId) {
      if (!GROUP_IDS.includes(groupId)) return;
      activeSheet = groupId;
      showGroup(groupId);
      app.dataset.sheet = groupId;
      app.classList.add('sheet-open');
      const titleEl = document.getElementById('sheetTitle');
      if (titleEl) {
        if (groupId === 'animationSection') titleEl.textContent = 'Animation';
        else if (groupId === 'mobileExportPanel') titleEl.textContent = 'Clip length';
      }
      if (groupId === 'mobileExportPanel') syncMobileExportPanel();
    }

    function closeSheet() {
      activeSheet = null;
      delete app.dataset.sheet;
      app.classList.remove('sheet-open');
      document.querySelectorAll('.mtool').forEach(b => b.classList.remove('active'));
    }

    document.querySelectorAll('.mtool').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.sheet;
        if (target === 'textSection' && window.__tvSelect) {
          window.__tvSelect.selectText(null, { preferEmpty: true });
          window.__tvSelect.openEdit();
          return;
        }
        if (target === 'photoSection' && window.__tvSelect) { window.__tvSelect.selectPhoto(); return; }
        if (target === 'layoutSection' && window.__tvSelect) { window.__tvSelect.selectScene(); return; }
        if (target === 'waveSection' && window.__tvSelect) { window.__tvSelect.selectWave(); return; }
        if (window.__tvSelect) window.__tvSelect.deselect();
        if (target === 'animationSection' || target === 'mobileExportPanel') {
          if (activeSheet === target) closeSheet();
          else openSheet(target);
        }
      });
    });

    if (sheetClose) sheetClose.addEventListener('click', closeSheet);
    if (scrim) scrim.addEventListener('click', () => {
      if (app.classList.contains('action-open')) return;
      if (app.classList.contains('sheet-open')) closeSheet();
    });

    let dragStartY = 0, dragging = false, dragDelta = 0;
    function dragStart(e) {
      dragging = true; dragDelta = 0;
      dragStartY = e.touches ? e.touches[0].clientY : e.clientY;
      sheet.classList.add('sheet-dragging');
    }
    function dragMove(e) {
      if (!dragging) return;
      const y = e.touches ? e.touches[0].clientY : e.clientY;
      dragDelta = Math.max(0, y - dragStartY);
      sheet.style.transform = `translateY(${dragDelta}px)`;
    }
    function dragEnd() {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('sheet-dragging');
      sheet.style.transform = '';
      if (dragDelta > 80) closeSheet();
    }
    if (sheetHandle) {
      sheetHandle.addEventListener('touchstart', dragStart, { passive: true });
      sheetHandle.addEventListener('touchmove', dragMove, { passive: true });
      sheetHandle.addEventListener('touchend', dragEnd);
      sheetHandle.addEventListener('mousedown', dragStart);
      window.addEventListener('mousemove', dragMove);
      window.addEventListener('mouseup', dragEnd);
    }

    const addImage = document.getElementById('mobileAddImage');
    const addTrack = document.getElementById('mobileAddTrack');
    if (addImage) addImage.addEventListener('click', () => (real('photoImgInput') || real('imgInput'))?.click());
    if (addTrack) addTrack.addEventListener('click', () => real('audioInput').click());

    function getImgBtn() { return real('photoImgBtn') || real('imgBtn'); }
    function syncMediaState() {
      const imgBtn = getImgBtn();
      app.classList.toggle('has-image', !!imgBtn?.classList.contains('loaded'));
      app.classList.toggle('has-audio', real('audioBtn').classList.contains('loaded'));
    }
    const mediaObserver = new MutationObserver(syncMediaState);
    const audioBtn = real('audioBtn');
    if (audioBtn) mediaObserver.observe(audioBtn, { attributes: true, attributeFilter: ['class'] });
    // imgBtn is mounted dynamically; observe the photoLayerList container instead
    const photoLayerList = real('photoLayerList');
    if (photoLayerList) {
      const photoObserver = new MutationObserver(() => {
        syncMediaState();
        const imgBtn = getImgBtn();
        if (imgBtn) mediaObserver.observe(imgBtn, { attributes: true, attributeFilter: ['class'] });
      });
      photoObserver.observe(photoLayerList, { childList: true, subtree: false });
    }
    syncMediaState();

    function syncMobileExportPanel() {
      const realSlider = real('clipDurationSlider');
      const mSlider = real('mobileClipSlider');
      if (realSlider && mSlider) {
        mSlider.min = realSlider.min;
        mSlider.max = realSlider.max;
        mSlider.value = realSlider.value;
        const mLabel = real('mobileClipLabel');
        if (mLabel) mLabel.textContent = real('clipDurationLabel').textContent;
      }
      const startLabel = real('mobileClipStartLabel');
      if (startLabel) startLabel.textContent = real('clipStartLabel')?.textContent || '0:00';
      ['mobileClipStart', 'mobileClipEnd', 'mobileClipLen'].forEach((id, i) => {
        const src = ['clipStartLabel', 'clipEndLabel', 'clipLenLabel'][i];
        const el = real(id);
        if (el) el.textContent = real(src).textContent;
      });
      tv()?.scheduleTimelineDraw?.();
      requestAnimationFrame(() => tv()?.scheduleTimelineDraw?.());
      setTimeout(() => tv()?.scheduleTimelineDraw?.(), 260);
      syncMobileStatusText();
    }

    real('mobileClipSlider')?.addEventListener('input', function () {
      snapRangeValue(this);
      const rs = real('clipDurationSlider');
      rs.value = this.value;
      rs.dispatchEvent(new Event('input', { bubbles: true }));
      haptic();
    });
    real('clipDurationSlider')?.addEventListener('input', () => {
      if (activeSheet === 'mobileExportPanel') syncMobileExportPanel();
    });

    const hintObserver = new MutationObserver(() => {
      syncMobileStatusText();
    });
    if (tv()?.hint) hintObserver.observe(tv().hint, { childList: true, subtree: true, characterData: true });
    syncMobileStatusText();

    window.addEventListener('resize', () => {
      if (window.innerWidth > 920 && app.classList.contains('sheet-open')) closeSheet();
    });

    window.__tvExportSheet = { syncMobileExportPanel };
  })();

  // ---- Toolbar Preview / MP4 ----
  (function initToolbarActions() {
    const tPreview = real('toolbarPreview');
    const tExport = real('toolbarExport');
    if (!tPreview || !tExport) return;
    const sync = () => {
      const pb = tv()?.playBtn;
      const gb = tv()?.genBtn;
      tPreview.disabled = pb ? pb.disabled : true;
      tExport.disabled = gb ? gb.disabled : true;
      const exportTitle = (gb?.title || '').trim();
      tExport.title = exportTitle || 'Download';
      syncMobileStatusText();
    };
    tExport.addEventListener('click', () => { if (!tv()?.genBtn?.disabled) tv().genBtn.click(); });
    const obs = new MutationObserver(sync);
    if (tv()?.playBtn) obs.observe(tv().playBtn, { attributes: true, attributeFilter: ['disabled'] });
    if (tv()?.genBtn) obs.observe(tv().genBtn, { attributes: true, attributeFilter: ['disabled', 'title'] });
    sync();
    tv()?.syncPreviewButtons?.();
  })();

  // ---- Desktop panel grouping (mobile uses action sheets instead) ----
  (function initDesktopPanelGroups() {
    const schema = window.TVEditorSchema;
    if (!schema?.ACTIONS) return;

    const navs = document.querySelectorAll('[data-editor-nav]');
    if (!navs.length) return;

    const isDesktop = () => window.innerWidth > 920;

    function clearDesktopGrouping() {
      document.querySelectorAll('[data-editor-panel].is-editor-group-hidden').forEach(el => {
        el.classList.remove('is-editor-group-hidden');
      });
    }

    // Desktop right pane shows all controls stacked; skip tab grouping.
    clearDesktopGrouping();
    window.addEventListener('resize', () => {
      if (isDesktop()) clearDesktopGrouping();
    });
  })();

  // ---- Contextual editor (Tier 1 + Tier 2) ----
  (function initContextualEditor() {
    const actionbar = document.getElementById('elActionbar');
    const actionsEl = document.getElementById('elActions');
    const deselectBtn = document.getElementById('elDeselect');
    const sheet = document.getElementById('actionSheet');
    const sheetBody = document.getElementById('actionSheetBody');
    const sheetTitle = document.getElementById('actionSheetTitle');
    const sheetDone = document.getElementById('actionSheetDone');
    const sheetHandle = document.getElementById('actionSheetHandle');
    const scrim = document.getElementById('sheetScrim');
    if (!actionbar || !sheet) return;

    let sel = null;

    function setRealValue(id, val, evt) {
      const el = real(id);
      if (!el) return;
      el.value = val;
      el.dispatchEvent(new Event(evt || 'input', { bubbles: true }));
    }

    function select(type, opts = {}) {
      sel = { type, ...opts };
      closeAction();
      app.classList.add('el-selected');
      renderActions();
    }

    function selectText(id, { preferEmpty = false } = {}) {
      let target = id;
      const ids = tv().LAYER_IDS;
      if (!target) {
        target = ids.find(lid => {
          const el = real(lid + 'Input');
          const empty = !(el?.value || '').trim();
          return preferEmpty ? empty : !empty;
        }) || ids[0];
        if (!preferEmpty) {
          const withText = ids.find(lid => (real(lid + 'Input')?.value || '').trim());
          if (withText) target = withText;
        }
      }
      select('text', { id: target });
    }

    function selectPhoto() { select('photo'); }
    function selectWave() { select('wave'); }
    function selectScene() { select('scene'); }

    function openEdit() {
      if (!sel || sel.type !== 'text') selectText(null, { preferEmpty: true });
      onAction('edit');
    }

    function deselect() {
      sel = null;
      closeAction();
      app.classList.remove('el-selected');
    }

    window.__tvSelect = {
      selectText, selectPhoto, selectWave, selectScene,
      deselect, openEdit,
      refreshMediaPanel,
      current: () => sel,
    };

    function renderActions() {
      const defs = sel ? (getActionMap()[sel.type] || []) : [];
      actionsEl.innerHTML = '';
      defs.forEach(d => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'el-act' + (d.danger ? ' danger' : '');
        b.setAttribute('aria-label', d.label);
        b.innerHTML = `<span class="el-act-icon">${d.icon}</span><span class="el-act-label">${d.label}</span>`;
        b.addEventListener('click', () => onAction(d.id));
        actionsEl.appendChild(b);
      });
      actionsEl.scrollLeft = 0;
    }

    function onAction(action) {
      if (!sel) return;
      if (sel.type === 'text' && action === 'delete') {
        setRealValue(sel.id + 'Input', '');
        deselect();
        return;
      }
      if ((sel.type === 'scene' && action === 'stack')) {
        real('stackTextBtn')?.click();
        return;
      }
      if (sel.type === 'scene' && action === 'reset') {
        real('resetLayoutBtn')?.click();
        return;
      }
      buildPanel(action);
      app.classList.add('action-open');
      sheet.setAttribute('aria-hidden', 'false');
    }

    function closeAction() {
      app.classList.remove('action-open');
      sheet.setAttribute('aria-hidden', 'true');
    }

    function mkToggle(label, realBtn, italic) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'af-toggle' + (italic ? ' italic' : '');
      b.textContent = label;
      const sync = () => b.setAttribute('aria-pressed', realBtn.getAttribute('aria-pressed') || 'false');
      sync();
      b.addEventListener('click', () => { realBtn.click(); sync(); });
      return b;
    }

    function mkSwitchRow(text, realChk) {
      const row = document.createElement('label');
      row.className = 'af-toggle-row';
      const span = document.createElement('span');
      span.className = 'af-label';
      span.textContent = text;
      const sw = document.createElement('span');
      sw.className = 'af-switch';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = realChk.checked;
      const track = document.createElement('span');
      track.className = 'af-switch-track';
      inp.addEventListener('change', () => {
        realChk.checked = inp.checked;
        realChk.dispatchEvent(new Event('change', { bubbles: true }));
      });
      sw.appendChild(inp);
      sw.appendChild(track);
      row.appendChild(span);
      row.appendChild(sw);
      return row;
    }

    function mkSwatches(currentHex, onPick) {
      const grid = document.createElement('div');
      grid.className = 'af-swatches';
      const cur = (currentHex || '').toLowerCase();
      SWATCHES.forEach(c => {
        const s = document.createElement('button');
        s.type = 'button';
        s.className = 'af-swatch';
        s.style.background = c;
        if (c.toLowerCase() === cur) s.classList.add('active');
        s.addEventListener('click', () => {
          onPick(c);
          grid.querySelectorAll('.af-swatch').forEach(x => x.classList.remove('active'));
          s.classList.add('active');
        });
        grid.appendChild(s);
      });
      return grid;
    }

    function mkRangeFromReal(realEl, { label, format, onChange } = {}) {
      if (!realEl) return document.createElement('div');
      const wrap = document.createElement('div');
      wrap.className = 'af-slider-row';
      if (label) {
        const lbl = document.createElement('span');
        lbl.className = 'af-label';
        lbl.textContent = label;
        wrap.appendChild(lbl);
      }
      const row = document.createElement('div');
      row.className = 'af-row';
      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'af-range';
      range.min = realEl.min;
      range.max = realEl.max;
      range.step = realEl.step;
      range.value = realEl.value;
      const val = document.createElement('span');
      val.className = 'af-value';
      const fmt = format || (v => v);
      val.textContent = fmt(realEl.value);
      let last = range.value;
      const apply = () => {
        const snapped = snapRangeValue(range);
        realEl.value = String(snapped);
        if (onChange) onChange(snapped);
        else realEl.dispatchEvent(new Event('input', { bubbles: true }));
        val.textContent = fmt(snapped);
        if (String(snapped) !== last) { last = String(snapped); haptic(); }
      };
      range.addEventListener('input', apply);
      range.addEventListener('change', apply);
      row.appendChild(range);
      row.appendChild(val);
      wrap.appendChild(row);
      return wrap;
    }

    function mkPills(selector, { onPick } = {}) {
      const srcBtns = document.querySelectorAll(selector);
      const wrap = document.createElement('div');
      wrap.className = 'af-pills';
      srcBtns.forEach(btn => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'af-pill' + (btn.classList.contains('active') ? ' active' : '');
        b.textContent = btn.textContent.trim();
        b.addEventListener('click', () => {
          const value = btn.dataset.imgMotion || btn.dataset.imgTexture || btn.dataset.value;
          if (onPick && value) onPick(value);
          else btn.click();
          wrap.querySelectorAll('.af-pill').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
          haptic();
        });
        wrap.appendChild(b);
      });
      return wrap;
    }

    function mkStepper(rotateTarget) {
      const target = document.querySelector(`[data-rotate-target="${rotateTarget}"]`);
      if (!target) return document.createElement('div');
      const minus = target.querySelector('[data-rotate-delta="-5"]');
      const plus = target.querySelector('[data-rotate-delta="5"]');
      const label = target.querySelector('.rotate-value');
      const wrap = document.createElement('div');
      wrap.className = 'af-stepper';
      const m = document.createElement('button');
      m.type = 'button'; m.className = 'af-step'; m.textContent = '−';
      const v = document.createElement('span');
      v.className = 'af-stepval'; v.textContent = label?.textContent || '0°';
      const p = document.createElement('button');
      p.type = 'button'; p.className = 'af-step'; p.textContent = '+';
      m.addEventListener('click', () => { minus?.click(); v.textContent = label?.textContent || v.textContent; haptic(); });
      p.addEventListener('click', () => { plus?.click(); v.textContent = label?.textContent || v.textContent; haptic(); });
      wrap.append(m, v, p);
      return wrap;
    }

    function mkAlignGrid() {
      const wrap = document.createElement('div');
      wrap.className = 'af-icon-grid';
      document.querySelectorAll('.scene-toolbar .icon-btn[data-align-together], .scene-toolbar .icon-btn[data-align-canvas]').forEach(btn => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'af-icon-btn';
        b.innerHTML = btn.innerHTML;
        b.title = btn.title || '';
        b.addEventListener('click', () => btn.click());
        wrap.appendChild(b);
      });
      return wrap;
    }

    function mkSelectFromReal(id, { label } = {}) {
      const src = real(id);
      if (!src) return document.createElement('div');
      const wrap = document.createElement('div');
      wrap.className = 'af-field';
      if (label) {
        const lbl = document.createElement('span');
        lbl.className = 'af-label';
        lbl.textContent = label;
        wrap.appendChild(lbl);
      }
      const s = document.createElement('select');
      s.className = 'af-select';
      s.innerHTML = src.innerHTML;
      s.value = src.value;
      s.addEventListener('change', () => setRealValue(id, s.value, 'change'));
      wrap.appendChild(s);
      return wrap;
    }

    function mkMediaBtn(title, sub, inputId, icon) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'af-media-btn';
      const iconHtml = icon
        ? `<img src="${icon}" alt="" class="af-media-icon" width="18" height="18" aria-hidden="true">`
        : '';
      b.innerHTML = `${iconHtml}<span class="af-media-btn-title">${title}</span>${sub ? `<span class="af-media-btn-sub">${sub}</span>` : ''}`;
      b.addEventListener('click', () => real(inputId)?.click());
      return b;
    }

    function mkMediaPanel() {
      const stack = document.createElement('div');
      stack.className = 'af-media-stack';
      const app = tv();
      const imgName = app?.imageFileName;
      const trkName = app?.audioFileName;
      stack.appendChild(mkMediaBtn(
        imgName ? `Image — ${imgName}` : 'Add image',
        'JPG · PNG · max 15MB',
        'imgInput',
        '/icons/image.svg',
      ));
      stack.appendChild(mkMediaBtn(
        trkName ? `Track — ${trkName}` : 'Add track',
        'MP3 · WAV · max 10 min',
        'audioInput',
        '/icons/music.svg',
      ));
      return stack;
    }

    function refreshMediaPanel() {
      if (!sel || sel.type !== 'scene') return;
      const open = app.classList.contains('action-open');
      if (!open) return;
      const titleEl = sheetTitle;
      if (titleEl?.textContent?.toLowerCase() === 'media') {
        buildPanel('media');
      }
    }

    const CONTROL_IDS = {
      bgColor: { color: () => tv().bgColor, colorTarget: () => ({ type: 'bg' }) },
      imgExposure: { id: 'exposureSlider', onChange: v => tv().setImgExposure(v) },
      imgContrast: { id: 'contrastSlider', onChange: v => tv().setImgContrast(v) },
      imgSaturation: { id: 'saturationSlider', onChange: v => tv().setImgSaturation(v) },
      imgWarmth: { id: 'warmthSlider', onChange: v => tv().setImgWarmth(v) },
      imgMotion: { id: 'imgMotionSelect' },
      imgTexture: { id: 'imgTextureSelect' },
      imgPixelBlock: { id: 'imgPixelBlockSlider', onChange: () => window.TrackVisEffects?.invalidatePhotoFxCache?.() },
      imgReact: { id: 'imgReactCheck' },
      imgReactIntensity: { id: 'imgReactSlider' },
      sceneBeatFlash: { id: 'sceneBeatFlashCheck' },
      textShadow: { id: 'textShadowCheck' },
      waveColor: { color: () => tv().waveColor, colorTarget: () => ({ type: 'wave' }) },
      waveGlow: { id: 'glowSlider' },
      waveHeight: { id: 'heightSlider' },
      waveOpacity: { id: 'opacitySlider' },
      waveStyle: { id: 'waveStyleSelect' },
      waveVisible: { id: 'waveVisibleCheck' },
      waveWidth: { id: 'sizeSlider' },
    };

    const FIELD_FORMATS = {
      pct: v => Math.round(v) + '%',
      scalePct: v => Math.round(parseFloat(v) * 100) + '%',
      signed: v => (v > 0 ? '+' : '') + Math.round(v),
      unitPct: v => Math.round(parseFloat(v) * 100) + '%',
    };

    function textControlId(target, textId) {
      const suffix = {
        textAnimate: 'Animate',
        textBold: 'Bold',
        textFont: 'Font',
        textInput: 'Input',
        textItalic: 'Italic',
        textLoop: 'Loop',
        textMarqueeSpeed: 'MarqueeSpeed',
        textSize: 'Size',
      }[target];
      return suffix ? textId + suffix : target;
    }

    function fieldLabel(text) {
      const lbl = document.createElement('span');
      lbl.className = 'af-label';
      lbl.textContent = text;
      return lbl;
    }

    function mkPhotoScaleField() {
      const wrap = document.createElement('div');
      wrap.className = 'af-slider-row';
      wrap.appendChild(fieldLabel('Zoom'));
      const row = document.createElement('div');
      row.className = 'af-row';
      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'af-range';
      range.min = '1'; range.max = '2.5'; range.step = '0.01';
      range.value = String(tv().photoContentScale ?? 1);
      const val = document.createElement('span');
      val.className = 'af-value';
      val.textContent = Math.round((tv().photoContentScale ?? 1) * 100) + '%';
      let last = range.value;
      const applyZoom = () => {
        const snapped = snapRangeValue(range);
        tv().setPhotoContentScale(parseFloat(snapped));
        val.textContent = Math.round(parseFloat(snapped) * 100) + '%';
        if (String(snapped) !== last) { last = String(snapped); haptic(); }
      };
      range.addEventListener('input', applyZoom);
      range.addEventListener('change', applyZoom);
      row.append(range, val);
      wrap.appendChild(row);
      return wrap;
    }

    function renderField(field, textId) {
      if (field.type === 'label') return fieldLabel(field.label);
      if (field.type === 'textInput') {
        const id = textControlId(field.target, textId);
        const inp = document.createElement('textarea');
        inp.className = 'af-input af-textarea';
        inp.rows = 2;
        inp.placeholder = 'Add text…';
        inp.spellcheck = false;
        inp.value = real(id).value;
        inp.addEventListener('input', () => setRealValue(id, inp.value));
        requestAnimationFrame(() => inp.focus());
        return inp;
      }
      if (field.type === 'select') {
        const cfg = CONTROL_IDS[field.target];
        return mkSelectFromReal(cfg?.id || textControlId(field.target, textId), { label: field.label });
      }
      if (field.type === 'toggleRow') {
        const row = document.createElement('div');
        row.className = 'af-row';
        field.toggles.forEach(t => row.appendChild(mkToggle(t.label, real(textControlId(t.target, textId)), t.italic)));
        return row;
      }
      if (field.type === 'range') {
        if (field.target === 'imgPixelBlock' && tv().imgTexture !== 'pixel') {
          return document.createElement('div');
        }
        if (field.target === 'textMarqueeSpeed' && tv().textLayers[textId]?.loopEffect !== 'marquee') {
          return document.createElement('div');
        }
        const cfg = CONTROL_IDS[field.target];
        const id = cfg?.id || textControlId(field.target, textId);
        return mkRangeFromReal(real(id), {
          label: field.label,
          format: FIELD_FORMATS[field.format],
          onChange: cfg?.onChange,
        });
      }
      if (field.type === 'swatches') {
        const cfg = CONTROL_IDS[field.target];
        if (field.target === 'textColor') {
          const current = tv().textLayers[textId]?.color || '';
          return mkSwatches(current, (hex) => {
            tv().setColorTarget({ type: 'layer', id: textId });
            tv().applyGlobalColor(hex);
          });
        }
        return mkSwatches(cfg?.color?.() || '', (hex) => {
          tv().setColorTarget(cfg?.colorTarget?.());
          tv().applyGlobalColor(hex);
        });
      }
      if (field.type === 'pills') {
        const targets = {
          imgMotion: ['#photoSection [data-img-motion]', v => tv().setImgMotionMode(v)],
          imgTexture: ['#photoSection [data-img-texture]', v => tv().setImgTextureMode(v)],
        };
        const [selector, onPick] = targets[field.target] || [];
        return mkPills(selector, { onPick });
      }
      if (field.type === 'switch') {
        const cfg = CONTROL_IDS[field.target];
        return mkSwitchRow(field.label, real(cfg?.id || textControlId(field.target, textId)));
      }
      if (field.type === 'stepper') {
        return mkStepper(field.target === 'text' ? textId : field.target);
      }
      if (field.type === 'photoScale') return mkPhotoScaleField();
      if (field.type === 'mediaButton') {
        const icon = field.target === 'image' ? '/icons/image.svg' : '';
        return mkMediaBtn(field.title, field.sub, 'imgInput', icon);
      }
      if (field.type === 'mediaStack') return mkMediaPanel();
      if (field.type === 'alignGrid') return mkAlignGrid();
      if (field.type === 'actionButton') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'af-action-btn';
        b.textContent = field.label;
        const actions = {
          resetLayout: () => real('resetLayoutBtn')?.click(),
          stackText: () => real('stackTextBtn')?.click(),
        };
        b.addEventListener('click', () => actions[field.target]?.());
        return b;
      }
      return document.createElement('div');
    }

    function panelFor(type, action) {
      const schema = window.TVEditorSchema;
      const canonical = schema?.ALIASES?.[type]?.[action] || action;
      return schema?.PANELS?.[type]?.[canonical] || null;
    }

    function buildPanel(action) {
      sheetBody.innerHTML = '';
      const panel = sel ? panelFor(sel.type, action) : null;
      if (panel) {
        sheetTitle.textContent = panel.title || action;
        panel.fields.forEach(field => sheetBody.appendChild(renderField(field, sel.id)));
        return;
      }

      sheetTitle.textContent = action;
      console.warn('No editor schema panel for action:', sel?.type, action);
    }

    deselectBtn?.addEventListener('click', deselect);
    sheetDone?.addEventListener('click', closeAction);
    if (scrim) scrim.addEventListener('click', () => {
      if (app.classList.contains('action-open')) closeAction();
    });

    let dragStartY = 0, dragging = false, dragDelta = 0;
    function dragStart(e) {
      dragging = true; dragDelta = 0;
      dragStartY = e.touches ? e.touches[0].clientY : e.clientY;
      sheet.classList.add('sheet-dragging');
    }
    function dragMove(e) {
      if (!dragging) return;
      const y = e.touches ? e.touches[0].clientY : e.clientY;
      dragDelta = Math.max(0, y - dragStartY);
      sheet.style.transform = `translateY(${dragDelta}px)`;
    }
    function dragEnd() {
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove('sheet-dragging');
      sheet.style.transform = '';
      if (dragDelta > 80) closeAction();
    }
    if (sheetHandle) {
      sheetHandle.addEventListener('touchstart', dragStart, { passive: true });
      sheetHandle.addEventListener('touchmove', dragMove, { passive: true });
      sheetHandle.addEventListener('touchend', dragEnd);
      sheetHandle.addEventListener('mousedown', dragStart);
      window.addEventListener('mousemove', dragMove);
      window.addEventListener('mouseup', dragEnd);
    }

    // Canvas tap → select element
    const stageWrap = tv()?.stageWrap;
    if (stageWrap) {
      let tapStartX = 0, tapStartY = 0, tapTime = 0, tapKind = null, tapLayerId = null;
      stageWrap.addEventListener('touchstart', (e) => {
        if (app.classList.contains('sheet-open') || app.classList.contains('action-open')) { tapKind = null; return; }
        const t = e.touches[0];
        tapStartX = t.clientX;
        tapStartY = t.clientY;
        tapTime = Date.now();
        const { cx, cy } = tv().canvasCoords(e);
        const txt = tv().hitTextLayer(cx, cy);
        if (txt) { tapKind = 'text'; tapLayerId = txt; }
        else if (tv().inWaveRegion(cx, cy)) { tapKind = 'wave'; tapLayerId = null; }
        else if (tv().hitPhoto(cx, cy)) { tapKind = 'photo'; tapLayerId = null; }
        else { tapKind = 'scene'; tapLayerId = null; }
      }, { passive: true });

      stageWrap.addEventListener('touchend', (e) => {
        if (app.classList.contains('sheet-open') || app.classList.contains('action-open')) { tapKind = null; return; }
        const t = e.changedTouches[0];
        const moved = Math.hypot(t.clientX - tapStartX, t.clientY - tapStartY);
        const quick = (Date.now() - tapTime) < 400;
        if (moved < 12 && quick) {
          if (tapKind === 'text') selectText(tapLayerId);
          else if (tapKind === 'photo') selectPhoto();
          else if (tapKind === 'wave') selectWave();
          else if (tapKind === 'scene') selectScene();
          else deselect();
        }
        tapKind = null;
      });
    }

    window.addEventListener('resize', () => {
      if (window.innerWidth > 920) deselect();
    });
  })();

  // ---- Pinch: text size, photo scale/zoom, wave size ----
  (function initPinchResize() {
    const stageWrap = tv()?.stageWrap;
    if (!stageWrap) return;

    let mode = null; // 'text' | 'photo' | 'wave'
    let pinchId = null;
    let pinchStartDist = 0;
    let pinchStartVal = 0;
    let pinchStartVal2 = 0;
    let pinchMin = 0, pinchMax = 0;
    let lastVal = -1;

    const dist = e => Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );

    function midpoint(e) {
      const r = tv().canvas.getBoundingClientRect();
      const sx = tv().canvas.width / r.width;
      const sy = tv().canvas.height / r.height;
      return {
        cx: ((e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left) * sx,
        cy: ((e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top) * sy,
      };
    }

    function setSlider(id, val) {
      const el = real(id);
      if (!el) return;
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function detectPinchTarget(e) {
      const { cx, cy } = midpoint(e);
      const txt = tv().hitTextLayer(cx, cy);
      if (txt) return { mode: 'text', id: txt };
      if (tv().inWaveRegion(cx, cy)) return { mode: 'wave' };
      if (tv().hitPhoto(cx, cy)) return { mode: 'photo' };
      const cur = window.__tvSelect?.current?.();
      if (cur?.type === 'text') return { mode: 'text', id: cur.id };
      if (cur?.type === 'wave') return { mode: 'wave' };
      if (cur?.type === 'photo') return { mode: 'photo' };
      return null;
    }

    stageWrap.addEventListener('touchstart', e => {
      if (e.touches.length !== 2) return;
      if (app.classList.contains('sheet-open') || app.classList.contains('action-open')) return;
      const target = detectPinchTarget(e);
      if (!target) return;

      mode = target.mode;
      pinchStartDist = dist(e) || 1;
      lastVal = -1;

      if (mode === 'text') {
        pinchId = target.id;
        const sizeEl = real(pinchId + 'Size');
        if (!sizeEl) { mode = null; return; }
        pinchStartVal = parseFloat(sizeEl.value) || 0;
        pinchMin = parseFloat(sizeEl.min) || 12;
        pinchMax = parseFloat(sizeEl.max) || 220;
        window.__tvSelect?.selectText(pinchId);
      } else if (mode === 'photo') {
        window.__tvSelect?.selectPhoto();
        // Pinch scales the media INSIDE its frame — the crop-mode gesture, not
        // the retired cover-zoom field.
        pinchStartVal = tv().photoContentScale ?? 1;
        pinchMin = 1;
        pinchMax = 4;
      } else if (mode === 'wave') {
        window.__tvSelect?.selectWave();
        pinchStartVal = parseFloat(real('sizeSlider').value) || 0.65;
        pinchStartVal2 = parseFloat(real('heightSlider').value) || 140;
        pinchMin = parseFloat(real('sizeSlider').min) || 0.2;
        pinchMax = parseFloat(real('sizeSlider').max) || 0.85;
      }
    }, { passive: false });

    stageWrap.addEventListener('touchmove', e => {
      if (!mode || e.touches.length !== 2) return;
      e.preventDefault();
      const ratio = dist(e) / pinchStartDist;

      if (mode === 'text') {
        let ns = Math.round(pinchStartVal * ratio);
        ns = Math.max(pinchMin, Math.min(pinchMax, ns));
        if (ns === lastVal) return;
        lastVal = ns;
        setSlider(pinchId + 'Size', ns);
      } else if (mode === 'photo') {
        let nv = pinchStartVal * ratio;
        nv = Math.max(pinchMin, Math.min(pinchMax, nv));
        if (Math.abs(nv - lastVal) < 0.005 && lastVal >= 0) return;
        lastVal = nv;
        tv().setPhotoContentScale?.(nv);
      } else if (mode === 'wave') {
        const nw = Math.max(pinchMin, Math.min(pinchMax, pinchStartVal * ratio));
        const nh = Math.max(parseFloat(real('heightSlider').min), Math.min(parseFloat(real('heightSlider').max), Math.round(pinchStartVal2 * ratio)));
        if (nw === lastVal) return;
        lastVal = nw;
        setSlider('sizeSlider', nw.toFixed(2));
        setSlider('heightSlider', nh);
      }
      if (navigator.vibrate) navigator.vibrate(4);
    }, { passive: false });

    function endPinch() {
      if (mode) { mode = null; tv().saveSettings(); }
    }
    stageWrap.addEventListener('touchend', e => { if (e.touches.length < 2) endPinch(); });
    stageWrap.addEventListener('touchcancel', endPinch);
  })();
}
