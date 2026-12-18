(() => {
  if (window.__LIVESUB_KR_CONTENT_LOADED__) return;
  window.__LIVESUB_KR_CONTENT_LOADED__ = true;

  const Shared = globalThis.LiveSubShared;
  let settings = { ...Shared.DEFAULT_SETTINGS };
  let sessionRunning = false;

  // DOM & Shadow Root 참조
  let hostEl = null;
  let shadow = null;
  let wrapperEl = null;
  let boxEl = null;
  let primaryLineEl = null;
  let secondaryLineEl = null;
  let statusBadgeEl = null;
  let toolbarEl = null;
  let historyDrawerEl = null;
  let historyListEl = null;
  let historySearchInput = null;
  let hideNativeStyleEl = null;

  // 상태 관리
  let autoHideTimer = null;
  let statusFadeTimer = null;
  let isDragging = false;
  let dragOffset = { x: 0, y: 0 };
  let drawerOpen = false;
  let cachedHistory = [];

  // CC 감지 상태
  let ccObserver = null;
  let ccPollInterval = null;
  let lastRawCcText = '';
  let lastTranslatedCcSource = '';
  let ccDebounceTimer = null;
  let ccReqSeq = 0;

  const CC_SELECTORS = [
    '.ytp-caption-window-container .ytp-caption-segment', // YouTube / YouTube Live
    '[data-a-target="player-caption-text"]', // Twitch
    '.player-captions-container span', // Twitch fallback
    '.player-timedtext-text-container span', // Netflix
    '.bpx-player-subtitle-panel-text', // Bilibili
    '.vjs-text-track-display .vjs-text-track-cue', // Video.js (Kick, Brightcove 등)
    '.shaka-text-container span', // Shaka Player
    '.jw-text-track-cue', // JW Player
    '[data-purpose="captions-cue-text"]', // Udemy
    '.vp-captions span' // Vimeo
  ];

  // ==================== Shadow DOM 오버레이 생성 ====================
  function ensureOverlayDom() {
    if (hostEl && shadow) return;

    hostEl = document.createElement('div');
    hostEl.id = 'livesub-kr-overlay-host';
    hostEl.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483646;margin:0;padding:0;border:0;background:transparent;';

    shadow = hostEl.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = `
      :host {
        all: initial;
      }
      * {
        box-sizing: border-box;
      }
      .ls-stage {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        z-index: 2147483646;
        overflow: hidden;
      }
      .ls-wrapper {
        position: absolute;
        transform: translate(-50%, -50%);
        display: none;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        pointer-events: auto;
        user-select: none;
        transition: opacity 0.18s ease;
        max-width: 92vw;
      }
      .ls-wrapper.visible {
        display: flex;
      }
      .ls-wrapper.locked {
        pointer-events: none;
      }
      .ls-wrapper.locked .ls-toolbar {
        pointer-events: auto;
      }
      .ls-toolbar {
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.88);
        border: 1px solid rgba(148, 163, 184, 0.28);
        backdrop-filter: blur(8px);
        color: #F8FAFC;
        font-family: -apple-system, BlinkMacSystemFont, "Malgun Gothic", sans-serif;
        font-size: 11px;
        opacity: 0;
        transform: translateY(4px);
        transition: opacity 0.16s ease, transform 0.16s ease;
        box-shadow: 0 4px 14px rgba(0,0,0,0.45);
      }
      .ls-wrapper:hover .ls-toolbar,
      .ls-toolbar.force-show {
        opacity: 1;
        transform: translateY(0);
      }
      .ls-toolbar.hidden-bar {
        display: none !important;
      }
      .ls-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 7px;
        border-radius: 999px;
        font-weight: 700;
        font-size: 10.5px;
        background: rgba(16, 185, 129, 0.22);
        color: #6EE7B7;
      }
      .ls-badge.cc {
        background: rgba(59, 130, 246, 0.25);
        color: #93C5FD;
      }
      .ls-badge.warn {
        background: rgba(245, 158, 11, 0.25);
        color: #FCD34D;
      }
      .ls-badge.error {
        background: rgba(239, 68, 68, 0.28);
        color: #FCA5A5;
      }
      .ls-btn {
        appearance: none;
        border: none;
        background: rgba(255,255,255,0.08);
        color: #E2E8F0;
        border-radius: 6px;
        padding: 3px 7px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.14s ease, color 0.14s ease;
      }
      .ls-btn:hover {
        background: rgba(99, 102, 241, 0.65);
        color: #FFFFFF;
      }
      .ls-btn.active {
        background: rgba(79, 70, 229, 0.85);
        color: #FFFFFF;
      }
      .ls-box {
        cursor: grab;
        text-align: center;
        word-break: keep-all;
        overflow-wrap: break-word;
        transition: background-color 0.15s ease, opacity 0.2s ease;
      }
      .ls-box:active {
        cursor: grabbing;
      }
      .ls-line-primary {
        margin: 0;
        padding: 0;
        white-space: pre-wrap;
      }
      .ls-line-secondary {
        margin: 4px 0 0 0;
        padding: 0;
        white-space: pre-wrap;
        opacity: 0.92;
      }
      .ls-line-secondary:empty,
      .ls-line-primary:empty {
        display: none;
      }
      .ls-streaming-dot {
        display: inline-block;
        width: 6px;
        height: 6px;
        margin-left: 5px;
        border-radius: 50%;
        background: #38BDF8;
        vertical-align: middle;
        animation: lsPulse 1s infinite ease-in-out;
      }
      @keyframes lsPulse {
        0%, 100% { opacity: 0.35; transform: scale(0.85); }
        50% { opacity: 1; transform: scale(1.15); }
      }

      /* 인페이지 플로팅 자막 히스토리 패널 (전체화면에서도 동작) */
      .ls-drawer {
        position: fixed;
        top: 16px;
        right: 16px;
        width: 350px;
        max-width: calc(100vw - 32px);
        height: min(520px, calc(100vh - 32px));
        background: rgba(15, 23, 42, 0.93);
        backdrop-filter: blur(14px);
        border: 1px solid rgba(148, 163, 184, 0.28);
        border-radius: 16px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
        color: #F8FAFC;
        font-family: -apple-system, BlinkMacSystemFont, "Malgun Gothic", sans-serif;
        display: none;
        flex-direction: column;
        pointer-events: auto;
        z-index: 2147483647;
        overflow: hidden;
      }
      .ls-drawer.open {
        display: flex;
      }
      .ls-drawer-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.18);
        background: rgba(30, 41, 59, 0.65);
      }
      .ls-drawer-title {
        font-size: 13.5px;
        font-weight: 700;
        color: #F8FAFC;
      }
      .ls-drawer-actions {
        display: flex;
        gap: 5px;
      }
      .ls-drawer-search {
        padding: 8px 12px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.15);
      }
      .ls-drawer-search input {
        width: 100%;
        padding: 6px 10px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        background: rgba(15, 23, 42, 0.8);
        color: #F8FAFC;
        font-size: 12px;
        outline: none;
      }
      .ls-drawer-search input:focus {
        border-color: #6366F1;
      }
      .ls-drawer-list {
        flex: 1;
        overflow-y: auto;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .ls-hist-item {
        padding: 8px 10px;
        border-radius: 10px;
        background: rgba(30, 41, 59, 0.68);
        border: 1px solid rgba(148, 163, 184, 0.14);
        cursor: pointer;
        transition: border-color 0.14s ease, background 0.14s ease;
      }
      .ls-hist-item:hover {
        border-color: rgba(99, 102, 241, 0.6);
        background: rgba(30, 41, 59, 0.95);
      }
      .ls-hist-meta {
        display: flex;
        justify-content: space-between;
        font-size: 10.5px;
        color: #94A3B8;
        margin-bottom: 4px;
      }
      .ls-hist-ko {
        font-size: 13px;
        font-weight: 600;
        color: #F8FAFC;
        line-height: 1.4;
      }
      .ls-hist-src {
        font-size: 11.5px;
        color: #94A3B8;
        margin-top: 3px;
        line-height: 1.35;
      }
      .ls-empty {
        text-align: center;
        color: #64748B;
        font-size: 12px;
        margin-top: 40px;
      }
    `;

    const stageEl = document.createElement('div');
    stageEl.className = 'ls-stage';

    wrapperEl = document.createElement('div');
    wrapperEl.className = 'ls-wrapper';

    // 미니 플로팅 툴바
    toolbarEl = document.createElement('div');
    toolbarEl.className = 'ls-toolbar';

    statusBadgeEl = document.createElement('span');
    statusBadgeEl.className = 'ls-badge';
    statusBadgeEl.textContent = 'LIVE 자막';

    const btnBilingual = createToolbarBtn('한/원', '원문+한국어 이중 자막 켜기/끄기', async () => {
      const next = settings.displayMode === 'bilingual' ? 'ko-only' : 'bilingual';
      settings = await Shared.saveSettings({ displayMode: next });
      applySettingsToOverlay();
    });
    btnBilingual.dataset.role = 'bilingual';

    const btnSmaller = createToolbarBtn('A-', '글자 작게', async () => {
      const nextKo = Math.max(14, Number(settings.koFontSize || 26) - 2);
      const nextSrc = Math.max(11, Number(settings.srcFontSize || 17) - 1);
      settings = await Shared.saveSettings({ koFontSize: nextKo, srcFontSize: nextSrc, preset: 'custom' });
      applySettingsToOverlay();
    });

    const btnLarger = createToolbarBtn('A+', '글자 크게', async () => {
      const nextKo = Math.min(58, Number(settings.koFontSize || 26) + 2);
      const nextSrc = Math.min(40, Number(settings.srcFontSize || 17) + 1);
      settings = await Shared.saveSettings({ koFontSize: nextKo, srcFontSize: nextSrc, preset: 'custom' });
      applySettingsToOverlay();
    });

    const btnResetPos = createToolbarBtn('중앙', '자막 위치 하단 중앙으로 초기화', async () => {
      settings = await Shared.saveSettings({ posXPercent: 50, posYPercent: 86 });
      applySettingsToOverlay();
    });

    const btnLock = createToolbarBtn('잠금', '마우스 드래그 위치 잠금/해제', async () => {
      settings = await Shared.saveSettings({ lockPosition: !settings.lockPosition });
      applySettingsToOverlay();
    });
    btnLock.dataset.role = 'lock';

    const btnHistory = createToolbarBtn('기록', '지나간 자막 기록 보기 및 저장', () => {
      toggleHistoryDrawer();
    });

    const btnStop = createToolbarBtn('✕', '실시간 자막 종료', () => {
      chrome.runtime.sendMessage({ type: 'STOP_SESSION' });
    });

    toolbarEl.append(
      statusBadgeEl,
      btnBilingual,
      btnSmaller,
      btnLarger,
      btnResetPos,
      btnLock,
      btnHistory,
      btnStop
    );

    // 자막 본문 박스
    boxEl = document.createElement('div');
    boxEl.className = 'ls-box';

    primaryLineEl = document.createElement('div');
    primaryLineEl.className = 'ls-line-primary';

    secondaryLineEl = document.createElement('div');
    secondaryLineEl.className = 'ls-line-secondary';

    boxEl.append(primaryLineEl, secondaryLineEl);
    wrapperEl.append(toolbarEl, boxEl);

    // 인페이지 히스토리 드로어
    historyDrawerEl = document.createElement('div');
    historyDrawerEl.className = 'ls-drawer';
    historyDrawerEl.innerHTML = `
      <div class="ls-drawer-header">
        <span class="ls-drawer-title">자막 기록 (클릭 시 복사)</span>
        <div class="ls-drawer-actions">
          <button class="ls-btn" data-act="srt" title="SRT 자막 파일로 저장">.SRT</button>
          <button class="ls-btn" data-act="txt" title="TXT 텍스트로 저장">.TXT</button>
          <button class="ls-btn" data-act="clear" title="기록 비우기">비우기</button>
          <button class="ls-btn" data-act="close" title="닫기">✕</button>
        </div>
      </div>
      <div class="ls-drawer-search">
        <input type="text" placeholder="지나간 자막 검색 (원문 또는 한국어)..." />
      </div>
      <div class="ls-drawer-list"></div>
    `;

    historySearchInput = historyDrawerEl.querySelector('input');
    historyListEl = historyDrawerEl.querySelector('.ls-drawer-list');

    historySearchInput.addEventListener('input', () => renderHistoryDrawerList());
    // 키 입력이 유튜브 단축키(스페이스바, F, M 등)로 전파되지 않도록 차단
    historySearchInput.addEventListener('keydown', (e) => e.stopPropagation());
    historySearchInput.addEventListener('keyup', (e) => e.stopPropagation());

    historyDrawerEl.querySelector('[data-act="srt"]').addEventListener('click', () => {
      downloadFile(Shared.exportToSrt(cachedHistory, true), `livesub-${Date.now()}.srt`, 'text/plain;charset=utf-8');
    });
    historyDrawerEl.querySelector('[data-act="txt"]').addEventListener('click', () => {
      downloadFile(Shared.exportToTxt(cachedHistory, true), `livesub-${Date.now()}.txt`, 'text/plain;charset=utf-8');
    });
    historyDrawerEl.querySelector('[data-act="clear"]').addEventListener('click', async () => {
      await Shared.clearHistory();
      cachedHistory = [];
      renderHistoryDrawerList();
    });
    historyDrawerEl.querySelector('[data-act="close"]').addEventListener('click', () => {
      toggleHistoryDrawer(false);
    });

    stageEl.append(wrapperEl, historyDrawerEl);
    shadow.append(styleEl, stageEl);

    setupDragHandlers();
    mountHostToCurrentFullscreenOrBody();
    applySettingsToOverlay();
  }

  function createToolbarBtn(label, title, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ls-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  function downloadFile(content, filename, mimeType) {
    if (!content) return;
    const blob = new Blob(['\uFEFF' + content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ==================== 전체화면(Fullscreen) 완벽 대응 ====================
  function mountHostToCurrentFullscreenOrBody() {
    if (!hostEl) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;

    if (fsEl) {
      if (fsEl.tagName === 'VIDEO') {
        // 순수 <video> 태그가 직접 전체화면인 경우 Top-Layer Popover 활용
        if (hostEl.parentElement !== document.body) {
          document.body.appendChild(hostEl);
        }
        try {
          hostEl.setAttribute('popover', 'manual');
          hostEl.showPopover();
        } catch (_) {}
      } else {
        // 유튜브, 트위치, 넷플릭스 등 플레이어 컨테이너 전체화면: 해당 컨테이너 내부로 이동
        try {
          if (hostEl.hasAttribute('popover')) {
            hostEl.hidePopover?.();
            hostEl.removeAttribute('popover');
          }
        } catch (_) {}
        if (hostEl.parentElement !== fsEl) {
          fsEl.appendChild(hostEl);
        }
      }
    } else {
      try {
        if (hostEl.hasAttribute('popover')) {
          hostEl.hidePopover?.();
          hostEl.removeAttribute('popover');
        }
      } catch (_) {}
      const targetParent = document.body || document.documentElement;
      if (targetParent && hostEl.parentElement !== targetParent) {
        targetParent.appendChild(hostEl);
      }
    }
  }

  document.addEventListener('fullscreenchange', mountHostToCurrentFullscreenOrBody);
  document.addEventListener('webkitfullscreenchange', mountHostToCurrentFullscreenOrBody);

  // ==================== 마우스 자유 드래그 이동 ====================
  function setupDragHandlers() {
    if (!boxEl || !wrapperEl) return;

    boxEl.addEventListener('pointerdown', (e) => {
      if (settings.lockPosition || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      isDragging = true;
      boxEl.setPointerCapture(e.pointerId);

      const rect = wrapperEl.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      dragOffset.x = e.clientX - centerX;
      dragOffset.y = e.clientY - centerY;
    });

    boxEl.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      e.preventDefault();
      e.stopPropagation();

      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);

      const newCenterX = e.clientX - dragOffset.x;
      const newCenterY = e.clientY - dragOffset.y;

      const xPct = Math.min(94, Math.max(6, (newCenterX / vw) * 100));
      const yPct = Math.min(95, Math.max(5, (newCenterY / vh) * 100));

      settings.posXPercent = Number(xPct.toFixed(2));
      settings.posYPercent = Number(yPct.toFixed(2));

      wrapperEl.style.left = `${settings.posXPercent}%`;
      wrapperEl.style.top = `${settings.posYPercent}%`;
    });

    const finishDrag = async (e) => {
      if (!isDragging) return;
      isDragging = false;
      try {
        boxEl.releasePointerCapture(e.pointerId);
      } catch (_) {}
      await Shared.saveSettings({
        posXPercent: settings.posXPercent,
        posYPercent: settings.posYPercent
      });
    };

    boxEl.addEventListener('pointerup', finishDrag);
    boxEl.addEventListener('pointercancel', finishDrag);
  }

  // ==================== 스타일 및 설정 실시간 반영 ====================
  let currentRendered = {
    source: '',
    translation: '',
    isFinal: true
  };

  function applySettingsToOverlay() {
    if (!wrapperEl || !boxEl) return;

    wrapperEl.style.left = `${settings.posXPercent ?? 50}%`;
    wrapperEl.style.top = `${settings.posYPercent ?? 86}%`;
    wrapperEl.style.width = 'max-content';
    wrapperEl.style.maxWidth = `${settings.maxBoxWidthPercent ?? 78}vw`;
    wrapperEl.classList.toggle('locked', Boolean(settings.lockPosition));

    toolbarEl.classList.toggle('hidden-bar', !settings.showFloatingToolbar);

    const bilingualBtn = toolbarEl.querySelector('[data-role="bilingual"]');
    if (bilingualBtn) {
      bilingualBtn.classList.toggle('active', settings.displayMode === 'bilingual');
    }
    const lockBtn = toolbarEl.querySelector('[data-role="lock"]');
    if (lockBtn) {
      lockBtn.classList.toggle('active', Boolean(settings.lockPosition));
      lockBtn.textContent = settings.lockPosition ? '잠김' : '잠금';
    }

    boxEl.style.fontFamily = settings.fontFamily;
    boxEl.style.backgroundColor = Shared.hexToRgba(settings.bgColor, settings.bgOpacity);
    boxEl.style.backdropFilter =
      settings.backdropBlur && Number(settings.bgOpacity) > 0.03 ? 'blur(10px)' : 'none';
    boxEl.style.borderRadius = `${settings.borderRadius ?? 12}px`;
    boxEl.style.padding = `${settings.paddingY ?? 12}px ${settings.paddingX ?? 20}px`;
    boxEl.style.lineHeight = String(settings.lineHeight ?? 1.4);
    boxEl.style.textShadow = Shared.getTextShadowCss(settings.textOutline);
    boxEl.style.cursor = settings.lockPosition ? 'default' : 'grab';

    updateNativeCcVisibility();
    renderTextLines();
  }

  function updateNativeCcVisibility() {
    const shouldHide = sessionRunning && settings.hideNativeCC;
    if (shouldHide) {
      if (!hideNativeStyleEl) {
        hideNativeStyleEl = document.createElement('style');
        hideNativeStyleEl.id = 'livesub-kr-hide-native-cc';
        // display:none 대신 opacity:0을 사용하여 사이트 플레이어가 자막 DOM 텍스트 갱신을 멈추지 않도록 보장
        hideNativeStyleEl.textContent = `
          .ytp-caption-window-container,
          .player-captions-container,
          [data-a-target="player-caption-text"],
          .player-timedtext-text-container,
          .bpx-player-subtitle-panel,
          .vjs-text-track-display,
          .shaka-text-container {
            opacity: 0 !important;
            pointer-events: none !important;
          }
        `;
        (document.head || document.documentElement).appendChild(hideNativeStyleEl);
      }
    } else if (hideNativeStyleEl) {
      hideNativeStyleEl.remove();
      hideNativeStyleEl = null;
    }
  }

  function renderTextLines() {
    if (!primaryLineEl || !secondaryLineEl) return;

    const ko = (currentRendered.translation || '').trim();
    const src = (currentRendered.source || '').trim();

    if (!ko && !src) {
      primaryLineEl.textContent = '';
      secondaryLineEl.textContent = '';
      return;
    }

    const koStyle = {
      fontSize: `${settings.koFontSize ?? 26}px`,
      fontWeight: String(settings.koFontWeight ?? '700'),
      color: settings.koColor || '#FFFFFF'
    };
    const srcStyle = {
      fontSize: `${settings.srcFontSize ?? 17}px`,
      fontWeight: '500',
      color: settings.srcColor || '#CBD5E1'
    };

    const assignLine = (el, text, st, showDot = false) => {
      el.style.fontSize = st.fontSize;
      el.style.fontWeight = st.fontWeight;
      el.style.color = st.color;
      el.textContent = text;
      if (showDot && text) {
        const dot = document.createElement('span');
        dot.className = 'ls-streaming-dot';
        el.appendChild(dot);
      }
    };

    const streaming = !currentRendered.isFinal;

    if (settings.displayMode === 'ko-only') {
      assignLine(primaryLineEl, ko || src, koStyle, streaming);
      assignLine(secondaryLineEl, '', srcStyle, false);
    } else if (settings.displayMode === 'source-only') {
      assignLine(primaryLineEl, src || ko, srcStyle, streaming);
      assignLine(secondaryLineEl, '', koStyle, false);
    } else {
      // 이중 자막 (bilingual)
      const showBoth = src && ko && src !== ko;
      if (!showBoth) {
        assignLine(primaryLineEl, ko || src, koStyle, streaming);
        assignLine(secondaryLineEl, '', srcStyle, false);
      } else if (settings.bilingualOrder === 'source-first') {
        assignLine(primaryLineEl, src, srcStyle, false);
        assignLine(secondaryLineEl, ko, koStyle, streaming);
      } else {
        assignLine(primaryLineEl, ko, koStyle, streaming);
        assignLine(secondaryLineEl, src, srcStyle, false);
      }
    }
  }

  function showSubtitle({ source, translation, isFinal = true, origin = 'audio' }) {
    ensureOverlayDom();
    mountHostToCurrentFullscreenOrBody();

    currentRendered = {
      source: source || '',
      translation: translation || '',
      isFinal
    };

    if (origin === 'cc') {
      setStatusBadge('cc', 'CC 자막 번역');
    } else {
      setStatusBadge('active', 'LIVE 오디오');
    }

    renderTextLines();
    wrapperEl.classList.add('visible');
    wrapperEl.style.opacity = '1';

    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
    const hideSec = Number(settings.autoHideSec ?? 7);
    if (hideSec > 0 && isFinal) {
      autoHideTimer = setTimeout(() => {
        if (wrapperEl) {
          wrapperEl.style.opacity = '0.0';
          setTimeout(() => {
            if (wrapperEl && wrapperEl.style.opacity === '0') {
              currentRendered = { source: '', translation: '', isFinal: true };
              renderTextLines();
            }
          }, 220);
        }
      }, hideSec * 1000);
    }
  }

  function setStatusBadge(level, text) {
    if (!statusBadgeEl) return;
    statusBadgeEl.className = 'ls-badge';
    if (level === 'cc') statusBadgeEl.classList.add('cc');
    else if (level === 'warn') statusBadgeEl.classList.add('warn');
    else if (level === 'error') statusBadgeEl.classList.add('error');
    statusBadgeEl.textContent = text;
  }

  function showStatusNotice(level, message) {
    ensureOverlayDom();
    mountHostToCurrentFullscreenOrBody();
    setStatusBadge(level, level === 'error' ? '오류' : level === 'cc' ? 'CC 번역' : 'LIVE 자막');

    // 아직 아무 자막이 없을 때 안내 문구로 잠깐 표시
    if (!currentRendered.translation && !currentRendered.source) {
      currentRendered = {
        source: '',
        translation: message,
        isFinal: true
      };
      renderTextLines();
      wrapperEl.classList.add('visible');
      wrapperEl.style.opacity = '1';

      if (statusFadeTimer) clearTimeout(statusFadeTimer);
      statusFadeTimer = setTimeout(() => {
        if (currentRendered.translation === message) {
          currentRendered = { source: '', translation: '', isFinal: true };
          renderTextLines();
        }
      }, 4000);
    }
  }

  // ==================== 인페이지 히스토리 드로어 ====================
  async function toggleHistoryDrawer(forceState) {
    ensureOverlayDom();
    drawerOpen = typeof forceState === 'boolean' ? forceState : !drawerOpen;
    historyDrawerEl.classList.toggle('open', drawerOpen);
    if (drawerOpen) {
      cachedHistory = await Shared.getHistory();
      renderHistoryDrawerList();
    }
  }

  function renderHistoryDrawerList() {
    if (!historyListEl) return;
    const query = (historySearchInput?.value || '').trim().toLowerCase();
    const items = query
      ? cachedHistory.filter(
          (it) =>
            (it.translation || '').toLowerCase().includes(query) ||
            (it.source || '').toLowerCase().includes(query)
        )
      : cachedHistory;

    historyListEl.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ls-empty';
      empty.textContent = query ? '검색 결과가 없습니다.' : '아직 기록된 자막이 없습니다.';
      historyListEl.appendChild(empty);
      return;
    }

    // 최신 항목까지 스크롤하되 시간순 표시
    const recent = items.slice(-200);
    for (const item of recent) {
      const card = document.createElement('div');
      card.className = 'ls-hist-item';
      const timeStr = Shared.formatClockTime(item.timestamp || Date.now());
      const badgeStr = item.origin === 'cc' ? 'CC 자막' : '오디오 인식';

      const meta = document.createElement('div');
      meta.className = 'ls-hist-meta';
      meta.innerHTML = `<span>${timeStr}</span><span>${badgeStr}</span>`;

      const koDiv = document.createElement('div');
      koDiv.className = 'ls-hist-ko';
      koDiv.textContent = item.translation || item.source || '';

      card.append(meta, koDiv);

      if (item.source && item.source !== item.translation) {
        const srcDiv = document.createElement('div');
        srcDiv.className = 'ls-hist-src';
        srcDiv.textContent = item.source;
        card.appendChild(srcDiv);
      }

      card.addEventListener('click', () => {
        const copyTxt =
          item.source && item.source !== item.translation
            ? `${item.translation}\n${item.source}`
            : item.translation || item.source;
        navigator.clipboard?.writeText(copyTxt);
        meta.lastElementChild.textContent = '복사됨 ✓';
        setTimeout(() => {
          meta.lastElementChild.textContent = badgeStr;
        }, 1200);
      });

      historyListEl.appendChild(card);
    }
    historyListEl.scrollTop = historyListEl.scrollHeight;
  }

  // ==================== 사이트 자체 외국어 자막(CC) 실시간 감지 ====================
  function extractPageCaptionText() {
    // 1. 주요 스트리밍 플랫폼 자막 DOM 탐색
    for (const selector of CC_SELECTORS) {
      const nodes = document.querySelectorAll(selector);
      if (nodes && nodes.length > 0) {
        const parts = [];
        nodes.forEach((node) => {
          // 우리 자체 오버레이는 Shadow DOM 내부이지만 안전을 위해 제외 확인
          if (hostEl && hostEl.contains(node)) return;
          const t = (node.textContent || '').trim();
          if (t) parts.push(t);
        });
        const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) return joined;
      }
    }

    // 2. 표준 HTML5 <video> textTracks activeCues 탐색
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      if (!video.textTracks) continue;
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if (track.mode === 'showing' && track.activeCues && track.activeCues.length > 0) {
          const cues = [];
          for (let j = 0; j < track.activeCues.length; j++) {
            const cueText = (track.activeCues[j].text || '').replace(/<[^>]+>/g, '').trim();
            if (cueText) cues.push(cueText);
          }
          const joined = cues.join(' ').replace(/\s+/g, ' ').trim();
          if (joined) return joined;
        }
      }
    }

    return '';
  }

  function checkAndTranslatePageCc() {
    if (!sessionRunning) return;
    if (settings.sourceMode === 'audio') return; // 오디오 전용 모드일 때는 CC 무시

    const raw = extractPageCaptionText();
    if (!raw || raw === lastRawCcText) return;
    lastRawCcText = raw;

    // 유튜브 자동생성 라이브 자막처럼 한 단어씩 빠르게 붙는 경우 디바운스 처리
    if (settings.displayMode !== 'ko-only' && lastTranslatedCcSource) {
      // 이중자막 모드에서는 원문 변화를 먼저 부드럽게 반영
      showSubtitle({
        source: raw,
        translation: currentRendered.translation || '번역 중...',
        isFinal: false,
        origin: 'cc'
      });
    }

    if (ccDebounceTimer) {
      clearTimeout(ccDebounceTimer);
    }

    const wordDiff = Math.abs(raw.split(/\s+/).length - lastTranslatedCcSource.split(/\s+/).length);
    const delay = wordDiff >= 5 ? 60 : 250;

    ccDebounceTimer = setTimeout(() => {
      requestCcTranslation(raw);
    }, delay);
  }

  function requestCcTranslation(textToTranslate) {
    if (!sessionRunning || !textToTranslate) return;
    const seq = ++ccReqSeq;
    lastTranslatedCcSource = textToTranslate;

    chrome.runtime.sendMessage(
      {
        type: 'TRANSLATE_CC_TEXT',
        text: textToTranslate
      },
      (res) => {
        if (chrome.runtime.lastError) return;
        // 더 최신 자막 요청이 이미 출발했다면 이전 응답으로 덮어쓰지 않음
        if (seq < ccReqSeq) return;
        if (!res?.ok || !res.result) return;

        showSubtitle({
          source: res.result.source,
          translation: res.result.translation,
          isFinal: true,
          origin: 'cc'
        });
      }
    );
  }

  function startCcWatcher() {
    stopCcWatcher();
    if (!sessionRunning || settings.sourceMode === 'audio') return;

    ccObserver = new MutationObserver(() => {
      checkAndTranslatePageCc();
    });

    if (document.body) {
      ccObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    // HTML5 textTracks cuechange 폴링 백업
    ccPollInterval = setInterval(checkAndTranslatePageCc, 350);
  }

  function stopCcWatcher() {
    if (ccObserver) {
      ccObserver.disconnect();
      ccObserver = null;
    }
    if (ccPollInterval) {
      clearInterval(ccPollInterval);
      ccPollInterval = null;
    }
    if (ccDebounceTimer) {
      clearTimeout(ccDebounceTimer);
      ccDebounceTimer = null;
    }
    lastRawCcText = '';
    lastTranslatedCcSource = '';
  }

  // ==================== 세션 시작 / 종료 처리 ====================
  async function handleSessionStateChange(running) {
    sessionRunning = Boolean(running);
    settings = await Shared.getSettings();

    if (sessionRunning) {
      ensureOverlayDom();
      applySettingsToOverlay();
      wrapperEl.classList.add('visible');
      wrapperEl.style.opacity = '1';

      const startMsg =
        settings.sourceMode === 'cc'
          ? '외국어 자막(CC) 대기 중...'
          : settings.sourceMode === 'audio'
          ? '실시간 오디오 번역 연결 중...'
          : '실시간 자막 준비 완료 (CC 자동 감지 + 오디오 인식)';
      showStatusNotice(settings.sourceMode === 'cc' ? 'cc' : 'active', startMsg);
      startCcWatcher();
    } else {
      stopCcWatcher();
      updateNativeCcVisibility();
      if (wrapperEl) {
        wrapperEl.classList.remove('visible');
      }
      if (historyDrawerEl) {
        toggleHistoryDrawer(false);
      }
      currentRendered = { source: '', translation: '', isFinal: true };
    }
  }

  // ==================== 스토리지 및 런타임 메시지 구독 ====================
  Shared.getSettings().then((loaded) => {
    settings = loaded;
    if (hostEl) applySettingsToOverlay();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.livesub_settings) {
      const prevSourceMode = settings.sourceMode;
      settings = { ...Shared.DEFAULT_SETTINGS, ...(changes.livesub_settings.newValue || {}) };
      if (hostEl) {
        applySettingsToOverlay();
      }
      if (sessionRunning && prevSourceMode !== settings.sourceMode) {
        startCcWatcher();
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return false;

    if (msg.type === 'CONTENT_PING') {
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'SESSION_STATE_CHANGED') {
      handleSessionStateChange(msg.running);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'RENDER_SUBTITLE') {
      if (!sessionRunning) return false;
      showSubtitle({
        source: msg.source,
        translation: msg.translation,
        isFinal: msg.isFinal,
        origin: msg.origin || 'audio'
      });
      return false;
    }

    if (msg.type === 'SUBTITLE_STATUS') {
      if (!sessionRunning) return false;
      showStatusNotice(msg.level, msg.message);
      return false;
    }

    if (msg.type === 'TOGGLE_INPAGE_HISTORY') {
      ensureOverlayDom();
      toggleHistoryDrawer();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'HISTORY_NEW_ITEM') {
      if (drawerOpen && msg.item) {
        cachedHistory.push(msg.item);
        renderHistoryDrawerList();
      }
      return false;
    }

    return false;
  });
})();
