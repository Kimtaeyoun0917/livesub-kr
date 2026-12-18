(() => {
  const Shared = globalThis.LiveSubShared;

  const btnToggleSession = document.getElementById('btnToggleSession');
  const btnToggleLabel = document.getElementById('btnToggleLabel');
  const statusText = document.getElementById('statusText');
  const errorBanner = document.getElementById('errorBanner');

  let currentTabId = null;
  let sessionState = { running: false, tabId: null };
  let settings = { ...Shared.DEFAULT_SETTINGS };

  function showBanner(msg, isOk = false) {
    if (!msg) {
      errorBanner.classList.add('hidden');
      return;
    }
    errorBanner.textContent = msg;
    errorBanner.classList.remove('hidden');
    errorBanner.classList.toggle('ok', isOk);
  }

  function populateFontSelect() {
    const sel = document.getElementById('fontFamily');
    sel.innerHTML = '';
    for (const opt of Shared.FONT_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      sel.appendChild(o);
    }
  }

  function renderSessionUi() {
    const runningHere = sessionState.running && sessionState.tabId === currentTabId;
    const runningElsewhere = sessionState.running && sessionState.tabId !== currentTabId;

    btnToggleSession.classList.toggle('running', runningHere);
    if (runningHere) {
      btnToggleLabel.textContent = '실시간 한국어 자막 실행 중 (클릭하여 중지)';
      statusText.textContent = sessionState.ccActive
        ? '사이트 CC 고속 번역 중 · Alt+S'
        : '실시간 오디오 인식 중 · Alt+S';
    } else if (runningElsewhere) {
      btnToggleLabel.textContent = '이 탭으로 실시간 한국어 자막 전환';
      statusText.textContent = '다른 탭에서 실행 중';
    } else {
      btnToggleLabel.textContent = '현재 탭 실시간 한국어 자막 시작';
      statusText.textContent = '대기 중 · 단축키 Alt+S';
    }
  }

  function syncInputsFromSettings() {
    document.getElementById('apiKey').value = settings.apiKey || '';
    document.getElementById('sourceMode').value = settings.sourceMode || 'auto';
    document.getElementById('audioEngine').value = settings.audioEngine || 'live-translate';
    document.getElementById('sourceLang').value = settings.sourceLang || 'auto';
    document.getElementById('contextHint').value = settings.contextHint || '';
    document.getElementById('stablePhraseMode').checked = settings.stablePhraseMode !== false;
    document.getElementById('hideNativeCC').checked = Boolean(settings.hideNativeCC);

    document.getElementById('twoLineMode').value = settings.twoLineMode || 'page';
    document.getElementById('boxTextAlign').value = settings.boxTextAlign || 'left';
    document.getElementById('fixedBoxWidthPx').value = settings.fixedBoxWidthPx ?? 700;
    document.getElementById('fixedBoxWidthVal').textContent = `${settings.fixedBoxWidthPx ?? 700}px`;

    document.getElementById('displayMode').value = settings.displayMode || 'ko-only';
    document.getElementById('bilingualOrder').value = settings.bilingualOrder || 'ko-first';
    document.getElementById('fontFamily').value =
      settings.fontFamily || Shared.FONT_OPTIONS[0].value;

    document.getElementById('koFontSize').value = settings.koFontSize ?? 26;
    document.getElementById('koFontSizeVal').textContent = `${settings.koFontSize ?? 26}px`;
    document.getElementById('koColor').value = settings.koColor || '#FFFFFF';

    document.getElementById('srcFontSize').value = settings.srcFontSize ?? 17;
    document.getElementById('srcFontSizeVal').textContent = `${settings.srcFontSize ?? 17}px`;
    document.getElementById('srcColor').value = settings.srcColor || '#CBD5E1';

    const opPct = Math.round(Number(settings.bgOpacity ?? 0.72) * 100);
    document.getElementById('bgOpacity').value = opPct;
    document.getElementById('bgOpacityVal').textContent = `${opPct}%`;
    document.getElementById('bgColor').value = settings.bgColor || '#0F172A';

    document.getElementById('textOutline').value = settings.textOutline || 'shadow';
    document.getElementById('lockPosition').checked = Boolean(settings.lockPosition);

    document.querySelectorAll('.chip[data-preset]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.preset === settings.preset);
    });
  }

  async function updateHistoryCount() {
    const hist = await Shared.getHistory();
    document.getElementById('histCountText').textContent = `저장된 자막 ${hist.length}줄`;
  }

  // 탭 전환 이벤트
  document.querySelectorAll('.tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
      tabBtn.classList.add('active');
      document.getElementById(tabBtn.dataset.tab).classList.add('active');
      if (tabBtn.dataset.tab === 'tab-history') {
        updateHistoryCount();
      }
    });
  });

  // 메인 시작/중지 버튼
  btnToggleSession.addEventListener('click', async () => {
    showBanner('');
    const apiKey = document.getElementById('apiKey').value.trim();
    if (apiKey !== settings.apiKey) {
      settings = await Shared.saveSettings({ apiKey });
    }

    const runningHere = sessionState.running && sessionState.tabId === currentTabId;
    if (runningHere) {
      chrome.runtime.sendMessage({ type: 'STOP_SESSION' }, () => {
        sessionState = { running: false, tabId: null };
        renderSessionUi();
      });
    } else {
      if (!apiKey) {
        showBanner('먼저 아래에 Gemini API 키를 입력해주세요.');
        document.getElementById('apiKey').focus();
        return;
      }
      btnToggleLabel.textContent = '연결 중...';
      chrome.runtime.sendMessage({ type: 'START_SESSION', tabId: currentTabId }, (res) => {
        if (!res?.ok) {
          showBanner(res?.error || '세션 시작에 실패했습니다.');
          renderSessionUi();
          return;
        }
        sessionState = {
          running: true,
          tabId: currentTabId,
          audioCaptured: res.audioCaptured
        };
        renderSessionUi();
      });
    }
  });

  // API 키 보기 / 테스트 / 자동 저장
  document.getElementById('btnToggleKey').addEventListener('click', (e) => {
    const inp = document.getElementById('apiKey');
    const isPw = inp.type === 'password';
    inp.type = isPw ? 'text' : 'password';
    e.currentTarget.textContent = isPw ? '숨김' : '보기';
  });

  document.getElementById('apiKey').addEventListener('change', async (e) => {
    settings = await Shared.saveSettings({ apiKey: e.target.value.trim() });
  });

  document.getElementById('btnTestKey').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const key = document.getElementById('apiKey').value.trim();
    settings = await Shared.saveSettings({ apiKey: key });
    btn.textContent = '검사중';
    btn.disabled = true;
    chrome.runtime.sendMessage(
      { type: 'TEST_API_KEY', apiKey: key, model: settings.flashModel },
      (res) => {
        btn.textContent = '확인';
        btn.disabled = false;
        if (res?.ok) {
          showBanner(`API 키 정상 연결 완료! (${res.sample || '응답 성공'})`, true);
        } else {
          showBanner(`API 키 오류: ${res?.error || '확인 실패'}`);
        }
      }
    );
  });

  // 번역·소스 입력 바인딩
  ['sourceMode', 'audioEngine', 'sourceLang'].forEach((id) => {
    document.getElementById(id).addEventListener('change', async (e) => {
      settings = await Shared.saveSettings({ [id]: e.target.value });
    });
  });

  document.getElementById('contextHint').addEventListener('change', async (e) => {
    settings = await Shared.saveSettings({ contextHint: e.target.value.trim() });
  });

  document.getElementById('stablePhraseMode').addEventListener('change', async (e) => {
    settings = await Shared.saveSettings({ stablePhraseMode: e.target.checked });
  });

  document.getElementById('hideNativeCC').addEventListener('change', async (e) => {
    settings = await Shared.saveSettings({ hideNativeCC: e.target.checked });
  });

  // 스타일 프리셋 원클릭 적용
  document.querySelectorAll('.chip[data-preset]').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const presetKey = chip.dataset.preset;
      const presetValues = Shared.STYLE_PRESETS[presetKey];
      if (!presetValues) return;
      const { name: _unused, ...styleProps } = presetValues;
      settings = await Shared.saveSettings({ ...styleProps, preset: presetKey });
      syncInputsFromSettings();
    });
  });

  // 스타일 개별 컨트롤 실시간 저장
  ['twoLineMode', 'boxTextAlign', 'displayMode', 'bilingualOrder', 'fontFamily', 'textOutline'].forEach((id) => {
    document.getElementById(id).addEventListener('change', async (e) => {
      const extra = id === 'textOutline' ? { preset: 'custom' } : {};
      if (id === 'twoLineMode') {
        extra.fixedBoxMode = e.target.value !== 'classic' ? true : settings.fixedBoxMode;
      }
      settings = await Shared.saveSettings({ [id]: e.target.value, ...extra });
      syncInputsFromSettings();
    });
  });

  document.getElementById('fixedBoxWidthPx').addEventListener('input', async (e) => {
    const val = Number(e.target.value);
    document.getElementById('fixedBoxWidthVal').textContent = `${val}px`;
    settings = await Shared.saveSettings({ fixedBoxWidthPx: val, fixedBoxMode: true });
  });

  document.getElementById('koFontSize').addEventListener('input', async (e) => {
    const val = Number(e.target.value);
    document.getElementById('koFontSizeVal').textContent = `${val}px`;
    settings = await Shared.saveSettings({ koFontSize: val, preset: 'custom' });
  });

  document.getElementById('srcFontSize').addEventListener('input', async (e) => {
    const val = Number(e.target.value);
    document.getElementById('srcFontSizeVal').textContent = `${val}px`;
    settings = await Shared.saveSettings({ srcFontSize: val, preset: 'custom' });
  });

  document.getElementById('bgOpacity').addEventListener('input', async (e) => {
    const pct = Number(e.target.value);
    document.getElementById('bgOpacityVal').textContent = `${pct}%`;
    settings = await Shared.saveSettings({ bgOpacity: Number((pct / 100).toFixed(2)), preset: 'custom' });
  });

  ['koColor', 'srcColor', 'bgColor'].forEach((id) => {
    document.getElementById(id).addEventListener('input', async (e) => {
      settings = await Shared.saveSettings({ [id]: e.target.value, preset: 'custom' });
    });
  });

  document.getElementById('lockPosition').addEventListener('change', async (e) => {
    settings = await Shared.saveSettings({ lockPosition: e.target.checked });
  });

  document.getElementById('btnResetPosition').addEventListener('click', async () => {
    settings = await Shared.saveSettings({ posXPercent: 50, posYPercent: 84 });
    showBanner('자막 위치를 화면 하단 중앙으로 초기화했습니다.', true);
  });

  // 기록 및 부가 도구
  document.getElementById('btnOpenOptions').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById('btnOpenSidePanel').addEventListener('click', () => {
    if (chrome.sidePanel && currentTabId) {
      chrome.sidePanel.open({ tabId: currentTabId }).then(() => window.close());
    } else {
      chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', tabId: currentTabId });
    }
  });

  document.getElementById('btnOpenInpageHistory').addEventListener('click', () => {
    if (!currentTabId) return;
    chrome.tabs.sendMessage(currentTabId, { type: 'TOGGLE_INPAGE_HISTORY' }, () => {
      if (chrome.runtime.lastError) {
        showBanner('먼저 자막을 한 번 시작하거나 영상 탭을 새로고침해주세요.');
      } else {
        window.close();
      }
    });
  });

  function downloadBlob(content, filename) {
    if (!content) {
      showBanner('아직 저장된 자막 기록이 없습니다.');
      return;
    }
    const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  document.getElementById('btnDownloadSrt').addEventListener('click', async () => {
    const hist = await Shared.getHistory();
    downloadBlob(Shared.exportToSrt(hist, true), `livesub-${Date.now()}.srt`);
  });

  document.getElementById('btnDownloadTxt').addEventListener('click', async () => {
    const hist = await Shared.getHistory();
    downloadBlob(Shared.exportToTxt(hist, true), `livesub-${Date.now()}.txt`);
  });

  document.getElementById('btnClearHist').addEventListener('click', async () => {
    await Shared.clearHistory();
    await updateHistoryCount();
    showBanner('자막 기록을 모두 비웠습니다.', true);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'BG_SESSION_UPDATED' && msg.session) {
      sessionState = msg.session;
      renderSessionUi();
    } else if (msg?.type === 'BG_STATUS_MESSAGE' && msg.level === 'error') {
      showBanner(msg.message);
    }
  });

  async function init() {
    populateFontSelect();
    settings = await Shared.getSettings();
    syncInputsFromSettings();
    await updateHistoryCount();

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTabId = tab?.id || null;

    chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }, (res) => {
      if (res?.session) {
        sessionState = res.session;
        renderSessionUi();
      }
    });
  }

  init();
})();
