/**
 * Whaley Host runtime (simplified architecture).
 *
 * The plugin is now only a voice input bridge:
 *   microphone -> selected ASR (Volcengine streaming or a one-shot provider) -> final text -> DSH conversation
 *
 * All planning, screen reading, clicking, typing, approvals and follow-ups belong
 * to the real DSH conversation and its existing Computer Use agent. There is no
 * second "fast brain", no screenshot upload and no custom input executor here.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { VolcWebSocket } from './volc-ws.js';
import { ASR_PROVIDERS, findAsrProvider, defaultAsrSettings, normalizeAsrSettings, publicAsrProvider } from './asr-providers.js';
import { BatchUtteranceDetector, recognizeBatch, resolveAsrEndpoint } from './batch-asr.js';

const ASR_URL = 'wss://openspeech.bytedance.com/api/v3/speech-to-text/realtime';
const AUDIO_FRAME_BYTES = 640; // 20 ms of 16 kHz signed 16-bit mono PCM.
const DEFAULT_PROMPT = [
  '不要使用Application Cast 预览。',
  '直接操作可见界面，少想多做：能用点击、键盘完成的任务，不写脚本、不读源码、不造求解器；每步用一句必要判断就行动，做完即停。按普通用户的操作节奏即可，不追求最优或额外工程化。界面方法连续失败两次后再换方法，除非我明确要求写代码。',
].join('\n');
const MAX_PROMPT_CHARS = 6000;
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OVERLAY_EXE = path.join(PLUGIN_ROOT, 'companion', 'VoicePilotOverlay.exe');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms).unref?.());
}

function friendlyConnectError(error) {
  const message = String(error?.message || error);
  if (/401|403|unauthorized|forbidden/i.test(message)) {
    return '火山引擎拒绝了连接。请检查 API Key 是否有效，并确认已开通实时语音识别（seed-asr-realtime-2.0）。';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up/i.test(message)) {
    return '无法连接火山引擎实时语音识别服务，请检查网络。';
  }
  return `实时语音识别连接失败：${message.slice(0, 280)}`;
}

function errorMessage(value, fallback = '未知错误') {
  if (!value) return fallback;
  if (typeof value === 'string') return value;
  return String(value.message || value.error?.message || fallback);
}

function normalizeModelSelection(value) {
  if (!value || typeof value !== 'object') return null;
  const provider = String(value.provider || '').trim();
  const model = String(value.model || '').trim();
  if (!provider || !model) return null;
  const effort = value.reasoningEffort;
  if (effort === undefined || effort === null || effort === '') return { provider, model };
  return { provider, model, reasoningEffort: String(effort) };
}

function localizedApprovalText(value) {
  if (typeof value === 'string') return value;
  return value?.zh || value?.['zh-CN'] || value?.en || '';
}

function readQuestionApproval(question) {
  const intent = question.intent;
  if (intent?.kind !== 'approval') return null;
  const { approve, reject, remember } = intent;
  if (typeof approve !== 'string' || !approve || typeof reject !== 'string' || !reject || approve === reject) return null;
  const canRemember = typeof remember?.approve === 'string' && Boolean(remember.approve)
    && typeof remember?.reject === 'string' && Boolean(remember.reject)
    && new Set([approve, reject, remember.approve, remember.reject]).size === 4;
  const appAccess = question.id === 'cua-app-access';
  const icon = intent.subject?.icon;
  return {
    approve,
    reject,
    remember: canRemember ? { approve: remember.approve, reject: remember.reject } : null,
    title: String(intent.subject?.name || question.header || '授权确认'),
    icon: typeof icon === 'string' && icon.length <= 300_000 && /^data:image\/(?:png|jpe?g|bmp|gif);base64,/i.test(icon) ? icon : '',
    prompt: appAccess ? '允许智能体查看并操作此应用吗？'
      : String(localizedApprovalText(intent.display?.question) || question.question || ''),
    detail: appAccess ? '' : String(localizedApprovalText(intent.display?.detail) || question.detail || ''),
    allowLabel: appAccess && !canRemember ? '仅本次会话允许' : '允许',
  };
}

export class VoicePilotRuntime {
  constructor(ctx) {
    this.ctx = ctx;
    this.sseClients = new Set();
    this.routeDisposers = [];
    this.eventDisposers = [];
    this.heartbeat = null;
    this.clientDropTimer = null;
    this.connectTimer = null;
    this.closeTimer = null;
    this.audioPump = null;
    this.audioDeadline = 0;
    this.audioQueue = Buffer.alloc(0);
    this.connection = null;
    this.upstreamReady = false;
    this.stopping = false;
    this.connecting = false;
    this.active = false;
    this.keyConfigured = false;
    this.keyPresent = false;
    this.status = 'idle';
    this.statusLabel = '待机';
    this.lastError = '';
    this.partialText = '';
    this.lastUserText = '';
    this.aiText = '';
    this.voiceDeliveries = new Map();
    this.latestVoiceId = null;
    this._openTurn = null;
    this.feed = [];
    this.feedSeq = 0;
    this.dshSessionId = null;
    this.startedAt = 0;
    this.disposed = false;
    this.dataDir = path.join(process.env.DSH_PROFILE_DIR || path.join(os.homedir(), '.dsh', 'profiles', 'desktop'), 'voice-pilot');
    this.overlayConfigPath = path.join(this.dataDir, 'overlay.json');
    this.settingsPath = path.join(this.dataDir, 'settings.json');
    const settings = this._loadSettings();
    this.promptText = typeof settings.prompt === 'string' ? settings.prompt : DEFAULT_PROMPT;
    this.modelSelection = normalizeModelSelection(settings.modelSelection);
    this.asrSettings = normalizeAsrSettings(settings.asr);
    this.batchDetector = null;
    this.batchChain = Promise.resolve();
    this.batchEpoch = 0;
    this.batchPending = 0;
    this.modelAppliedSessions = new Set();
    this.modelCatalog = [];
    this.modelCatalogLoading = false;
    this.modelCatalogError = '';
    this.questionInteraction = null;
    this.instructionDisposers = new Map();
    this.overlayToken = this._loadOrCreateOverlayToken();
    this.overlayHandle = null;
    this.overlayRetry = null;
    this.overlayError = '';
  }

  start() {
    this._registerRoutes();
    this._registerListeners();
    this.heartbeat = setInterval(() => {
      for (const client of this.sseClients) {
        try { client.res.write(': ping\n\n'); } catch {}
      }
    }, 15000);
    this.heartbeat.unref?.();
    this.refreshKeyState().then(() => this._broadcastState()).catch(error => this._debug(`refreshKeyState failed: ${errorMessage(error)}`));
    this._refreshModelCatalog();
    this._bootOverlay(0);
    try {
      const hooks = this.ctx._hooks?.['user-questions/request'];
      this._debug(`started user-question hooks=${Array.isArray(hooks) ? hooks.length : 'unknown'}`);
    } catch (error) {
      this._debug(`read user-question hooks failed: ${errorMessage(error)}`);
    }
  }

  _debug(message) {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.appendFileSync(path.join(this.dataDir, 'debug.log'), `${new Date().toISOString()} ${message}\n`, 'utf8');
    } catch {}
  }

  dispose() {
    this.disposed = true;
    this.batchEpoch += 1;
    this.batchDetector = null;
    clearInterval(this.heartbeat);
    clearInterval(this.audioPump);
    clearTimeout(this.connectTimer);
    clearTimeout(this.closeTimer);
    clearTimeout(this.clientDropTimer);
    clearTimeout(this.overlayRetry);
    for (const dispose of this.routeDisposers) { try { dispose(); } catch {} }
    for (const dispose of this.eventDisposers) { try { dispose(); } catch {} }
    for (const client of this.sseClients) { try { client.res.end(); } catch {} }
    this.sseClients.clear();
    const conn = this.connection;
    this.connection = null;
    this.upstreamReady = false;
    if (conn) { try { conn.close(); } catch {} }
    if (this.overlayHandle) { try { this.overlayHandle.terminate(); } catch {} }
    for (const dispose of this.instructionDisposers.values()) { try { dispose(); } catch {} }
    this.instructionDisposers.clear();
  }

  _loadSettings() {
    try {
      const data = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      return data && typeof data === 'object' ? data : {};
    } catch (error) {
      if (error?.code !== 'ENOENT') this._debug(`load settings failed: ${errorMessage(error)}`);
    }
    return {};
  }

  _persistSettings() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify({ prompt: this.promptText, modelSelection: this.modelSelection, asr: this.asrSettings }, null, 2), 'utf8');
  }

  _provider() {
    return findAsrProvider(this.asrSettings.provider) || ASR_PROVIDERS[0];
  }

  _asrSnapshot() {
    const provider = this._provider();
    return { ...publicAsrProvider(provider), baseUrl: this.asrSettings.baseUrl, model: this.asrSettings.model };
  }

  _assertNotListening() {
    if (!this.active && !this.connecting && !this.connection && !this.batchDetector) return;
    const error = new Error('请先停止聆听，再修改语音识别服务。');
    error.status = 409;
    throw error;
  }

  async selectAsrProvider(value) {
    this._assertNotListening();
    const next = findAsrProvider(String(value || ''));
    if (!next) {
      const error = new Error('未知的语音识别服务。');
      error.status = 400;
      throw error;
    }
    const previous = this.asrSettings;
    this.asrSettings = defaultAsrSettings(next.id);
    try { this._persistSettings(); }
    catch (error) {
      this.asrSettings = previous;
      const failure = new Error(`保存语音识别服务失败：${errorMessage(error)}`);
      failure.status = 500;
      throw failure;
    }
    this.lastError = '';
    await this.refreshKeyState();
    this._addFeed('system', `语音识别服务已切换为「${next.name}」。`);
    this._broadcastState();
  }

  async saveAsrConfig(value) {
    this._assertNotListening();
    const provider = this._provider();
    if (provider.mode !== 'batch') return;
    const baseUrl = String(value?.baseUrl ?? '').trim();
    if (!baseUrl || baseUrl.length > 2048) {
      const error = new Error('接口地址不能为空，且长度不能超过 2048 个字符。');
      error.status = 400;
      throw error;
    }
    try { resolveAsrEndpoint(provider.protocol, baseUrl); }
    catch (error) { error.status = 400; throw error; }
    let model = '';
    if (provider.protocol === 'openai') {
      model = String(value?.model ?? '').trim();
      if (!model || model.length > 256) {
        const error = new Error('模型名称不能为空，且长度不能超过 256 个字符。');
        error.status = 400;
        throw error;
      }
    }
    const previous = this.asrSettings;
    this.asrSettings = { provider: provider.id, baseUrl: baseUrl.replace(/\/+$/, ''), model };
    try { this._persistSettings(); }
    catch (error) {
      this.asrSettings = previous;
      const failure = new Error(`保存服务配置失败：${errorMessage(error)}`);
      failure.status = 500;
      throw failure;
    }
    this.lastError = '';
    this._broadcastState();
  }

  savePrompt(value) {
    if (typeof value !== 'string') {
      const error = new Error('提示词格式无效');
      error.status = 400;
      throw error;
    }
    const prompt = value.replace(/\r\n/g, '\n').trim();
    if (prompt.length > MAX_PROMPT_CHARS) {
      const error = new Error(`提示词太长了，最多 ${MAX_PROMPT_CHARS} 个字符`);
      error.status = 400;
      throw error;
    }
    const previous = this.promptText;
    this.promptText = prompt;
    try { this._persistSettings(); }
    catch (error) {
      this.promptText = previous;
      const failure = new Error(`保存提示词失败：${errorMessage(error)}`);
      failure.status = 500;
      throw failure;
    }
    this._broadcastState();
  }

  _currentDefaultModelSelection() {
    try { return normalizeModelSelection(this.ctx.get('agentDefaultModel')?.currentSelection?.()); }
    catch { return null; }
  }

  async _refreshModelCatalog() {
    if (this.modelCatalogLoading || this.disposed) return;
    this.modelCatalogLoading = true;
    this._broadcastState();
    try {
      const llm = this.ctx.get('llm');
      if (!llm) throw new Error('DSH 模型服务不可用');
      const providers = llm.listProviders?.() || [];
      const catalog = [];
      for (const provider of providers) {
        let models = [];
        try { models = await llm.listModels(provider.id); }
        catch (error) { this._debug(`listModels failed provider=${provider.id}: ${errorMessage(error)}`); continue; }
        const entries = [];
        for (const model of models) {
          let efforts = [];
          let defaultEffort = null;
          try {
            const info = await llm.resolveModelInfo(provider.id, model.id);
            if (info?.reasoning) {
              efforts = (info.reasoning.efforts || []).map(item => ({
                id: String(item.id), name: String(item.name || item.id), description: String(item.description || ''),
              }));
              if (info.reasoning.defaultEffort !== undefined) defaultEffort = String(info.reasoning.defaultEffort);
            }
          } catch (error) {
            this._debug(`resolveModelInfo failed provider=${provider.id} model=${model.id}: ${errorMessage(error)}`);
          }
          entries.push({
            id: String(model.id), name: String(model.name || model.id), description: String(model.description || ''),
            efforts, defaultEffort,
          });
        }
        if (entries.length) catalog.push({ provider: String(provider.id), providerName: String(provider.name || provider.id), models: entries });
      }
      if (this.disposed) return;
      this.modelCatalog = catalog;
      this.modelCatalogError = catalog.length ? '' : '没有可用的模型';
    } catch (error) {
      this.modelCatalogError = errorMessage(error);
    } finally {
      this.modelCatalogLoading = false;
      this._broadcastState();
    }
  }

  async saveModelSelection(value) {
    let selection = null;
    if (value !== null && value !== undefined) {
      selection = normalizeModelSelection(value);
      if (!selection) {
        const error = new Error('模型设置格式无效');
        error.status = 400;
        throw error;
      }
      const llm = this.ctx.get('llm');
      if (!llm) {
        const error = new Error('DSH 模型服务不可用');
        error.status = 500;
        throw error;
      }
      let info;
      try { info = await llm.resolveModelInfo(selection.provider, selection.model); }
      catch (error) {
        const failure = new Error(`模型不可用：${errorMessage(error)}`);
        failure.status = 400;
        throw failure;
      }
      if (selection.reasoningEffort !== undefined) {
        const allowed = (info?.reasoning?.efforts || []).some(item => String(item.id) === selection.reasoningEffort);
        if (!allowed) {
          const error = new Error('这个模型不支持所选的思考模式');
          error.status = 400;
          throw error;
        }
      }
    }
    const previous = this.modelSelection;
    this.modelSelection = selection;
    try { this._persistSettings(); }
    catch (error) {
      this.modelSelection = previous;
      const failure = new Error(`保存模型设置失败：${errorMessage(error)}`);
      failure.status = 500;
      throw failure;
    }
    const agent = this.dshSessionId ? this.ctx.get('agents')?.get(this.dshSessionId) : undefined;
    if (agent?.model?.select) {
      const applied = selection || this._currentDefaultModelSelection();
      if (applied) {
        try {
          agent.model.select(applied);
          this.modelAppliedSessions.add(this.dshSessionId);
        } catch (error) {
          this.lastError = `无法把模型设置应用到当前对话：${errorMessage(error)}`;
          this._addFeed('system', this.lastError);
        }
      }
    }
    this._broadcastState();
  }

  _loadOrCreateOverlayToken() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const file = path.join(this.dataDir, 'overlay-token.txt');
      try {
        const existing = fs.readFileSync(file, 'utf8').trim();
        if (existing.length >= 24) return existing;
      } catch {}
      const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
      fs.writeFileSync(file, token, 'utf8');
      return token;
    } catch (error) {
      this._debug(`overlay token file unavailable: ${errorMessage(error)}`);
      return randomUUID().replace(/-/g, '');
    }
  }

  _bootOverlay(attempt) {
    if (this.disposed || this.overlayHandle) return;
    let origin;
    try { origin = this.ctx.get('webServer')?.getOrigin(); }
    catch (error) { this._debug(`webServer.getOrigin failed: ${errorMessage(error)}`); }
    if (!origin) {
      if (attempt < 20) {
        this.overlayRetry = setTimeout(() => this._bootOverlay(attempt + 1), 500);
        this.overlayRetry.unref?.();
      } else {
        this._reportOverlayError('无法连接 DSH 服务');
      }
      return;
    }
    try {
      const subprocess = this.ctx.get('subprocess');
      if (!subprocess) {
        this._reportOverlayError('DSH 进程服务不可用');
        return;
      }
      if (!fs.existsSync(OVERLAY_EXE)) {
        this._reportOverlayError('找不到 VoicePilotOverlay.exe，请检查安装目录或 Windows 安全中心的保护历史记录');
        return;
      }
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.overlayConfigPath, JSON.stringify({ baseUrl: origin, token: this.overlayToken, version: 2 }), 'utf8');
      const handle = subprocess.spawn({
        argv: [OVERLAY_EXE, this.overlayConfigPath],
        cwd: path.dirname(OVERLAY_EXE),
        stdio: { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' },
        graceMs: 1500,
      });
      this.overlayHandle = handle;
      const stopped = (reason, detail) => {
        if (this.disposed || this.overlayHandle !== handle) return;
        this.overlayHandle = null;
        this._reportOverlayError(reason, detail);
      };
      handle.done.then(
        outcome => stopped('浮窗进程已退出', outcome?.signal || String(outcome?.exitCode ?? '未知退出状态')),
        error => stopped('无法启动 VoicePilotOverlay.exe，请检查 Windows 安全中心的保护历史记录', errorMessage(error)),
      );
    } catch (error) {
      this.overlayHandle = null;
      this._reportOverlayError('无法启动 VoicePilotOverlay.exe，请检查安装目录或 Windows 安全中心的保护历史记录', errorMessage(error));
    }
  }

  _reportOverlayError(reason, detail) {
    const message = `顶部浮窗不可用：${reason}。仍可在 DSH 对话中操作卡片。`;
    this.overlayError = message;
    this._debug(detail ? `${message} (${detail})` : message);
    this._broadcastState();
  }

  // ------------------------------------------------------------------ transport

  _route(pathname, auth, handler) {
    const webServer = this.ctx.get('webServer');
    if (!webServer) throw new Error('Whaley requires the DSH web server');
    const dispose = webServer.register({
      kind: 'exact',
      path: pathname,
      auth,
      handler: (req, res, peer) => {
        Promise.resolve(handler(req, res, peer)).catch(error => this._httpError(res, error));
      },
    });
    this.routeDisposers.push(dispose);
  }

  _registerRoutes() {
    this._route('/api/voice-pilot/ping', 'anonymous', (req, res) => this._sendJson(res, 200, { ok: true, version: 2 }));
    this._route('/api/voice-pilot/events', 'required', (req, res) => this._handleSse(req, res));
    this._route('/api/voice-pilot/state', 'required', (req, res) => this._handleState(res));
    this._route('/api/voice-pilot/command', 'required', (req, res) => this._handleCommandHttp(req, res));
    this._route('/api/voice-pilot/audio', 'required', (req, res) => this._handleAudioHttp(req, res));
    this._route('/api/voice-pilot/overlay/state', 'anonymous', (req, res) => this._handleOverlayState(req, res));
    this._route('/api/voice-pilot/overlay/action', 'anonymous', (req, res) => this._handleOverlayActionHttp(req, res));
  }

  _registerListeners() {
    this._listen('session/event', (session, event) => this._onDshSessionEvent(session, event));
    // DSH's browser answerers and this overlay both listen to these waterfalls.
    // Prepend so this bridge sees the request first, then immediately calls next()
    // so the original DSH popup still appears and can still answer independently.
    this._listen('user-questions/request', (request, next) => this._handleUserQuestion(request, next), { prepend: true });
    this._listen('approval/request', (request, next) => this._handleApprovalRequest(request, next), { prepend: true });
  }

  _listen(event, listener, options) {
    const dispose = options ? this.ctx.on(event, listener, options) : this.ctx.on(event, listener);
    if (typeof dispose === 'function') this.eventDisposers.push(dispose);
  }

  _httpError(res, error) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    this._sendJson(res, Number.isInteger(error?.status) ? error.status : 500, { ok: false, error: errorMessage(error) });
  }

  _sendJson(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  async _readJson(req, limit = 200_000) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        const error = new Error('请求内容过大');
        error.status = 413;
        throw error;
      }
      chunks.push(chunk);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch {
      const error = new Error('请求不是有效 JSON');
      error.status = 400;
      throw error;
    }
  }

  _broadcast(message) {
    if (!this.sseClients.size) return;
    const payload = `data: ${JSON.stringify(message)}\n\n`;
    for (const client of this.sseClients) {
      try { client.res.write(payload); } catch {}
    }
  }

  _broadcastState() {
    this._broadcast({ type: 'snapshot', state: this._snapshot() });
  }

  _handleSse(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': voice-pilot connected\n\n');
    const client = { res, id: randomUUID() };
    this.sseClients.add(client);
    if (this.clientDropTimer) { clearTimeout(this.clientDropTimer); this.clientDropTimer = null; }
    res.write(`data: ${JSON.stringify({ type: 'snapshot', state: this._snapshot() })}\n\n`);
    req.on('close', () => {
      this.sseClients.delete(client);
      if (!this.sseClients.size && (this.active || this.connecting)) {
        clearTimeout(this.clientDropTimer);
        this.clientDropTimer = setTimeout(() => {
          this.clientDropTimer = null;
          if (!this.sseClients.size) this.endSession('页面已关闭，已停止聆听。').catch(error => this._debug(`endSession on page close failed: ${errorMessage(error)}`));
        }, 2500);
      }
    });
  }

  _handleState(res) {
    this._sendJson(res, 200, { ok: true, state: this._snapshot() });
  }

  _handleOverlayState(req, res) {
    const supplied = String(req.headers['x-voice-pilot-token'] || '');
    if (supplied.length !== this.overlayToken.length || supplied !== this.overlayToken) {
      this._sendJson(res, 403, { ok: false });
      return;
    }
    this._sendJson(res, 200, {
      ok: true,
      active: this.active,
      connecting: this.connecting,
      statusLabel: this.statusLabel,
      text: this.lastUserText,
      partialText: this.partialText,
      turnStatus: this._latestVoice()?.status || '',
      aiText: this.aiText,
      canInterrupt: this._isAgentRunning(),
      lastError: this.lastError || '',
      question: this._currentQuestionPayload(),
    });
  }

  async _handleOverlayActionHttp(req, res) {
    let body = null;
    try {
      if (String(req.headers['x-voice-pilot-token'] || '') !== this.overlayToken) {
        this._sendJson(res, 403, { ok: false, error: 'forbidden' });
        return;
      }
      if (String(req.method).toUpperCase() !== 'POST') {
        this._sendJson(res, 405, { ok: false, error: 'method not allowed' });
        return;
      }
      body = await this._readJson(req, 100_000);
      if (body.action === 'answer') {
        this._answerOverlayQuestion(body);
        this._sendJson(res, 200, { ok: true });
        return;
      }
      if (body.action === 'interrupt') {
        this._interruptCurrentTask();
        this._sendJson(res, 200, { ok: true });
        return;
      }
      if (body.action === 'start') {
        await this.startSession();
        this._sendJson(res, 200, { ok: true });
        return;
      }
      if (body.action === 'stop') {
        await this.endSession('已停止聆听。DSH 对话和其中的任务会继续保留。');
        this._sendJson(res, 200, { ok: true });
        return;
      }
      const error = new Error('未知的悬浮条操作');
      error.status = 400;
      throw error;
    } catch (error) {
      const message = errorMessage(error);
      if (body && (body.action === 'start' || body.action === 'stop')) {
        this.lastError = message;
        this._broadcastState();
      }
      this._sendJson(res, Number.isInteger(error?.status) ? error.status : 400, { ok: false, error: message });
    }
  }

  _isAgentRunning() {
    if (!this.dshSessionId) return false;
    try { return this.ctx.get('agents')?.get(this.dshSessionId)?.status === 'running'; }
    catch { return false; }
  }

  _handleUserQuestion(request, next) {
    try {
      this._debug(`user-questions/request received agent=${request?.agent?.id || ''} session=${this.dshSessionId || ''} questions=${request?.questions?.length || 0} busy=${Boolean(this.questionInteraction)}`);
      if (this.questionInteraction || !request?.agent || String(request.agent.id) !== String(this.dshSessionId)
        || !Array.isArray(request.questions) || request.questions.length === 0 || request.signal?.aborted) {
        return next();
      }
      const questions = request.questions.filter(question => question && typeof question === 'object').map(question => ({
        id: String(question.id),
        header: String(question.header || ''),
        question: String(question.question || ''),
        detail: String(question.detail || ''),
        approval: readQuestionApproval(question),
        isApproval: question.intent?.kind === 'approval',
        options: Array.isArray(question.options)
          ? question.options.filter(option => option && typeof option === 'object').map(option => ({
            label: String(option.label || ''), description: String(option.description || ''),
          })).filter(option => option.label)
          : [],
        multiSelect: question.multiSelect === true,
      })).filter(question => question.isApproval || question.question || question.options.length);
      // An approval that cannot be mapped stays with DSH's original answerer.
      if (!questions.length || questions.some(question => question.isApproval && !question.approval)) return next();
      return this._raceOverlayInteraction(request, next, 'question', questions);
    } catch (error) {
      this._debug(`user-questions/request handling failed: ${errorMessage(error)}`);
      return next();
    }
  }

  _raceOverlayInteraction(request, next, mode, questions) {
    let resolveOverlay;
    const viaOverlay = new Promise(resolve => { resolveOverlay = resolve; });
    const interaction = { id: randomUUID(), mode, questions, index: 0, answers: [], resolve: resolveOverlay };
    const originalSignal = request.signal;
    const nativeLifetime = questions.some(question => question.approval) ? new AbortController() : null;
    const nativeSignal = nativeLifetime && (originalSignal
      ? AbortSignal.any([originalSignal, nativeLifetime.signal]) : nativeLifetime.signal);
    // The waterfall forwards this same event object. Give the native card its
    // own lifetime so an overlay answer dismisses it without aborting the tool.
    if (nativeSignal) request.signal = nativeSignal;

    const clearInteraction = () => {
      if (this.questionInteraction === interaction) {
        this.questionInteraction = null;
        this._broadcastState();
      }
    };
    originalSignal?.addEventListener('abort', clearInteraction, { once: true });
    this.questionInteraction = interaction;
    this._broadcastState();
    const downstream = Promise.resolve().then(() => next());
    return Promise.race([downstream, viaOverlay]).finally(() => {
      nativeLifetime?.abort();
      if (nativeSignal && request.signal === nativeSignal) request.signal = originalSignal;
      originalSignal?.removeEventListener('abort', clearInteraction);
      clearInteraction();
    });
  }

  _currentQuestionPayload() {
    const interaction = this.questionInteraction;
    if (!interaction) return null;
    const question = interaction.questions[interaction.index];
    if (!question) return null;
    const identity = {
      interactionId: interaction.id,
      questionId: question.id,
      index: interaction.index + 1,
      total: interaction.questions.length,
    };
    if (question.approval) {
      const { title, icon, prompt, detail, allowLabel, remember } = question.approval;
      return {
        ...identity, question: prompt, detail, allowCustom: false, allowSkip: false,
        approval: { title, icon, allowLabel, canRemember: Boolean(remember) },
      };
    }
    return {
      ...identity,
      header: question.header,
      question: question.question,
      detail: question.detail,
      multiSelect: question.multiSelect,
      options: question.options,
      allowCustom: true,
      allowSkip: true,
    };
  }

  _handleApprovalRequest(request, next) {
    try {
      this._debug(`approval/request received agent=${request?.agent?.id || ''} session=${this.dshSessionId || ''} tool=${request?.toolName || ''} busy=${Boolean(this.questionInteraction)}`);
      if (this.questionInteraction || !request?.agent || String(request.agent.id) !== String(this.dshSessionId)
        || request.signal?.aborted) {
        return next();
      }
      let reason = request.reason || '';
      if (request.displayReason && typeof request.displayReason === 'object') {
        reason = request.displayReason.zh || request.displayReason.en || Object.values(request.displayReason).find(value => typeof value === 'string') || reason;
      }
      const toolName = String(request.toolName || '工具');
      const question = {
        id: 'approval',
        approval: {
          title: toolName,
          prompt: String(reason || `工具 ${toolName} 请求执行权限`),
          detail: '',
          allowLabel: '允许一次',
          approve: 'allowed-once',
          reject: 'rejected',
        },
      };
      return this._raceOverlayInteraction(request, next, 'tool-approval', [question]);
    } catch (error) {
      this._debug(`approval/request handling failed: ${errorMessage(error)}`);
      return next();
    }
  }

  _answerOverlayQuestion(body) {
    const interaction = this.questionInteraction;
    if (!interaction) throw new Error('当前没有等待确认的问题');
    if (body.interactionId && body.interactionId !== interaction.id) throw new Error('问题已经更新，请重新选择');
    const question = interaction.questions[interaction.index];
    if (!question || (body.questionId && body.questionId !== question.id)) throw new Error('问题已经更新，请重新选择');
    if (question.approval) {
      if (body.interactionId !== interaction.id || body.questionId !== question.id) throw new Error('授权请求已经更新');
      if (body.decision !== 'approve' && body.decision !== 'reject') throw new Error('请选择允许或拒绝');
      const approval = question.approval;
      if (body.remember === true && !approval.remember) throw new Error('此授权请求不支持记住选择');
      const choices = body.remember === true ? approval.remember : approval;
      const outcome = choices[body.decision];
      if (interaction.mode === 'tool-approval') {
        this.questionInteraction = null;
        interaction.resolve(outcome);
        this._broadcastState();
      } else {
        this._recordOverlayAnswer(interaction, { id: question.id, selected: [outcome] });
      }
      return;
    }
    let selected = Array.isArray(body.selected) ? [...new Set(body.selected.map(String).filter(Boolean))] : [];
    const allowed = new Set(question.options.map(option => option.label));
    if (selected.some(label => !allowed.has(label))) throw new Error('所选答案无效');
    if (!question.multiSelect && selected.length > 1) selected = selected.slice(0, 1);
    let custom = typeof body.custom === 'string' ? body.custom.trim().slice(0, 4000) : '';
    if (body.skip === true) { selected = []; custom = ''; }
    else if (selected.length === 0 && !custom) throw new Error('请选择一个答案或输入内容');
    this._recordOverlayAnswer(interaction, { id: question.id, selected, ...(custom ? { custom } : {}) });
  }

  _recordOverlayAnswer(interaction, answer) {
    interaction.answers.push(answer);
    interaction.index += 1;
    if (interaction.index >= interaction.questions.length) {
      this.questionInteraction = null;
      interaction.resolve({ answers: interaction.answers });
    }
    this._broadcastState();
  }

  _interruptCurrentTask() {
    if (!this.dshSessionId) throw new Error('当前没有可打断的语音对话');
    const agent = this.ctx.get('agents')?.get(this.dshSessionId);
    if (!agent) throw new Error('当前语音对话尚未就绪');
    if (agent.status === 'running') {
      agent.cancel({ kind: 'user' });
      this.lastError = '';
      this._addFeed('system', '已打断当前任务，继续聆听。');
    }
    if (this.questionInteraction) {
      this.questionInteraction = null;
      this._broadcastState();
    }
  }

  async _handleAudioHttp(req, res) {
    const body = await this._readJson(req, 20_000);
    if (this.active) {
      const bytes = Buffer.from(String(body.audio || ''), 'base64');
      if (bytes.length) {
        if (this.batchDetector) this._pushBatchAudio(bytes);
        else if (this.upstreamReady) this._pushAudio(bytes);
      }
    }
    this._sendJson(res, 200, { ok: true });
  }

  async _handleCommandHttp(req, res) {
    const body = await this._readJson(req);
    try {
      const result = await this.handleUiCommand(body);
      this._sendJson(res, 200, result || { ok: true });
    } catch (error) {
      this._sendJson(res, Number.isInteger(error?.status) ? error.status : 400, { ok: false, error: errorMessage(error) });
    }
  }

  // -------------------------------------------------------------------- commands

  async handleUiCommand(body = {}) {
    switch (String(body.action || '')) {
      case 'start': await this.startSession(); return { ok: true };
      case 'stop': await this.endSession('已停止聆听。DSH 对话和其中的任务会继续保留。'); return { ok: true };
      case 'clear': this.feed = []; this._broadcastState(); return { ok: true };
      case 'saveKey': await this.setApiKey(body.value); return { ok: true };
      case 'clearKey': await this.clearApiKey(); return { ok: true };
      case 'selectAsrProvider': await this.selectAsrProvider(body.value); return { ok: true };
      case 'saveAsrConfig': await this.saveAsrConfig(body.value); return { ok: true };
      case 'savePrompt': this.savePrompt(body.value); return { ok: true };
      case 'saveModelSelection': await this.saveModelSelection(body.value); return { ok: true };
      case 'refreshModels': this._refreshModelCatalog(); return { ok: true };
      default: {
        const error = new Error(`未知操作：${String(body.action || '')}`);
        error.status = 400;
        throw error;
      }
    }
  }

  async refreshKeyState() {
    const provider = this._provider();
    try {
      const credentials = this.ctx.get('credentials');
      const info = credentials ? await credentials.describe(provider.keyRef) : undefined;
      this.keyPresent = info?.configured === true;
    } catch (error) {
      this._debug(`credentials.describe failed: ${errorMessage(error)}`);
      this.keyPresent = false;
    }
    this.keyConfigured = this.keyPresent || !provider.requiresKey;
    return this.keyConfigured;
  }

  async setApiKey(value) {
    const provider = this._provider();
    const clean = String(value || '').trim();
    if (!clean || clean.length > 4096 || /[\r\n]/.test(clean)) {
      const error = new Error('API Key 格式无效，请粘贴完整的 Key。');
      error.status = 400;
      throw error;
    }
    const credentials = this.ctx.get('credentials');
    if (!credentials) throw new Error('当前配置没有凭据服务，无法保存 API Key。');
    await credentials.set(provider.keyRef, clean);
    await this.refreshKeyState();
    this.lastError = '';
    this._addFeed('system', `已为「${provider.name}」安全保存 API Key。`);
    this._broadcastState();
  }

  async clearApiKey() {
    const provider = this._provider();
    const credentials = this.ctx.get('credentials');
    if (credentials) await credentials.unset(provider.keyRef);
    await this.refreshKeyState();
    this._addFeed('system', `已移除「${provider.name}」保存的 API Key。`);
    this._broadcastState();
  }

  // ----------------------------------------------------------------- voice session

  async startSession() {
    if (this.active || this.connecting) return;
    if (this.connection) this._finishConnection(this.connection);
    const provider = this._provider();
    await this.refreshKeyState();
    if (!this.keyConfigured) throw new Error(`请先保存 ${provider.name} 的 API Key，再开始聆听。`);
    if (!this.sseClients.size) throw new Error('请先打开 DSH 里的鲸灵页面。');
    const credentials = this.ctx.get('credentials');
    let keyValue = '';
    if (provider.requiresKey || this.keyPresent) {
      const key = await credentials?.resolve(provider.keyRef);
      if (!key?.value) throw new Error(`${provider.name} 的 API Key 尚未配置或不可用。`);
      keyValue = key.value;
    }

    this.lastError = '';
    this.partialText = '';
    this.lastUserText = '';
    this.aiText = '';
    this.questionInteraction = null;
    this.voiceDeliveries.clear();
    this.latestVoiceId = null;
    this._openTurn = null;
    this.sessionId = null;
    this.dshSessionId = null;
    this.feed = [];
    this.connecting = true;
    this.active = false;
    this.upstreamReady = false;
    this.stopping = false;
    this.status = 'connecting';
    this.statusLabel = '正在连接语音识别';
    this.startedAt = 0;
    this.audioQueue = Buffer.alloc(0);
    this.batchEpoch += 1;
    this.batchPending = 0;
    this.batchDetector = null;
    this.batchChain = Promise.resolve();
    this._broadcastState();

    if (provider.mode === 'batch') {
      await this._startBatchSession(provider, keyValue, this.batchEpoch);
      return;
    }

    const conn = new VolcWebSocket(ASR_URL, { 'X-Api-Key': keyValue, 'X-Api-Connect-Id': randomUUID() });
    this.connection = conn;
    this._attachConnection(conn);
    clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      if (this.connection === conn && !this.upstreamReady) {
        this._abortConnection(conn, '连接实时语音识别超时，请检查网络后重试。');
      }
    }, 15000);
    this.connectTimer.unref?.();

    try {
      await conn.connect();
      if (this.connection !== conn) return;
      this._sendUpstream({
        type: 'session.create',
        event_id: this._nextEventId(),
        session: {
          id: randomUUID(),
          type: 'transcription',
          audio: {
            input: {
              format: { type: 'pcm', rate: 16000 },
              transcription: { model: 'seed-asr-realtime-2.0', delay: 'medium' },
              turn_detection: { type: 'server_vad', silence_duration_ms: 800 },
            },
          },
        },
        extension: {
          request: { enable_itn: true, enable_punc: true, show_words_timestamps: false },
        },
      });
    } catch (error) {
      const message = this.connection === conn ? friendlyConnectError(error) : (this.lastError || friendlyConnectError(error));
      if (this.connection === conn) this._abortConnection(conn, message);
      throw new Error(message);
    }
  }

  async _startBatchSession(provider, apiKey, epoch) {
    this.batchProvider = provider;
    this.batchApiKey = apiKey;
    try {
      this.statusLabel = '正在创建新对话';
      this._broadcastState();
      if (!this.dshSessionId) this.dshSessionId = await this._createConversation();
      if (epoch !== this.batchEpoch || !this.connecting || this.disposed) return;
      this.batchDetector = new BatchUtteranceDetector();
      this.connecting = false;
      this.active = true;
      this.status = 'listening';
      this.statusLabel = '正在聆听';
      this.startedAt = Date.now();
      this._addFeed('system', `正在使用「${provider.name}」。说完一句并停顿约 1 秒，会自动识别并发送。`);
      this._broadcastState();
    } catch (error) {
      if (epoch !== this.batchEpoch) return;
      const message = `创建 DSH 对话失败：${errorMessage(error)}`;
      this.lastError = message;
      this._resetVoiceState('error', message);
      throw new Error(message);
    }
  }

  _pushBatchAudio(bytes) {
    if (!this.batchDetector || !this.batchProvider) return;
    const epoch = this.batchEpoch;
    const provider = this.batchProvider;
    const apiKey = this.batchApiKey;
    const settings = { ...this.asrSettings };
    for (const pcm of this.batchDetector.push(bytes)) {
      this._queueBatchRecognition(pcm, epoch, provider, apiKey, settings);
    }
  }

  _queueBatchRecognition(pcm, epoch, provider, apiKey, settings) {
    this.batchPending += 1;
    if (epoch === this.batchEpoch && !this.disposed) {
      this.statusLabel = '正在识别…';
      this._broadcastState();
    }
    const run = async () => {
      try {
        if (epoch !== this.batchEpoch || this.disposed) return;
        const text = await recognizeBatch({ provider, settings, apiKey, pcm });
        if (epoch !== this.batchEpoch || this.disposed) return;
        if (text) this._deliverTranscript(text);
        else this._addFeed('system', '没有识别到文字，请再说一次。');
      } catch (error) {
        if (epoch !== this.batchEpoch || this.disposed) return;
        this.lastError = `语音识别失败：${errorMessage(error)}`;
        this._addFeed('system', this.lastError);
      } finally {
        if (epoch === this.batchEpoch && !this.disposed) {
          this.batchPending = Math.max(0, this.batchPending - 1);
          if (this.batchPending === 0) this.statusLabel = this.active ? '正在聆听' : '待机';
          this._broadcastState();
        }
      }
    };
    this.batchChain = this.batchChain.then(run, run);
  }

  _nextEventId() {
    this._eventSeq = (this._eventSeq || 0) + 1;
    return `vp_${this._eventSeq}`;
  }

  _sendUpstream(payload) {
    if (!this.connection || !this.connection.connected) throw new Error('实时语音识别连接尚未就绪');
    this.connection.sendJson(payload);
  }

  _attachConnection(conn) {
    conn.on('message', raw => {
      if (this.connection !== conn) return;
      let event;
      try { event = JSON.parse(String(raw)); }
      catch (error) { this._debug(`drop malformed ASR message: ${errorMessage(error)}`); return; }
      this._onAsrEvent(event, conn);
    });
    conn.on('error', error => {
      if (this.connection !== conn) return;
      this._abortConnection(conn, friendlyConnectError(error));
    });
    conn.on('close', () => {
      if (this.connection !== conn) return;
      this.connection = null;
      this.stopping = false;
      if (this.active || this.connecting) {
        this._resetVoiceState('error', '实时语音识别连接已断开，请重新开始聆听。');
      }
    });
  }

  _onAsrEvent(event, conn) {
    const type = String(event?.type || '');
    switch (type) {
      case 'session.created': {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
        this.upstreamReady = true;
        this.statusLabel = '正在创建新对话';
        this._startAudioPump();
        this._broadcastState();
        this._onAsrReady(conn).catch(error => {
          if (this.connection === conn) this._abortConnection(conn, `创建 DSH 对话失败：${errorMessage(error)}`);
        });
        break;
      }
      case 'input_audio_buffer.speech_started': {
        this.partialText = '';
        this.aiText = '';
        this.statusLabel = '正在听';
        this._broadcastState();
        break;
      }
      case 'input_audio_buffer.speech_stopped': {
        this.statusLabel = '正在识别';
        this._broadcastState();
        break;
      }
      case 'conversation.item.input_audio_transcription.partial': {
        this.partialText = String(event.partial_transcript || '');
        this._broadcastState();
        break;
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const transcript = String(event.transcript || event.text || '').trim();
        this.partialText = '';
        this.statusLabel = '正在聆听';
        if (transcript) this._deliverTranscript(transcript);
        else this._broadcastState();
        break;
      }
      case 'session.closed': {
        if (this.connection === conn) this._finishConnection(conn);
        break;
      }
      case 'session.failed': {
        this._abortConnection(conn, `实时语音识别失败：${errorMessage(event.error)}`);
        break;
      }
      case 'error': {
        this.lastError = `实时语音识别错误：${errorMessage(event.error, JSON.stringify(event).slice(0, 300))}`;
        this._addFeed('system', this.lastError);
        break;
      }
      case 'input_audio_buffer.committed':
      case 'conversation.item.added':
      case 'conversation.item.done':
      default:
        break;
    }
  }

  async _onAsrReady(conn) {
    if (this.connection !== conn) return;
    if (!this.dshSessionId) {
      this.dshSessionId = await this._createConversation();
      if (this.connection !== conn) return;
    }
    const agent = this.ctx.get('agents')?.get(this.dshSessionId);
    if (agent) this._ensureSessionModel(agent);
    this.connecting = false;
    this.active = true;
    this.startedAt = Date.now();
    this.status = 'listening';
    this.statusLabel = '正在聆听';
    this._addFeed('system', '已创建新的 DSH 对话。说完一句后会自动发送过去。');
    this._broadcastState();
  }

  async _createConversation() {
    const controller = this.ctx.get('sessionController');
    if (!controller) throw new Error('DSH 会话服务不可用');
    const registry = this.ctx.get('workspaceRegistry');
    if (!registry) throw new Error('DSH 工作区服务不可用');
    const defaultPath = await this._defaultWorkspacePath();
    const voiceDirectory = path.join(defaultPath, '鲸灵');
    fs.mkdirSync(voiceDirectory, { recursive: true });
    const workspace = await registry.create(voiceDirectory, '鲸灵');
    const created = await controller.create({ workspaceId: workspace.id });
    try {
      const now = new Date();
      const date = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const time = now.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
      await controller.rename({ sessionId: created.sessionId, title: `鲸灵 ${date} ${time}` });
    } catch (error) {
      this._debug(`rename session failed: ${errorMessage(error)}`);
    }
    return created.sessionId;
  }

  async _defaultWorkspacePath() {
    const workspaceController = this.ctx.get('workspaceController');
    if (workspaceController?.initializeDefault) {
      try {
        const result = await workspaceController.initializeDefault(new AbortController().signal);
        const defaultPath = result?.workspace?.path;
        if (defaultPath) return defaultPath;
        this._debug('initializeDefault returned no default workspace; falling back to workspace list');
      } catch (error) {
        this._debug(`initializeDefault failed: ${errorMessage(error)}; falling back to workspace list`);
      }
    }
    const workspaces = this.ctx.get('workspaceRegistry')?.list?.() ?? [];
    const fallback = workspaces.find(item => item.title === 'default-workspace') ?? workspaces[0];
    if (fallback?.path) return fallback.path;
    throw new Error('未找到可用的 DSH 工作区，无法创建“鲸灵”文件夹');
  }

  _deliverTranscript(text) {
    this.lastUserText = text;
    this.aiText = '';
    const messageId = randomUUID();
    const record = { id: messageId, text, status: 'waiting', turn: null, ts: Date.now() };
    this.voiceDeliveries.set(messageId, record);
    this.latestVoiceId = messageId;
    this._addFeed('user', text);
    if (!this.dshSessionId) {
      this.lastError = '新对话尚未创建完成，这条语音没有发送。';
      record.status = 'failed';
      this._addFeed('system', this.lastError);
      return;
    }
    let attempt = 0;
    const send = () => {
      if (this.disposed) return;
      const agent = this.ctx.get('agents')?.get(this.dshSessionId);
      if (!agent) {
        if (attempt < 4) { attempt += 1; setTimeout(send, 200).unref?.(); return; }
        this.lastError = 'DSH 对话代理还没有就绪，这条语音没有发送。';
        record.status = 'failed';
        this._addFeed('system', this.lastError);
        return;
      }
      try {
        this._ensureSessionInstruction(agent);
        this._ensureSessionModel(agent);
        // steer is the DSH-native immediate path: an idle driver starts a turn,
        // while a running driver consumes it at its nearest next step boundary
        // instead of parking it behind the current turn as a queued follow-up.
        const message = {
          id: messageId,
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        };
        if (agent.status === 'running') agent.steer(message);
        else agent.followup(message);
      } catch (error) {
        this.lastError = `无法把语音发给 DSH 对话：${errorMessage(error)}`;
        record.status = 'failed';
        this._broadcastState();
        this._addFeed('system', this.lastError);
      }
    };
    send();
  }

  _onDshSessionEvent(session, event) {
    if (!this.dshSessionId || session?.id !== this.dshSessionId) return;
    if (!event || !event.type) return;
    if (event.type === 'turn/start') {
      this._openTurn = Number.isFinite(event.data?.turn) ? event.data.turn : null;
      return;
    }
    if (event.type === 'user/message') {
      const record = event.data?.id ? this.voiceDeliveries.get(event.data.id) : undefined;
      if (record) {
        record.turn = this._openTurn;
        record.status = 'running';
        this._broadcastState();
      }
      return;
    }
    if (event.type === 'turn/end') {
      const turn = event.data?.turn;
      const kind = event.data?.reason?.kind || 'completed';
      let changed = false;
      for (const record of this.voiceDeliveries.values()) {
        if (record.turn === turn && (record.status === 'running' || record.status === 'waiting')) {
          record.status = kind === 'completed' ? 'done' : 'failed';
          changed = true;
        }
      }
      this._openTurn = null;
      if (changed) this._broadcastState();
      return;
    }
    if (event.type === 'assistant/message') {
      const content = event.data?.message?.content;
      if (!Array.isArray(content)) return;
      const text = content.filter(block => block?.type === 'text').map(block => block.text).join('\n').trim();
      if (text) {
        this.aiText = text.length > 1800 ? `${text.slice(0, 1800)}…` : text;
        this._addFeed('assistant', text.length > 1600 ? `${text.slice(0, 1600)}…` : text);
      }
    }
  }

  _latestVoice() {
    return this.latestVoiceId ? this.voiceDeliveries.get(this.latestVoiceId) : undefined;
  }

  _ensureSessionInstruction(agent) {
    if (!this.dshSessionId || this.instructionDisposers.has(this.dshSessionId)) return;
    try {
      const registry = agent.ctx?.systemPrompt;
      if (!registry || typeof registry.section !== 'function') return;
      const dispose = registry.section({
        name: 'voice-pilot.session-style',
        order: 3050,
        text: () => this.promptText,
      });
      this.instructionDisposers.set(this.dshSessionId, dispose);
    } catch (error) {
      this.lastError = `无法应用会话提示词：${errorMessage(error)}`;
      this._addFeed('system', this.lastError);
    }
  }

  _ensureSessionModel(agent) {
    if (!this.dshSessionId || this.modelAppliedSessions.has(this.dshSessionId)) return;
    if (!this.modelSelection) {
      this.modelAppliedSessions.add(this.dshSessionId);
      return;
    }
    try {
      if (typeof agent.model?.select === 'function') {
        agent.model.select(this.modelSelection);
        this.modelAppliedSessions.add(this.dshSessionId);
      }
    } catch (error) {
      this.lastError = `无法把模型设置应用到本轮对话：${errorMessage(error)}`;
      this._addFeed('system', this.lastError);
    }
  }

  async endSession(message) {
    if (!this.active && !this.connecting && !this.connection) return;
    const text = message || '已停止聆听。';
    if (this.batchDetector) {
      const epoch = this.batchEpoch;
      const provider = this.batchProvider;
      const apiKey = this.batchApiKey;
      const settings = { ...this.asrSettings };
      const completed = this.batchDetector.flush();
      this._resetVoiceState('idle', text);
      for (const pcm of completed) this._queueBatchRecognition(pcm, epoch, provider, apiKey, settings);
      return;
    }
    const conn = this.connection;
    const wasReady = this.upstreamReady;
    this._resetVoiceState('idle', text);
    if (!conn) return;
    if (!wasReady || !conn.connected) {
      this._finishConnection(conn);
      return;
    }
    this.stopping = true;
    try { conn.sendJson({ type: 'session.close', event_id: this._nextEventId() }); } catch {}
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      if (this.connection === conn) this._finishConnection(conn);
    }, 700);
    this.closeTimer.unref?.();
  }

  _resetVoiceState(status, message) {
    this.connecting = false;
    this.active = false;
    this.upstreamReady = false;
    this.stopping = false;
    this.partialText = '';
    this.status = status;
    this.statusLabel = status === 'error' ? '连接出错' : '待机';
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    clearInterval(this.audioPump);
    this.audioPump = null;
    this.audioQueue = Buffer.alloc(0);
    this.batchDetector = null;
    this.batchProvider = null;
    this.batchApiKey = '';
    if (message) this._addFeed('system', message);
    this._broadcastState();
  }

  _finishConnection(conn) {
    clearTimeout(this.closeTimer);
    this.closeTimer = null;
    if (this.connection === conn) this.connection = null;
    this.upstreamReady = false;
    this.stopping = false;
    try { conn.close(); } catch {}
  }

  _abortConnection(conn, message) {
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    if (this.connection !== conn) return;
    this.connection = null;
    clearTimeout(this.closeTimer);
    this.closeTimer = null;
    try { conn.close(); } catch {}
    this.lastError = message;
    this._resetVoiceState('error', message);
  }

  _pushAudio(bytes) {
    this.audioQueue = this.audioQueue.length ? Buffer.concat([this.audioQueue, bytes]) : bytes;
    if (this.audioQueue.length > 64000) this.audioQueue = this.audioQueue.subarray(this.audioQueue.length - 32000);
  }

  _startAudioPump() {
    clearInterval(this.audioPump);
    this.audioDeadline = performance.now() + 20;
    this.audioPump = setInterval(() => {
      if (!this.upstreamReady || !this.connection) return;
      const now = performance.now();
      let sent = 0;
      while (now >= this.audioDeadline && sent < 4) {
        let frame;
        if (this.audioQueue.length >= AUDIO_FRAME_BYTES) {
          frame = this.audioQueue.subarray(0, AUDIO_FRAME_BYTES);
          this.audioQueue = this.audioQueue.subarray(AUDIO_FRAME_BYTES);
        } else {
          frame = Buffer.alloc(AUDIO_FRAME_BYTES);
        }
        try { this._sendUpstream({ type: 'input_audio_buffer.append', audio: frame.toString('base64') }); } catch { break; }
        this.audioDeadline += 20;
        sent += 1;
        if (now - this.audioDeadline > 200) this.audioDeadline = now + 20;
      }
    }, 10);
    this.audioPump.unref?.();
  }

  _addFeed(kind, text) {
    const item = { id: `f_${++this.feedSeq}`, ts: Date.now(), kind, text: String(text || '') };
    this.feed.push(item);
    if (this.feed.length > 80) this.feed.splice(0, this.feed.length - 80);
    this._broadcastState();
    return item;
  }

  _snapshot() {
    return {
      active: this.active,
      connecting: this.connecting,
      status: this.status,
      statusLabel: this.statusLabel,
      keyConfigured: this.keyConfigured,
      keyPresent: this.keyPresent,
      keyRequired: this._provider().requiresKey,
      asrConfig: this._asrSnapshot(),
      asrProviders: ASR_PROVIDERS.map(publicAsrProvider),
      sessionId: this.dshSessionId,
      startedAt: this.startedAt || null,
      elapsedSec: this.startedAt ? Math.max(0, (Date.now() - this.startedAt) / 1000) : 0,
      partialText: this.partialText,
      lastUserText: this.lastUserText,
      prompt: this.promptText,
      defaultPrompt: DEFAULT_PROMPT,
      modelSelection: this.modelSelection,
      defaultModelSelection: this._currentDefaultModelSelection(),
      modelCatalog: this.modelCatalog,
      modelCatalogLoading: this.modelCatalogLoading,
      modelCatalogError: this.modelCatalogError,
      feed: this.feed,
      overlayError: this.overlayError || '',
      lastError: this.lastError || '',
      clientConnected: this.sseClients.size > 0,
      checkedAt: Date.now(),
    };
  }
}
