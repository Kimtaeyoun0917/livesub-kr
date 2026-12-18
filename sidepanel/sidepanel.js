(() => {
  const Shared = globalThis.LiveSubShared;

  const listEl = document.getElementById('historyList');
  const countBadge = document.getElementById('countBadge');
  const statusDot = document.getElementById('statusDot');
  const searchInput = document.getElementById('searchInput');
  const autoScrollChk = document.getElementById('autoScrollChk');
  const toastEl = document.getElementById('toast');

  let history = [];
  let toastTimer = null;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
  }

  function downloadBlob(content, filename) {
    if (!content) {
      showToast('저장할 자막 기록이 없습니다.');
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

  function renderList() {
    const q = (searchInput.value || '').trim().toLowerCase();
    const filtered = q
      ? history.filter(
          (it) =>
            (it.translation || '').toLowerCase().includes(q) ||
            (it.source || '').toLowerCase().includes(q)
        )
      : history;

    countBadge.textContent = `${history.length}줄`;
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sp-empty';
      empty.textContent = q
        ? '검색어와 일치하는 자막이 없습니다.'
        : '아직 기록된 자막이 없습니다.\n영상을 재생하고 자막을 켜면 실시간으로 기록됩니다.';
      listEl.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const card = document.createElement('div');
      card.className = 'sp-card';
      card.title = '클릭하여 클립보드에 복사';

      const meta = document.createElement('div');
      meta.className = 'sp-card-meta';

      const timeSpan = document.createElement('span');
      timeSpan.textContent = Shared.formatClockTime(item.timestamp || Date.now());

      const originSpan = document.createElement('span');
      originSpan.className = `sp-origin ${item.origin === 'cc' ? 'cc' : 'audio'}`;
      originSpan.textContent = item.origin === 'cc' ? 'CC 자막' : '오디오 인식';

      meta.append(timeSpan, originSpan);

      const ko = document.createElement('div');
      ko.className = 'sp-ko';
      ko.textContent = item.translation || item.source || '';

      card.append(meta, ko);

      if (item.source && item.source !== item.translation) {
        const src = document.createElement('div');
        src.className = 'sp-src';
        src.textContent = item.source;
        card.appendChild(src);
      }

      card.addEventListener('click', () => {
        const copyText =
          item.source && item.source !== item.translation
            ? `${item.translation}\n${item.source}`
            : item.translation || item.source;
        navigator.clipboard.writeText(copyText);
        showToast('자막이 복사되었습니다');
      });

      listEl.appendChild(card);
    }

    if (autoScrollChk.checked && !q) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  async function init() {
    history = await Shared.getHistory();
    renderList();

    chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }, (res) => {
      if (res?.session?.running) {
        statusDot.classList.add('live');
      }
    });
  }

  searchInput.addEventListener('input', renderList);

  document.getElementById('btnExportSrt').addEventListener('click', () => {
    const srt = Shared.exportToSrt(history, true);
    downloadBlob(srt, `livesub-kr-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.srt`);
  });

  document.getElementById('btnExportTxt').addEventListener('click', () => {
    const txt = Shared.exportToTxt(history, true);
    downloadBlob(txt, `livesub-kr-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`);
  });

  document.getElementById('btnCopyAll').addEventListener('click', () => {
    const txt = Shared.exportToTxt(history, true);
    if (!txt) {
      showToast('복사할 자막이 없습니다.');
      return;
    }
    navigator.clipboard.writeText(txt);
    showToast(`전체 ${history.length}줄 복사 완료!`);
  });

  document.getElementById('btnClear').addEventListener('click', async () => {
    await Shared.clearHistory();
    history = [];
    renderList();
    showToast('자막 기록을 비웠습니다.');
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'HISTORY_NEW_ITEM' && msg.item) {
      history.push(msg.item);
      if (history.length > 1500) history = history.slice(history.length - 1500);
      renderList();
    } else if (msg?.type === 'BG_SESSION_UPDATED') {
      statusDot.classList.toggle('live', Boolean(msg.session?.running));
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.livesub_history) {
      history = Array.isArray(changes.livesub_history.newValue) ? changes.livesub_history.newValue : [];
      renderList();
    }
  });

  init();
})();
