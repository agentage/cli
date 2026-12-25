import { read } from '../../lib/daemon/agent-client.js';
import { isRecord } from '../../lib/fs/json-file.js';

export interface Engine {
  provider: string;
  ready: boolean;
  problem?: string;
}

const NAMES: Record<string, string> = {
  copilot: 'Copilot sign-in',
  'own-key': 'your own key',
  local: 'local model',
  host: 'host model',
  fake: 'test engine',
};

// The engine is one for the host, so any extension with agents gives it; none from an older daemon.
export const engineOf = async (port: number, agent?: string): Promise<Engine | undefined> => {
  if (!agent) return undefined;
  const body = await read(port, `/agent/${agent.split('/')[0]}`).catch(() => undefined);
  const meta = body?.['meta'];
  const engine = isRecord(meta) ? meta['engine'] : undefined;
  if (!isRecord(engine) || typeof engine['provider'] !== 'string') return undefined;
  return engine as unknown as Engine;
};

export const engineLine = ({ provider, ready, problem }: Engine): string => {
  const state = ready ? 'ready.' : `not ready${problem ? `: ${problem}` : '.'}`;
  return `Engine: ${Object.hasOwn(NAMES, provider) ? NAMES[provider] : provider}, ${state}`;
};
