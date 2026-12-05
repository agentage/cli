/**
 * The account side of the loopback site, as a test reads and changes it: what the CLI sent to
 * /v1/profile and /v1/machines, the profile the account holds, and the account misbehaving.
 */
import {
  type StubMachine,
  type StubRequest,
  type StubSite,
  type StubState,
} from '../stub/auth-server.js';

export interface Site {
  // What the CLI sent to the account routes starting with `path`, oldest first.
  requests: (path?: string) => StubRequest[];
  // From now on the route answers 503, never answers ('hang'), or is not there ('missing': 404).
  fail: (route: 'profile' | 'machines', how?: '503' | 'hang' | 'missing') => void;
  machines: () => StubMachine[];
  // From now on the site's discovery names a platform taking only JWT PATs (stub/platform.ts).
  platform: (expiresInS?: number, base?: StubState['platform']['base']) => StubState['platform'];
}

export const siteOf = ({ state }: StubSite): Site => ({
  requests: (path = '/v1/') => state.requests.filter((r) => r.path.startsWith(path)),
  fail: (route, how = '503') => void (state.account.modes[route] = how),
  machines: () => [...state.account.machines.values()],
  platform: (expiresInS = 30 * 86_400, base: StubState['platform']['base'] = 'platform') =>
    Object.assign(state.platform, { on: true, expiresInS, base }),
});
