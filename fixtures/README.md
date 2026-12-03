# fixtures

Test-only extension packages used by the unit and e2e suites. Never published; each is scoped
`@agentage/fixture-*`. The e2e registry packs every `extension-*` folder with `npm pack` and serves
it on loopback, so `setup --profile` installs them the way it installs real extensions; the unit
kit (`src/test/config-dir.ts`) copies them into hand-placed trees.

| Fixture                | `agentage.id` | What it covers                                                                                                                                                                                                                                            |
| ---------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extension-hello`      | `hello`       | `configuration.greeting` (default "hello"); command `hello` prints `hello from hello`, `hello --previous` prints `previous version: <ctx.previousVersion or none>`; logs what it sees of `AGENTAGE_TOKEN` and `previousVersion`; returns `{ greet }`      |
| `extension-world`      | `world`       | peer-depends on `@agentage/fixture-hello`; `ctx.use('hello').greet()`, typed by the `ExtensionApis` entry in `apis.d.ts`; command `world`                                                                                                                 |
| `extension-throws`     | `throws`      | prints a line, then `register` throws `Error('boom')`                                                                                                                                                                                                     |
| `extension-slow`       | `slow`        | `register` never resolves (e2e sets `AGENTAGE_REGISTER_TIMEOUT_MS=500`)                                                                                                                                                                                   |
| `extension-secret`     | `secret`      | declares `configuration.token` with `secret: true` and a `description`, and `configuration.access` with `enum: ["read", "write"]`                                                                                                                         |
| `extension-old-engine` | `oldengine`   | `engines.agentage: "^0.1"`, never matches the extension API                                                                                                                                                                                               |
| `extension-dup-id`     | `hello`       | claims the same id as `extension-hello`                                                                                                                                                                                                                   |
| `extension-probe`      | `probe`       | kit-shaped (`agentage.parts`, `engines.agentage: "^0.2"` over the kit): command `ping [msg]` from `cli.js`'s `create`, printing `pong` or `pong <msg>`                                                                                                    |
| `extension-pong`       | `pong`        | kit-shaped: commands `ping` (taken by probe when installed after it) and `status` (a core command), so both run only as `agentage pong <command>`                                                                                                         |
| `extension-keeper`     | `keeper`      | kit-shaped owner: setting `color` and secret `token` shared to read, `shared.userNickName`, database `notes` (one migration, row `first`) shared to read; command `note <text>` adds a row and prints `color=<color> notes=<count>`                       |
| `extension-reader`     | `reader`      | kit-shaped consumer: declares `shared.userNickName`, uses `keeper.color`, `keeper.token` and `keeper.notes`; command `read` prints `nick=<nick> color=<color> token=<secret length> notes=<rows>`                                                         |
| `extension-source`     | `source`      | kit-shaped, TypeScript source only (`src/*.ts`, no `dist`): its `build` script (`node build.js`, no dependency, no network) strips the types into `dist/`; command `shout [text]` prints the text in upper case. A repo market installs it by building it |
| `extension-prebuilt`   | `prebuilt`    | kit-shaped, prebuilt: plain `api.js` and `cli.js`, no `build` script and no `dist`; command `greet` prints `prebuilt, no build`. A repo market installs it with no build; e2e also publishes it as `@agentage/extension-prebuilt` for a site market       |

Each entry is plain ESM, type-checked against `@agentage/cli/extension` by `tsc -p fixtures`
(with the `.d.ts` files, so `extension-world` checks the typed `ctx.use`).
Profiles are written per test: `cli.profile()` in `e2e/core/cli.ts` and `dir.profile()` in the
unit kit take the short names (`hello` for `@agentage/fixture-hello`). A folder is also a dev
extension as it is: `extension install ./fixtures/extension-hello`, or `cli.fixture('hello')` for
an edited copy.

## Testing an extension of your own

An extension's unit tests need no CLI: `createTestContext(overrides)` from
`@agentage/cli/extension/test` builds the `ctx` that `register` gets, with `mode: 'test'`, `data`
and `cache` in a fresh temp dir, secrets in memory and a silent `log`. Pass `use` to stand in for
peers (`use: { hello: { greet: () => 'hi' } }`; any other id throws unless optional) and
`program`, a commander `Command`, to collect the commands `register` adds; any other member of the
context can be overridden too.

Then call `register(ctx)` and run a command with `program.parseAsync(['world'], { from: 'user' })`:
for `extension-world` with the fake above it prints `world heard: hi`. Everything the test touches
is in memory or under the temp dir, so tests can run in parallel. The full recipe is in
[`docs/reference.md`](../docs/reference.md#extension-context).
