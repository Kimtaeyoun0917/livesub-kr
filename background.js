import './shared/defaults.js';

const { getSettings, appendHistoryItem } = globalThis.LiveSubShared;

let session = {
  running: false,
  tabId: null,
  tabTitle: '',
  tabUrl: '',
  audioCaptured: false,
  ccActive: false,
  ccFallbackTimer: null
};

// CC 번역 캐시 및 문맥 버퍼 (중복 DOM 갱신 시 API 재호출 0회 보장)
const ccCache = new Map();
const ccInFlight = new Map();
let ccRollingContext = [];

async function syncSessionToStorage() {
  try {
    await chrome.storage.session.set({
      livesub_session: {
        running: session.running,
        tabId: session.tabId,
        audioCaptured: session.audioCaptured,
        ccActive: session.ccActive
      }
    });
  } catch (_) {}
}

async function restoreSessionFromStorage() {
  try {
    const res = await chrome.storage.session.get(['livesub_session']);
    if (res?.livesub_session) {
      session = {
        ...session,
        ...res.livesub_session,
        ccFallbackTimer: null
      };
    }
  } catch (_) {}
}
restoreSessionFromStorage();

function updateBadge(text, color = '#10B981') {
  chrome.action.setBadgeText({ text: text || '' });
  if (text) {
    chrome.action.setBadgeBackgroundColor({ color });
  }
}

async function ensureOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT']
    });
    if (existing && existing.length > 0) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen/offscreen.html',
      reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
      justification: 'Capture tab audio stream for real-time Korean subtitle generation and pass-through playback'
    });
  } catch (err) {
    if (!String(err.message || '').includes('Only a single offscreen')) {
      throw err;
    }
  }
}

async function closeOffscreenDocumentIfAny() {
  try {
    if (chrome.runtime.getContexts) {
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT']
      });
      if (!existing || existing.length === 0) return;
    }
    await chrome.offscreen.closeDocument();
  } catch (_) {}
}

async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'CONTENT_PING' });
    if (ping?.ok) return true;
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['shared/defaults.js', 'content/content.js']
    });
    return true;
  } catch (err) {
    console.warn('[LiveSub BG] Content script 주입 불가 페이지:', err);
    return false;
  }
}

function sendToTab(tabId, payload) {
  if (!tabId) return;
  chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

function broadcastRuntime(payload) {
  chrome.runtime.sendMessage(payload).catch(() => {});
}

async function startSubtitleSession(tabId) {
  const settings = await getSettings();
  if (!settings.apiKey || !settings.apiKey.trim()) {
    return {
      ok: false,
      error: 'Gemini API 키가 입력되지 않았습니다. 먼저 Gemini API 키를 저장해주세요.'
    };
  }

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch (_) {
    return { ok: false, error: '대상 탭을 찾을 수 없습니다.' };
  }

  if (!tab.url || /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
    return {
      ok: false,
      error: '브라우저 내부 설정 페이지에서는 자막을 실행할 수 없습니다. 스트리밍 영상 탭에서 실행해주세요.'
    };
  }

  // 기존 실행 중 세션이 있으면 먼저 정리
  if (session.running) {
    await stopSubtitleSession();
  }

  const injected = await ensureContentScript(tabId);
  if (!injected) {
    return {
      ok: false,
      error: '현재 페이지에 자막 오버레이를 삽입할 수 없습니다. 페이지를 새로고침한 뒤 다시 시도해주세요.'
    };
  }

  session.running = true;
  session.tabId = tabId;
  session.tabTitle = tab.title || '';
  session.tabUrl = tab.url || '';
  session.ccActive = false;
  session.audioCaptured = false;
  ccRollingContext = [];

  const needAudio = settings.sourceMode === 'audio' || settings.sourceMode === 'auto';

  if (needAudio) {
    try {
      await ensureOffscreenDocument();
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'OFFSCREEN_START_AUDIO',
        streamId,
        tabId,
        settings
      });
      session.audioCaptured = true;
    } catch (err) {
      console.warn('[LiveSub BG] tabCapture 시작 실패:', err);
      if (settings.sourceMode === 'audio') {
        session.running = false;
        session.tabId = null;
        await syncSessionToStorage();
        return {
          ok: false,
          error: `오디오 캡처를 시작할 수 없습니다 (${err.message}). 확장프로그램 아이콘을 직접 클릭해 시작하거나 탭을 새로고침해 보세요.`
        };
      }
      // auto 모드에서는 오디오 캡처가 실패하더라도 CC 감지 번역은 계속 동작하도록 안내
      sendToTab(tabId, {
        type: 'SUBTITLE_STATUS',
        level: 'warn',
        message: '오디오 캡처 권한 대기 중 — 현재 사이트 자막(CC) 감지 번역으로 동작합니다.'
      });
    }
  }

  await syncSessionToStorage();
  updateBadge(settings.sourceMode === 'cc' ? 'CC' : 'ON', '#10B981');

  sendToTab(tabId, {
    type: 'SESSION_STATE_CHANGED',
    running: true,
    sourceMode: settings.sourceMode,
    audioCaptured: session.audioCaptured
  });

  broadcastRuntime({
    type: 'BG_SESSION_UPDATED',
    session: {
      running: session.running,
      tabId: session.tabId,
      audioCaptured: session.audioCaptured,
      ccActive: session.ccActive
    }
  });

  return {
    ok: true,
    tabId,
    audioCaptured: session.audioCaptured
  };
}

