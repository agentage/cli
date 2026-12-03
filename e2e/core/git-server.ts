/**
 * A loopback git smart-HTTP server: `git http-backend` as CGI over the bare repos of
 * `src/test/git-repos.ts`. A private repo answers 401 without its credential, as GitHub does; a
 * forbidden one answers 403; an unknown repo is the backend's own 404. Each request is logged with whether it
 * carried an Authorization header, never its value.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';

export interface GitRequest {
  path: string;
  auth: boolean;
  status: number;
}

export interface GitServer {
  url: string;
  requests: GitRequest[];
  // `owner/repo` -> the one Basic credential it takes; 403 for every request when `forbidden`.
  locked: Map<string, string>;
  forbidden: Set<string>;
  close: () => Promise<void>;
}

const BACKEND = join(
  execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
  'git-http-backend'
);

const repoOf = (path: string): string =>
  (/^\/([^/]+\/[^/]+?)\.git(\/|$)/.exec(path)?.[1] ?? '').toLowerCase();

const header = (req: IncomingMessage, name: string): string => String(req.headers[name] ?? '');

const cgiEnv = (root: string, req: IncomingMessage, url: URL): NodeJS.ProcessEnv => ({
  PATH: process.env['PATH'],
  HOME: root,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_PROJECT_ROOT: root,
  GIT_HTTP_EXPORT_ALL: '1',
  REQUEST_METHOD: req.method ?? 'GET',
  PATH_INFO: decodeURIComponent(url.pathname),
  QUERY_STRING: url.search.slice(1),
  CONTENT_TYPE: header(req, 'content-type'),
  REMOTE_ADDR: '127.0.0.1',
  ...(req.headers['content-length'] && { CONTENT_LENGTH: header(req, 'content-length') }),
  ...(req.headers['content-encoding'] && {
    HTTP_CONTENT_ENCODING: header(req, 'content-encoding'),
  }),
  // Protocol v2 lets a client fetch a commit by its sha, as GitHub does.
  ...(req.headers['git-protocol'] && { HTTP_GIT_PROTOCOL: header(req, 'git-protocol') }),
});

const headEnd = (buf: Buffer): { at: number; size: number } | null => {
  const crlf = buf.indexOf('\r\n\r\n');
  if (crlf >= 0) return { at: crlf, size: 4 };
  const lf = buf.indexOf('\n\n');
  return lf >= 0 ? { at: lf, size: 2 } : null;
};

type Fields = [string, string][];

const fieldsOf = (head: Buffer): Fields =>
  head
    .toString()
    .split(/\r?\n/)
    .map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]);

const statusOf = (fields: Fields): number => {
  const status = Number(fields.find(([k]) => k.toLowerCase() === 'status')?.[1].split(' ')[0]);
  return Number.isInteger(status) && status > 0 ? status : 200;
};

// The CGI's `Status:` and headers, then its body streamed as it comes.
const relay = (child: ChildProcess, res: ServerResponse, log: GitRequest): void => {
  let head: Buffer = Buffer.alloc(0);
  child.stdout?.on('data', (chunk: Buffer) => {
    if (res.headersSent) return void res.write(chunk);
    head = Buffer.concat([head, chunk]);
    const end = headEnd(head);
    if (!end) return;
    const fields = fieldsOf(head.subarray(0, end.at));
    log.status = statusOf(fields);
    res.writeHead(
      log.status,
      Object.fromEntries(fields.filter(([k]) => k.toLowerCase() !== 'status'))
    );
    res.write(head.subarray(end.at + end.size));
  });
  child.on('close', () => res.end());
};

const refuse = (res: ServerResponse, log: GitRequest, status: 401 | 403): void => {
  log.status = status;
  res.writeHead(status, status === 401 ? { 'WWW-Authenticate': 'Basic realm="git"' } : {});
  res.end();
};

interface State {
  root: string;
  requests: GitRequest[];
  locked: Map<string, string>;
  forbidden: Set<string>;
  children: Set<ChildProcess>;
}

// One request: logged, refused when the repo is locked and the credential is not its own.
const serve = (state: State) => (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const log = { path: url.pathname, auth: !!req.headers.authorization, status: 0 };
  state.requests.push(log);
  if (state.forbidden.has(repoOf(url.pathname))) return refuse(res, log, 403);
  const want = state.locked.get(repoOf(url.pathname));
  if (want && header(req, 'authorization') !== `Basic ${want}`) return refuse(res, log, 401);
  const child = spawn(BACKEND, [], { env: cgiEnv(state.root, req, url) });
  state.children.add(child);
  child.on('close', () => state.children.delete(child));
  req.pipe(child.stdin);
  relay(child, res, log);
};

export const startGitServer = async (root: string): Promise<GitServer> => {
  const state: State = {
    root,
    requests: [],
    locked: new Map(),
    forbidden: new Set(),
    children: new Set(),
  };
  const server = createServer(serve(state));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const close = async (): Promise<void> => {
    for (const child of state.children) child.kill('SIGKILL');
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  };
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, ...state, close };
};
