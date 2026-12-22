import assert from 'node:assert/strict';
import { test } from 'node:test';

const { VoicePilotRuntime } = await import(new URL('../lib/runtime.js', import.meta.url));

function runtimeWith({ workspaceController, workspaces }) {
  const logs = [];
  const runtime = Object.create(VoicePilotRuntime.prototype);
  const services = {
    workspaceController,
    workspaceRegistry: workspaces === undefined ? undefined : { list: () => workspaces },
  };
  runtime.ctx = { get: name => services[name] };
  runtime._debug = message => logs.push(message);
  runtime.logs = logs;
  return runtime;
}

test('uses the default workspace returned by initializeDefault', async () => {
  const runtime = runtimeWith({
    workspaceController: { initializeDefault: async () => ({ workspace: { path: 'C:/default' } }) },
    workspaces: [{ title: 'other', path: 'C:/other' }],
  });
  assert.equal(await runtime._defaultWorkspacePath(), 'C:/default');
});

test('falls back to the first workspace when initializeDefault returns undefined (deleted default workspace)', async () => {
  const runtime = runtimeWith({
    workspaceController: { initializeDefault: async () => undefined },
    workspaces: [{ title: 'my-project', path: 'C:/my-project' }, { title: 'second', path: 'C:/second' }],
  });
  assert.equal(await runtime._defaultWorkspacePath(), 'C:/my-project');
  assert.ok(runtime.logs.some(line => /no default workspace/.test(line)));
});

test('falls back to the first workspace when initializeDefault throws and logs the failure', async () => {
  const runtime = runtimeWith({
    workspaceController: { initializeDefault: async () => { throw new Error('lookup failed'); } },
    workspaces: [{ title: 'my-project', path: 'C:/my-project' }],
  });
  assert.equal(await runtime._defaultWorkspacePath(), 'C:/my-project');
  assert.ok(runtime.logs.some(line => /initializeDefault failed: lookup failed/.test(line)));
});

test('prefers a workspace titled default-workspace over the first one', async () => {
  const runtime = runtimeWith({
    workspaceController: undefined,
    workspaces: [{ title: 'my-project', path: 'C:/my-project' }, { title: 'default-workspace', path: 'C:/default' }],
  });
  assert.equal(await runtime._defaultWorkspacePath(), 'C:/default');
});

test('throws a clear error only when no workspace exists at all', async () => {
  const runtime = runtimeWith({
    workspaceController: { initializeDefault: async () => undefined },
    workspaces: [],
  });
  await assert.rejects(runtime._defaultWorkspacePath(), /未找到可用的 DSH 工作区/);
});
