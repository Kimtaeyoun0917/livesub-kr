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
  let slot1El = null;
  let slot1KoEl = null;
  let slot1SrcEl = null;
  let slot2El = null;
  let slot2KoEl = null;
  let slot2SrcEl = null;
  let classicPrimaryEl = null;
  let classicSecondaryEl = null;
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

  // 2줄 고정 슬롯 & 읽기 큐 상태
  let twoLineSlots = [null, null]; // [{ ko, src, placedAt }, { ko, src, placedAt }]
  let incomingQueue = [];
  let queueTimer = null;
  let classicRendered = { source: '', translation: '', isFinal: true };

  // CC 감지 및 롤링 자막 안정화 상태 (유튜브 자동자막 단어별 깜빡임 방지)
  let ccObserver = null;
  let ccPollInterval = null;
  let lastRawCcText = '';
  let lastRawChangeAt = 0;
  let committedCcTail = ''; // 이미 번역 확정된 최근 원문 텍스트 꼬리 (중복 번역 방지)
  let ccStabilizeTimer = null;
  let ccReqSeq = 0;
  let ccOrderChain = Promise.resolve();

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
        transition: opacity 0.2s ease;
        max-width: 94vw;
      }
      /* 고정 위치 모드: 상단 기준점을 고정하여 줄이 추가되어도 1줄의 Y좌표가 절대 흔들리지 않음 */
      .ls-wrapper.fixed-anchor {
        transform: translate(-50%, -50%);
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
        background: rgba(15, 23, 42, 0.9);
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
        word-break: keep-all;
        overflow-wrap: break-word;
        transition: background-color 0.15s ease;
      }
      .ls-box:active {
        cursor: grabbing;
      }
      .ls-slots-container {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 6px;
        width: 100%;
      }
      .ls-slot {
        display: flex;
        flex-direction: column;
        justify-content: center;
        width: 100%;
        transition: opacity 0.14s ease;
      }
      .ls-slot.empty-slot {
        opacity: 0;
        pointer-events: none;
      }
      /* 1줄과 2줄을 시각적으로 미세하게 구분해 시선이 헷갈리지 않게 지원 */
      .ls-slot-ko {
        margin: 0;
        padding: 0;
        white-space: normal;
      }
      .ls-slot-src {
        margin: 2px 0 0 0;
        padding: 0;
        white-space: normal;
        opacity: 0.88;
      }
      .ls-slot-src.hidden-line {
        display: none;
      }
      .ls-classic-wrap {
        display: none;
        flex-direction: column;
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

      /* 인페이지 플로팅 자막 히스토리 패널 */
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

    const btnTwoLine = createToolbarBtn('2줄고정', '2줄 고정 박스 모드 전환 (순차채움 → 롤업 → 단일)', async () => {
      const order = ['page', 'rollup', 'classic'];
      const curIdx = order.indexOf(settings.twoLineMode || 'page');
      const nextMode = order[(curIdx + 1) % order.length];
      settings = await Shared.saveSettings({
        twoLineMode: nextMode,
        fixedBoxMode: nextMode !== 'classic' ? true : settings.fixedBoxMode
      });
      applySettingsToOverlay();
    });
    btnTwoLine.dataset.role = 'twoline';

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
      settings = await Shared.saveSettings({ posXPercent: 50, posYPercent: 84 });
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
      btnTwoLine,
      btnBilingual,
      btnSmaller,
      btnLarger,
      btnResetPos,
      btnLock,
      btnHistory,
      btnStop
    );

    // 자막 본문 박스 (2줄 고정 슬롯 + 클래식 모드 겸용)
    boxEl = document.createElement('div');
    boxEl.className = 'ls-box';

    const slotsWrap = document.createElement('div');
    slotsWrap.className = 'ls-slots-container';
    slotsWrap.dataset.role = 'slots-wrap';

    slot1El = document.createElement('div');
    slot1El.className = 'ls-slot empty-slot';
    slot1KoEl = document.createElement('div');
    slot1KoEl.className = 'ls-slot-ko';
    slot1SrcEl = document.createElement('div');
    slot1SrcEl.className = 'ls-slot-src';
    slot1El.append(slot1KoEl, slot1SrcEl);

    slot2El = document.createElement('div');
    slot2El.className = 'ls-slot empty-slot';
    slot2KoEl = document.createElement('div');
    slot2KoEl.className = 'ls-slot-ko';
    slot2SrcEl = document.createElement('div');
    slot2SrcEl.className = 'ls-slot-src';
    slot2El.append(slot2KoEl, slot2SrcEl);

    slotsWrap.append(slot1El, slot2El);

    const classicWrap = document.createElement('div');
    classicWrap.className = 'ls-classic-wrap';
    classicWrap.dataset.role = 'classic-wrap';

    classicPrimaryEl = document.createElement('div');
    classicPrimaryEl.className = 'ls-line-primary';
    classicSecondaryEl = document.createElement('div');
    classicSecondaryEl.className = 'ls-line-secondary';
    classicWrap.append(classicPrimaryEl, classicSecondaryEl);

    boxEl.append(slotsWrap, classicWrap);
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
        if (hostEl.parentElement !== document.body) {
          document.body.appendChild(hostEl);
        }
        try {
          hostEl.setAttribute('popover', 'manual');
          hostEl.showPopover();
        } catch (_) {}
      } else {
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
      const yPct = Math.min(94, Math.max(6, (newCenterY / vh) * 100));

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

  // ==================== 2줄 고정 박스 분절 & 슬롯 스케줄러 ====================
  function computeMaxCharsPerLine() {
    const koSize = Number(settings.koFontSize || 26);
    const padX = Number(settings.paddingX || 20);
    const boxW = settings.fixedBoxMode !== false
      ? Math.min(Number(settings.fixedBoxWidthPx || 700), window.innerWidth * 0.92)
      : window.innerWidth * (Number(settings.maxBoxWidthPercent || 78) / 100);
    const usablePx = Math.max(220, boxW - padX * 2);
    // 한글/공백 혼합 평균 글자 폭 (~0.90em) 기준 한 줄 수용 글자 수 계산
    return Math.max(14, Math.floor(usablePx / (koSize * 0.91)));
  }

  // 긴 번역문이 한 번에 들어와도 1줄 분량씩 자연스러운 어절 단위로 쪼개어 1줄 → 2줄 순서로 채움
  function splitTextIntoOneLineSegments(koText, srcText) {
    const ko = (koText || '').trim();
    const src = (srcText || '').trim();
    const limit = computeMaxCharsPerLine();

    if (!ko && !src) return [];
    const mainText = ko || src;
    if (mainText.length <= limit + 2) {
      return [{ ko: ko || src, src: ko ? src : '' }];
    }

    const segments = [];
    let remainKo = mainText;
    let remainSrc = ko ? src : '';

    while (remainKo.length > 0) {
      if (remainKo.length <= limit + 2) {
        segments.push({ ko: remainKo.trim(), src: remainSrc.trim() });
        break;
      }

      // limit 안쪽에서 가장 자연스러운 공백/쉼표/문장부호 위치 탐색
      let cut = -1;
      const searchSlice = remainKo.slice(0, limit + 1);
      const punctIdx = Math.max(
        searchSlice.lastIndexOf('. '),
        searchSlice.lastIndexOf('? '),
        searchSlice.lastIndexOf('! '),
        searchSlice.lastIndexOf(', ')
      );
      if (punctIdx >= Math.floor(limit * 0.45)) {
        cut = punctIdx + 2;
      } else {
        const spaceIdx = searchSlice.lastIndexOf(' ');
        if (spaceIdx >= Math.floor(limit * 0.4)) {
          cut = spaceIdx + 1;
        } else {
          cut = limit;
        }
      }

      const headKo = remainKo.slice(0, cut).trim();
      const ratio = cut / remainKo.length;
      remainKo = remainKo.slice(cut).trimStart();

      let headSrc = '';
      if (remainSrc) {
        const approx = Math.floor(remainSrc.length * ratio);
        const sp = remainSrc.indexOf(' ', approx);
        const spPrev = remainSrc.lastIndexOf(' ', approx);
        const splitSrcAt =
          spPrev > 0 && approx - spPrev <= 12
            ? spPrev
            : sp > 0 && sp - approx <= 12
            ? sp
            : approx;
        headSrc = remainSrc.slice(0, splitSrcAt).trim();
        remainSrc = remainSrc.slice(splitSrcAt).trimStart();
      }

      if (headKo) {
        segments.push({ ko: headKo, src: headSrc });
      }
    }

    return segments;
  }

  function enqueueTwoLineSegments(segments) {
    if (!segments || segments.length === 0) return;
    for (const seg of segments) {
      // 직전 슬롯과 완전히 동일한 문장이 중복 도착하면 무시
      const lastQueued = incomingQueue[incomingQueue.length - 1];
      const lastOnScreen = twoLineSlots[1] || twoLineSlots[0];
      if (lastQueued && lastQueued.ko === seg.ko) continue;
      if (!lastQueued && lastOnScreen && lastOnScreen.ko === seg.ko) continue;
      incomingQueue.push(seg);
    }
    // 큐가 너무 많이 밀리면(빠른 수다 방송) 오래된 대기열을 정리해 실시간 싱크 유지
    if (incomingQueue.length > 6) {
      incomingQueue = incomingQueue.slice(incomingQueue.length - 4);
    }
    processTwoLineQueue();
  }

  function processTwoLineQueue() {
    if (queueTimer) {
      clearTimeout(queueTimer);
      queueTimer = null;
    }
    if (incomingQueue.length === 0) return;

    const now = Date.now();
    const baseHold = Math.max(500, Number(settings.minLineHoldMs ?? 1400));
    // 대기열이 쌓여 있으면 읽기 지연을 줄여 밀림 방지
    const effectiveHold = incomingQueue.length >= 3 ? Math.min(650, baseHold * 0.5) : baseHold;

    // 1) 1줄(슬롯 0)이 비어 있으면 즉시 1줄에 고정!
    if (!twoLineSlots[0]) {
      const next = incomingQueue.shift();
      twoLineSlots[0] = { ...next, placedAt: now };
      twoLineSlots[1] = null;
      renderOverlayLines();
      scheduleAutoHide();

      // 같은 문장에서 분할된 두 번째 줄이 대기 중이면 0.25초 뒤 자연스럽게 2줄에 채움
      if (incomingQueue.length > 0) {
        queueTimer = setTimeout(processTwoLineQueue, 260);
      }
      return;
    }

    // 2) 1줄은 차 있고 2줄(슬롯 1)이 비어 있으면 -> 1줄은 그대로 고정한 채 2줄에 채움!
    if (!twoLineSlots[1]) {
      const next = incomingQueue.shift();
      twoLineSlots[1] = { ...next, placedAt: now };
      renderOverlayLines();
      scheduleAutoHide();

      if (incomingQueue.length > 0) {
        queueTimer = setTimeout(processTwoLineQueue, effectiveHold);
      }
      return;
    }

    // 3) 1줄과 2줄이 모두 차 있는 상태에서 새 줄이 도착한 경우:
    //    사용자가 2줄째 자막을 읽을 수 있도록 최소 유지 시간(effectiveHold) 보장
    const elapsedSinceLine2 = now - (twoLineSlots[1].placedAt || 0);
    if (elapsedSinceLine2 < effectiveHold) {
      queueTimer = setTimeout(processTwoLineQueue, effectiveHold - elapsedSinceLine2);
      return;
    }

    const next = incomingQueue.shift();
    if (settings.twoLineMode === 'rollup') {
      // 롤업 모드: 이미 고정된 2줄째가 1줄로 올라가고 새 자막이 2줄에 고정
      twoLineSlots[0] = { ...twoLineSlots[1], placedAt: now };
      twoLineSlots[1] = { ...next, placedAt: now };
    } else {
      // 기본 페이지 순차 채움 모드('page'): 새 페이지의 1줄을 먼저 고정하고 2줄은 비워둠
      twoLineSlots[0] = { ...next, placedAt: now };
      twoLineSlots[1] = null;
    }

    renderOverlayLines();
    scheduleAutoHide();

    if (incomingQueue.length > 0) {
      const nextDelay = twoLineSlots[1] === null ? 280 : effectiveHold;
      queueTimer = setTimeout(processTwoLineQueue, nextDelay);
    }
  }

  function scheduleAutoHide() {
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
    const hideSec = Number(settings.autoHideSec ?? 8);
    if (hideSec > 0) {
      autoHideTimer = setTimeout(() => {
        if (!wrapperEl) return;
        twoLineSlots = [null, null];
        classicRendered = { source: '', translation: '', isFinal: true };
        renderOverlayLines();
        // 고정 박스 모드에서도 오랫동안 말이 없으면 박스 배경을 부드럽게 투명 처리
        wrapperEl.style.opacity = '0';
      }, hideSec * 1000);
    }
  }

  // ==================== 스타일 및 레이아웃 실시간 반영 ====================
  function applySettingsToOverlay() {
    if (!wrapperEl || !boxEl) return;

    const isTwoLine = (settings.twoLineMode || 'page') !== 'classic';
    const isFixedBox = settings.fixedBoxMode !== false || isTwoLine;

    wrapperEl.style.left = `${settings.posXPercent ?? 50}%`;
    wrapperEl.style.top = `${settings.posYPercent ?? 84}%`;
    wrapperEl.classList.toggle('fixed-anchor', isFixedBox);
    wrapperEl.classList.toggle('locked', Boolean(settings.lockPosition));

    if (isFixedBox) {
      const targetPx = Number(settings.fixedBoxWidthPx || 700);
      wrapperEl.style.width = `min(${targetPx}px, 92vw)`;
      wrapperEl.style.maxWidth = '92vw';
      boxEl.style.width = '100%';
    } else {
      wrapperEl.style.width = 'max-content';
      wrapperEl.style.maxWidth = `${settings.maxBoxWidthPercent ?? 78}vw`;
      boxEl.style.width = 'auto';
    }

    toolbarEl.classList.toggle('hidden-bar', !settings.showFloatingToolbar);

    const twoLineBtn = toolbarEl.querySelector('[data-role="twoline"]');
    if (twoLineBtn) {
      const mode = settings.twoLineMode || 'page';
      twoLineBtn.classList.toggle('active', mode !== 'classic');
      twoLineBtn.textContent =
        mode === 'page' ? '2줄순차' : mode === 'rollup' ? '2줄롤업' : '단일박스';
    }

    const bilingualBtn = toolbarEl.querySelector('[data-role="bilingual"]');
    if (bilingualBtn) {
      bilingualBtn.classList.toggle('active', settings.displayMode === 'bilingual');
    }

    const lockBtn = toolbarEl.querySelector('[data-role="lock"]');
    if (lockBtn) {
      lockBtn.classList.toggle('active', Boolean(settings.lockPosition));
      lockBtn.textContent = settings.lockPosition ? '잠김' : '잠금';
    }

    const koSize = Number(settings.koFontSize ?? 26);
    const srcSize = Number(settings.srcFontSize ?? 17);
    const lh = Number(settings.lineHeight ?? 1.4);
    const padX = Number(settings.paddingX ?? 20);
    const padY = Number(settings.paddingY ?? 12);

    boxEl.style.fontFamily = settings.fontFamily;
    boxEl.style.backgroundColor = Shared.hexToRgba(settings.bgColor, settings.bgOpacity);
    boxEl.style.backdropFilter =
      settings.backdropBlur && Number(settings.bgOpacity) > 0.03 ? 'blur(10px)' : 'none';
    boxEl.style.borderRadius = `${settings.borderRadius ?? 12}px`;
    boxEl.style.padding = `${padY}px ${padX}px`;
    boxEl.style.lineHeight = String(lh);
    boxEl.style.textShadow = Shared.getTextShadowCss(settings.textOutline);
    boxEl.style.cursor = settings.lockPosition ? 'default' : 'grab';
    boxEl.style.textAlign = isFixedBox ? (settings.boxTextAlign || 'left') : 'center';

    // 각 슬롯의 최소 높이를 고정해 1줄만 있을 때와 2줄이 찼을 때 박스 높이가 1px도 변하지 않게 유지!
    const singleSlotHeightPx =
      settings.displayMode === 'bilingual'
        ? Math.ceil(koSize * lh + srcSize * lh + 3)
        : Math.ceil(koSize * lh);

    [slot1El, slot2El].forEach((slotEl) => {
      if (slotEl) {
        slotEl.style.minHeight = `${singleSlotHeightPx}px`;
      }
    });

    const slotsWrap = boxEl.querySelector('[data-role="slots-wrap"]');
    const classicWrap = boxEl.querySelector('[data-role="classic-wrap"]');
    if (slotsWrap && classicWrap) {
      slotsWrap.style.display = isTwoLine ? 'flex' : 'none';
      classicWrap.style.display = isTwoLine ? 'none' : 'flex';
    }

    updateNativeCcVisibility();
    renderOverlayLines();
  }

  function updateNativeCcVisibility() {
    const shouldHide = sessionRunning && settings.hideNativeCC;
    if (shouldHide) {
      if (!hideNativeStyleEl) {
        hideNativeStyleEl = document.createElement('style');
        hideNativeStyleEl.id = 'livesub-kr-hide-native-cc';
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

  function renderSlotDom(slotContainer, koEl, srcEl, data) {
    const koSize = `${settings.koFontSize ?? 26}px`;
    const koWeight = String(settings.koFontWeight ?? '700');
    const koColor = settings.koColor || '#FFFFFF';
    const srcSize = `${settings.srcFontSize ?? 17}px`;
    const srcColor = settings.srcColor || '#CBD5E1';

    koEl.style.fontSize = koSize;
    koEl.style.fontWeight = koWeight;
    koEl.style.color = koColor;
    srcEl.style.fontSize = srcSize;
    srcEl.style.fontWeight = '500';
    srcEl.style.color = srcColor;

    if (!data || (!data.ko && !data.src)) {
      // 빈 줄일 때도 줄 높이를 정확히 차지하도록 줄바꿈 없는 공백(\u00A0) 유지 + opacity:0 처리
      slotContainer.classList.add('empty-slot');
      koEl.textContent = '\u00A0';
      if (settings.displayMode === 'bilingual') {
        srcEl.classList.remove('hidden-line');
        srcEl.textContent = '\u00A0';
      } else {
        srcEl.classList.add('hidden-line');
        srcEl.textContent = '';
      }
      return;
    }

    slotContainer.classList.remove('empty-slot');

    if (settings.displayMode === 'ko-only') {
      koEl.textContent = data.ko || data.src;
      srcEl.classList.add('hidden-line');
      srcEl.textContent = '';
    } else if (settings.displayMode === 'source-only') {
      koEl.style.fontSize = srcSize;
      koEl.style.color = srcColor;
      koEl.textContent = data.src || data.ko;
      srcEl.classList.add('hidden-line');
      srcEl.textContent = '';
    } else {
      // 원문 + 한국어 이중 자막
      srcEl.classList.remove('hidden-line');
      const hasDistinctSrc = data.src && data.src !== data.ko;
      if (settings.bilingualOrder === 'source-first') {
        koEl.style.fontSize = srcSize;
        koEl.style.fontWeight = '500';
        koEl.style.color = srcColor;
        koEl.textContent = hasDistinctSrc ? data.src : '\u00A0';

        srcEl.style.fontSize = koSize;
        srcEl.style.fontWeight = koWeight;
        srcEl.style.color = koColor;
        srcEl.textContent = data.ko || data.src;
      } else {
        koEl.textContent = data.ko || data.src;
        srcEl.textContent = hasDistinctSrc ? data.src : '\u00A0';
      }
    }
  }

  function renderOverlayLines() {
    if (!slot1El || !slot2El) return;
    const isTwoLine = (settings.twoLineMode || 'page') !== 'classic';

    if (isTwoLine) {
      renderSlotDom(slot1El, slot1KoEl, slot1SrcEl, twoLineSlots[0]);
      renderSlotDom(slot2El, slot2KoEl, slot2SrcEl, twoLineSlots[1]);
      return;
    }

    // 단일 가변/고정 박스 모드 ('classic')
    const ko = (classicRendered.translation || '').trim();
    const src = (classicRendered.source || '').trim();
    classicPrimaryEl.style.fontSize = `${settings.koFontSize ?? 26}px`;
    classicPrimaryEl.style.fontWeight = String(settings.koFontWeight ?? '700');
    classicPrimaryEl.style.color = settings.koColor || '#FFFFFF';
    classicSecondaryEl.style.fontSize = `${settings.srcFontSize ?? 17}px`;
    classicSecondaryEl.style.fontWeight = '500';
    classicSecondaryEl.style.color = settings.srcColor || '#CBD5E1';

    if (settings.displayMode === 'ko-only') {
      classicPrimaryEl.textContent = ko || src;
      classicSecondaryEl.textContent = '';
    } else if (settings.displayMode === 'source-only') {
      classicPrimaryEl.textContent = src || ko;
      classicSecondaryEl.textContent = '';
    } else if (settings.bilingualOrder === 'source-first' && src && src !== ko) {
      classicPrimaryEl.style.fontSize = `${settings.srcFontSize ?? 17}px`;
      classicPrimaryEl.style.color = settings.srcColor || '#CBD5E1';
      classicSecondaryEl.style.fontSize = `${settings.koFontSize ?? 26}px`;
      classicSecondaryEl.style.color = settings.koColor || '#FFFFFF';
      classicPrimaryEl.textContent = src;
      classicSecondaryEl.textContent = ko;
    } else {
      classicPrimaryEl.textContent = ko || src;
      classicSecondaryEl.textContent = src && src !== ko ? src : '';
    }
  }

  function showSubtitle({ source, translation, isFinal = true, origin = 'audio' }) {
    // 단어별 깜빡임 방지(stablePhraseMode)가 켜져 있으면 미완성 조각(isFinal:false)은 화면에 흔들며 그리지 않음
    if (settings.stablePhraseMode !== false && !isFinal) {
      return;
    }

    ensureOverlayDom();
    mountHostToCurrentFullscreenOrBody();

    if (origin === 'cc') {
      setStatusBadge('cc', 'CC 자막 번역');
    } else {
      setStatusBadge('active', 'LIVE 오디오');
    }

    wrapperEl.classList.add('visible');
    wrapperEl.style.opacity = '1';

    const isTwoLine = (settings.twoLineMode || 'page') !== 'classic';
    if (isTwoLine) {
      const segments = splitTextIntoOneLineSegments(translation, source);
      enqueueTwoLineSegments(segments);
    } else {
      classicRendered = {
        source: source || '',
        translation: translation || '',
        isFinal
      };
      renderOverlayLines();
      if (isFinal) {
        scheduleAutoHide();
      }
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

    const hasActiveLines = Boolean(twoLineSlots[0] || twoLineSlots[1] || classicRendered.translation);
    if (!hasActiveLines) {
      twoLineSlots[0] = { ko: message, src: '', placedAt: Date.now() };
      twoLineSlots[1] = null;
      classicRendered = { source: '', translation: message, isFinal: true };
      renderOverlayLines();
      wrapperEl.classList.add('visible');
      wrapperEl.style.opacity = '1';

      if (statusFadeTimer) clearTimeout(statusFadeTimer);
      statusFadeTimer = setTimeout(() => {
        if (twoLineSlots[0]?.ko === message && !twoLineSlots[1]) {
          twoLineSlots[0] = null;
          classicRendered = { source: '', translation: '', isFinal: true };
          renderOverlayLines();
        }
      }, 3600);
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

  // ==================== 사이트 외국어 자막(CC) 구절 안정화 감지기 ====================
  function extractPageCaptionText() {
    for (const selector of CC_SELECTORS) {
      const nodes = document.querySelectorAll(selector);
      if (nodes && nodes.length > 0) {
        const parts = [];
        nodes.forEach((node) => {
          if (hostEl && hostEl.contains(node)) return;
          const t = (node.textContent || '').trim();
          if (t) parts.push(t);
        });
        const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
        if (joined) return joined;
      }
    }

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

  // 유튜브 롤링 자동자막에서 이미 번역·확정된 앞부분(suffix-of-committed == prefix-of-raw)을 제거하고 새로 추가된 구절만 추출!
  function stripCommittedCcOverlap(rawText) {
    if (!committedCcTail) return rawText;
    const prevLower = committedCcTail.toLowerCase();
    const rawLower = rawText.toLowerCase();

    if (rawLower === prevLower) return '';
    // 이미 확정된 문장의 일부만 화면에 남아있는 경우 무시
    if (prevLower.endsWith(rawLower)) return '';

    const maxOverlap = Math.min(prevLower.length, rawLower.length);
    for (let len = maxOverlap; len >= 4; len--) {
      if (prevLower.slice(prevLower.length - len) === rawLower.slice(0, len)) {
        return rawText.slice(len).trim();
      }
    }
    return rawText;
  }

  function rememberCommittedCc(textChunk) {
    if (!textChunk) return;
    committedCcTail = `${committedCcTail} ${textChunk}`.replace(/\s+/g, ' ').trim();
    if (committedCcTail.length > 220) {
      committedCcTail = committedCcTail.slice(committedCcTail.length - 220);
    }
  }

  function isPhraseReadyForCommit(uncommitted) {
    if (!uncommitted) return false;
    // 문장 부호로 끝났고 최소 길이가 확보된 경우 즉시 확정
    if (uncommitted.length >= 12 && /[.?!。？！]$/.test(uncommitted)) {
      return true;
    }
    const spaceWords = uncommitted.split(/\s+/).filter(Boolean);
    // 영어/유럽어: 9단어 이상 쌓이면 읽기 좋은 1줄 구절로 확정
    if (spaceWords.length >= 9) {
      return true;
    }
    // 일본어/중국어(띄어쓰기 적은 언어): 24자 이상 쌓이면 1줄 구절로 확정
    const nonSpaceLen = uncommitted.replace(/\s+/g, '').length;
    if (spaceWords.length <= 2 && nonSpaceLen >= 24) {
      return true;
    }
    return false;
  }

  function checkAndTranslatePageCc() {
    if (!sessionRunning || settings.sourceMode === 'audio') return;

    const raw = extractPageCaptionText();
    if (!raw || raw === lastRawCcText) return;

    const now = Date.now();
    const isRapidRolling =
      now - lastRawChangeAt < 650 &&
      lastRawCcText &&
      raw.toLowerCase().startsWith(lastRawCcText.toLowerCase().slice(0, Math.min(10, lastRawCcText.length)));

    lastRawCcText = raw;
    lastRawChangeAt = now;

    if (ccStabilizeTimer) {
      clearTimeout(ccStabilizeTimer);
      ccStabilizeTimer = null;
    }

    // 단어별 스트리밍 모드를 사용자가 강제로 켠 경우(stablePhraseMode === false)
    if (settings.stablePhraseMode === false) {
      ccStabilizeTimer = setTimeout(() => {
        const delta = stripCommittedCcOverlap(lastRawCcText);
        if (delta) {
          rememberCommittedCc(delta);
          requestCcTranslation(delta);
        }
      }, 240);
      return;
    }

    // 기본 안정화 모드: 한 단어씩 번역하지 않고 1줄 분량 구절이 완성되거나 발화 호흡이 멈췄을 때 한 번만 깔끔하게 고정 번역!
    const uncommitted = stripCommittedCcOverlap(raw);
    if (!uncommitted) return;

    if (isPhraseReadyForCommit(uncommitted)) {
      // 어절 중간이 잘리지 않도록 마지막 공백까지만 깔끔하게 확정
      let toSend = uncommitted;
      if (isRapidRolling && !/[.?!。？！]$/.test(uncommitted)) {
        const lastSpace = uncommitted.lastIndexOf(' ');
        if (lastSpace >= Math.floor(uncommitted.length * 0.6)) {
          toSend = uncommitted.slice(0, lastSpace).trim();
        }
      }
      if (toSend) {
        rememberCommittedCc(toSend);
        requestCcTranslation(toSend);
      }
      // 남은 꼬리 단어들은 다음 휴지기 타이머에서 처리
      ccStabilizeTimer = setTimeout(() => {
        const remain = stripCommittedCcOverlap(lastRawCcText);
        if (remain) {
          rememberCommittedCc(remain);
          requestCcTranslation(remain);
        }
      }, 800);
      return;
    }

    // 정적 블록 자막(넷플릭스, 일반 업로드 자막)은 340ms 후 바로 확정되고,
    // 유튜브 자동생성 라이브 자막처럼 단어가 계속 붙는 중이면 멈출 때까지(780ms) 기다렸다가 한 번에 번역!
    const waitMs = isRapidRolling ? 780 : 340;
    ccStabilizeTimer = setTimeout(() => {
      const cleanChunk = stripCommittedCcOverlap(lastRawCcText);
      if (cleanChunk) {
        rememberCommittedCc(cleanChunk);
        requestCcTranslation(cleanChunk);
      }
    }, waitMs);
  }

  function requestCcTranslation(textToTranslate) {
    if (!sessionRunning || !textToTranslate) return;
    const seq = ++ccReqSeq;

    const fetchPromise = new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'TRANSLATE_CC_TEXT',
          text: textToTranslate
        },
        (res) => {
          if (chrome.runtime.lastError || !res?.ok || !res.result) {
            resolve(null);
            return;
          }
          resolve({ result: res.result, seq });
        }
      );
    });

    // 네트워크 응답 속도 차이로 1줄과 2줄 순서가 뒤바뀌지 않도록 엄격한 발화 순서(FIFO) 보장
    ccOrderChain = ccOrderChain.then(async () => {
      const payload = await fetchPromise;
      if (!payload || !sessionRunning) return;
      const isTwoLine = (settings.twoLineMode || 'page') !== 'classic';
      if (!isTwoLine && payload.seq < ccReqSeq) return;

      showSubtitle({
        source: payload.result.source,
        translation: payload.result.translation,
        isFinal: true,
        origin: 'cc'
      });
    });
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
    if (ccStabilizeTimer) {
      clearTimeout(ccStabilizeTimer);
      ccStabilizeTimer = null;
    }
    lastRawCcText = '';
    committedCcTail = '';
  }

  // ==================== 세션 시작 / 종료 처리 ====================
  async function handleSessionStateChange(running) {
    sessionRunning = Boolean(running);
    settings = await Shared.getSettings();

    if (queueTimer) {
      clearTimeout(queueTimer);
      queueTimer = null;
    }
    incomingQueue = [];
    twoLineSlots = [null, null];
    classicRendered = { source: '', translation: '', isFinal: true };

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
          : '2줄 고정 자막 준비 완료 (1줄 → 2줄 순차 고정)';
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
