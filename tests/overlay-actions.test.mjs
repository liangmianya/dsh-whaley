import assert from 'node:assert/strict';
import { test } from 'node:test';

const { VoicePilotRuntime } = await import(new URL('../lib/runtime.js', import.meta.url));

function runtimeWith(stubs = {}) {
  const runtime = Object.create(VoicePilotRuntime.prototype);
  Object.assign(runtime, {
    overlayToken: 'tok',
    lastError: '',
    active: false,
    connecting: false,
    statusLabel: '',
    lastUserText: '',
    partialText: '',
    aiText: '',
    _debug() {},
    _broadcastState() {},
    _latestVoice: () => undefined,
    _isAgentRunning: () => false,
    _currentQuestionPayload: () => null,
    ...stubs,
  });
  return runtime;
}

function fakeRes() {
  const res = {
    status: 0,
    body: null,
    writeHead(status) { res.status = status; },
    end(payload) { res.body = JSON.parse(payload); },
  };
  return res;
}

function fakeReq(body, token = 'tok', method = 'POST') {
  return { headers: { 'x-voice-pilot-token': token }, method, body };
}

test('overlay stop ends the listening session with the same message as the panel button', async () => {
  const calls = [];
  const runtime = runtimeWith({ endSession: async message => { calls.push(message); } });
  runtime._readJson = async () => ({ action: 'stop' });
  const res = fakeRes();
  await runtime._handleOverlayActionHttp(fakeReq(), res);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /已停止聆听/);
});

test('overlay start begins listening through startSession', async () => {
  let started = 0;
  const runtime = runtimeWith({ startSession: async () => { started += 1; } });
  runtime._readJson = async () => ({ action: 'start' });
  const res = fakeRes();
  await runtime._handleOverlayActionHttp(fakeReq(), res);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(started, 1);
});

test('failed overlay start reports the error to the overlay and keeps it in state', async () => {
  let broadcasts = 0;
  const runtime = runtimeWith({
    startSession: async () => { throw new Error('请先保存 火山引擎 的 API Key，再开始聆听。'); },
    _broadcastState() { broadcasts += 1; },
  });
  runtime._readJson = async () => ({ action: 'start' });
  const res = fakeRes();
  await runtime._handleOverlayActionHttp(fakeReq(), res);
  assert.equal(res.status, 400);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error, /API Key/);
  assert.match(runtime.lastError, /API Key/);
  assert.equal(broadcasts, 1);
});

test('answer failures stay out of the overlay error state', async () => {
  const runtime = runtimeWith({
    _answerOverlayQuestion() { throw new Error('请选择一个答案或输入内容'); },
  });
  runtime._readJson = async () => ({ action: 'answer' });
  const res = fakeRes();
  await runtime._handleOverlayActionHttp(fakeReq(), res);
  assert.equal(res.status, 400);
  assert.equal(runtime.lastError, '');
});

test('overlay state exposes lastError so the idle pill can show why start failed', () => {
  const runtime = runtimeWith({ lastError: '请先保存 API Key，再开始聆听。' });
  const res = fakeRes();
  runtime._handleOverlayState(fakeReq({}, 'tok', 'GET'), res);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.lastError, '请先保存 API Key，再开始聆听。');
});

test('overlay actions reject a wrong token', async () => {
  const runtime = runtimeWith({});
  runtime._readJson = async () => ({ action: 'stop' });
  const res = fakeRes();
  await runtime._handleOverlayActionHttp(fakeReq({}, 'wrong'), res);
  assert.equal(res.status, 403);
  assert.equal(res.body.ok, false);
});
