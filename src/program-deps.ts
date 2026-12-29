import { agentDeps, runAgentList } from './commands/agent/agent.js';
import { runAgentRun } from './commands/agent/agent-run.js';
import { runAgentRuns } from './commands/agent/agent-runs.js';
import { runAgentShow } from './commands/agent/agent-show.js';
import { runAuthToken } from './commands/auth/token.js';
import { type SetupDeps } from './commands/auth/setup.js';
import { runDaemonRestart, runDaemonStatus, runDaemonStop } from './commands/daemon/daemon.js';
import { runConfigGet } from './commands/config/config-get.js';
import { runConfigList } from './commands/config/config-list.js';
import { runConfigSet, runConfigUnset } from './commands/config/config-set.js';
import { runDaemonStart } from './commands/daemon/start.js';
import { cliInstaller, npmNewest } from './commands/daemon/installer.js';
import { moveBeforeStart } from './commands/daemon/move.js';
import { runDaemon } from './commands/daemon/run.js';
import { signedInAccount } from './commands/extension/account.js';
import { runExtensionBuild, runExtensionCheck } from './commands/extension/build.js';
import { runExtensionCreate } from './commands/extension/create.js';
import { runExtensionDoctor } from './commands/extension/doctor.js';
import { readHidden, runConfigure, stdinInput } from './commands/extension/configure.js';
import { runEnabled, runInstall, runRemove, terminalIo } from './commands/extension/lifecycle.js';
import { runList, runUpdate as runExtensionUpdate } from './commands/extension/lifecycle-list.js';
import { loadKitTool } from './commands/extension/kit-tool.js';
import { runMarketAdd, runMarketList, runMarketRemove } from './commands/extension/market.js';
import { runRelease } from './commands/extension/release.js';
import { runExtensionTypes } from './commands/extension/types.js';
import { runExtensionSetup } from './commands/extension/setup.js';
import { reporting, reportInstallations } from './commands/extension/report.js';
import { localUpDeps, runLocalUp } from './commands/extension/up-run.js';
import { runExtensionDown, runExtensionToken, runExtensionUp } from './commands/extension/up.js';
import { runLogs } from './commands/logs/logs.js';
import { runStatus, statusDeps } from './commands/status/status.js';
import { runUpdate, cliStepDeps } from './commands/update/update.js';
import { runUpdateChild, type ExtensionStepDeps } from './commands/update/update-extensions.js';
import { prepareManifest, prepareNpm } from './core/installer/npm.js';
import { ensureSignedIn, signOut } from './lib/auth/sign-in.js';
import { ensureDaemon } from './lib/daemon/daemon-client.js';
import { daemonOff } from './lib/daemon/daemon-file.js';
import { sealOffLine } from './lib/daemon/daemon-health.js';
import { hostClient } from './lib/daemon/host-client.js';
import { listMarket, openMarket } from './lib/net/market.js';
import { npmStep } from './lib/market/repo-build.js';
import { runGit } from './lib/market/repo-git.js';
import { hasMarketExtensions } from './core/loader/installed.js';
import { readMarkets } from './lib/market/repo-markets-file.js';
import { noSiteMarket, npmFallbackLine } from './lib/net/market-error.js';
import { siteFqdn } from './lib/net/origins.js';
import { refreshUpdateCache, updateHint } from './lib/update/update-cache.js';
import { type ProgramDeps } from './program.js';

const setupDeps: SetupDeps = {
  ensureSignedIn: (signInOpts) => ensureSignedIn(signInOpts),
  signOut: () => signOut(),
  printStatus: (opts) => runStatus(opts, statusDeps(false)),
  startDaemon: () => ensureDaemon(),
};

// What setup reaches: npm, and the account when signed in.
const editDeps = { npm: () => prepareNpm(), account: signedInAccount };

const installer = () =>
  cliInstaller({
    npm: () => prepareNpm(),
    manifest: () => prepareManifest(),
    market: () => openMarket(),
    repo: { git: runGit(), step: npmStep() },
  });

// This machine's repo markets: git with the user's own credentials, markets.json.
const repo = { git: runGit(), markets: () => readMarkets() };

// The site market lists the id; an outage is its error, as an install without repo markets has it.
const siteKnows = async (id: string): Promise<boolean> => {
  const market = openMarket();
  if (await market.latest(id)) return true;
  const down = market.down();
  if (down && !noSiteMarket(down)) throw down;
  return false;
};

