import type { PartFailure, PartResult } from '@agentage/extension/internal';
import { NotAllowedError } from '../../lib/auth/auth-errors.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { CliError } from '../../lib/json-output.js';

export interface Asked {
  // The tool, or tools/list.
  what: string;
  url: string;
  scope: string;
}

const failureOf = (failure: PartFailure, { what, url, scope }: Asked): Error => {
  if (failure.kind === 'rpc_error') return new Error(`${what}: ${failure.error.message}`);
  if (failure.kind === 'refused') return new NotAllowedError(failure.scope ?? scope);
  if (failure.kind === 'timeout') return new CliError('timeout', `${what}: ${url} did not answer`);
  if (failure.kind === 'unreachable')
    return new CliError('network_unavailable', `${what}: ${url} is not reachable`);
  return new Error(`${what}: ${url} gave no usable answer (${failure.kind})`);
};

export const valueOf = <T>(result: PartResult<T>, asked: Asked): T => {
  if (!result.ok) throw failureOf(result, asked);
  return result.value;
};

const textOf = (content: unknown): string =>
  (Array.isArray(content) ? content : [])
    .flatMap((part: unknown) =>
      isRecord(part) && typeof part['text'] === 'string' ? [part['text']] : []
    )
    .join('\n');

const messageIn = ({ structuredContent, content }: Record<string, unknown>): string => {
  const error = isRecord(structuredContent) ? structuredContent['error'] : undefined;
  if (isRecord(error) && typeof error['message'] === 'string') return error['message'];
  return textOf(content) || 'the tool failed';
};

// The data of one tool result: a failed call is an error with the words of the tool.
export const dataOf = (
  result: Record<string, unknown>,
  { what }: Asked
): Record<string, unknown> => {
  if (result['isError'] === true) throw new Error(`${what}: ${messageIn(result)}`);
  const { structuredContent } = result;
  if (isRecord(structuredContent)) return structuredContent;
  throw new Error(`${what}: the answer has no data`);
};
