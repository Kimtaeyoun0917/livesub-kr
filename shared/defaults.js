(function () {
  const DEFAULT_SETTINGS = {
    // API & 엔진 설정
    apiKey: '',
    sourceMode: 'auto', // 'auto' (CC 우선 + 오디오 자동 전환) | 'audio' (오디오 전용) | 'cc' (사이트 자막 전용)
    audioEngine: 'live-translate', // 'live-translate' (Gemini 3.5 Live Translate WS) | 'flash-chunk' (Gemini Flash REST 청크)
    flashModel: 'gemini-3.5-flash-lite', // 'gemini-3.5-flash-lite' | 'gemini-3.8-flash' | 'gemini-4-hydrogen'
    sourceLang: 'auto', // 'auto' | 'en' | 'ja' | 'zh' | 'es' | 'fr' | 'de' | 'ru' | 'pt' | 'vi' | 'th'
    targetLang: 'ko',
    chunkSeconds: 3.2, // flash-chunk 모드 청크 길이 (초)
    ccFallbackDelaySec: 5, // auto 모드에서 CC가 없을 때 오디오 인식으로 전환하는 대기 시간(초)
    contextHint: '', // 방송 주제/용어 힌트 (예: 게임명, 고유명사, 존댓말/반말 톤)
    hideNativeCC: false, // 사이트 자체 자막 숨기기
    playTranslatedAudio: false, // Live Translate 한국어 음성 더빙 재생 여부 (기본 꺼짐: 자막만 표시)
    passthroughVolume: 1.0, // 원본 영상 소리 볼륨 (0.0 ~ 1.0)

    // 표시 구성 (이중 자막 & 2줄 고정 박스 등)
    displayMode: 'ko-only', // 읽기 편한 2줄 한국어 집중을 기본으로 하되 언제든 'bilingual'(원문+한국어) 전환 가능
    bilingualOrder: 'ko-first', // 'ko-first' (한국어 위, 원문 아래) | 'source-first' (원문 위, 한국어 아래)
    twoLineMode: 'page', // 'page' (1줄 채운 뒤 2줄 고정 후 전환 - 기본) | 'rollup' (2줄 롤업) | 'classic' (단일 가변 박스)
    fixedBoxMode: true, // 자막 길이와 상관없이 박스 위치·가로폭·높이 고정
    fixedBoxWidthPx: 700, // 고정 박스 가로 너비 (px)
    boxTextAlign: 'left', // 'left' (시작 위치 완전 고정) | 'center' (가운데 정렬)
    stablePhraseMode: true, // 한 단어씩 바뀌는 깜빡임 방지: 구절/문장 단위로 완성된 번역만 고정 표시
    minLineHoldMs: 1400, // 줄이 바뀔 때 최소 읽기 유지 시간 (ms)
    autoHideSec: 8, // 자막 자동 숨김 시간 (0이면 다음 자막까지 계속 유지)
    maxBoxWidthPercent: 78, // 화면 대비 자막 박스 최대 너비 (%)
    lockPosition: false, // 드래그 위치 잠금 여부
    showFloatingToolbar: true, // 마우스 호버 시 미니 컨트롤 바 표시

    // 위치 (화면 대비 백분율 좌표 - 전체화면 전환 시에도 비율 유지)
    posXPercent: 50,
    posYPercent: 84,

    // 스타일 커스텀
    preset: 'netflix', // 'netflix' | 'youtube' | 'broadcast' | 'glass' | 'custom'
    fontFamily: '"Pretendard Variable", Pretendard, "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
    koFontSize: 26,
    koFontWeight: '700',
    koColor: '#FFFFFF',
    srcFontSize: 17,
    srcColor: '#CBD5E1',
    lineHeight: 1.4,
    bgColor: '#0F172A',
    bgOpacity: 0.72, // 0 ~ 1
    backdropBlur: true,
    borderRadius: 12,
    paddingX: 20,
    paddingY: 12,
    textOutline: 'shadow' // 'none' | 'shadow' | 'outline' | 'heavy-outline'
  };

  const STYLE_PRESETS = {
    netflix: {
      name: '넷플릭스 시네마',
      koFontSize: 28,
      koFontWeight: '700',
      koColor: '#FFFFFF',
      srcFontSize: 17,
      srcColor: '#E2E8F0',
      bgColor: '#000000',
      bgOpacity: 0.55,
      backdropBlur: false,
      borderRadius: 8,
      paddingX: 18,
      paddingY: 10,
      textOutline: 'outline'
    },
    youtube: {
      name: '유튜브 클래식',
      koFontSize: 24,
      koFontWeight: '600',
      koColor: '#FFFFFF',
      srcFontSize: 16,
      srcColor: '#CBD5E1',
      bgColor: '#080808',
      bgOpacity: 0.82,
      backdropBlur: false,
      borderRadius: 6,
      paddingX: 16,
      paddingY: 8,
      textOutline: 'none'
    },
    broadcast: {
      name: '방송용 투명 노란자막',
      koFontSize: 30,
      koFontWeight: '800',
      koColor: '#FACC15',
      srcFontSize: 18,
      srcColor: '#FFFFFF',
      bgColor: '#000000',
      bgOpacity: 0.0,
      backdropBlur: false,
      borderRadius: 0,
      paddingX: 12,
      paddingY: 6,
      textOutline: 'heavy-outline'
    },
    glass: {
      name: '모던 글래스',
      koFontSize: 25,
      koFontWeight: '700',
      koColor: '#F8FAFC',
      srcFontSize: 16,
      srcColor: '#93C5FD',
      bgColor: '#0F172A',
      bgOpacity: 0.65,
      backdropBlur: true,
      borderRadius: 16,
      paddingX: 22,
      paddingY: 13,
      textOutline: 'shadow'
    }
  };

  const FONT_OPTIONS = [
    {
      label: '기본 고딕 (Pretendard / 맑은 고딕)',
      value: '"Pretendard Variable", Pretendard, "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif'
    },
    {
      label: '깔끔 돋움 (나눔고딕 / 돋움)',
      value: '"NanumGothic", "Dotum", "Apple SD Gothic Neo", sans-serif'
    },
    {
      label: '둥근 고딕 (나눔스퀘어라운드 / 굴림)',
      value: '"NanumSquareRound", "Malgun Gothic", sans-serif'
    },
    {
      label: '영화 명조 (나눔명조 / 바탕)',
      value: '"NanumMyeongjo", "Batang", "Georgia", serif'
    },
    {
      label: '고정폭 (D2Coding / Consolas)',
      value: '"D2Coding", "Consolas", "Courier New", monospace'
    }
  ];

  const LANGUAGE_NAMES = {
    auto: '자동 감지',
    en: '영어 (English)',
    ja: '일본어 (日本語)',
    zh: '중국어 (中文)',
    es: '스페인어 (Español)',
    fr: '프랑스어 (Français)',
    de: '독일어 (Deutsch)',
    ru: '러시아어 (Русский)',
    pt: '포르투갈어 (Português)',
    vi: '베트남어 (Tiếng Việt)',
    th: '태국어 (ไทย)',
    ko: '한국어 (Korean)'
  };

  async function getSettings() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['livesub_settings'], (res) => {
        resolve({ ...DEFAULT_SETTINGS, ...(res.livesub_settings || {}) });
      });
    });
  }

  async function saveSettings(partial) {
    const current = await getSettings();
    const updated = { ...current, ...partial };
    return new Promise((resolve) => {
      chrome.storage.local.set({ livesub_settings: updated }, () => {
        resolve(updated);
      });
    });
  }

  async function getHistory() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['livesub_history'], (res) => {
        resolve(Array.isArray(res.livesub_history) ? res.livesub_history : []);
      });
    });
  }

  async function appendHistoryItem(item) {
    const list = await getHistory();
    list.push(item);
    // 최대 1500개까지 보관하여 스토리지 용량 초과 방지
    const trimmed = list.length > 1500 ? list.slice(list.length - 1500) : list;
    return new Promise((resolve) => {
      chrome.storage.local.set({ livesub_history: trimmed }, () => resolve(trimmed));
    });
  }

  async function clearHistory() {
    return new Promise((resolve) => {
      chrome.storage.local.set({ livesub_history: [] }, () => resolve([]));
    });
  }

  function formatSrtTime(ms) {
    const totalMs = Math.max(0, Math.floor(ms));
    const hours = Math.floor(totalMs / 3600000);
    const minutes = Math.floor((totalMs % 3600000) / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
  }

  function formatClockTime(timestamp) {
    const d = new Date(timestamp);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function exportToSrt(history, includeSource = true) {
    if (!history || history.length === 0) return '';
    const baseTs = history[0].timestamp || Date.now();
    return history
      .map((entry, idx) => {
        const startRel = Math.max(0, (entry.timestamp || baseTs) - baseTs);
        const nextEntry = history[idx + 1];
        const defaultDur = 3500;
        const endRel = nextEntry
          ? Math.min(startRel + 7000, Math.max(startRel + 1200, (nextEntry.timestamp || baseTs) - baseTs - 80))
          : startRel + defaultDur;
        const lines = [];
        if (entry.translation) lines.push(entry.translation.trim());
        if (includeSource && entry.source && entry.source.trim() !== (entry.translation || '').trim()) {
          lines.push(entry.source.trim());
        }
        return `${idx + 1}\n${formatSrtTime(startRel)} --> ${formatSrtTime(endRel)}\n${lines.join('\n')}\n`;
      })
      .join('\n');
  }

  function exportToTxt(history, includeSource = true) {
    if (!history || history.length === 0) return '';
    return history
      .map((entry) => {
        const time = formatClockTime(entry.timestamp || Date.now());
        const srcTag = entry.origin === 'cc' ? '[CC]' : '[오디오]';
        const ko = (entry.translation || '').trim();
        const src = (entry.source || '').trim();
        if (includeSource && src && src !== ko) {
          return `[${time}] ${srcTag} ${ko}\n          원문: ${src}`;
        }
        return `[${time}] ${srcTag} ${ko || src}`;
      })
      .join('\n\n');
  }

  function hexToRgba(hex, alpha) {
    const clean = (hex || '#000000').replace('#', '');
    const bigint = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16) || 0;
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function getTextShadowCss(outlineMode) {
    switch (outlineMode) {
      case 'none':
        return 'none';
      case 'shadow':
        return '0 2px 6px rgba(0, 0, 0, 0.85), 0 1px 2px rgba(0, 0, 0, 0.9)';
      case 'outline':
        return '-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 5px rgba(0,0,0,0.75)';
      case 'heavy-outline':
        return '-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, -2.5px 0 0 #000, 2.5px 0 0 #000, 0 -2.5px 0 #000, 0 2.5px 0 #000, 0 3px 8px rgba(0,0,0,0.85)';
      default:
        return '0 2px 6px rgba(0, 0, 0, 0.85)';
    }
  }

  globalThis.LiveSubShared = {
    DEFAULT_SETTINGS,
    STYLE_PRESETS,
    FONT_OPTIONS,
    LANGUAGE_NAMES,
    getSettings,
    saveSettings,
    getHistory,
    appendHistoryItem,
    clearHistory,
    formatSrtTime,
    formatClockTime,
    exportToSrt,
    exportToTxt,
    hexToRgba,
    getTextShadowCss
  };
})();
