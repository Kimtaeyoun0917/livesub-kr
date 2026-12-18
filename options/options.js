(() => {
  const Shared = globalThis.LiveSubShared;
  let settings = { ...Shared.DEFAULT_SETTINGS };
  let toastTimer = null;

  const previewStage = document.getElementById('previewStage');
  const previewWrapper = document.getElementById('previewWrapper');
  const previewBox = document.getElementById('previewBox');
  const previewPrimary = document.getElementById('previewPrimary');
  const previewSecondary = document.getElementById('previewSecondary');
  const toastEl = document.getElementById('toast');

  const SAMPLE_KO = '여러분 오늘 라이브 스트리밍에 오신 것을 환영합니다!';
  const SAMPLE_SRC = "Welcome everyone to today's live stream broadcast!";

  function notifySaved(msg = '설정이 실시간 저장되었습니다') {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1400);
  }

  function populateFonts() {
    const sel = document.getElementById('fontFamily');
    sel.innerHTML = '';
    for (const f of Shared.FONT_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = f.value;
      opt.textContent = f.label;
      sel.appendChild(opt);
    }
  }

  function renderPreview() {
    previewWrapper.style.left = `${settings.posXPercent ?? 50}%`;
    previewWrapper.style.top = `${Math.min(88, Math.max(15, settings.posYPercent ?? 82))}%`;
    previewWrapper.style.maxWidth = `${settings.maxBoxWidthPercent ?? 78}%`;

    previewBox.style.fontFamily = settings.fontFamily;
    previewBox.style.backgroundColor = Shared.hexToRgba(settings.bgColor, settings.bgOpacity);
    previewBox.style.backdropFilter =
      settings.backdropBlur && Number(settings.bgOpacity) > 0.03 ? 'blur(10px)' : 'none';
    previewBox.style.borderRadius = `${settings.borderRadius ?? 12}px`;
    previewBox.style.padding = `${settings.paddingY ?? 12}px ${settings.paddingX ?? 20}px`;
    previewBox.style.lineHeight = String(settings.lineHeight ?? 1.4);
    previewBox.style.textShadow = Shared.getTextShadowCss(settings.textOutline);

    const applyLine = (el, txt, size, weight, color) => {
      el.textContent = txt;
      el.style.fontSize = `${size}px`;
      el.style.fontWeight = String(weight);
      el.style.color = color;
      el.style.display = txt ? 'block' : 'none';
    };

    if (settings.displayMode === 'ko-only') {
      applyLine(previewPrimary, SAMPLE_KO, settings.koFontSize, settings.koFontWeight, settings.koColor);
      applyLine(previewSecondary, '', settings.srcFontSize, '500', settings.srcColor);
    } else if (settings.displayMode === 'source-only') {
      applyLine(previewPrimary, SAMPLE_SRC, settings.srcFontSize, '500', settings.srcColor);
      applyLine(previewSecondary, '', settings.koFontSize, settings.koFontWeight, settings.koColor);
    } else if (settings.bilingualOrder === 'source-first') {
      applyLine(previewPrimary, SAMPLE_SRC, settings.srcFontSize, '500', settings.srcColor);
      applyLine(previewSecondary, SAMPLE_KO, settings.koFontSize, settings.koFontWeight, settings.koColor);
      previewSecondary.style.marginTop = '4px';
    } else {
      applyLine(previewPrimary, SAMPLE_KO, settings.koFontSize, settings.koFontWeight, settings.koColor);
      applyLine(previewSecondary, SAMPLE_SRC, settings.srcFontSize, '500', settings.srcColor);
      previewSecondary.style.marginTop = '4px';
    }

    document.querySelectorAll('.pill[data-preset]').forEach((p) => {
      p.classList.toggle('active', p.dataset.preset === settings.preset);
    });
  }

  function fillForm() {
    document.getElementById('apiKey').value = settings.apiKey || '';
    document.getElementById('sourceMode').value = settings.sourceMode || 'auto';
    document.getElementById('audioEngine').value = settings.audioEngine || 'live-translate';
    document.getElementById('flashModel').value = settings.flashModel || 'gemini-3.5-flash-lite';
    document.getElementById('sourceLang').value = settings.sourceLang || 'auto';

    document.getElementById('ccFallbackDelaySec').value = settings.ccFallbackDelaySec ?? 5;
    document.getElementById('ccFallbackVal').textContent = settings.ccFallbackDelaySec ?? 5;

    document.getElementById('chunkSeconds').value = settings.chunkSeconds ?? 3.2;
    document.getElementById('chunkSecVal').textContent = Number(settings.chunkSeconds ?? 3.2).toFixed(1);

    const volPct = Math.round(Number(settings.passthroughVolume ?? 1.0) * 100);
    document.getElementById('passthroughVolume').value = volPct;
    document.getElementById('volVal').textContent = volPct;

    document.getElementById('contextHint').value = settings.contextHint || '';
    document.getElementById('hideNativeCC').checked = Boolean(settings.hideNativeCC);
    document.getElementById('playTranslatedAudio').checked = Boolean(settings.playTranslatedAudio);

    document.getElementById('displayMode').value = settings.displayMode || 'bilingual';
    document.getElementById('bilingualOrder').value = settings.bilingualOrder || 'ko-first';
    document.getElementById('fontFamily').value = settings.fontFamily || Shared.FONT_OPTIONS[0].value;
    document.getElementById('koFontWeight').value = String(settings.koFontWeight || '700');

    document.getElementById('koFontSize').value = settings.koFontSize ?? 26;
    document.getElementById('koSizeVal').textContent = settings.koFontSize ?? 26;
    document.getElementById('koColor').value = settings.koColor || '#FFFFFF';

    document.getElementById('srcFontSize').value = settings.srcFontSize ?? 17;
    document.getElementById('srcSizeVal').textContent = settings.srcFontSize ?? 17;
    document.getElementById('srcColor').value = settings.srcColor || '#CBD5E1';

    const opPct = Math.round(Number(settings.bgOpacity ?? 0.72) * 100);
    document.getElementById('bgOpacity').value = opPct;
    document.getElementById('bgOpacityVal').textContent = opPct;
    document.getElementById('bgColor').value = settings.bgColor || '#0F172A';

    document.getElementById('textOutline').value = settings.textOutline || 'shadow';

    document.getElementById('borderRadius').value = settings.borderRadius ?? 12;
    document.getElementById('radiusVal').textContent = settings.borderRadius ?? 12;

    document.getElementById('maxBoxWidthPercent').value = settings.maxBoxWidthPercent ?? 78;
    document.getElementById('widthVal').textContent = settings.maxBoxWidthPercent ?? 78;

    document.getElementById('paddingX').value = settings.paddingX ?? 20;
    document.getElementById('padXVal').textContent = settings.paddingX ?? 20;
    document.getElementById('paddingY').value = settings.paddingY ?? 12;
    document.getElementById('padYVal').textContent = settings.paddingY ?? 12;

    const hideVal = Number(settings.autoHideSec ?? 7);
    document.getElementById('autoHideSec').value = hideVal;
    document.getElementById('autoHideVal').textContent = hideVal === 0 ? '계속 유지' : `${hideVal}초`;

    document.getElementById('backdropBlur').checked = Boolean(settings.backdropBlur);
    document.getElementById('showFloatingToolbar').checked = Boolean(settings.showFloatingToolbar);
    document.getElementById('lockPosition').checked = Boolean(settings.lockPosition);

    renderPreview();
  }

  async function updatePatch(patch, customStyle = false) {
    const finalPatch = customStyle ? { ...patch, preset: 'custom' } : patch;
    settings = await Shared.saveSettings(finalPatch);
    renderPreview();
    notifySaved();
  }

  // 미리보기 영역 드래그 지원
  let dragging = false;
  previewBox.addEventListener('pointerdown', (e) => {
    if (settings.lockPosition) return;
    dragging = true;
    previewBox.setPointerCapture(e.pointerId);
  });
  previewBox.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = previewStage.getBoundingClientRect();
    const xPct = Math.min(92, Math.max(8, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.min(92, Math.max(10, ((e.clientY - rect.top) / rect.height) * 100));
    settings.posXPercent = Number(xPct.toFixed(1));
    settings.posYPercent = Number(yPct.toFixed(1));
    renderPreview();
  });
  previewBox.addEventListener('pointerup', async (e) => {
    if (!dragging) return;
    dragging = false;
    try {
      previewBox.releasePointerCapture(e.pointerId);
    } catch (_) {}
    await updatePatch({
      posXPercent: settings.posXPercent,
      posYPercent: settings.posYPercent
    });
  });

  // 프리셋 버튼
  document.querySelectorAll('.pill[data-preset]').forEach((pill) => {
    pill.addEventListener('click', async () => {
      const key = pill.dataset.preset;
      const preset = Shared.STYLE_PRESETS[key];
      if (!preset) return;
      const { name: _n, ...styleOnly } = preset;
      settings = await Shared.saveSettings({ ...styleOnly, preset: key });
      fillForm();
      notifySaved(`'${preset.name}' 프리셋이 적용되었습니다`);
    });
  });

  // 기본값 복원
  document.getElementById('btnResetDefaults').addEventListener('click', async () => {
    const keepApiKey = settings.apiKey;
    settings = await Shared.saveSettings({ ...Shared.DEFAULT_SETTINGS, apiKey: keepApiKey });
    fillForm();
    notifySaved('모든 스타일이 기본값으로 복원되었습니다');
  });

  // API 키 연결 테스트
  document.getElementById('apiKey').addEventListener('change', (e) => {
    updatePatch({ apiKey: e.target.value.trim() });
  });

  document.getElementById('btnTestKey').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const keyStatus = document.getElementById('keyStatus');
    const apiKey = document.getElementById('apiKey').value.trim();
    await updatePatch({ apiKey });
    btn.disabled = true;
    btn.textContent = '확인 중...';
    chrome.runtime.sendMessage(
      { type: 'TEST_API_KEY', apiKey, model: settings.flashModel },
      (res) => {
        btn.disabled = false;
        btn.textContent = '연결 테스트';
        if (res?.ok) {
          keyStatus.style.color = '#34D399';
          keyStatus.textContent = `✓ 연결 성공! 테스트 번역 응답: "${res.sample}"`;
        } else {
          keyStatus.style.color = '#F87171';
          keyStatus.textContent = `✕ 연결 실패: ${res?.error || 'API 키를 다시 확인해주세요.'}`;
        }
      }
    );
  });

  // 셀렉트 & 텍스트 컨트롤
  ['sourceMode', 'audioEngine', 'flashModel', 'sourceLang', 'displayMode', 'bilingualOrder', 'fontFamily'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      updatePatch({ [id]: e.target.value });
    });
  });

  ['koFontWeight', 'textOutline'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      updatePatch({ [id]: e.target.value }, true);
    });
  });

  document.getElementById('contextHint').addEventListener('change', (e) => {
    updatePatch({ contextHint: e.target.value.trim() });
  });

  // 체크박스
  ['hideNativeCC', 'playTranslatedAudio', 'backdropBlur', 'showFloatingToolbar', 'lockPosition'].forEach((id) => {
    document.getElementById(id).addEventListener('change', (e) => {
      updatePatch({ [id]: e.target.checked });
    });
  });

  // 슬라이더 & 컬러
  document.getElementById('ccFallbackDelaySec').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('ccFallbackVal').textContent = v;
    updatePatch({ ccFallbackDelaySec: v });
  });

  document.getElementById('chunkSeconds').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('chunkSecVal').textContent = v.toFixed(1);
    updatePatch({ chunkSeconds: v });
  });

  document.getElementById('passthroughVolume').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    document.getElementById('volVal').textContent = pct;
    updatePatch({ passthroughVolume: Number((pct / 100).toFixed(2)) });
  });

  document.getElementById('koFontSize').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('koSizeVal').textContent = v;
    updatePatch({ koFontSize: v }, true);
  });

  document.getElementById('srcFontSize').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('srcSizeVal').textContent = v;
    updatePatch({ srcFontSize: v }, true);
  });

  document.getElementById('bgOpacity').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    document.getElementById('bgOpacityVal').textContent = pct;
    updatePatch({ bgOpacity: Number((pct / 100).toFixed(2)) }, true);
  });

  ['koColor', 'srcColor', 'bgColor'].forEach((id) => {
    document.getElementById(id).addEventListener('input', (e) => {
      updatePatch({ [id]: e.target.value }, true);
    });
  });

  document.getElementById('borderRadius').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('radiusVal').textContent = v;
    updatePatch({ borderRadius: v }, true);
  });

  document.getElementById('maxBoxWidthPercent').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('widthVal').textContent = v;
    updatePatch({ maxBoxWidthPercent: v });
  });

  document.getElementById('paddingX').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('padXVal').textContent = v;
    updatePatch({ paddingX: v }, true);
  });

  document.getElementById('paddingY').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('padYVal').textContent = v;
    updatePatch({ paddingY: v }, true);
  });

  document.getElementById('autoHideSec').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('autoHideVal').textContent = v === 0 ? '계속 유지' : `${v}초`;
    updatePatch({ autoHideSec: v });
  });

  async function init() {
    populateFonts();
    settings = await Shared.getSettings();
    fillForm();
  }

  init();
})();
