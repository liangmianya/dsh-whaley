import assert from 'node:assert/strict';
import { test } from 'node:test';

const { VoicePilotRuntime } = await import(new URL('../lib/runtime.js', import.meta.url));

function mockRuntime() {
  const runtime = Object.create(VoicePilotRuntime.prototype);
  Object.assign(runtime, { dshSessionId: 's', questionInteraction: null, _debug() {}, _broadcastState() {} });
  return runtime;
}
const approve = 'Allow for this session';
const reject = 'Deny';
const remember = { approve: 'Always allow', reject: 'Always deny' };
const icon = 'data:image/png;base64,aGVsbG8=';
function approval(saved) {
  return {
    id: 'cua-app-access',
    question: 'Allow computer use to launch if needed, read, capture, and control an application?',
    intent: { kind: 'approval', approve, reject, ...(saved ? { remember } : {}), subject: { name: '豆包工作', icon } },
  };
}
const pending = () => new Promise(() => {});
function questionRequest(questions, signal = new AbortController().signal) {
  return { agent: { id: 's' }, questions, signal };
}
function submit(runtime, input) {
  const { interactionId, questionId } = runtime._currentQuestionPayload();
  return runtime._answerOverlayQuestion({ interactionId, questionId, ...input });
}

for (const [decision, persist, expected] of [
  ['approve', false, approve],
  ['reject', false, reject],
  ['approve', true, remember.approve],
  ['reject', true, remember.reject],
]) {
  test(`application ${decision} with remember=${persist}`, async () => {
    const runtime = mockRuntime();
    const answer = runtime._handleUserQuestion(questionRequest([approval(true)]), pending);
    const card = runtime._currentQuestionPayload();
    assert.deepEqual(card.approval, { title: '豆包工作', icon, allowLabel: '允许', canRemember: true });
    assert.match(card.question, /允许智能体/);
    assert.equal(card.allowCustom, false);
    assert.equal(card.allowSkip, false);
    submit(runtime, { decision, remember: persist });
    assert.deepEqual(await answer, { answers: [{ id: 'cua-app-access', selected: [expected] }] });
    assert.equal(runtime._currentQuestionPayload(), null);
  });
}

test('session-only approval refuses persistent, free text, stale and incomplete submissions', async () => {
  const runtime = mockRuntime();
  const answer = runtime._handleUserQuestion(questionRequest([approval(false)]), pending);
  const card = runtime._currentQuestionPayload();
  assert.equal(card.approval.canRemember, false);
  assert.equal(card.approval.allowLabel, '仅本次会话允许');
  assert.throws(() => submit(runtime, { decision: 'approve', remember: true }), /不支持记住/);
  assert.throws(() => submit(runtime, { custom: approve }), /请选择/);
  assert.throws(() => submit(runtime, { skip: true }), /请选择/);
  assert.throws(() => submit(runtime, { questionId: 'old', decision: 'approve' }), /已经更新/);
  assert.throws(() => runtime._answerOverlayQuestion({ decision: 'approve' }), /已经更新/);
  submit(runtime, { decision: 'reject' });
  assert.deepEqual(await answer, { answers: [{ id: 'cua-app-access', selected: [reject] }] });
});

test('native answer clears the overlay before a stale click can take effect', async () => {
  const runtime = mockRuntime();
  const native = Promise.withResolvers();
  const answer = runtime._handleUserQuestion(questionRequest([approval(true)]), () => native.promise);
  const card = runtime._currentQuestionPayload();
  const result = { answers: [{ id: 'cua-app-access', selected: [reject] }] };
  native.resolve(result);
  assert.equal(await answer, result);
  assert.equal(runtime._currentQuestionPayload(), null);
  assert.throws(() => runtime._answerOverlayQuestion({ ...card, decision: 'approve' }), /没有等待确认/);
});

test('answering in the overlay dismisses the native listener without canceling the operation', async () => {
  const runtime = mockRuntime();
  const caller = new AbortController();
  const request = questionRequest([approval(true)], caller.signal);
  let nativeDismissed = false;
  const answer = runtime._handleUserQuestion(request, () => {
    const nativeSignal = request.signal;
    assert.notEqual(nativeSignal, caller.signal);
    return new Promise((_, reject) => nativeSignal.addEventListener('abort', () => {
      nativeDismissed = true;
      reject(nativeSignal.reason);
    }, { once: true }));
  });
  await Promise.resolve();
  submit(runtime, { decision: 'approve' });
  assert.deepEqual(await answer, { answers: [{ id: 'cua-app-access', selected: [approve] }] });
  assert.equal(nativeDismissed, true);
  assert.equal(caller.signal.aborted, false);
  assert.equal(request.signal, caller.signal);
});

test('native answerer still receives the request and host abort closes the overlay', async () => {
  const runtime = mockRuntime();
  const controller = new AbortController();
  const native = Promise.withResolvers();
  const answer = runtime._handleUserQuestion(questionRequest([approval(true)], controller.signal), () => native.promise);
  assert.ok(runtime._currentQuestionPayload());
  controller.abort();
  assert.equal(runtime._currentQuestionPayload(), null);
  native.reject(new Error('aborted'));
  await assert.rejects(answer, /aborted/);
});

test('regular questions retain free text and options in a batch that also contains approval', async () => {
  const runtime = mockRuntime();
  const standard = { id: 'normal', question: 'Which color?', options: [{ label: 'blue' }] };
  const answer = runtime._handleUserQuestion(questionRequest([standard, approval(false), { id: 'extra', question: 'Other?' }]), pending);
  const card = runtime._currentQuestionPayload();
  assert.equal(card.approval, undefined);
  assert.equal(card.allowCustom, true);
  assert.equal(card.allowSkip, true);
  assert.deepEqual(card.options, [{ label: 'blue', description: '' }]);
  submit(runtime, { custom: 'dark blue' });
  assert.equal(runtime._currentQuestionPayload().index, 2);
  submit(runtime, { decision: 'approve' });
  submit(runtime, { skip: true });
  assert.deepEqual(await answer, { answers: [
    { id: 'normal', selected: [], custom: 'dark blue' },
    { id: 'cua-app-access', selected: [approve] },
    { id: 'extra', selected: [] },
  ] });
});

test('existing tool approval retains its distinct allowed-once contract', async () => {
  const runtime = mockRuntime();
  const answer = runtime._handleApprovalRequest({ agent: { id: 's' }, toolName: 'Sample tool', reason: 'Run this?' }, pending);
  assert.equal(runtime._currentQuestionPayload().approval.allowLabel, '允许一次');
  submit(runtime, { decision: 'approve' });
  assert.equal(await answer, 'allowed-once');
});

test('invalid approval intent delegates to the host instead of adding free text', async () => {
  const runtime = mockRuntime();
  const broken = approval(true);
  broken.intent.approve = '';
  const fallback = { answers: [] };
  const answer = runtime._handleUserQuestion(questionRequest([broken]), () => fallback);
  assert.equal(runtime._currentQuestionPayload(), null);
  assert.equal(await answer, fallback);
});
