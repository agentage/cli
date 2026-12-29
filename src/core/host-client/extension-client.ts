import type { PartClient, PartTarget } from '@agentage/extension/internal';
import { type ExtensionAccess } from '../../lib/auth/extension-access.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { VERSION } from '../../utils/version.js';
import { dataOf, valueOf } from './tool-answer.js';

export type ToolArgs = Record<string, unknown>;

export interface HostTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

// The MCP tools of one extension on its host.
export interface ExtensionClient {
  listTools: () => Promise<HostTool[]>;
  callTool: (name: string, args: ToolArgs) => Promise<Record<string, unknown>>;
}

export type Part = { client: PartClient; target: PartTarget };
type OpenPart = (id: string, host: string) => Promise<Part>;

// A page of 1,000 rows comes twice in one answer, as text and as data.
const LIMITS = { listMs: 30_000, callMs: 30_000, answerBytes: 32 * 1024 * 1024 };

// Loaded on use: startup never imports the kit.
const kitPart: OpenPart = async (id, host) => {
  const { createPartClient, partTargetAt } = await import('@agentage/extension/internal');
  const client = createPartClient({ version: VERSION, limits: LIMITS });
  return { client, target: partTargetAt(id, host) };
};

const isTool = (tool: unknown): tool is HostTool =>
  isRecord(tool) && typeof tool['name'] === 'string';

export const extensionClient = async (
  id: string,
  { host, scope, token }: ExtensionAccess,
  open: OpenPart = kitPart
): Promise<ExtensionClient> => {
  const { client, target } = await open(id, host);
  const asked = (what: string) => ({ what, url: target.url, scope });
  return {
    listTools: async () => {
      const result = await client.listTools(target, await token());
      return valueOf(result, asked('tools/list')).filter(isTool);
    },
    callTool: async (name, args) => {
      const result = await client.callTool(target, await token(), name, args);
      return dataOf(valueOf(result, asked(name)), asked(name));
    },
  };
};
