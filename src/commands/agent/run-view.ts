import { type RunEvent } from '../../lib/daemon/agent-client.js';
import { isRecord } from '../../lib/fs/json-file.js';
import { duration } from './run-format.js';

export const ENDS = ['run.completed', 'run.failed', 'run.cancelled', 'run.expired'];

export const whyOf = ({ error, message, limit }: RunEvent): string =>
  [error, message, limit && `the ${String(limit)} limit`].filter(Boolean).join(': ');

// Who gets the prompt and the text that the agent reads, by model provider.
const GOES: Record<string, string> = {
  copilot: 'go to GitHub Copilot',
  'own-key': 'go to the model provider of your key',
  local: 'stay on this machine',
  host: 'go to the model provider of the host',
  fake: 'go nowhere',
};

const vendorText = (provider: string, name: unknown): string => {
  if (!provider) return '';
  const goes = Object.hasOwn(GOES, provider) ? GOES[provider] : `go to ${provider}`;
  const note = provider === 'fake' ? 'test engine' : name;
  const tail = note ? ` (${String(note)})` : '';
  return ` The prompt and the text that it reads ${goes}${tail}.`;
};

const placeLines = (agent: string, { where, model }: RunEvent): string[] => {
  const used = isRecord(model) ? model : {};
  const provider = typeof used['provider'] === 'string' ? used['provider'] : '';
  const place = where === 'cloud' ? 'in the cloud' : 'on this machine';
  const own = where !== 'cloud' && ['copilot', 'own-key', 'local'].includes(provider);
  const first = `  ${agent} runs ${place}.${vendorText(provider, used['name'])}`;
  return own ? [first, '  No text goes to agentage.'] : [first];
};

const argOf = (args: unknown): string => {
  if (!isRecord(args)) return '';
  if (typeof args['query'] === 'string') return JSON.stringify(args['query']);
  if (typeof args['path'] === 'string') return args['path'];
  return JSON.stringify(args);
};

const toolLine = (start: RunEvent | undefined, done: RunEvent): string => {
  const tool = String(start?.['tool'] ?? done['call']).padEnd(13);
  const failed = done['ok'] === false ? '  failed' : '';
  return `  ${tool}  ${argOf(start?.['args']).padEnd(38)}  ${duration(done['ms'] ?? 0)}${failed}`;
};

// `live` is false for a run that is only read.
export const runView = (agent: string, write: (text: string) => void, live = true) => {
  const calls = new Map<unknown, RunEvent>();
  let run = '';
  let midLine = false;
  let streamed = false;
  const line = (text: string): void => {
    write(`${midLine ? '\n' : ''}${text}\n`);
    midLine = false;
  };
  const delta = (event: RunEvent): void => {
    const text = String(event['text'] ?? '');
    write(text);
    streamed = true;
    midLine = !text.endsWith('\n');
  };
  const message = (event: RunEvent): void => {
    if (!streamed) delta(event);
    if (midLine) write('\n');
    midLine = streamed = false;
  };
  const summary = ({ type, usage }: RunEvent): void => {
    const { turns = 0, toolCalls = calls.size, credits = 0 } = isRecord(usage) ? usage : {};
    const counts = `${turns} turns  ${toolCalls} tool calls  ${credits} credits`;
    line(`${run}  ${type.slice('run.'.length)}  ${counts}`);
  };
  const handlers: Record<string, (event: RunEvent) => void> = {
    'run.started': (e) => {
      run = String(e['run'] ?? '');
      for (const text of placeLines(agent, e)) line(text);
    },
    'tool.started': (e) => void calls.set(e['call'], e),
    'tool.completed': (e) => line(toolLine(calls.get(e['call']), e)),
    'message.delta': delta,
    message,
    'input.required': (e) => {
      const hint = live ? '; Ctrl-C cancels the run' : '';
      line(`  waits for a ${String(e['kind'])}${hint}`);
    },
    ...Object.fromEntries(ENDS.map((type) => [type, summary])),
  };
  return (event: RunEvent): void => {
    if (Object.hasOwn(handlers, event.type)) handlers[event.type]?.(event);
  };
};
