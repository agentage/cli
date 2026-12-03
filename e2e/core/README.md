# e2e/core - extension scenarios

Every test starts on a new machine; nothing survives between tests.

Each test is one requirement, written for a person: the title says what must hold and names the
command you would type; the body runs it, checks the exit code, the lines you would look for, and
the one file that proves it.

- `cli.ts` - the kit. `cli` is that new machine: its own config dir, HOME, npm cache and npm
  userconfig, its own loopback site and its own loopback npm registry serving
  `fixtures/extension-*` (packed once per worker, the only thing tests share). No environment
  switch turns extensions on: they always are.
  `cli.registry.url` is that registry; `cli.registry.publish('hello', '1.0.1')` publishes a copy
  of `fixtures/extension-hello` at that version to it mid-test (a third argument replaces fields
  of its `package.json`, e.g. `{ engines: { agentage: '^2' } }`), for that test only.
  `cli.profile({ extensions: { hello: '^1.0.0', world: '^1' } })` writes a profile file that sends
  `@agentage` to that registry and returns its path (short names expand to
  `@agentage/fixture-*`; `off` turns extensions off on this machine; `config` is the shared
  config by extension id). `cli.oldSetup(spec)` leaves the state a 0.51 `setup --profile` left
  (`profile.json` and the npm tree `current` names), built in the test process from
  `src/test/old-install.ts`, since the cli no longer installs that tree.
  `cli.run(`setup --profile ${path}`)` gives `{ code, stdout, stderr, lines }`, and
  `cli.run('hello', { AGENTAGE_TOKEN: 'aga_x' })` adds to the environment for that run (an
  undefined value unsets a variable); `cli.file()`, `cli.exists()` and `cli.list()` read the
  config dir, `cli.write()` and `cli.remove()` change it; `cli.fixture('hello', { from: 'to' })`
  copies `fixtures/extension-hello` outside the config dir, replacing text in its `package.json`,
  for `extension install <path>`; `anotherMachine(env)` makes another machine in the same test.
  `files.ts` holds the kit's config-dir, hash and fixture-copy helpers, `profiles.ts` the profile
  documents, `registry.ts` the test's registry and `publish`.
- `cli.git` is GitHub on loopback (`git.ts`, `git-server.ts`): `git http-backend` behind a test
  server, with each machine's own gitconfig (outside HOME) sending `https://github.com/` there by
  `insteadOf`; no git config of the developer is read. `cli.git.repo('acme/tools', { name, extensions:
{ 'extensions/x': 'x' }, tags: ['v1.0.0'], private: { user, token } })` pushes a repo whose
  manifest lists each folder (`'x'` is `cli.git.source('x')`, a copy of `fixtures/extension-source`
  as extension `x` with command `x-shout`; `{ id, folder }` lists any folder under any id);
  `manifest` writes the file as given (`null`: none). `repo.commit(files, tags)` adds a commit
  mid-test. A private repo answers 401 without its credential; `forbidden: true` answers 403;
  `cli.git.credential(user, token)` gives the machine's git a credential helper.
  `cli.git.requests()` lists each request (path, status, whether it carried Authorization).
- `test.use({ daemon: true })` gives `cli` a daemon on a free port from its worker's band
  (20000 to 31999, below the ephemeral range, never 4243); the test's end runs `daemon stop` for
  each machine, also after one fails, and fails if a process the daemon started is left
  (`daemon.ts`, by pid; `daemon-port.test.ts` checks the bands and the cleanup).
  `anotherMachine(await daemonEnv(env))` does the same for another machine.
- `cli.site` is the account the machine signs in to (`cli.signIn()` runs `setup --no-browser`
  through it), the same for every machine of the test: `cli.site.requests('/v1/profile')` lists
  what the CLI sent to the account routes (method, path, status, `ifMatch`, `ifNoneMatch`, `body`),
  `cli.site.store({ extensions: { hello: '^1.0.0' } })` stores a profile as another machine's push
  would and returns its etag, `cli.site.profile()` reads the stored one,
  `cli.site.conflict({ world: '^1' })` makes the next push meet another machine's push first,
  `cli.site.fail('profile')`, `cli.site.fail('machines', 'hang')` or `cli.site.fail('profile',
'missing')` makes a route answer 503, never, or 404 `NOT_FOUND` as an API without that route,
  and `cli.site.machines()` lists the registered machines. `site.ts` builds it over the
  stub's state (`e2e/stub/account.ts`, `profile.ts`, `machines.ts`).
- `setup.test.ts` (the profile file; the install is the daemon's, off here), `extension-doctor.test.ts`, `delegate.test.ts` (`agentage <extension command>`), `kit-extension.test.ts`
  (an extension built on the kit, linked in `machine.json`: `agentage ping`, `agentage probe
ping`, the name clash, `extension up`, `down` and `token` reaching the kit), `status.test.ts` (with a machine upgraded
  from 0.39: `setup` and `status` as before, plus the extension lines) - one `test.describe` per
  command; `plan.test.ts` - the plan: `setup --dry-run`, `setup --check`, the drift in
  `status`, integrity drift; `cloud.test.ts` - the profile in your account
  (pull, create, the account check); `machines.test.ts` - this
  machine in your account (register, seen, disconnected; failures change nothing);
  `platform-token.test.ts` - a site naming a platform (`cli.site.platform()`): the JWT PAT setup
  mints with the session, reuses, replaces and revokes. `market-repo*.test.ts` - repo markets
  (`extension market add | list | remove`, install, update, a private repo, a lost tree, and in
  `market-repo-safety.test.ts` a link out of the folder and the repo's `.npmrc`), on `cli.git`
  and a daemon of their own; `markets.ts` reads their files and scans them for a token in each
  form it can take (`market-repo-leaks.test.ts` checks the scan).

Run: `npm run build && npx playwright test e2e/core`. Every spec is `@offline`: loopback only, no
secrets.

`e2e/github/market-fixture.test.ts` is `@github`, not `@offline`: it runs the built cli against real
github.com and the private repo `agentage/market-fixture`, with a throwaway HOME and an empty git
config. It needs `MARKET_FIXTURE_TOKEN` (passed to the cli as `GH_TOKEN`) and fails without it;
its last test also proves that a stale `GH_TOKEN` falls back to git's own credential.
Run: `npm run build && MARKET_FIXTURE_TOKEN=$(gh auth token) npm run test:e2e -- --grep @github`.
No CI job runs it yet.
