#!/usr/bin/env node
/**
 * Deterministic Mock ACP Agent for cross-browser E2E testing.
 * Implements the ACP JSON-RPC 2.0 stdio protocol used by `AcpSession`,
 * including real HTTP calls to Vibecools' built-in `/__vibecools/mcp` server.
 */
import readline from 'node:readline';

const MODELS = [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
];

const MODES = [
  { id: 'default', name: 'Default', description: 'Ask before edits and commands.' },
  { id: 'accept-edits', name: 'Accept edits', description: 'Approve file edits automatically.' },
  { id: 'auto', name: 'Auto', description: 'Approve safe actions automatically.' },
  { id: 'plan', name: 'Plan', description: 'Plan carefully before executing.' },
];

const SLASH_COMMANDS = [
  { name: 'plan', description: 'Create a step-by-step execution plan before editing.', input: { hint: '<goal>' } },
  { name: 'compact', description: 'Compact conversation context to save tokens.' },
  { name: 'review', description: 'Review current diff for bugs and regressions.', input: { hint: '[scope]' } },
  { name: 'test', description: 'Run project test suite and summarize failures.', input: { hint: '[filter]' } },
  { name: 'fix', description: 'Investigate and fix a failing test or runtime error.', input: { hint: '<error>' } },
  { name: 'explain', description: 'Explain how a file or symbol works.', input: { hint: '<path>' } },
];

let nextSessionCounter = 1;
let nextRpcId = 1000;
const sessions = new Map();
const pendingClientResponses = new Map();

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function sendUpdate(sessionId, update) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId, update },
  });
}

function requestClient(method, params) {
  const id = nextRpcId++;
  return new Promise((resolve, reject) => {
    pendingClientResponses.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function callMcpTool(mcpUrl, name, args = {}) {
  if (!mcpUrl) throw new Error('No MCP URL configured in session');
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.message || 'MCP error');
  }
  return json.result;
}

function extractPromptInfo(prompt) {
  const blocks = Array.isArray(prompt) ? prompt : [];
  const texts = [];
  const resources = [];
  let imageCount = 0;

  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') {
      texts.push(b.text);
    } else if (b.type === 'resource_link') {
      resources.push(b.name || b.uri || 'file');
    } else if (b.type === 'image') {
      imageCount++;
    }
  }
  return { text: texts.join('\n').trim(), resources, imageCount };
}