async function stopSubtitleSession() {
  const prevTabId = session.tabId;
  if (session.ccFallbackTimer) {
    clearTimeout(session.ccFallbackTimer);
    session.ccFallbackTimer = null;
  }

  session.running = false;
  session.tabId = null;
  session.audioCaptured = false;
  session.ccActive = false;

  try {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'OFFSCREEN_STOP_AUDIO'
    });
  } catch (_) {}

  await closeOffscreenDocumentIfAny();
  await syncSessionToStorage();
  updateBadge('');

  if (prevTabId) {
    sendToTab(prevTabId, {
      type: 'SESSION_STATE_CHANGED',
      running: false
    });
  }

  broadcastRuntime({
    type: 'BG_SESSION_UPDATED',
    session: {
      running: false,
      tabId: null,
      audioCaptured: false,
      ccActive: false
    }
  });

  return { ok: true };
}

// auto 모드에서 사이트 외국어 CC 자막이 감지되면 오디오 API 전송을 잠시 일시정지하고,
// 일정 시간 CC가 안 나오면 자동으로 오디오 인식을 재개
async function markCcDetectedAndManageAutoSwitch() {
  const settings = await getSettings();
  if (!session.running || settings.sourceMode !== 'auto') return;

  if (!session.ccActive) {
    session.ccActive = true;
    updateBadge('CC', '#3B82F6');
    if (session.audioCaptured) {
      chrome.runtime
        .sendMessage({
          target: 'offscreen',
          type: 'OFFSCREEN_SET_PAUSED',
          paused: true
        })
        .catch(() => {});
    }
    sendToTab(session.tabId, {
      type: 'SUBTITLE_STATUS',
      level: 'cc',
      message: '외국어 자막(CC) 감지됨 — 고속 자막 번역 모드'
    });
    await syncSessionToStorage();
  }

  if (session.ccFallbackTimer) {
    clearTimeout(session.ccFallbackTimer);
  }
  const waitMs = Math.max(3, Number(settings.ccFallbackDelaySec) || 5) * 1000;
  session.ccFallbackTimer = setTimeout(async () => {
    if (!session.running) return;
    const curSettings = await getSettings();
    if (curSettings.sourceMode !== 'auto') return;

    session.ccActive = false;
    updateBadge('ON', '#10B981');
    if (session.audioCaptured) {
      chrome.runtime
        .sendMessage({
          target: 'offscreen',
          type: 'OFFSCREEN_SET_PAUSED',
          paused: false
        })
        .catch(() => {});
      sendToTab(session.tabId, {
        type: 'SUBTITLE_STATUS',
        level: 'active',
        message: '사이트 자막 없음 — 실시간 오디오 인식 모드로 자동 전환'
      });
    }
    await syncSessionToStorage();
  }, waitMs);
}

