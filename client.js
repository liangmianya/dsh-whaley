window.__ModuleLoader__.load({
  id: 'dsh-whaley',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;
    const PANEL_ID = 'voice-pilot';
    const API = '/api/voice-pilot';
    const NS = 'voicePilot';

    const STRINGS = {
      zh: {
        sidebarLabel: '鲸灵', title: '鲸灵', settings: '设置',
        start: '开始聆听', starting: '正在连接…', stop: '停止聆听', cancel: '取消',
        idleTitle: '点开始，说一句就行', idleHint: '只使用麦克风 · 自动新建一个 DSH 对话',
        connectingTitle: '正在连接语音识别…', listeningTitle: '正在聆听', listeningMeta: '聆听中',
        openConversation: '打开当前对话', openLastConversation: '打开本轮对话', recentHeading: '已发送的话',
        keyHeading: '连接语音识别', keyHelp: '在火山引擎控制台 → 豆包语音 → API Key 管理获取。Key 只保存在 DSH 凭据服务里。', keyPlaceholder: '粘贴 API Key', saveKey: '保存 Key', replaceKey: '更换 Key', removeKey: '移除 Key', keyConfigured: 'API Key 已配置',
        asrHeading: '语音识别服务', asrServiceLabel: '当前服务', asrRecommended: '推荐',
        asrEndpoint: '接口地址（Base URL 或完整接口地址）', asrModel: '模型名称', asrSaveConfig: '保存服务配置', asrConfigSaved: '服务配置已保存。',
        asrCannotChange: '正在聆听，停止后才能切换或修改语音识别服务。',
        asrKeyOptionalLabel: '可免 API Key', asrKeyOptionalPlaceholder: 'API Key（本地 / 免鉴权服务可留空）',
        reconnecting: '控制面板重连中…', startRequiresKey: '请先保存 API Key。', close: '收起',
        back: '返回', configureKey: '配置 API Key',
        promptHeading: '会话提示词', promptHelp: '仅用于语音新建的 DSH 会话，作为会话级系统上下文，不出现在对话消息里。', savePrompt: '保存提示词', resetPrompt: '恢复默认', promptSaved: '已保存',
        modelHeading: '模型与思考', modelHelp: '只作用于鲸灵的会话；保存后当前语音会话和之后新建的会话都会使用。', modelLabel: '模型', thinkingLabel: '思考模式', followDefaultModel: '跟随 DSH 默认', effortDefault: '模型默认', effortUnavailable: '该模型没有可调思考模式', chooseModelFirst: '选择模型后可调整', saveModel: '保存模型设置', modelSaved: '已保存', modelLoading: '正在加载可用模型…', modelEmpty: '没有可用的模型', refreshModels: '刷新模型列表',
      },
      en: {
        sidebarLabel: 'Whaley', title: 'Whaley', settings: 'Settings',
        start: 'Start listening', starting: 'Connecting…', stop: 'Stop listening', cancel: 'Cancel',
        idleTitle: 'Press start, then just speak.', idleHint: 'Microphone only · opens a new DSH conversation',
        connectingTitle: 'Connecting speech recognition…', listeningTitle: 'Listening', listeningMeta: 'Listening',
        openConversation: 'Open current conversation', openLastConversation: 'Open this conversation', recentHeading: 'Sent by voice',
        keyHeading: 'Connect speech recognition', keyHelp: 'Find it in the Volcengine console under Doubao Voice → API key management. The key stays in DSH credentials.', keyPlaceholder: 'Paste API key', saveKey: 'Save key', replaceKey: 'Replace key', removeKey: 'Remove key', keyConfigured: 'API key configured',
        asrHeading: 'Speech recognition service', asrServiceLabel: 'Service', asrRecommended: 'Recommended',
        asrEndpoint: 'Endpoint (base URL or full transcription URL)', asrModel: 'Model', asrSaveConfig: 'Save service settings', asrConfigSaved: 'Service settings saved.',
        asrCannotChange: 'Stop listening before switching or editing speech recognition settings.',
        asrKeyOptionalLabel: 'API key optional', asrKeyOptionalPlaceholder: 'API key (optional for local / unauthenticated services)',
        reconnecting: 'Cockpit reconnecting…', startRequiresKey: 'Save an API key first.', close: 'Close',
        back: 'Back', configureKey: 'Set up API key',
        promptHeading: 'Session prompt', promptHelp: 'Used only for DSH sessions created by Whaley as session-level system context; it never appears in the chat messages.', savePrompt: 'Save prompt', resetPrompt: 'Reset to default', promptSaved: 'Saved',
        modelHeading: 'Model and thinking', modelHelp: 'Used only for Whaley conversations. Saving applies it to the current voice conversation and future ones.', modelLabel: 'Model', thinkingLabel: 'Thinking mode', followDefaultModel: 'Follow DSH default', effortDefault: 'Model default', effortUnavailable: 'This model has no selectable thinking modes', chooseModelFirst: 'Select a model to adjust', saveModel: 'Save model settings', modelSaved: 'Saved', modelLoading: 'Loading available models…', modelEmpty: 'No models available', refreshModels: 'Refresh model list',
      },
    };

    function emptySnapshot() {
      return {
        active: false, connecting: false, status: 'idle', statusLabel: '待机', keyConfigured: false,
        keyPresent: false, keyRequired: true, asrConfig: null, asrProviders: [],
        sessionId: null, startedAt: null, elapsedSec: 0, partialText: '', feed: [], lastError: '', clientConnected: false, prompt: '', defaultPrompt: '',
        modelSelection: null, defaultModelSelection: null, modelCatalog: [], modelCatalogLoading: false, modelCatalogError: '',
      };
    }

    function errorText(error) { return String(error && error.message ? error.message : error); }

    function bytesToBase64(bytes) {
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
      return btoa(binary);
    }

    function downsampleToPcm16(input, inputRate, targetRate = 16000) {
      const ratio = inputRate / targetRate;
      const length = Math.floor(input.length / ratio);
      const out = new Int16Array(length);
      for (let i = 0; i < length; i += 1) {
        const start = Math.floor(i * ratio);
        const end = Math.min(Math.floor((i + 1) * ratio), input.length);
        let sum = 0;
        for (let j = start; j < end; j += 1) sum += input[j];
        const sample = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
        out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
      return new Uint8Array(out.buffer);
    }

    function formatDuration(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0));
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    }

    function formatClock(ts) {
      try { return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }); } catch { return ''; }
    }

    function createAudioEngine(store) {
      let inputStream = null;
      let inputCtx = null;
      let inputSource = null;
      let inputNode = null;
      let inputSink = null;
      let active = false;
      let capturing = false;
      let preparing = null;
      let pendingChunks = [];
      let pendingBytes = 0;
      let sendChain = Promise.resolve();

      async function ensureInputStream() {
        if (inputStream && inputStream.getAudioTracks().some(track => track.readyState === 'live')) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前页面不支持麦克风采集');
        const Ctor = window.AudioContext || window.webkitAudioContext;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        inputStream = stream;
        inputCtx = new Ctor({ latencyHint: 'interactive' });
        if (inputCtx.state === 'suspended') await inputCtx.resume().catch(() => {});
        inputSource = inputCtx.createMediaStreamSource(stream);
        inputNode = inputCtx.createScriptProcessor(2048, 1, 1);
        inputSink = inputCtx.createGain();
        inputSink.gain.value = 0;
        inputNode.onaudioprocess = event => {
          if (!capturing || !active) return;
          try { pushCaptured(downsampleToPcm16(event.inputBuffer.getChannelData(0), inputCtx.sampleRate, 16000)); } catch {}
        };
        inputSource.connect(inputNode);
        inputNode.connect(inputSink);
        inputSink.connect(inputCtx.destination);
      }

      async function prepare() {
        if (preparing) return preparing;
        preparing = ensureInputStream().finally(() => { preparing = null; });
        return preparing;
      }

      function releaseInput() {
        capturing = false;
        try { if (inputNode) inputNode.onaudioprocess = null; } catch {}
        try { if (inputNode) inputNode.disconnect(); } catch {}
        try { if (inputSource) inputSource.disconnect(); } catch {}
        try { if (inputSink) inputSink.disconnect(); } catch {}
        try { if (inputStream) inputStream.getTracks().forEach(track => track.stop()); } catch {}
        if (inputCtx) inputCtx.close().catch(() => {});
        inputStream = null; inputCtx = null; inputSource = null; inputNode = null; inputSink = null;
        pendingChunks = []; pendingBytes = 0;
      }

      function pushCaptured(pcm) {
        if (!active) return;
        if (pendingBytes >= 16000) { pendingChunks = []; pendingBytes = 0; }
        pendingChunks.push(pcm);
        pendingBytes += pcm.length;
        if (pendingBytes >= 2560) flushCaptured();
      }

      function flushCaptured() {
        if (!pendingBytes) return;
        const merged = new Uint8Array(pendingBytes);
        let offset = 0;
        for (const chunk of pendingChunks) { merged.set(chunk, offset); offset += chunk.length; }
        pendingChunks = []; pendingBytes = 0;
        if (!active) return;
        const audio = bytesToBase64(merged);
        sendChain = sendChain.then(async () => {
          if (!active) return;
          const response = await fetch(`${API}/audio`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio }) });
          if (!response.ok) throw new Error('audio upload failed');
        }).catch(() => {});
      }

      function sync(snapshot) {
        const wasActive = active;
        active = snapshot.active === true;
        if (active && !wasActive) {
          if (inputStream) capturing = true;
          else prepare().then(() => { if (active) capturing = true; }).catch(error => {
            const raw = errorText(error);
            const message = /NotAllowed|Permission|denied/i.test(raw) ? '麦克风权限被拒绝。请允许 DSH 使用麦克风后重新开始。' : `麦克风启动失败：${raw}`;
            store.setLocalError(message);
            store.command('stop').catch(() => {});
          });
        }
        if (!active && wasActive) releaseInput();
      }

      return { prepare, sync, releaseInput, dispose() { releaseInput(); } };
    }

    function createStore(ctx) {
      let snapshot = emptySnapshot();
      let connected = false;
      let localError = '';
      let eventSource = null;
      let disposed = false;
      let refreshing = false;
      let audio = null;
      const listeners = new Set();

      const store = {
        localError: '',
        get() { return snapshot; },
        get connected() { return connected; },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        emit() { for (const listener of Array.from(listeners)) { try { listener(); } catch {} } },
        setLocalError(message) { localError = String(message || ''); store.localError = localError; store.emit(); },
        openSession(sessionId) {
          try { ctx.uiWorkspace.openSession(sessionId); return true; }
          catch (error) { store.setLocalError(`无法打开新对话：${errorText(error)}`); return false; }
        },
        applySnapshot(next) {
          if (!next || typeof next !== 'object') return;
          if (localError && (next.keyConfigured && /API key/i.test(localError) || /后台尚未就绪|HTTP 404/.test(localError))) {
            localError = ''; store.localError = '';
          }
          snapshot = {
            ...snapshot, ...next,
            feed: Array.isArray(next.feed) ? next.feed.map(item => ({ ...item })) : snapshot.feed,
          };
          audio.sync(snapshot);
          store.emit();
        },
        async refreshState() {
          if (refreshing || disposed) return;
          refreshing = true;
          try {
            const response = await fetch(`${API}/state`);
            if (response.ok) {
              const data = await response.json();
              if (data && data.ok && data.state) store.applySnapshot(data.state);
            }
          } catch {}
          finally { refreshing = false; }
        },
        async command(action, body = {}) {
          let response;
          try {
            response = await fetch(`${API}/command`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
          } catch (error) {
            throw new Error(`无法连接 DSH Host：${errorText(error)}`);
          }
          let data = null;
          try { data = await response.json(); } catch {}
          if (response.status === 404) throw new Error('鲸灵后台尚未就绪（HTTP 404）。请稍等几秒或刷新页面，不要重新保存 Key。');
          if (response.status === 401) throw new Error('DSH 页面登录状态已失效（HTTP 401），请刷新页面后再试。');
          if (!response.ok || !data || data.ok === false) throw new Error((data && data.error) || `操作失败（HTTP ${response.status}）`);
          if (localError) { localError = ''; store.localError = ''; store.emit(); }
          return data;
        },
        async startWithMic() {
          localError = ''; store.localError = ''; store.emit();
          try { await audio.prepare(); }
          catch (error) {
            const raw = errorText(error);
            localError = /NotAllowed|Permission|denied/i.test(raw)
              ? '麦克风权限被拒绝。请允许 DSH 使用麦克风后再点“开始聆听”。'
              : `麦克风启动失败：${raw}`;
            store.localError = localError; store.emit();
            throw new Error(localError);
          }
          try { await store.command('start'); }
          catch (error) {
            audio.releaseInput();
            localError = errorText(error); store.localError = localError; store.emit();
            throw error;
          }
        },
        connect() {
          if (disposed) return;
          if (eventSource) { try { eventSource.close(); } catch {} }
          eventSource = new EventSource(`${API}/events`);
          eventSource.onopen = () => { connected = true; store.emit(); };
          eventSource.onerror = () => { connected = false; store.emit(); };
          eventSource.onmessage = event => {
            let message;
            try { message = JSON.parse(event.data); } catch { return; }
            if (message && message.type === 'snapshot') { connected = true; store.applySnapshot(message.state); }
          };
          store.refreshState();
        },
        dispose() {
          disposed = true;
          if (eventSource) { try { eventSource.close(); } catch {} }
          eventSource = null;
          listeners.clear();
          audio.dispose();
        },
      };
      audio = createAudioEngine(store);
      return store;
    }

    let appStore = null;
    let appT = key => key;

    function useSnapshot() {
      const [, force] = React.useReducer(value => value + 1, 0);
      useEffect(() => appStore.subscribe(force), []);
      return appStore.get();
    }

    function Mark({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': true, style: { display: 'block' } },
        h('circle', { cx: 18, cy: 18, r: 13.5, fill: '#2F6FED' }),
        h('path', { d: 'M12 17v2.4M16.1 13v10M20.2 15v6M24.2 17.2v1.6', stroke: '#FFFFFF', strokeWidth: 2.4, strokeLinecap: 'round' }),
        h('path', { d: 'M11.2 25.2c1.8 1.7 4.2 2.5 6.8 2.5s5-.8 6.8-2.5', stroke: '#FFFFFF', strokeWidth: 1.7, strokeLinecap: 'round', opacity: 0.78 }));
    }

    function SidebarIcon({ size }) { return h(Mark, { size: size || 20 }); }

    function ListeningTrailing() {
      const snap = useSnapshot();
      if (!snap.active && !snap.connecting) return null;
      return h('span', { title: snap.statusLabel, 'aria-label': snap.statusLabel, style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--dsw-alias-state-success-primary)' } },
        h('span', { style: { display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: snap.connecting ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-state-success-primary)' } }),
        h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, snap.connecting ? '…' : '听'));
    }

    function KeyCard({ snap, busy, setBusy }) {
      const [editing, setEditing] = useState(!snap.keyConfigured);
      const [key, setKey] = useState('');
      const [message, setMessage] = useState('');
      useEffect(() => { if (snap.keyConfigured) setEditing(false); }, [snap.keyConfigured]);
      async function save() {
        if (!key.trim() || busy) return;
        setBusy('key'); setMessage('');
        try { await appStore.command('saveKey', { value: key }); setKey(''); setEditing(false); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      async function remove() {
        if (busy) return;
        setBusy('key'); setMessage('');
        try { await appStore.command('clearKey'); setEditing(true); } catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      if (snap.keyConfigured && !editing) {
        return h('section', { className: 'vp-card vp-key vp-key-compact' },
          h('div', { className: 'vp-row vp-between' },
            h('div', { className: 'vp-row' }, h('span', { className: 'vp-dot vp-dot-ok' }), h('span', null, appT('keyConfigured'))),
            h('div', { className: 'vp-row' },
              h('button', { type: 'button', className: 'vp-btn vp-btn-ghost vp-small', onClick: () => setEditing(true) }, appT('replaceKey')),
              h('button', { type: 'button', className: 'vp-btn vp-btn-ghost vp-small', onClick: remove, disabled: busy === 'key' }, appT('removeKey')))));
      }
      return h('section', { className: 'vp-card vp-key' },
        h('h2', null, appT('keyHeading')),
        h('p', { className: 'vp-help' }, appT('keyHelp')),
        h('div', { className: 'vp-row vp-key-row' },
          h('input', { className: 'vp-input vp-key-input', type: 'password', autoComplete: 'off', autoFocus: true, value: key, placeholder: appT('keyPlaceholder'), onChange: event => setKey(event.target.value), onKeyDown: event => { if (event.key === 'Enter') save(); } }),
          h('button', { type: 'button', className: 'vp-btn vp-btn-primary', disabled: busy === 'key' || !key.trim(), onClick: save }, busy === 'key' ? '…' : appT('saveKey')),
          snap.keyConfigured ? h('button', { type: 'button', className: 'vp-btn', onClick: () => setEditing(false) }, appT('cancel')) : null),
        message ? h('div', { className: 'vp-error' }, message) : null);
    }

    function Feed({ snapshot, onClear }) {
      const ref = useRef(null);
      useEffect(() => {
        const element = ref.current;
        if (element) element.scrollTop = element.scrollHeight;
      }, [snapshot.feed, snapshot.partialText]);
      const label = kind => kind === 'user' ? appT('you') : kind === 'assistant' ? appT('assistant') : appT('system');
      return h('section', { className: 'vp-card vp-feed' },
        h('div', { className: 'vp-section-head' },
          h('h2', null, appT('feedHeading')),
          h('button', { type: 'button', className: 'vp-btn vp-btn-ghost vp-small', onClick: onClear, disabled: !snapshot.feed.length }, appT('clear'))),
        h('div', { className: 'vp-feed-list', ref, role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions text' },
          snapshot.partialText ? h('div', { className: 'vp-feed-item vp-kind-partial' },
            h('div', { className: 'vp-feed-kind' }, appT('partialLabel')),
            h('div', { className: 'vp-feed-body' }, h('div', { className: 'vp-feed-text' }, snapshot.partialText, h('span', { className: 'vp-caret' })))) : null,
          snapshot.feed.length === 0 && !snapshot.partialText
            ? h('div', { className: 'vp-empty' }, appT('feedEmpty'))
            : snapshot.feed.map(item => h('div', { key: item.id, className: `vp-feed-item vp-kind-${item.kind}` },
              h('div', { className: 'vp-feed-kind' }, label(item.kind)),
              h('div', { className: 'vp-feed-body' },
                h('div', { className: 'vp-feed-text' }, item.text),
                h('div', { className: 'vp-feed-time' }, formatClock(item.ts)))))));
    }

    function OldVoicePage() {
      const snap = useSnapshot();
      const [busy, setBusy] = useState('');
      const [, setClock] = useState(0);
      useEffect(() => {
        const timer = window.setInterval(() => setClock(value => value + 1), 1000);
        return () => window.clearInterval(timer);
      }, []);
      const localError = appStore.localError || '';
      const isLive = snap.active || snap.connecting;
      const elapsed = snap.active && snap.startedAt ? (Date.now() - snap.startedAt) / 1000 : snap.elapsedSec;
      const panelConnected = appStore.connected;
      const hint = snap.connecting ? appT('connectingHint') : snap.active ? appT('listeningHint') : appT('idleHint');
      const heroTitle = snap.connecting ? appT('starting') : snap.active ? snap.statusLabel : appT('title');
      async function start() {
        if (busy) return;
        if (!snap.keyConfigured) { appStore.setLocalError(appT('startRequiresKey')); return; }
        setBusy('start');
        try { await appStore.startWithMic(); } catch {}
        finally { setBusy(''); }
      }
      function stop() {
        if (busy) return;
        setBusy('stop');
        appStore.command('stop').catch(error => appStore.setLocalError(errorText(error))).finally(() => setBusy(''));
      }
      function clearFeed() { appStore.command('clear').catch(() => {}); }
      const errorLine = localError || snap.lastError;
      return h('div', { className: 'vp-root' },
        h('style', null, CSS),
        h('div', { className: 'vp-inner' },
          h('header', { className: 'vp-head' },
            h('div', null,
              h('div', { className: 'vp-eyebrow' }, 'VOICE PILOT'),
              h('h1', null, appT('title')),
              h('p', { className: 'vp-subtitle' }, appT('subtitle'))),
            h('div', { className: 'vp-head-actions' },
              h('span', { className: 'vp-connection' }, h('span', { className: 'vp-dot vp-dot-ok' }), panelConnected ? appT('connected') : appT('reconnecting')))),
          h('section', { className: `vp-hero${snap.active ? ' is-live' : ''}` },
            h('div', { className: `vp-orb${snap.active || snap.connecting ? ' is-live' : ''}`, 'aria-hidden': true },
              h('div', { className: 'vp-orb-core' },
                h('span', { className: 'vp-bar' }), h('span', { className: 'vp-bar' }), h('span', { className: 'vp-bar' }), h('span', { className: 'vp-bar' }))),
            h('div', { className: 'vp-hero-main' },
              h('div', { className: 'vp-hero-kicker' }, snap.statusLabel),
              h('div', { className: 'vp-hero-title' }, heroTitle),
              h('p', { className: 'vp-hint' }, hint),
              h('div', { className: 'vp-stats' },
                h('span', null, `${appT('elapsed')} ${formatDuration(elapsed)}`),
                h('span', { className: 'vp-sep' }, '·'),
                h('span', null, appT('framesLabel')))),
            h('div', { className: 'vp-hero-actions' },
              isLive
                ? h('button', { type: 'button', className: 'vp-btn vp-btn-primary vp-btn-start', onClick: stop, disabled: busy === 'stop' }, busy === 'stop' ? '…' : appT('stop'))
                : h('button', { type: 'button', className: 'vp-btn vp-btn-primary vp-btn-start', onClick: start, disabled: busy === 'start', title: !snap.keyConfigured ? appT('startRequiresKey') : undefined }, busy === 'start' ? appT('starting') : appT('start')))),
          errorLine ? h('div', { className: 'vp-error vp-banner', role: 'alert' }, errorLine) : null,
          h(KeyCard, { snap, busy, setBusy }),
          h('section', { className: 'vp-card vp-conversation' },
            h('div', { className: 'vp-section-head' },
              h('h2', null, appT('conversationHeading')),
              snap.sessionId ? h('button', { type: 'button', className: 'vp-btn vp-btn-primary vp-small', onClick: () => appStore.openSession(snap.sessionId) }, appT('openConversation')) : null),
            snap.sessionId ? h('p', { className: 'vp-help' }, appT('conversationHint')) : h('p', { className: 'vp-help' }, appT('conversationNone'))),
          h('div', { className: 'vp-grid' },
            h(Feed, { snapshot: snap, onClear: clearFeed }),
            h('section', { className: 'vp-card vp-how' },
              h('h2', null, appT('howHeading')),
              h('ol', null, h('li', null, appT('how1')), h('li', null, appT('how2')), h('li', null, appT('how3')))))));
    }

    function KeyPanel({ snap, busy, setBusy, locked }) {
      const provider = snap.asrConfig || null;
      const providers = Array.isArray(snap.asrProviders) ? snap.asrProviders : [];
      const providerId = provider?.id || '';
      const hasKey = snap.keyPresent === true;
      const optional = snap.keyRequired === false;
      const [editing, setEditing] = useState(!hasKey);
      const [key, setKey] = useState('');
      const [message, setMessage] = useState('');
      const [configMessage, setConfigMessage] = useState('');
      const [baseUrl, setBaseUrl] = useState(provider?.baseUrl || '');
      const [model, setModel] = useState(provider?.model || '');
      useEffect(() => { setEditing(!hasKey); setKey(''); setMessage(''); }, [hasKey, providerId]);
      useEffect(() => { setBaseUrl(provider?.baseUrl || ''); setModel(provider?.model || ''); setConfigMessage(''); }, [providerId, provider?.baseUrl, provider?.model]);
      async function saveKey() {
        if (!key.trim() || busy || locked) return;
        setBusy('key'); setMessage('');
        try { await appStore.command('saveKey', { value: key }); setKey(''); setEditing(false); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      async function removeKey() {
        if (busy || locked) return;
        setBusy('key'); setMessage('');
        try { await appStore.command('clearKey'); setEditing(true); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      async function selectProvider(value) {
        if (busy || locked || value === providerId) return;
        setBusy('asr'); setMessage(''); setConfigMessage('');
        try { await appStore.command('selectAsrProvider', { value }); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      const needsModel = provider?.protocol === 'openai';
      const configDirty = baseUrl !== (provider?.baseUrl || '') || (needsModel && model !== (provider?.model || ''));
      async function saveConfig() {
        if (busy || locked || !configDirty) return;
        setBusy('asr'); setConfigMessage('');
        try {
          await appStore.command('saveAsrConfig', { value: { baseUrl, ...(needsModel ? { model } : {}) } });
          setConfigMessage(appT('asrConfigSaved'));
        } catch (error) { setConfigMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      const keyHelp = provider?.keyHint || appT('keyHelp');
      const configError = configMessage && configMessage !== appT('asrConfigSaved');
      return h('section', { className: 'vp-key-panel vp-asr-panel' },
        h('div', { className: 'vp-row vp-between' },
          h('h2', null, appT('asrHeading')),
          provider?.tag ? h('span', { className: 'vp-asr-tag' }, provider.tag) : null),
        h('label', { className: 'vp-field' },
          h('span', null, appT('asrServiceLabel')),
          h('select', { className: 'vp-select', value: providerId, disabled: Boolean(busy) || locked, 'aria-label': appT('asrHeading'), onChange: event => selectProvider(event.target.value) },
            providers.map(item => h('option', { key: item.id, value: item.id }, item.name + (item.recommended ? ` · ${appT('asrRecommended')}` : ''))))),
        provider?.mode === 'batch' ? h('div', { className: 'vp-fields' },
          h('label', { className: 'vp-field' },
            h('span', null, appT('asrEndpoint')),
            h('input', { className: 'vp-input', type: 'url', spellCheck: false, value: baseUrl, disabled: locked || busy === 'asr', onChange: event => { setBaseUrl(event.target.value); setConfigMessage(''); } })),
          needsModel ? h('label', { className: 'vp-field' },
            h('span', null, appT('asrModel')),
            h('input', { className: 'vp-input', type: 'text', spellCheck: false, value: model, disabled: locked || busy === 'asr', onChange: event => { setModel(event.target.value); setConfigMessage(''); } })) : null) : null,
        provider?.mode === 'batch' ? h('div', { className: 'vp-row vp-prompt-actions' },
          h('button', { type: 'button', className: 'vp-btn vp-btn-primary', disabled: Boolean(busy) || locked || !configDirty || !baseUrl.trim() || (needsModel && !model.trim()), onClick: saveConfig }, busy === 'asr' ? '…' : appT('asrSaveConfig')),
          configMessage ? h('span', { className: configError ? 'vp-error' : 'vp-help', role: 'status' }, configMessage) : null) : null,
        h('div', { className: 'vp-asr-divider' }),
        locked ? h('p', { className: 'vp-help' }, appT('asrCannotChange')) : null,
        h('div', { className: 'vp-row vp-between' },
          h('h2', null, appT('keyHeading')),
          optional && !hasKey ? h('span', { className: 'vp-asr-tag' }, appT('asrKeyOptionalLabel')) : null),
        h('p', { className: 'vp-help' }, keyHelp),
        hasKey && !editing
          ? h('div', { className: 'vp-row vp-between' },
              h('div', { className: 'vp-row' }, h('span', { className: 'vp-dot vp-dot-ok' }), h('span', null, appT('keyConfigured'))),
              h('div', { className: 'vp-row' },
                h('button', { type: 'button', className: 'vp-text-btn', disabled: locked, onClick: () => setEditing(true) }, appT('replaceKey')),
                h('button', { type: 'button', className: 'vp-text-btn', onClick: removeKey, disabled: Boolean(busy) || locked }, appT('removeKey'))))
          : h('div', { className: 'vp-row vp-key-row' },
              h('input', { className: 'vp-input', type: 'password', autoComplete: 'off', autoFocus: true, value: key, disabled: Boolean(busy) || locked, placeholder: optional ? appT('asrKeyOptionalPlaceholder') : appT('keyPlaceholder'), onChange: event => setKey(event.target.value), onKeyDown: event => { if (event.key === 'Enter') saveKey(); } }),
              h('button', { type: 'button', className: 'vp-btn vp-btn-primary', disabled: Boolean(busy) || locked || !key.trim(), onClick: saveKey }, busy === 'key' ? '…' : appT('saveKey')),
              hasKey ? h('button', { type: 'button', className: 'vp-btn vp-btn-quiet', disabled: Boolean(busy) || locked, onClick: () => setEditing(false) }, appT('cancel')) : null),
        message ? h('div', { className: 'vp-error' }, message) : null);
    }

    function PromptPanel({ snap, busy, setBusy }) {
      const [draft, setDraft] = useState(snap.prompt || '');
      const [message, setMessage] = useState('');
      useEffect(() => { setDraft(snap.prompt || ''); }, [snap.prompt]);
      async function save(value) {
        if (busy) return;
        setBusy('prompt'); setMessage('');
        try { await appStore.command('savePrompt', { value }); setMessage(appT('promptSaved')); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      const dirty = draft !== (snap.prompt || '');
      return h('section', { className: 'vp-key-panel vp-prompt-panel' },
        h('h2', null, appT('promptHeading')),
        h('textarea', { className: 'vp-textarea', value: draft, rows: 5, spellCheck: false, maxLength: 6000, 'aria-label': appT('promptHeading'), onChange: event => setDraft(event.target.value) }),
        h('div', { className: 'vp-row vp-prompt-actions' },
          h('button', { type: 'button', className: 'vp-btn vp-btn-primary', disabled: busy === 'prompt' || !dirty, onClick: () => save(draft) }, busy === 'prompt' ? '…' : appT('savePrompt')),
          h('button', { type: 'button', className: 'vp-btn vp-btn-quiet', disabled: busy === 'prompt' || draft === (snap.defaultPrompt || ''), onClick: () => save(snap.defaultPrompt || '') }, appT('resetPrompt'))),
        message ? h('div', { className: 'vp-help', role: 'status' }, message) : null);
    }

    function ModelPanel({ snap, busy, setBusy }) {
      const catalog = Array.isArray(snap.modelCatalog) ? snap.modelCatalog : [];
      const savedProvider = snap.modelSelection?.provider || '';
      const savedModel = snap.modelSelection?.model || '';
      const savedEffort = snap.modelSelection?.reasoningEffort || '';
      const [providerId, setProviderId] = useState(savedProvider);
      const [modelId, setModelId] = useState(savedModel);
      const [effortId, setEffortId] = useState(savedEffort);
      const [message, setMessage] = useState('');
      useEffect(() => {
        setProviderId(savedProvider);
        setModelId(savedModel);
        setEffortId(savedEffort);
      }, [savedProvider, savedModel, savedEffort]);
      useEffect(() => { appStore.command('refreshModels').catch(() => {}); }, []);

      let selectedGroup = null;
      let selectedModel = null;
      for (const group of catalog) {
        if (group.provider === providerId) {
          selectedGroup = group;
          selectedModel = group.models.find(item => item.id === modelId) || null;
          break;
        }
      }
      const efforts = selectedModel && Array.isArray(selectedModel.efforts) ? selectedModel.efforts : [];
      const selectedKey = providerId && modelId ? JSON.stringify([providerId, modelId]) : '__default__';
      let defaultLabel = '';
      const defaultSelection = snap.defaultModelSelection;
      if (defaultSelection) {
        let found = '';
        for (const group of catalog) {
          if (group.provider === defaultSelection.provider) {
            const model = group.models.find(item => item.id === defaultSelection.model);
            found = model ? model.name : `${group.providerName} / ${defaultSelection.model}`;
            break;
          }
        }
        defaultLabel = found || `${defaultSelection.provider} / ${defaultSelection.model}`;
      }
      const currentLabel = selectedModel ? selectedModel.name : (providerId && modelId ? `${providerId} / ${modelId}` : '');
      const candidate = providerId && modelId
        ? { provider: providerId, model: modelId, ...(effortId ? { reasoningEffort: effortId } : {}) }
        : null;
      const savedCandidate = snap.modelSelection
        ? { provider: savedProvider, model: savedModel, ...(savedEffort ? { reasoningEffort: savedEffort } : {}) }
        : null;
      const dirty = JSON.stringify(candidate) !== JSON.stringify(savedCandidate);
      const providerIsKnown = catalog.some(group => group.provider === providerId);

      function changeModel(value) {
        setMessage('');
        if (value === '__default__') { setProviderId(''); setModelId(''); setEffortId(''); return; }
        try {
          const pair = JSON.parse(value);
          if (Array.isArray(pair) && pair.length === 2) { setProviderId(String(pair[0])); setModelId(String(pair[1])); setEffortId(''); }
        } catch {}
      }
      async function save() {
        if (busy) return;
        setBusy('model'); setMessage('');
        try { await appStore.command('saveModelSelection', { value: candidate }); setMessage(appT('modelSaved')); }
        catch (error) { setMessage(errorText(error)); }
        finally { setBusy(''); }
      }
      function refresh() { appStore.command('refreshModels').catch(() => {}); }

      const effortDisabled = !providerId || !modelId || efforts.length === 0;
      const effortText = !providerId || !modelId
        ? appT('chooseModelFirst')
        : (efforts.length === 0 ? appT('effortUnavailable') : appT('effortDefault'));

      return h('section', { className: 'vp-key-panel vp-model-panel' },
        h('div', { className: 'vp-row vp-between' },
          h('h2', null, appT('modelHeading')),
          h('button', { type: 'button', className: 'vp-text-btn', disabled: snap.modelCatalogLoading, onClick: refresh }, appT('refreshModels'))),
        h('div', { className: 'vp-fields' },
          h('label', { className: 'vp-field' },
            h('span', null, appT('modelLabel')),
            h('select', { className: 'vp-select', value: selectedKey, onChange: event => changeModel(event.target.value) },
              h('option', { value: '__default__' }, defaultLabel ? `${appT('followDefaultModel')} · ${defaultLabel}` : appT('followDefaultModel')),
              providerId && modelId && !selectedModel ? h('option', { value: selectedKey }, currentLabel) : null,
              catalog.map(group => h('optgroup', { key: group.provider, label: group.providerName },
                group.models.map(item => h('option', { key: item.id, value: JSON.stringify([group.provider, item.id]) }, item.name)))))), 
          h('label', { className: 'vp-field' },
            h('span', null, appT('thinkingLabel')),
            h('select', { className: 'vp-select', value: effortId, disabled: effortDisabled, onChange: event => { setEffortId(event.target.value); setMessage(''); } },
              h('option', { value: '' }, effortText),
              efforts.map(item => h('option', { key: item.id, value: item.id }, item.description ? `${item.name} · ${item.description}` : item.name))))),
        snap.modelCatalogLoading && catalog.length === 0 ? h('p', { className: 'vp-help' }, appT('modelLoading')) : null,
        !snap.modelCatalogLoading && catalog.length === 0 ? h('p', { className: 'vp-error' }, snap.modelCatalogError || appT('modelEmpty')) : null,
        h('div', { className: 'vp-row vp-prompt-actions' },
          h('button', { type: 'button', className: 'vp-btn vp-btn-primary', disabled: busy === 'model' || !dirty, onClick: save }, busy === 'model' ? '…' : appT('saveModel')),
          message ? h('span', { className: 'vp-help', role: 'status' }, message) : null));
    }

    function VoicePage() {
      const snap = useSnapshot();
      const [busy, setBusy] = useState('');
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [, setClock] = useState(0);
      useEffect(() => {
        const timer = window.setInterval(() => setClock(value => value + 1), 1000);
        return () => window.clearInterval(timer);
      }, []);
      const localError = appStore.localError || '';
      const isLive = snap.active || snap.connecting;
      const elapsed = snap.active && snap.startedAt ? (Date.now() - snap.startedAt) / 1000 : snap.elapsedSec;
      const userItems = Array.isArray(snap.feed) ? snap.feed.filter(item => item.kind === 'user').slice(-4) : [];
      const errorLine = localError || snap.lastError;
      const stageLabel = snap.connecting ? appT('connectingTitle') : (snap.active ? (snap.statusLabel || appT('listeningTitle')) : appT('idleTitle'));
      async function start() {
        if (busy || !snap.keyConfigured) return;
        setBusy('start');
        try { await appStore.startWithMic(); } catch {}
        finally { setBusy(''); }
      }
      function stop() {
        if (busy) return;
        setBusy('stop');
        appStore.command('stop').then(() => setSettingsOpen(false)).catch(error => appStore.setLocalError(errorText(error))).finally(() => setBusy(''));
      }
      const settingView = settingsOpen ? [
        h(KeyPanel, { key: 'key', snap, busy, setBusy, locked: isLive }),
        h(PromptPanel, { key: 'prompt', snap, busy, setBusy }),
        h(ModelPanel, { key: 'model', snap, busy, setBusy }),
      ] : null;
      return h('div', { className: 'vp-root' },
        h('style', null, CSS),
        h('div', { className: 'vp-shell' },
          h('header', { className: 'vp-header' },
            h('div', { className: 'vp-brand' }, h(Mark, { size: 26 }), h('h1', null, appT('title'))),
            h('div', { className: 'vp-header-actions' },
              !appStore.connected ? h('span', { className: 'vp-reconnecting' }, appT('reconnecting')) : null,
              h('button', { type: 'button', className: `vp-settings-btn${settingsOpen ? ' is-open' : ''}`, 'aria-expanded': settingsOpen, onClick: () => setSettingsOpen(value => !value) }, settingsOpen ? appT('back') : appT('settings')))),
          settingView || h('main', { className: `vp-stage${isLive ? ' is-live' : ''}` },
            h('div', { className: `vp-stage-mark${isLive ? ' is-live' : ''}` }, h(Mark, { size: 58 })),
            h('h2', { className: 'vp-stage-title' }, isLive ? stageLabel : appT('title')),
            snap.active ? h('div', { className: 'vp-live-meta' }, h('span', { className: 'vp-pulse' }), h('span', null, `${appT('listeningMeta')} ${formatDuration(elapsed)}`)) : null,
            snap.partialText ? h('div', { className: 'vp-partial' }, `“${snap.partialText}”`) : null,
            h('div', { className: 'vp-actions' },
              isLive
                ? h('button', { type: 'button', className: 'vp-btn vp-btn-primary vp-main-btn', onClick: stop, disabled: busy === 'stop' }, busy === 'stop' ? '…' : appT('stop'))
                : h('button', { type: 'button', className: 'vp-btn vp-btn-primary vp-main-btn', onClick: start, disabled: busy === 'start' || !snap.keyConfigured, title: !snap.keyConfigured ? appT('startRequiresKey') : undefined }, busy === 'start' ? appT('starting') : appT('start')),
              !isLive && !snap.keyConfigured ? h('button', { type: 'button', className: 'vp-btn vp-btn-quiet', onClick: () => setSettingsOpen(true) }, appT('configureKey')) : null,
              snap.sessionId && (isLive || snap.keyConfigured) ? h('button', { type: 'button', className: 'vp-btn vp-btn-quiet', onClick: () => appStore.openSession(snap.sessionId) }, snap.active ? appT('openConversation') : appT('openLastConversation')) : null),
            errorLine ? h('div', { className: 'vp-error vp-stage-error', role: 'alert' }, errorLine) : null,
            isLive && userItems.length ? h('section', { className: 'vp-recent' },
              h('div', { className: 'vp-recent-title' }, appT('recentHeading')),
              userItems.map(item => h('div', { key: item.id, className: 'vp-recent-row' },
                h('span', { className: 'vp-recent-time' }, formatClock(item.ts)),
                h('span', { className: 'vp-recent-text' }, item.text)))) : null)));
    }

    function makeT(ctx) {
      let dict = STRINGS.zh;
      try {
        const locale = ctx.locale.getLocale ? ctx.locale.getLocale() : null;
        const id = String(locale && (locale.id || locale.locale) || '').toLowerCase();
        if (id.startsWith('en')) dict = STRINGS.en;
      } catch {}
      return key => dict[key] ?? STRINGS.zh[key] ?? key;
    }

    const CSS = `
.vp-root { height: 100%; overflow: auto; box-sizing: border-box; padding: 36px 24px 48px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-family: inherit; }
.vp-shell { width: min(100%, 760px); margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.vp-header { display: flex; align-items: center; justify-content: space-between; min-height: 36px; }
.vp-brand { display: flex; align-items: center; gap: 9px; }
.vp-brand h1 { margin: 0; font-size: 20px; line-height: 1.2; font-weight: 650; letter-spacing: -.01em; }
.vp-header-actions { display: flex; align-items: center; gap: 12px; }
.vp-reconnecting { font-size: 12px; color: var(--dsw-alias-state-warn-primary); }
.vp-settings-btn { appearance: none; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12px; padding: 6px 4px; cursor: pointer; }
.vp-settings-btn:hover, .vp-settings-btn.is-open { color: var(--dsw-alias-label-primary); }
.vp-key-panel { border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; padding: 16px 18px; background: var(--dsw-alias-bg-layer-1); display: flex; flex-direction: column; gap: 10px; box-sizing: border-box; }
.vp-key-panel h2 { margin: 0; font-size: 14px; font-weight: 650; }
.vp-key-panel .vp-help { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
.vp-key-compact { padding: 11px 15px; }
.vp-asr-panel { gap: 11px; }
.vp-asr-tag { display: inline-block; padding: 3px 8px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-brand-primary); font-size: 11px; line-height: 1.4; white-space: nowrap; }
.vp-asr-divider { height: 1px; flex: 0 0 auto; background: var(--dsw-alias-border-l1); margin: 3px 0; }
.vp-textarea { width: 100%; min-height: 118px; box-sizing: border-box; resize: vertical; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 1.65; padding: 10px 11px; }
.vp-textarea:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.vp-prompt-actions { margin-top: 0; }
.vp-fields { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 12px; }
.vp-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4; }
.vp-select { width: 100%; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 1.4; padding: 8px 10px; }
.vp-select:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.vp-select:disabled { opacity: .55; cursor: default; }
.vp-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vp-between { justify-content: space-between; }
.vp-key-row { flex-wrap: nowrap; }
.vp-input { flex: 1 1 auto; width: 100%; min-width: 0; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; line-height: 1.5; padding: 9px 11px; }
.vp-input:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.vp-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; line-height: 1; padding: 10px 14px; cursor: pointer; white-space: nowrap; }
.vp-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.vp-btn:focus-visible, .vp-settings-btn:focus-visible, .vp-text-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 6px; }
.vp-btn:disabled { opacity: .42; cursor: default; }
.vp-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: #fff; font-weight: 600; }
.vp-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); opacity: .9; }
.vp-btn-quiet { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.vp-btn-quiet:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: transparent; }
.vp-main-btn { min-width: 136px; padding: 12px 22px; font-size: 14px; }
.vp-text-btn { appearance: none; border: 0; border-radius: 6px; background: none; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12px; padding: 4px 2px; cursor: pointer; }
.vp-text-btn:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.vp-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; background: var(--dsw-alias-state-idle-primary); }
.vp-dot-ok { background: var(--dsw-alias-state-success-primary); }
.vp-stage { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; box-sizing: border-box; min-height: 390px; padding: 44px 28px 30px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 22px; background: var(--dsw-alias-bg-layer-1); }
.vp-stage.is-live { border-color: var(--dsw-alias-state-success-primary); }
.vp-stage-mark { width: 96px; height: 96px; border-radius: 50%; display: grid; place-items: center; margin-bottom: 20px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }
.vp-stage-mark.is-live { box-shadow: 0 0 0 8px var(--dsw-alias-bg-layer-2); animation: vp-breathe 2.6s ease-in-out infinite; }
.vp-stage-title { margin: 0; max-width: 560px; font-size: 22px; line-height: 1.4; font-weight: 650; letter-spacing: -.01em; }
.vp-live-meta { display: flex; align-items: center; gap: 7px; margin-top: 10px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
.vp-pulse { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); animation: vp-pulse 1.6s ease-in-out infinite; }
.vp-partial { margin-top: 14px; max-width: 560px; padding: 9px 14px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.vp-actions { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; margin-top: 24px; }
.vp-idle-hint { margin-top: 16px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.vp-error { color: var(--dsw-alias-state-error-primary); font-size: 12.5px; line-height: 1.55; }
.vp-stage-error { max-width: 560px; margin-top: 15px; }
.vp-recent { width: 100%; max-width: 600px; margin-top: 28px; padding-top: 17px; border-top: 1px solid var(--dsw-alias-border-l1); text-align: left; }
.vp-recent-title { margin-bottom: 7px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.vp-recent-row { display: grid; grid-template-columns: 58px minmax(0, 1fr); gap: 10px; align-items: start; padding: 5px 0; }
.vp-recent-time { padding-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.vp-recent-text { color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere; }
@keyframes vp-pulse { 0%, 100% { opacity: .45; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.15); } }
@keyframes vp-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.035); } }
@media (max-width: 620px) {
  .vp-root { padding: 22px 16px 36px; }
  .vp-stage { min-height: 330px; padding: 34px 18px 28px; }
  .vp-stage-title { font-size: 20px; }
  .vp-key-row { flex-wrap: wrap; }
  .vp-fields { grid-template-columns: 1fr; }
  .vp-recent-row { grid-template-columns: 52px minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .vp-pulse, .vp-stage-mark.is-live { animation: none; }
}
`;

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        appT = makeT(ctx);
        ctx.effect(() => ctx.locale.register(NS, { zh: STRINGS.zh, en: STRINGS.en }));
        const store = createStore(ctx);
        appStore = store;
        store.connect();
        ctx.effect(() => () => store.dispose());
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 15, label: () => appT('sidebarLabel'),
        }, SidebarIcon));
        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing', id: PANEL_ID,
        }, ListeningTrailing));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, VoicePage));
      },
    };
  },
});
