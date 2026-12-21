/** Local utterance detection and one-shot HTTP transcription for non-streaming ASR services. */

const SAMPLE_RATE = 16000;
const FRAME_BYTES = 640; // 20 ms of 16 kHz signed 16-bit mono PCM.

/** Wrap PCM16 mono 16 kHz bytes in a canonical WAV container. */
export function pcmToWav(pcm, sampleRate = SAMPLE_RATE) {
  const bytes = Buffer.from(pcm);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + bytes.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(bytes.length, 40);
  return Buffer.concat([header, bytes]);
}

/**
 * Turn a base URL or a complete endpoint into the exact recognized URL for a protocol.
 * Throws a short Chinese message suitable for the Whaley UI when the URL is invalid.
 */
export function resolveAsrEndpoint(protocol, baseUrl) {
  const raw = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('接口地址不能为空');
  let parsed;
  try { parsed = new URL(raw); } catch { throw new Error('接口地址不是有效的 URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('接口地址只支持 http:// 或 https://');
  if (protocol === 'deepseek-asr') {
    if (/\/v1\/tools\/asr$/i.test(raw)) return raw;
    if (/\/v1$/i.test(raw)) return `${raw}/tools/asr`;
    return `${raw}/v1/tools/asr`;
  }
  if (protocol === 'openai') {
    if (/\/audio\/transcriptions$/i.test(raw)) return raw;
    return `${raw}/audio/transcriptions`;
  }
  throw new Error('当前服务不是整句识别接口');
}

function errorDetail(raw) {
  try {
    const json = JSON.parse(raw);
    const message = json?.error?.message ?? json?.message ?? json?.error;
    return typeof message === 'string' ? message.replace(/\s+/g, ' ').trim().slice(0, 180) : '';
  } catch { return ''; }
}

function friendlyFailure(name, status, detail) {
  const suffix = detail ? `：${detail}` : '';
  if (status === 401 || status === 403) return new Error(`${name} 拒绝了请求，请检查 API Key 是否正确、是否已开通对应服务。`);
  if (status === 402) return new Error(`${name} 账户额度不足，请检查余额或切换其他服务。`);
  if (status === 408 || status === 504) return new Error(`${name} 识别超时，请稍后再试。`);
  if (status === 413) return new Error(`${name} 认为这段音频太长或过大，请缩短单句后重试。`);
  if (status === 429) return new Error(`${name} 请求过于频繁或额度受限，请稍后再试${suffix}`);
  if (status === 400) return new Error(`${name} 无法识别这段音频或请求配置有误（HTTP 400）${suffix}`);
  if (status === 404) return new Error(`${name} 的接口地址或模型不可用（HTTP 404），请到设置中检查推荐配置${suffix}`);
  if (status >= 500) return new Error(`${name} 暂时不可用（HTTP ${status}），请稍后再试。`);
  return new Error(`${name} 返回错误（HTTP ${status}）${suffix}`);
}

/**
 * Send one complete PCM16 mono 16 kHz utterance to the selected batch provider.
 * Only the audio, endpoint, model and the provider's own API key are sent.
 */
export async function recognizeBatch({ provider, settings, apiKey, pcm, timeoutMs = 60000 }) {
  if (!provider || provider.mode !== 'batch') throw new Error('当前服务不是整句识别接口');
  if (provider.protocol !== 'deepseek-asr' && provider.protocol !== 'openai') throw new Error('不支持的语音识别协议');
  const endpoint = resolveAsrEndpoint(provider.protocol, settings?.baseUrl || provider.defaults.baseUrl);
  const wav = pcmToWav(pcm);
  if (wav.length > 8 * 1024 * 1024) throw new Error('这段语音文件超过 8 MiB，请缩短单句后重试。');
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'whaley-utterance.wav');
  if (provider.protocol === 'openai') {
    const model = String(settings?.model || provider.defaults.model || '').trim();
    if (!model) throw new Error('模型名称不能为空，请到设置中填写');
    form.append('model', model);
  }
  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error(`${provider.name} 响应超时，请稍后再试。`);
    const reason = error?.cause?.message || error?.message || String(error);
    throw new Error(`无法连接 ${provider.name}：${String(reason).slice(0, 180)}`);
  }
  const raw = await response.text();
  if (!response.ok) throw friendlyFailure(provider.name, response.status, errorDetail(raw));
  let text;
  try {
    const json = JSON.parse(raw);
    text = typeof json?.text === 'string' ? json.text : '';
  } catch {
    text = raw;
  }
  return String(text || '').replace(/\u0000/g, '').trim();
}

