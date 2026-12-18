/**
 * AudioWorkletProcessor: 탭 오디오(보통 44.1kHz / 48kHz 스테레오)를
 * Gemini Live API 및 음성 인식 표준 포맷인 16kHz Mono 16-bit Little-Endian PCM으로
 * 실시간 다운샘플링하여 ~100ms(1600 프레임) 단위로 메인 오프스크린 스레드에 전달합니다.
 */
class Pcm16kDownsamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkFrames = 1600; // 100ms @ 16kHz
    this.buffer = new Int16Array(this.chunkFrames);
    this.bufferOffset = 0;
    this.resamplePos = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    const inLen = ch0.length;
    const ratio = sampleRate / this.targetRate;

    while (this.resamplePos < inLen) {
      const idx = Math.floor(this.resamplePos);
      const frac = this.resamplePos - idx;
      const nextIdx = Math.min(idx + 1, inLen - 1);

      let s0 = ch0[idx];
      let s1 = ch0[nextIdx];
      if (ch1) {
        s0 = (s0 + ch1[idx]) * 0.5;
        s1 = (s1 + ch1[nextIdx]) * 0.5;
      }

      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.sumSq += clamped * clamped;

      const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      this.buffer[this.bufferOffset++] = pcm16;

      if (this.bufferOffset >= this.chunkFrames) {
        const rms = Math.sqrt(this.sumSq / this.chunkFrames);
        const outChunk = this.buffer.slice(0);
        this.port.postMessage(
          {
            type: 'pcm-chunk',
            pcmBuffer: outChunk.buffer,
            rms
          },
          [outChunk.buffer]
        );
        this.bufferOffset = 0;
        this.sumSq = 0;
      }

      this.resamplePos += ratio;
    }

    this.resamplePos -= inLen;
    return true;
  }
}

registerProcessor('pcm-16k-downsampler', Pcm16kDownsamplerProcessor);
