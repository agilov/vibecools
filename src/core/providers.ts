/**
 * Extensible Agent Client Protocol (ACP) provider registry.
 *
 * Currently ships with `agy` (`agy acp`). Adding Claude Code (`claude-agent-acp`)
 * or Codex (`codex-acp`) later only requires registering another `AcpProviderSpec`
 * here — the ACP JSON-RPC transport, tool cards, diffs, and interactive permission
 * UI remain completely provider-agnostic.
 */
export interface AcpProviderSpec {
  id: string;
  label: string;
  command: string;
  args: string[];
}

const PROVIDERS: Record<string, AcpProviderSpec> = {
  agy: {
    id: 'agy',
    label: 'Antigravity (agy)',
    command: process.env.AGY_BIN || 'agy',
    args: ['acp'],
  },
  // Future ACP adapters drop in here with zero session/UI changes:
  // claude: { id: 'claude', label: 'Claude Code', command: 'claude-agent-acp', args: [] },
  // codex:  { id: 'codex',  label: 'Codex',       command: 'codex-acp',        args: [] },
};

export function getAcpProvider(id = process.env.AGENT_PROVIDER || 'agy'): AcpProviderSpec {
  if (process.env.VIBECOOLS_TEST_AGENT) {
    return {
      id: 'mock',
      label: 'Mock ACP Agent (Test)',
      command: process.execPath,
      args: [process.env.VIBECOOLS_TEST_AGENT],
    };
  }
  return PROVIDERS[id] ?? PROVIDERS.agy;
}

export function listAcpProviders(): AcpProviderSpec[] {
  return Object.values(PROVIDERS);
}