// 한글 비율 체크 (이미 한국어 자막인 경우 불필요한 번역 스킵)
function isMostlyKorean(text) {
  const cleaned = (text || '').replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!cleaned) return true;
  const hangulMatches = cleaned.match(/[가-힣ㄱ-ㅎㅏ-ㅣ]/g);
  const ratio = (hangulMatches ? hangulMatches.length : 0) / cleaned.length;
  return ratio >= 0.55;
}

async function translateCaptionText(rawText, tabId) {
  const text = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  await markCcDetectedAndManageAutoSwitch();

  if (isMostlyKorean(text)) {
    return { source: text, translation: text, cached: true, alreadyKorean: true };
  }

  if (ccCache.has(text)) {
    return { source: text, translation: ccCache.get(text), cached: true };
  }

  if (ccInFlight.has(text)) {
    return ccInFlight.get(text);
  }

  const promise = (async () => {
    const settings = await getSettings();
    const apiKey = (settings.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('Gemini API 키가 없습니다.');
    }

    const model = settings.flashModel || 'gemini-3.5-flash-lite';
    const contextBlock =
      ccRollingContext.length > 0
        ? `\nRecent lines for context only (do NOT include them in output):\n${ccRollingContext.join('\n')}`
        : '';
    const hintBlock =
      settings.contextHint && settings.contextHint.trim()
        ? `\nContext/glossary hint: ${settings.contextHint.trim()}`
        : '';

    const systemPrompt =
      `You are a real-time video subtitle translator into natural, idiomatic Korean. ` +
      `Output ONLY the Korean subtitle translation of the user's caption text without quotes, notes, or explanations.${hintBlock}${contextBlock}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text }]
          }
        ]
      })
    });

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`API ${res.status}: ${errTxt.slice(0, 80)}`);
    }

    const data = await res.json();
    const ko = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    if (!ko) return null;

    ccCache.set(text, ko);
    if (ccCache.size > 350) {
      const oldestKey = ccCache.keys().next().value;
      ccCache.delete(oldestKey);
    }

    ccRollingContext.push(`${text} => ${ko}`);
    if (ccRollingContext.length > 4) {
      ccRollingContext.shift();
    }

    const historyEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      origin: 'cc',
      source: text,
      translation: ko,
      tabTitle: session.tabTitle || '',
      tabUrl: session.tabUrl || ''
    };
    await appendHistoryItem(historyEntry);
    broadcastRuntime({ type: 'HISTORY_NEW_ITEM', item: historyEntry });
    if (tabId) {
      sendToTab(tabId, { type: 'HISTORY_NEW_ITEM', item: historyEntry });
    }

    return { source: text, translation: ko, cached: false };
  })();

  ccInFlight.set(text, promise);
  try {
    return await promise;
  } finally {
    ccInFlight.delete(text);
  }
}

async function testGeminiApiKey(apiKey, model = 'gemini-3.5-flash-lite') {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'API 키를 입력해주세요.' };
  }
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: 'Translate to Korean. Output only the translation.' }]
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Hello, live subtitles are ready!' }]
          }
        ]
      })
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `HTTP ${res.status}`;
      return { ok: false, error: msg };
    }
    const data = await res.json();
    const sample = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    return { ok: true, sample };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// 설정 변경 시 오프스크린 및 활성 탭에 실시간 반영
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.livesub_settings) {
    const newSettings = changes.livesub_settings.newValue;
    if (session.running && session.audioCaptured) {
      chrome.runtime
        .sendMessage({
          target: 'offscreen',
          type: 'OFFSCREEN_UPDATE_SETTINGS',
          settings: newSettings
        })
        .catch(() => {});
    }
  }
});

// 캡처 중인 탭이 닫히면 세션 자동 종료
chrome.tabs.onRemoved.addListener((closedTabId) => {
  if (session.running && session.tabId === closedTabId) {
    stopSubtitleSession();
  }
});

// 단축키 지원 (Alt+S 자막 토글, Alt+B 이중자막 토글)
chrome.commands.onCommand.addListener(async (command) => {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab?.id) return;

  if (command === 'toggle-subtitles') {
    if (session.running && session.tabId === activeTab.id) {
      await stopSubtitleSession();
    } else {
      await startSubtitleSession(activeTab.id);
    }
  } else if (command === 'toggle-bilingual') {
    const settings = await getSettings();
    const nextMode = settings.displayMode === 'bilingual' ? 'ko-only' : 'bilingual';
    await globalThis.LiveSubShared.saveSettings({ displayMode: nextMode });
  }
});

// 메시지 라우터
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;

  if (msg.type === 'GET_SESSION_STATE') {
    sendResponse({
      ok: true,
      session: {
        running: session.running,
        tabId: session.tabId,
        audioCaptured: session.audioCaptured,
        ccActive: session.ccActive
      }
    });
    return false;
  }

  if (msg.type === 'START_SESSION') {
    const targetTabId = msg.tabId || sender?.tab?.id;
    startSubtitleSession(targetTabId).then(sendResponse);
    return true;
  }

  if (msg.type === 'STOP_SESSION') {
    stopSubtitleSession().then(sendResponse);
    return true;
  }

  if (msg.type === 'TEST_API_KEY') {
    testGeminiApiKey(msg.apiKey, msg.model).then(sendResponse);
    return true;
  }

  if (msg.type === 'OPEN_SIDE_PANEL') {
    const targetTabId = msg.tabId || sender?.tab?.id || session.tabId;
    if (chrome.sidePanel && targetTabId) {
      chrome.sidePanel
        .open({ tabId: targetTabId })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    sendResponse({ ok: false, error: '사이드 패널 API를 사용할 수 없습니다.' });
    return false;
  }

  if (msg.type === 'OPEN_OPTIONS_PAGE') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'TRANSLATE_CC_TEXT') {
    const tabId = sender?.tab?.id || session.tabId;
    if (!session.running || (session.tabId && tabId !== session.tabId)) {
      sendResponse({ ok: false, ignored: true });
      return false;
    }
    translateCaptionText(msg.text, tabId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  // Offscreen에서 올라오는 실시간 오디오 번역 자막 이벤트
  if (msg.type === 'OFFSCREEN_SUBTITLE') {
    if (!session.running || !session.tabId) return false;

    sendToTab(session.tabId, {
      type: 'RENDER_SUBTITLE',
      origin: 'audio',
      engine: msg.engine,
      source: msg.source,
      translation: msg.translation,
      isFinal: msg.isFinal,
      timestamp: msg.timestamp
    });

    if (msg.isFinal && (msg.translation || msg.source)) {
      const historyEntry = {
        id: `${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: msg.timestamp || Date.now(),
        origin: 'audio',
        source: msg.source || '',
        translation: msg.translation || '',
        tabTitle: session.tabTitle || '',
        tabUrl: session.tabUrl || ''
      };
      appendHistoryItem(historyEntry).then(() => {
        broadcastRuntime({ type: 'HISTORY_NEW_ITEM', item: historyEntry });
        sendToTab(session.tabId, { type: 'HISTORY_NEW_ITEM', item: historyEntry });
      });
    }
    return false;
  }

  if (msg.type === 'OFFSCREEN_STATUS') {
    if (msg.level === 'error') {
      updateBadge('ERR', '#EF4444');
    }
    if (session.tabId) {
      sendToTab(session.tabId, {
        type: 'SUBTITLE_STATUS',
        level: msg.level,
        message: msg.message
      });
    }
    broadcastRuntime({
      type: 'BG_STATUS_MESSAGE',
      level: msg.level,
      message: msg.message
    });
    return false;
  }

  return false;
});
