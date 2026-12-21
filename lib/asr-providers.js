/**
 * Speech recognition presets. API keys live in DSH credentials under keyRef;
 * settings.json only keeps the selected provider and its editable endpoint/model.
 */
export const ASR_PROVIDERS = Object.freeze([
  {
    id: 'volc-realtime',
    name: '火山引擎 · 豆包实时语音',
    tag: '实时流式 · 原默认',
    mode: 'streaming',
    protocol: 'volc-realtime',
    requiresKey: true,
    recommended: false,
    keyRef: 'VOICE_PILOT_VOLC_API_KEY',
    keyHint: '在火山引擎控制台 → 豆包语音 → API Key 管理获取，并确认已开通实时语音识别（seed-asr-realtime-2.0）。',
    description: '边说边识别，延迟最低。继续使用原来的火山引擎实时语音识别，配置无需改动。',
    defaults: { baseUrl: '', model: '' },
  },
  {
    id: 'deepseek',
    name: 'DeepSeek 语音识别',
    tag: '推荐 · 官方 ASR',
    mode: 'batch',
    protocol: 'deepseek-asr',
    requiresKey: true,
    recommended: true,
    keyRef: 'VOICE_PILOT_DEEPSEEK_API_KEY',
    keyHint: '在 DeepSeek 开放平台 → API keys 创建并复制 API Key。语音识别按音频时长计费。',
    description: 'DeepSeek 官方 /v1/tools/asr。说完一句并停顿约 1 秒后，自动上传整句并发送到当前对话；每段最长约 56 秒。',
    defaults: { baseUrl: 'https://api.deepseek.com/v1/tools/asr', model: '' },
  },
  {
    id: 'groq',
    name: 'Groq · Whisper large-v3-turbo',
    tag: '推荐 · 快、有免费额度',
    mode: 'batch',
    protocol: 'openai',
    requiresKey: true,
    recommended: true,
    keyRef: 'VOICE_PILOT_GROQ_API_KEY',
    keyHint: '在 Groq Console → API Keys 创建 API Key。',
    description: 'Groq 托管的 Whisper large-v3-turbo，速度快，适合英文和多语种短句；有免费额度。',
    defaults: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
  },
  {
    id: 'siliconflow',
    name: '硅基流动 · SenseVoice',
    tag: '推荐 · 中文友好',
    mode: 'batch',
    protocol: 'openai',
    requiresKey: true,
    recommended: true,
    keyRef: 'VOICE_PILOT_SILICONFLOW_API_KEY',
    keyHint: '在硅基流动控制台 → API 密钥创建 Key。',
    description: '硅基流动托管的 FunAudioLLM/SenseVoiceSmall，中文、粤语等识别友好，价格低。',
    defaults: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/SenseVoiceSmall' },
  },
  {
    id: 'openai',
    name: 'OpenAI 语音识别',
    tag: '官方 · 多语种',
    mode: 'batch',
    protocol: 'openai',
    requiresKey: true,
    recommended: false,
    keyRef: 'VOICE_PILOT_OPENAI_API_KEY',
    keyHint: '在 OpenAI Platform → API keys 创建项目 API Key。',
    description: 'OpenAI 官方 audio/transcriptions 接口，默认使用 gpt-4o-mini-transcribe，可按账号可用模型修改。',
    defaults: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-transcribe' },
  },
  {
    id: 'custom-openai',
    name: '自定义 OpenAI 兼容服务',
    tag: '自托管 / 其他兼容服务',
    mode: 'batch',
    protocol: 'openai',
    requiresKey: false,
    recommended: false,
    keyRef: 'VOICE_PILOT_CUSTOM_ASR_API_KEY',
    keyHint: '本地或自托管服务通常可以留空；若服务要求鉴权，填写它自己的 API Key。',
    description: '适用于 whisper.cpp server、Speaches、faster-whisper-server 等 OpenAI 兼容 /audio/transcriptions 接口。',
    defaults: { baseUrl: 'http://127.0.0.1:8000/v1', model: 'whisper-1' },
  },
]);

export function findAsrProvider(id) {
  return ASR_PROVIDERS.find(provider => provider.id === id);
}

export function defaultAsrSettings(id) {
  const provider = findAsrProvider(id) || ASR_PROVIDERS[0];
  return { provider: provider.id, baseUrl: provider.defaults.baseUrl, model: provider.defaults.model };
}

export function normalizeAsrSettings(value) {
  const provider = findAsrProvider(value?.provider) || ASR_PROVIDERS[0];
  const baseUrl = typeof value?.baseUrl === 'string' ? value.baseUrl.trim().slice(0, 2048) : '';
  const model = typeof value?.model === 'string' ? value.model.trim().slice(0, 256) : '';
  return {
    provider: provider.id,
    baseUrl: baseUrl || provider.defaults.baseUrl,
    model: model || provider.defaults.model,
  };
}

export function publicAsrProvider(provider) {
  return {
    id: provider.id,
    name: provider.name,
    tag: provider.tag,
    mode: provider.mode,
    protocol: provider.protocol,
    requiresKey: provider.requiresKey,
    recommended: provider.recommended,
    keyHint: provider.keyHint,
    description: provider.description,
    defaults: provider.defaults,
  };
}