async function runPrompt(id, params) {
  const sessionId = String(params.sessionId || '');
  const state = sessions.get(sessionId);
  if (!state) {
    sendError(id, -32602, `Unknown sessionId: ${sessionId}`);
    return;
  }

  state.cancelled = false;
  const { text, resources, imageCount } = extractPromptInfo(params.prompt);
  const mcpUrl = state.mcpUrl;

  try {
    if (text.includes('[slow]')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'Working slowly so queued messages or cancel can be tested...' },
      });
      const chunks = ['Slow ', 'stream ', 'part 1. ', 'Still ', 'working... ', 'Done!'];
      for (const chunk of chunks) {
        if (state.cancelled) {
          sendResult(id, { stopReason: 'cancelled' });
          return;
        }
        sendUpdate(sessionId, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: chunk },
        });
        await delay(320);
      }
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[plan]')) {
      const longCmd =
        'pnpm exec playwright test tests/e2e/very-long-command-name-that-should-stay-strictly-single-line-in-collapsed-activity-indicator.spec.ts --project=chromium';
      sendUpdate(sessionId, {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Inspect page layout', status: 'in_progress', priority: 'high' },
          { content: 'Verify single-line activity indicator', status: 'pending', priority: 'medium' },
        ],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_long_1',
        name: 'run_command',
        title: `Running ${longCmd}`,
        kind: 'execute',
        rawInput: { command: longCmd },
        status: 'in_progress',
      });
      await delay(250);
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_long_1',
        status: 'completed',
        rawOutput: { stdout: 'All checks passed' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Inspect page layout', status: 'completed', priority: 'high' },
          { content: 'Verify single-line activity indicator', status: 'completed', priority: 'medium' },
        ],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Plan executed and verified.' },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[permission]')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_perm_1',
        name: 'run_shell',
        title: 'Run shell command: echo vibecools',
        kind: 'execute',
        rawInput: { command: 'echo vibecools' },
        status: 'in_progress',
      });
      const resp = await requestClient('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId: 'tc_perm_1',
          title: 'Run shell command: echo vibecools',
          kind: 'execute',
          rawInput: { command: 'echo vibecools' },
        },
        options: [
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
        ],
      });
      const outcome = resp?.outcome || {};
      const decision =
        outcome.outcome === 'selected' ? `selected:${outcome.optionId}` : 'cancelled';
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_perm_1',
        status: outcome.optionId === 'allow_once' ? 'completed' : 'failed',
        rawOutput: { decision },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `Permission outcome: ${decision}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const clickMatch = text.match(/\[mcp:click\s+([^\]]+)\]/);
    if (clickMatch) {
      const selector = clickMatch[1].trim();
      const mcpRes = await callMcpTool(mcpUrl, 'page_click', { selector });
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP click result: ${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:snapshot]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'page_snapshot', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP snapshot:\n${summary.slice(0, 600)}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:tabs]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'page_list_tabs', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP tabs:\n${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:history]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'vibecools_get_history', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP history:\n${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    // Default echo reply with Markdown + metadata
    const metaBits = [];
    if (resources.length) metaBits.push(`files:[${resources.join(',')}]`);
    if (imageCount > 0) metaBits.push(`images:${imageCount}`);
    const suffix = metaBits.length ? ` (${metaBits.join(' ')})` : '';
    const reply = `**Mock reply** [${state.model}]: ${text}${suffix}`;

    sendUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: reply },
    });
    sendUpdate(sessionId, {
      sessionUpdate: 'usage_update',
      used: 1200,
      size: 128000,
    });
    sendResult(id, { stopReason: 'end_turn' });
  } catch (err) {
    sendUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `Mock agent error: ${err instanceof Error ? err.message : String(err)}` },
    });
    sendResult(id, { stopReason: 'end_turn' });
  }
}

function handleMessage(msg) {
  // Response to an outgoing request (e.g. session/request_permission)
  if (msg.id !== undefined && !msg.method) {
    const pending = pendingClientResponses.get(msg.id);
    if (pending) {
      pendingClientResponses.delete(msg.id);
      if (msg.error) pending.reject(new Error(msg.error.message || 'Client RPC error'));
      else pending.resolve(msg.result || {});
    }
    return;
  }

  const { id, method, params = {} } = msg;

  if (method === 'initialize') {
    sendResult(id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: true, load: true },
      },
      agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
    });
    return;
  }

  if (method === 'session/new' || method === 'session/resume' || method === 'session/load') {
    const sid =
      (method === 'session/resume' || method === 'session/load') && typeof params.sessionId === 'string'
        ? params.sessionId
        : `mock_sess_${nextSessionCounter++}`;
    const mcpServers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
    const mcpUrl = mcpServers[0]?.url || null;
    const prev = sessions.get(sid);
    const state = prev || {
      sessionId: sid,
      model: MODELS[0].modelId,
      mode: 'default',
      mcpUrl,
      cancelled: false,
    };
    state.mcpUrl = mcpUrl || state.mcpUrl;
    sessions.set(sid, state);

    sendResult(id, {
      sessionId: sid,
      models: {
        currentModelId: state.model,
        availableModels: MODELS,
      },
      modes: {
        currentModeId: state.mode,
        availableModes: MODES,
      },
    });

    // Push slash commands shortly after session creation
    setTimeout(() => {
      sendUpdate(sid, {
        sessionUpdate: 'available_commands_update',
        availableCommands: SLASH_COMMANDS,
      });
    }, 15);
    return;
  }

  if (method === 'session/set_model') {
    const state = sessions.get(params.sessionId);
    if (state && typeof params.modelId === 'string') {
      state.model = params.modelId;
    }
    sendResult(id, {});
    return;
  }

  if (method === 'session/set_mode') {
    const state = sessions.get(params.sessionId);
    if (state && typeof params.modeId === 'string') {
      state.mode = params.modeId;
    }
    sendResult(id, {});
    return;
  }

  if (method === 'session/cancel') {
    const state = sessions.get(params.sessionId);
    if (state) state.cancelled = true;
    if (id !== undefined) sendResult(id, {});
    return;
  }

  if (method === 'session/prompt') {
    void runPrompt(id, params);
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleMessage(JSON.parse(trimmed));
  } catch {
    // ignore malformed input
  }
});
