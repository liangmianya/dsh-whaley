import assert from 'node:assert/strict';
import { test } from 'node:test';

const { VoicePilotRuntime } = await import(new URL('../lib/runtime.js', import.meta.url));

const question = {
  id: 'confirmed-card',
  header: 'Ask the user question',
  question: '这张提问卡片已弹出。请选择一项：',
  options: [
    { label: '卡片显示正常', description: '已看到问题，并确认卡片可用。' },
    { label: '只是测试', description: '收到即可，无需后续操作。' },
  ],
};
function runtime() {
  return Object.assign(Object.create(VoicePilotRuntime.prototype), {
    dshSessionId: 's', questionInteraction: null, _debug() {}, _broadcastState() {},
  });
}
function request(q, signal, extras) {
  return { agent: { id: 's' }, questions: [q], signal, ...extras };
}
function submit(rt, selections) {
  const { questionId, interactionId } = rt._currentQuestionPayload();
  rt._answerOverlayQuestion({ questionId, interactionId, ...selections });
}

test('question card exposes options with labels and descriptions', async () => {
  const rt = runtime();
  const answer = rt._handleUserQuestion(request(question, new AbortController().signal), () => new Promise(() => {}));
  const card = rt._currentQuestionPayload();
  assert.deepEqual(card.options, question.options);
  assert.equal(card.multiSelect, false);
  assert.equal(card.allowCustom, true);
  assert.equal(card.allowSkip, true);
  submit(rt, { selected: ['只是测试'] });
  assert.deepEqual(await answer, { answers: [{ id: question.id, selected: ['只是测试'] }] });
});

test('custom text keeps any selected option for both single and multi select', async () => {
  for (const multiSelect of [false, true]) {
    const rt = runtime();
    const answer = rt._handleUserQuestion(request({ ...question, multiSelect }, new AbortController().signal), () => new Promise(() => {}));
    submit(rt, { selected: question.options.map(({ label }) => label), custom: '  其他回答  ' });
    const selected = multiSelect ? question.options.map(({ label }) => label) : ['卡片显示正常'];
    assert.deepEqual(await answer, { answers: [{ id: question.id, selected, custom: '其他回答' }] });
  }
});

test('single select keeps only the first of multiple selected options', async () => {
  const rt = runtime();
  const answer = rt._handleUserQuestion(request(question, new AbortController().signal), () => new Promise(() => {}));
  submit(rt, { selected: ['卡片显示正常', '只是测试'] });
  assert.deepEqual(await answer, { answers: [{ id: question.id, selected: ['卡片显示正常'] }] });
});

test('skip clears selection and custom text; unknown options are rejected', async () => {
  const rt = runtime();
  const answer = rt._handleUserQuestion(request(question, new AbortController().signal), () => new Promise(() => {}));
  assert.throws(() => submit(rt, { selected: ['不存在的选项'] }), /所选答案无效/);
  assert.throws(() => submit(rt, { selected: [], custom: '   ' }), /请选择一个答案或输入内容/);
  submit(rt, { selected: ['只是测试'], custom: '其他回答', skip: true });
  assert.deepEqual(await answer, { answers: [{ id: question.id, selected: [] }] });
});

test('answering a continuable question leaves its host-owned signal in place', async () => {
  const rt = runtime();
  const caller = new AbortController();
  const req = request(question, caller.signal, { wait: { timed: true } });
  const answer = rt._handleUserQuestion(req, () => {
    assert.equal(req.signal, caller.signal);
    return new Promise(() => {});
  });
  submit(rt, { selected: ['卡片显示正常'] });
  assert.deepEqual(await answer, { answers: [{ id: question.id, selected: ['卡片显示正常'] }] });
  assert.equal(caller.signal.aborted, false);
});
