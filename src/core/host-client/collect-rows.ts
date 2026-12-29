import { isRecord } from '../../lib/fs/json-file.js';
import { type ExtensionClient, type ToolArgs } from './extension-client.js';

export type HostRow = Record<string, unknown>;

export interface RowPage {
  rows: HostRow[];
  // More rows exist after the last one.
  nextCursor?: string;
}

export interface RowQuery {
  tool: string;
  args: ToolArgs;
  // The key of the answer that holds the rows.
  key: string;
  limit: number;
}

// The most rows a tool of a host gives in one page.
export const PAGE_MAX = 1000;

const cursorIn = (data: Record<string, unknown>): string | undefined => {
  const meta = isRecord(data['meta']) ? data['meta'] : {};
  const cursor = data['nextCursor'] ?? meta['nextCursor'];
  return typeof cursor === 'string' ? cursor : undefined;
};

const pageOf = (data: Record<string, unknown>, { tool, key }: RowQuery): RowPage => {
  const rows = data[key];
  if (!Array.isArray(rows)) throw new Error(`${tool}: the answer has no ${key}`);
  return { rows: rows.filter(isRecord), nextCursor: cursorIn(data) };
};

// Follows the cursor until `limit` rows are here or the tool has no more.
export const collectRows = async (client: ExtensionClient, query: RowQuery): Promise<RowPage> => {
  const rows: HostRow[] = [];
  let cursor: string | undefined;
  let page: RowPage;
  do {
    const limit = Math.min(query.limit - rows.length, PAGE_MAX);
    const args = { ...query.args, limit, ...(cursor !== undefined && { cursor }) };
    page = pageOf(await client.callTool(query.tool, args), query);
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== undefined && page.rows.length > 0 && rows.length < query.limit);
  return { rows, ...(cursor !== undefined && { nextCursor: cursor }) };
};