// The daemon is started on request by every lifecycle command.
const lifecycle = { host: async () => hostClient(await ensureDaemon()) };
const configDeps = () => ({ ...lifecycle, input: stdinInput(readHidden) });
const listDeps = {
  ...lifecycle,
  available: () => listMarket(),
  market: () => openMarket(),
  npmNewest: npmNewest(() => prepareManifest()),
  repo,
};

const extensionStep: ExtensionStepDeps = {
  present: hasMarketExtensions,
  // Unwrapped: the step sends the one report itself, and none with --check.
  inProcess: (opts) => runExtensionUpdate(opts, listDeps),
  child: (opts) => runUpdateChild(opts),
  daemonOff: () => daemonOff(),
  report: (when) => reportInstallations(when),
  log: (msg) => console.log(msg),
};

// After a bare-id install: the line when npm resolved it (no market, or one without the id).
const fromNpm = async (id: string, what: string): Promise<string | null> => {
  const market = openMarket();
  if (await market.latest(id)) return null;
  return npmFallbackLine(siteFqdn(), id, what, market.down());
};

const sealOff = async (): Promise<string | null> => sealOffLine(await ensureDaemon());

const hasMarket = async (id: string): Promise<boolean> => {
  const market = openMarket();
  await market.latest(id);
  return !noSiteMarket(market.down());
};

// The report goes out once the working copy runs, not only when up ends.
const upLocal = (dir: string | undefined, json: boolean) =>
  runLocalUp(dir, { ...localUpDeps, ready: () => reportInstallations() }, json);

export const defaultDeps: ProgramDeps = {
  setup: reporting(
    (opts) =>
      runExtensionSetup(opts, {
        ...setupDeps,
        ...editDeps,
        updateExtensions: () => runExtensionUpdate({}, listDeps),
        host: lifecycle.host,
      }),
    // Only a setup that changes the machine: --dry-run, --check, --profile and --disconnect do not.
    (opts) => !opts.dryRun && !opts.check && !opts.profile && !opts.disconnect
  ),
  status: (opts) => runStatus(opts),
  update: (opts) => runUpdate(opts, { ...cliStepDeps, extensions: extensionStep }),
  authToken: (opts) => runAuthToken(opts),
  extensionInstall: reporting((opts) =>
    runInstall(opts, { ...lifecycle, fromNpm, hasMarket, sealOff, repo: { repo, siteKnows } })
  ),
  extensionRemove: reporting((opts) => runRemove(opts, { ...lifecycle, io: terminalIo() })),
  extensionList: (opts) => runList(opts, listDeps),
  extensionUpdate: reporting((opts) => runExtensionUpdate(opts, listDeps)),
  extensionEnabled: reporting(({ id, enabled }) => runEnabled(id, enabled, lifecycle)),
  extensionConfigure: (opts) => runConfigure(opts, { ...lifecycle, input: stdinInput(readHidden) }),
  extensionDoctor: (opts) => runExtensionDoctor(opts),
  extensionCreate: (opts) => runExtensionCreate(opts),
  extensionCheck: (opts) => runExtensionCheck(opts),
  extensionBuild: (opts) => runExtensionBuild(opts),
  extensionRelease: (opts) => runRelease(opts),
  extensionUp: reporting((opts) => runExtensionUp(opts, loadKitTool, upLocal)),
  extensionDown: reporting((opts) => runExtensionDown(opts)),
  extensionToken: (opts) => runExtensionToken(opts),
  extensionTypes: (opts) => runExtensionTypes(opts),
  agent: {
    list: (opts) => runAgentList(opts, agentDeps),
    run: (opts) => runAgentRun(opts, agentDeps),
    runs: (opts) => runAgentRuns(opts, agentDeps),
    show: (opts) => runAgentShow(opts, agentDeps),
  },
  logs: (opts) => runLogs(opts),
  market: {
    add: (opts) => runMarketAdd(opts, repo),
    list: (opts) => runMarketList(opts, repo),
    remove: (opts) => runMarketRemove(opts),
  },
  daemon: {
    start: reporting(() => runDaemonStart()),
    status: () => runDaemonStatus(),
    stop: () => runDaemonStop(),
    restart: reporting(() => runDaemonRestart()),
    run: () => runDaemon({ installer, before: () => moveBeforeStart() }),
  },
  config: {
    list: (opts) => runConfigList(opts, configDeps()),
    get: (opts) => runConfigGet(opts, configDeps()),
    set: (opts) => runConfigSet(opts, configDeps()),
    unset: (opts) => runConfigUnset(opts, configDeps()),
  },
  kitTool: loadKitTool,
  updateHint,
  refreshUpdateCache: () => refreshUpdateCache(),
  writeOut: (text) => void process.stdout.write(text),
  writeErr: (text) => void process.stderr.write(text),
};