/**
 * Lightweight energy VAD for hands-free listening with one-shot providers.
 * Keeps a short pre-roll, starts on sustained speech, and closes an utterance
 * after about a second of quiet.  push() and flush() return completed PCM chunks.
 */
export class BatchUtteranceDetector {
  constructor(options = {}) {
    this.preRollFrames = options.preRollFrames ?? 18; // 360 ms so the first syllable is not clipped.
    this.triggerFrames = options.triggerFrames ?? 3; // 60 ms above the gate starts speech.
    this.silenceFrames = options.silenceFrames ?? 45; // 900 ms of quiet ends the utterance.
    this.minSpeechFrames = options.minSpeechFrames ?? 8; // Ignore clicks shorter than 160 ms.
    this.maxFrames = options.maxFrames ?? 2800; // 56 s, safely below the 120 s ASR limit.
    this.minThreshold = options.minThreshold ?? 320;
    this.noiseFloor = 55;
    this.capture = null;
    this.ring = [];
    this.carry = Buffer.alloc(0);
  }

  _gate() {
    return Math.max(this.minThreshold, Math.min(1500, this.noiseFloor * 3));
  }

  _rms(frame) {
    let sum = 0;
    for (let offset = 0; offset < frame.length; offset += 2) {
      const sample = frame.readInt16LE(offset);
      sum += sample * sample;
    }
    return Math.sqrt(sum / (frame.length / 2));
  }

  _finish(out) {
    const speech = this.capture;
    this.capture = null;
    if (!speech || speech.speechFrames < this.minSpeechFrames) return;
    out.push(Buffer.concat(speech.frames));
  }

  _process(frame, out) {
    const energy = this._rms(frame);
    if (!this.capture) {
      const gate = this._gate();
      this.ring.push(frame);
      if (this.ring.length > this.preRollFrames) this.ring.shift();
      if (energy >= gate) {
        this.noiseFloor = this.noiseFloor * 0.995 + Math.min(energy, 500) * 0.005;
        this._loud = (this._loud || 0) + 1;
        if (this._loud >= this.triggerFrames) {
          this.capture = { frames: this.ring.slice(), speechFrames: this._loud, silence: 0, gate: gate * 0.65 };
          this.ring = [];
          this._loud = 0;
          if (this.capture.frames.length >= this.maxFrames) this._finish(out);
        }
      } else {
        this.noiseFloor = this.noiseFloor * 0.985 + energy * 0.015;
        this._loud = 0;
      }
      return;
    }
    const speech = this.capture;
    speech.frames.push(frame);
    if (energy >= speech.gate) {
      speech.silence = 0;
      speech.speechFrames += 1;
    } else {
      speech.silence += 1;
    }
    if (speech.frames.length >= this.maxFrames || speech.silence >= this.silenceFrames) this._finish(out);
  }

  /** Feed raw PCM bytes; returns an array with zero or more complete utterances. */
  push(chunk) {
    const out = [];
    if (!chunk || !chunk.length) return out;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const data = this.carry.length ? Buffer.concat([this.carry, bytes]) : bytes;
    let offset = 0;
    while (data.length - offset >= FRAME_BYTES) {
      this._process(Buffer.from(data.subarray(offset, offset + FRAME_BYTES)), out);
      offset += FRAME_BYTES;
    }
    this.carry = offset < data.length ? Buffer.from(data.subarray(offset)) : Buffer.alloc(0);
    return out;
  }

  /** Flush the in-progress utterance (used when the user presses Stop). */
  flush() {
    const out = [];
    if (this.capture) this._finish(out);
    this.ring = [];
    this._loud = 0;
    this.carry = Buffer.alloc(0);
    return out;
  }
}
