import * as realKit from '@agentage/extension/tool';
import { type KitTool } from '../commands/extension/kit-tool.js';
import { run, type ProgramDeps } from '../program.js';
import { output } from './config-dir.js';

export const notHere = async (): Promise<void> => {
  throw new Error('not part of these tests');
};

// The real kit reads the manifests and resolves the values; runCommand is the seam.
export const kitWith = (runCommand: unknown) => async () => ({ ...realKit, runCommand }) as KitTool;

// `agentage <args>` through the real program, with the kit tool given.
export const agentage = async (kit: Pick<ProgramDeps, 'kitTool'>, ...args: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const deps: ProgramDeps = {
    setup: notHere,
    status: async () => console.log('core status'),
    update: notHere,
    authToken: notHere,
    extensionInstall: notHere,
    extensionRemove: notHere,
    extensionList: notHere,
    extensionDoctor: notHere,
    extensionCheck: notHere,
    extensionCreate: notHere,
    extensionBuild: notHere,
    extensionRelease: notHere,
    extensionUp: notHere,
    extensionDown: notHere,
    extensionToken: notHere,
    extensionTypes: notHere,
    agent: { list: notHere, run: notHere, runs: notHere, show: notHere },
    logs: notHere,
    market: { add: notHere, list: notHere, remove: notHere },
    extensionUpdate: notHere,
    extensionEnabled: notHere,
    extensionConfigure: notHere,
    daemon: { start: notHere, status: notHere, stop: notHere, restart: notHere, run: notHere },
    config: { list: notHere, get: notHere, set: notHere, unset: notHere },
    updateHint: () => null,
    refreshUpdateCache: async () => undefined,
    writeOut: (text) => void out.push(text),
    writeErr: (text) => void err.push(text),
    ...kit,
  };
  let code = -1;
  const printed = await output(async () => {
    code = await run(['node', 'agentage', ...args], deps);
  });
  return { code, out: out.join(''), err: err.join(''), lines: printed.lines };
};
