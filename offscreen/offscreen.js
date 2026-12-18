/**
 * Offscreen Document: 탭 오디오 캡처, 원본 오디오 패스스루 재생,
 * 16kHz PCM 실시간 스트리밍(Gemini 3.5 Live Translate WebSocket) 및
 * VAD 기반 WAV 청크 번역(Gemini Flash REST) 엔진을 수행합니다.
 */
(() => {
  let captureState = {
    active: false,
    pausedByCC: false,
    tabId: null,
    streamId: null,
    settings: { ...globalThis.LiveSubShared.DEFAULT_SETTINGS }
  };

  let mediaStream = null;
  let audioContext = null;
  let sourceNode = null;
  let passthroughGain = null;
  let workletNode = null;

  // Live Translate WebSocket 상태
  let ws = null;
  let wsReady = false;
  let wsPreSetupQueue = [];
  let wsReconnectTimer = null;
  let wsSessionTimer = null;
  let wsConnectedOnce = false;
  let activeEngine = 'live-translate'; // 'live-translate' | 'flash-chunk'

  // Live Translate 실시간 자막 조립기
  let liveAssembler = {
    source: '',
    translation: '',
    commitTimer: null,
    silenceSent: false,
    silentChunks: 0
  };

  // 더빙 오디오 재생 큐 (24kHz PCM)
  let dubNextPlayTime = 0;

  // Flash Chunk VAD 버퍼 상태
  let vadState = {
    pcmChunks: [],
    totalFrames: 0,
    speechFrames: 0,
    trailingSilentChunks: 0,
    inFlightRequests: 0,
    rollingContext: [] // 최근 3줄 문맥 유지
  };

  // Base64 인코딩 헬퍼
  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function base64ToInt16Array(b64) {
    const binary = atob(b64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Int16Array(bytes.buffer);
  }

  // 16kHz Mono 16-bit PCM 배열들을 WAV ArrayBuffer로 패키징
  function encodeWav16kMono(int16Chunks, totalSamples) {
    const buffer = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
    view.setUint16(22, 1, true); // NumChannels = 1 (Mono)
    view.setUint32(24, 16000, true); // SampleRate = 16000
    view.setUint32(28, 16000 * 2, true); // ByteRate
    view.setUint16(32, 2, true); // BlockAlign
    view.setUint16(34, 16, true); // BitsPerSample
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    const outInt16 = new Int16Array(buffer, 44, totalSamples);
    let offset = 0;
    for (const chunk of int16Chunks) {
      outInt16.set(chunk, offset);
      offset += chunk.length;
    }
    return buffer;
  }

  function notifyBackground(payload) {
    chrome.runtime.sendMessage({
      target: 'background',
      tabId: captureState.tabId,
      ...payload
    }).catch(() => {});
  }

  // Live Translate에서 한국어 더빙 오디오(24kHz PCM) 재생 (설정이 켜진 경우)
  function playTranslatedPcm24k(base64Data) {
    if (!captureState.settings.playTranslatedAudio || !audioContext) return;
    try {
      const pcm16 = base64ToInt16Array(base64Data);
      if (pcm16.length === 0) return;
      const audioBuf = audioContext.createBuffer(1, pcm16.length, 24000);
      const channel = audioBuf.getChannelData(0);
      for (let i = 0; i < pcm16.length; i++) {
        channel[i] = pcm16[i] / 32768;
      }
      const src = audioContext.createBufferSource();
      src.buffer = audioBuf;
      src.connect(audioContext.destination);

      const now = audioContext.currentTime;
      if (dubNextPlayTime < now) {
        dubNextPlayTime = now + 0.03;
      }
      src.start(dubNextPlayTime);
      dubNextPlayTime += audioBuf.duration;
    } catch (err) {
      console.warn('[LiveSub Offscreen] 더빙 오디오 재생 오류:', err);
    }
  }

  // Live Translate 조립 중인 자막을 확정(Commit)하고 다음 문장으로 넘김
  function commitLiveSubtitle() {
    if (liveAssembler.commitTimer) {
      clearTimeout(liveAssembler.commitTimer);
      liveAssembler.commitTimer = null;
    }
    const src = liveAssembler.source.trim();
    const ko = liveAssembler.translation.trim();
    if (!src && !ko) return;

    liveAssembler.source = '';
    liveAssembler.translation = '';

    notifyBackground({
      type: 'OFFSCREEN_SUBTITLE',
      origin: 'audio',
      engine: 'live-translate',
      source: src,
      translation: ko || src,
      isFinal: true,
      timestamp: Date.now()
    });
  }

  function scheduleLiveCommit(delayMs = 1150) {
    if (liveAssembler.commitTimer) {
      clearTimeout(liveAssembler.commitTimer);
    }
    liveAssembler.commitTimer = setTimeout(() => {
      commitLiveSubtitle();
    }, delayMs);
  }

  function appendTranscriptFragment(prev, fragment) {
    if (!fragment) return prev;
    if (!prev) return fragment.trimStart();
    // Gemini Live API가 공백을 포함해 토큰을 보내므로 그대로 이어붙이되 중복 공백만 정리
    return (prev + fragment).replace(/\s{2,}/g, ' ');
  }

  // 한국어 1줄 분량이 알맞게 찼을 때 자연스러운 어절/구절 경계 인덱스를 찾아 잘라냄 (한 번 나간 줄은 절대 다시 안 바뀜!)
  function findNaturalKoreanLineCut(koText) {
    if (!koText || koText.length < 14) return -1;

    // 1순위: 문장 종결 부호 (. ? ! 。 ？ ！)가 12자 이상에서 등장한 경우
    const punctMatch = koText.slice(11).match(/[.?!。？！](\s|$)/);
    if (punctMatch && punctMatch.index !== undefined) {
      return 11 + punctMatch.index + 1;
    }

    // 아직 22자 미만이면 조금만 더 모아서 1줄을 채움
    if (koText.length < 22) return -1;

    // 2순위: 18~35자 구간의 자연스러운 연결어미 / 쉼표 경계
    const windowEnd = Math.min(koText.length, 36);
    const clauseSlice = koText.slice(16, windowEnd);
    const clauseRegex = /(,\s|고\s|서\s|면\s|는데\s|지만\s|니까\s|거든요\s|잖아요\s|요\s|다\s|죠\s|네\s|며\s|면서\s)/g;
    let lastClauseEnd = -1;
    let m;
    while ((m = clauseRegex.exec(clauseSlice)) !== null) {
      lastClauseEnd = 16 + m.index + m[0].length;
    }
    if (lastClauseEnd > 0) {
      return lastClauseEnd;
    }

    // 3순위: 30자 이상 쌓였을 때 가장 가까운 어절(띄어쓰기) 경계에서 1줄 확정
    if (koText.length >= 31) {
      const spaceIdx = koText.lastIndexOf(' ', 34);
      if (spaceIdx >= 16) {
        return spaceIdx + 1;
      }
      if (koText.length >= 36) {
        return 34;
      }
    }

    return -1;
  }

  function sliceProportionalSource(srcText, cutRatio) {
    if (!srcText) return { head: '', tail: '' };
    if (cutRatio >= 0.92) return { head: srcText.trim(), tail: '' };
    const approxIdx = Math.max(1, Math.floor(srcText.length * cutRatio));
    const spaceAfter = srcText.indexOf(' ', approxIdx);
    const spaceBefore = srcText.lastIndexOf(' ', approxIdx);
    let splitAt = approxIdx;
    if (spaceBefore > 0 && approxIdx - spaceBefore <= 12) {
      splitAt = spaceBefore;
    } else if (spaceAfter > 0 && spaceAfter - approxIdx <= 12) {
      splitAt = spaceAfter;
    }
    return {
      head: srcText.slice(0, splitAt).trim(),
      tail: srcText.slice(splitAt).trimStart()
    };
  }

  // 구절 단위로 완성된 1줄이 있으면 확정(isFinal: true)으로 내보내고 나머지는 다음 줄 버퍼에 유지
  function flushCompletedLiveClauses() {
    let flushedAny = false;
    while (true) {
      const ko = liveAssembler.translation;
      const cutIdx = findNaturalKoreanLineCut(ko);
      if (cutIdx <= 0) break;

      const emittedKo = ko.slice(0, cutIdx).trim();
      const restKo = ko.slice(cutIdx).trimStart();
      const ratio = ko.length > 0 ? cutIdx / ko.length : 1;
      const { head: emittedSrc, tail: restSrc } = sliceProportionalSource(liveAssembler.source, ratio);

      liveAssembler.translation = restKo;
      liveAssembler.source = restSrc;

      if (emittedKo) {
        flushedAny = true;
        notifyBackground({
          type: 'OFFSCREEN_SUBTITLE',
          origin: 'audio',
          engine: 'live-translate',
          source: emittedSrc,
          translation: emittedKo,
          isFinal: true,
          timestamp: Date.now()
        });
      }
    }
    return flushedAny;
  }

  // ==================== Engine A: Gemini 3.5 Live Translate WebSocket ====================
  function connectLiveTranslateWs() {
    closeLiveTranslateWs();
    if (!captureState.active || captureState.pausedByCC) return;

    const apiKey = (captureState.settings.apiKey || '').trim();
    if (!apiKey) {
      notifyBackground({
        type: 'OFFSCREEN_STATUS',
        level: 'error',
        message: 'Gemini API 키가 설정되지 않았습니다. 팝업에서 API 키를 입력해주세요.'
      });
      return;
    }

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
    wsReady = false;
    wsPreSetupQueue = [];

    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      fallbackToFlashChunk(`Live WebSocket 생성 실패: ${err.message}`);
      return;
    }

    ws.onopen = () => {
      const targetLang = captureState.settings.targetLang || 'ko';
      const instructions = [
        'Translate live streaming video audio into natural, accurate, and concise Korean suitable for real-time subtitles.'
      ];
      if (captureState.settings.sourceLang && captureState.settings.sourceLang !== 'auto') {
        instructions.push(
          `The main spoken source language is ${captureState.settings.sourceLang}.`
        );
      }
      if (captureState.settings.contextHint && captureState.settings.contextHint.trim()) {
        instructions.push(`Context & glossary: ${captureState.settings.contextHint.trim()}`);
      }

      const setupPayload = {
        setup: {
          model: 'models/gemini-3.5-live-translate-preview',
          systemInstruction: {
            parts: [{ text: instructions.join(' ') }]
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          generationConfig: {
            responseModalities: ['AUDIO'],
            translationConfig: {
              targetLanguageCode: targetLang,
              echoTargetLanguage: false
            }
          }
        }
      };

      ws.send(JSON.stringify(setupPayload));

      // Live API 세션 제한(10분) 도달 전 약 9분마다 자연스럽게 재연결
      wsSessionTimer = setTimeout(() => {
        if (captureState.active && !captureState.pausedByCC && activeEngine === 'live-translate') {
          commitLiveSubtitle();
          connectLiveTranslateWs();
        }
      }, 8.8 * 60 * 1000);
    };

    ws.onmessage = async (event) => {
      try {
        const rawText = event.data instanceof Blob ? await event.data.text() : event.data;
        const msg = JSON.parse(rawText);

        if (msg.setupComplete !== undefined) {
          wsReady = true;
          wsConnectedOnce = true;
          notifyBackground({
            type: 'OFFSCREEN_STATUS',
            level: 'active',
            message: '실시간 오디오 스트리밍 번역 중 (Gemini Live)'
          });

          while (wsPreSetupQueue.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
            const b64 = wsPreSetupQueue.shift();
            ws.send(
              JSON.stringify({
                realtimeInput: {
                  audio: {
                    data: b64,
                    mimeType: 'audio/pcm;rate=16000'
                  }
                }
              })
            );
          }
          return;
        }

        if (msg.error) {
          console.warn('[LiveSub Offscreen] Live API 오류 응답:', msg.error);
          if (!wsConnectedOnce) {
            fallbackToFlashChunk(msg.error.message || 'Live Translate 모델 접근 불가');
          }
          return;
        }

        const content = msg.serverContent;
        if (!content) return;

        let updated = false;

        if (content.inputTranscription && content.inputTranscription.text) {
          liveAssembler.source = appendTranscriptFragment(
            liveAssembler.source,
            content.inputTranscription.text
          );
          updated = true;
        }

        if (content.outputTranscription && content.outputTranscription.text) {
          liveAssembler.translation = appendTranscriptFragment(
            liveAssembler.translation,
            content.outputTranscription.text
          );
          updated = true;
        }

        if (content.modelTurn && Array.isArray(content.modelTurn.parts)) {
          for (const part of content.modelTurn.parts) {
            if (part.inlineData && part.inlineData.data) {
              playTranslatedPcm24k(part.inlineData.data);
            }
          }
        }

        if (updated) {
          const useStable = captureState.settings.stablePhraseMode !== false;
          if (useStable) {
            // 단어별로 깜빡이며 글자가 바뀌지 않도록 1줄 구절이 완성되었을 때만 고정 자막으로 배출
            flushCompletedLiveClauses();
            // 말이 잠시 멈추면(1.1초) 남은 구절을 확정 배출
            if (liveAssembler.translation.trim() || liveAssembler.source.trim()) {
              scheduleLiveCommit(1100);
            }
          } else {
            // 사용자가 실시간 단어 스트리밍을 켠 경우
            flushCompletedLiveClauses();
            if (liveAssembler.translation.trim() || liveAssembler.source.trim()) {
              notifyBackground({
                type: 'OFFSCREEN_SUBTITLE',
                origin: 'audio',
                engine: 'live-translate',
                source: liveAssembler.source.trim(),
                translation: liveAssembler.translation.trim(),
                isFinal: false,
                timestamp: Date.now()
              });
              scheduleLiveCommit(1400);
            }
          }
        }

        if (content.turnComplete) {
          commitLiveSubtitle();
        }
      } catch (err) {
        console.warn('[LiveSub Offscreen] WS 메시지 파싱 오류:', err);
      }
    };

    ws.onerror = () => {
      // onclose에서 재연결 또는 폴백 처리
    };

    ws.onclose = (ev) => {
      wsReady = false;
      if (wsSessionTimer) {
        clearTimeout(wsSessionTimer);
        wsSessionTimer = null;
      }
      if (!captureState.active || captureState.pausedByCC || activeEngine !== 'live-translate') {
        return;
      }

      // 첫 연결부터 거절된 경우(예: 1008 정책/권한/모델 미지원) 즉시 Flash 청크 모드로 자동 전환
      if (!wsConnectedOnce && ev.code !== 1000) {
        fallbackToFlashChunk(`Live API 연결 종료 (코드 ${ev.code})`);
        return;
      }

      // 정상 스트리밍 중 일시 끊김이면 즉시 재연결
      wsReconnectTimer = setTimeout(() => {
        if (captureState.active && !captureState.pausedByCC && activeEngine === 'live-translate') {
          connectLiveTranslateWs();
        }
      }, 600);
    };
  }

  function closeLiveTranslateWs() {
    wsReady = false;
    wsPreSetupQueue = [];
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (wsSessionTimer) {
      clearTimeout(wsSessionTimer);
      wsSessionTimer = null;
    }
    if (ws) {
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        }
        ws.close();
      } catch (_) {}
      ws = null;
    }
    commitLiveSubtitle();
  }

  function fallbackToFlashChunk(reason) {
    console.info('[LiveSub Offscreen] Flash 청크 번역 모드로 자동 폴백:', reason);
    closeLiveTranslateWs();
    activeEngine = 'flash-chunk';
    notifyBackground({
      type: 'OFFSCREEN_STATUS',
      level: 'active',
      message: `실시간 청크 번역 모드로 전환됨 (${captureState.settings.flashModel || 'gemini-3.5-flash-lite'})`
    });
  }

  function handlePcmForLiveTranslate(pcmBuffer, rms) {
    if (!ws) {
      connectLiveTranslateWs();
    }

    const isSilent = rms < 0.0035;
    if (isSilent) {
      liveAssembler.silentChunks++;
      // 1.2초 이상 무음 지속 시 audioStreamEnd 플러시 전송
      if (liveAssembler.silentChunks === 12 && wsReady && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        liveAssembler.silenceSent = true;
        commitLiveSubtitle();
      }
      if (liveAssembler.silentChunks > 12) {
        return; // 완전 무음 구간에는 불필요한 패킷 전송 생략
      }
    } else {
      liveAssembler.silentChunks = 0;
      liveAssembler.silenceSent = false;
    }

    const b64 = arrayBufferToBase64(pcmBuffer);
    if (wsReady && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: b64,
              mimeType: 'audio/pcm;rate=16000'
            }
          }
        })
      );
    } else {
      wsPreSetupQueue.push(b64);
      if (wsPreSetupQueue.length > 25) {
        wsPreSetupQueue.shift();
      }
    }
  }

  // ==================== Engine B: Gemini Flash VAD Chunk REST ====================
  function resetVadBuffer() {
    vadState.pcmChunks = [];
    vadState.totalFrames = 0;
    vadState.speechFrames = 0;
    vadState.trailingSilentChunks = 0;
  }

  function handlePcmForFlashChunk(pcmBuffer, rms) {
    const int16 = new Int16Array(pcmBuffer);
    const isSpeech = rms >= 0.0065;

    // 아직 말소리가 시작되지 않았고 무음이면 버퍼에 쌓지 않음 (무음 시 API 호출 0회)
    if (vadState.speechFrames === 0 && !isSpeech) {
      // 직전 200ms 프리롤만 유지하여 첫 음절 잘림 방지
      vadState.pcmChunks.push(int16);
      vadState.totalFrames += int16.length;
      if (vadState.pcmChunks.length > 2) {
        const removed = vadState.pcmChunks.shift();
        vadState.totalFrames -= removed.length;
      }
      return;
    }

    vadState.pcmChunks.push(int16);
    vadState.totalFrames += int16.length;
    if (isSpeech) {
      vadState.speechFrames += int16.length;
      vadState.trailingSilentChunks = 0;
    } else {
      vadState.trailingSilentChunks++;
    }

    const durationSec = vadState.totalFrames / 16000;
    const maxSec = Math.max(2.0, Number(captureState.settings.chunkSeconds) || 3.2);
    const minSec = Math.min(1.8, maxSec * 0.65);

    // 1) 최소 길이 이상 말한 뒤 300ms 호흡 멈춤이 감지되거나, 2) 최대 청크 길이에 도달하면 즉시 전송
    const naturalPauseCut = durationSec >= minSec && vadState.trailingSilentChunks >= 3;
    const maxDurationCut = durationSec >= maxSec;

    if (naturalPauseCut || maxDurationCut) {
      const chunksToSend = vadState.pcmChunks;
      const samplesToSend = vadState.totalFrames;
      const speechSamples = vadState.speechFrames;
      resetVadBuffer();

      if (speechSamples >= 3200) {
        // 최소 0.2초 이상의 유효 음성이 있을 때만 호출
        translateWavChunkWithFlash(chunksToSend, samplesToSend);
      }
    }
  }

  async function translateWavChunkWithFlash(chunks, totalSamples) {
    const apiKey = (captureState.settings.apiKey || '').trim();
    if (!apiKey || vadState.inFlightRequests >= 3) return;

    vadState.inFlightRequests++;
    try {
      const wavBuffer = encodeWav16kMono(chunks, totalSamples);
      const wavBase64 = arrayBufferToBase64(wavBuffer);
      const model = captureState.settings.flashModel || 'gemini-3.5-flash-lite';

      const srcLangCode = captureState.settings.sourceLang || 'auto';
      const srcLangHint =
        srcLangCode === 'auto'
          ? 'Auto-detect the spoken language.'
          : `The spoken language is primarily ${srcLangCode}.`;
      const contextStr =
        vadState.rollingContext.length > 0
          ? `\nRecent subtitle context (do NOT repeat these, only translate the new audio):\n${vadState.rollingContext.join('\n')}`
          : '';
      const userHint =
        captureState.settings.contextHint && captureState.settings.contextHint.trim()
          ? `\nTopic/terminology hint: ${captureState.settings.contextHint.trim()}`
          : '';

      const systemPrompt =
        `You are a real-time streaming subtitle transcriber and Korean translator. ` +
        `${srcLangHint}${userHint}\n` +
        `Rules:\n` +
        `1. Transcribe ONLY the speech heard in this audio clip into "source", and translate it naturally into Korean subtitles in "translation".\n` +
        `2. If there is only background music, game SFX, noise, or silence with no intelligible words, set "hasSpeech": false and empty strings for "source" and "translation".\n` +
        `3. Keep subtitle phrasing natural, concise, and faithful to the speaker's tone.${contextStr}`;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const body = {
        systemInstruction: {
          parts: [{ text: systemPrompt }]
        },
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/wav',
                  data: wavBase64
                }
              },
              {
                text: 'Transcribe the speech and translate it to Korean JSON.'
              }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              hasSpeech: { type: 'BOOLEAN' },
              source: { type: 'STRING' },
              translation: { type: 'STRING' }
            },
            required: ['hasSpeech', 'source', 'translation']
          }
        }
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body)
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        notifyBackground({
          type: 'OFFSCREEN_STATUS',
          level: 'error',
          message: `Gemini API 오류 (${res.status}): ${errText.slice(0, 90)}`
        });
        return;
      }

      const data = await res.json();
      const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawJson) return;

      const parsed = JSON.parse(rawJson);
      if (!parsed.hasSpeech) return;

      const src = (parsed.source || '').trim();
      const ko = (parsed.translation || '').trim();
      if (!src && !ko) return;

      vadState.rollingContext.push(`${src} -> ${ko}`);
      if (vadState.rollingContext.length > 3) {
        vadState.rollingContext.shift();
      }

      notifyBackground({
        type: 'OFFSCREEN_SUBTITLE',
        origin: 'audio',
        engine: model,
        source: src,
        translation: ko || src,
        isFinal: true,
        timestamp: Date.now()
      });
    } catch (err) {
      console.warn('[LiveSub Offscreen] Flash 오디오 청크 처리 실패:', err);
    } finally {
      vadState.inFlightRequests--;
    }
  }

  // ==================== 탭 오디오 캡처 시작 / 중지 ====================
  async function startAudioCapture({ streamId, tabId, settings }) {
    await stopAudioCapture();

    captureState.active = true;
    captureState.tabId = tabId;
    captureState.streamId = streamId;
    captureState.settings = { ...globalThis.LiveSubShared.DEFAULT_SETTINGS, ...(settings || {}) };
    captureState.pausedByCC = false;
    wsConnectedOnce = false;
    activeEngine = captureState.settings.audioEngine || 'live-translate';
    resetVadBuffer();

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId
          }
        },
        video: false
      });

      audioContext = new AudioContext();
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      sourceNode = audioContext.createMediaStreamSource(mediaStream);

      // 중요: 크롬 tabCapture 시 원래 탭 소리가 음소거되므로 즉시 스피커(destination)로 패스스루 연결!
      passthroughGain = audioContext.createGain();
      passthroughGain.gain.value = Number(captureState.settings.passthroughVolume ?? 1.0);
      sourceNode.connect(passthroughGain);
      passthroughGain.connect(audioContext.destination);

      await audioContext.audioWorklet.addModule(
        chrome.runtime.getURL('offscreen/pcm-processor.js')
      );
      workletNode = new AudioWorkletNode(audioContext, 'pcm-16k-downsampler');

      workletNode.port.onmessage = (e) => {
        if (!captureState.active || captureState.pausedByCC) return;
        if (e.data?.type !== 'pcm-chunk') return;

        if (activeEngine === 'live-translate') {
          handlePcmForLiveTranslate(e.data.pcmBuffer, e.data.rms);
        } else {
          handlePcmForFlashChunk(e.data.pcmBuffer, e.data.rms);
        }
      };

      sourceNode.connect(workletNode);

      if (activeEngine === 'live-translate') {
        connectLiveTranslateWs();
      } else {
        notifyBackground({
          type: 'OFFSCREEN_STATUS',
          level: 'active',
          message: `실시간 오디오 청크 번역 중 (${captureState.settings.flashModel})`
        });
      }
    } catch (err) {
      console.error('[LiveSub Offscreen] 탭 오디오 캡처 시작 오류:', err);
      notifyBackground({
        type: 'OFFSCREEN_STATUS',
        level: 'error',
        message: `탭 오디오 캡처 실패: ${err.message}`
      });
      await stopAudioCapture();
    }
  }

  async function stopAudioCapture() {
    captureState.active = false;
    captureState.pausedByCC = false;
    closeLiveTranslateWs();
    resetVadBuffer();

    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      } catch (_) {}
      workletNode = null;
    }
    if (passthroughGain) {
      try {
        passthroughGain.disconnect();
      } catch (_) {}
      passthroughGain = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch (_) {}
      sourceNode = null;
    }
    if (mediaStream) {
      try {
        mediaStream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      mediaStream = null;
    }
    if (audioContext) {
      try {
        await audioContext.close();
      } catch (_) {}
      audioContext = null;
    }
  }

  function setPausedByCC(paused) {
    if (!captureState.active) return;
    if (captureState.pausedByCC === paused) return;
    captureState.pausedByCC = paused;

    if (paused) {
      // 원본 탭 소리는 그대로 들리게 유지하면서 Gemini 오디오 스트림만 대기 상태로 전환
      closeLiveTranslateWs();
      resetVadBuffer();
    } else {
      activeEngine = captureState.settings.audioEngine || 'live-translate';
      if (activeEngine === 'live-translate') {
        connectLiveTranslateWs();
      }
    }
  }

  function updateSettingsLive(newSettings) {
    const prevEngine = captureState.settings.audioEngine;
    const prevHint = captureState.settings.contextHint;
    const prevLang = captureState.settings.sourceLang;
    const prevApiKey = captureState.settings.apiKey;

    captureState.settings = {
      ...captureState.settings,
      ...(newSettings || {})
    };

    if (passthroughGain && audioContext) {
      passthroughGain.gain.setValueAtTime(
        Number(captureState.settings.passthroughVolume ?? 1.0),
        audioContext.currentTime
      );
    }

    if (!captureState.active || captureState.pausedByCC) return;

    const engineChanged = prevEngine !== captureState.settings.audioEngine;
    const wsConfigChanged =
      prevHint !== captureState.settings.contextHint ||
      prevLang !== captureState.settings.sourceLang ||
      prevApiKey !== captureState.settings.apiKey;

    if (engineChanged) {
      wsConnectedOnce = false;
      activeEngine = captureState.settings.audioEngine || 'live-translate';
      if (activeEngine === 'live-translate') {
        resetVadBuffer();
        connectLiveTranslateWs();
      } else {
        closeLiveTranslateWs();
        notifyBackground({
          type: 'OFFSCREEN_STATUS',
          level: 'active',
          message: `실시간 오디오 청크 번역 중 (${captureState.settings.flashModel})`
        });
      }
    } else if (activeEngine === 'live-translate' && wsConfigChanged) {
      connectLiveTranslateWs();
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen') return false;

    if (msg.type === 'OFFSCREEN_START_AUDIO') {
      startAudioCapture(msg).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.type === 'OFFSCREEN_STOP_AUDIO') {
      stopAudioCapture().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.type === 'OFFSCREEN_SET_PAUSED') {
      setPausedByCC(Boolean(msg.paused));
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'OFFSCREEN_UPDATE_SETTINGS') {
      updateSettingsLive(msg.settings);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
