/** Host half of Whaley. The browser half owns the cockpit UI and microphone. */
import { VoicePilotRuntime } from './lib/runtime.js';

// Wait for the listening web server, agent/session services, credential store and
// workspace registry before registering routes or creating conversations. Without
// explicit injection a fresh DSH startup can apply this plugin before those
// services exist, leaving the browser talking to a missing Host backend.
export const inject = ['webServer', 'agents', 'sessionController', 'credentials', 'workspaceRegistry', 'workspaceController', 'llm', 'agentDefaultModel', 'subprocess'];

// Profile recomposition creates a fresh runtime and launches its overlay companion.
export function apply(ctx) {
  const runtime = new VoicePilotRuntime(ctx);
  runtime.start();
  ctx.effect(() => () => runtime.dispose());
}
