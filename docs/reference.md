# Command reference

Every `agentage` command, its exit codes and environment variables. Run
`agentage <command> --help` for the authoritative flags. Global flags: `-V, --version`
prints the version, `-h, --help` prints help.

## setup

```bash
agentage setup                # browser OAuth 2.1 sign-in (PKCE), then prints status
agentage setup --no-browser   # print the sign-in URL instead of opening a browser
agentage setup --reauth       # force a fresh sign-in
agentage setup --disconnect   # sign out and remove local credentials
agentage setup --no-daemon    # do not start the daemon
```

No passwords touch the terminal; tokens are stored in `~/.agentage/auth.json`
(mode 0600). Running `setup` while signed in validates the session and prints status
instead of starting a new sign-in; an expired session falls through to a fresh sign-in. `setup`
also stores your account id and email (`user`), which the local dashboard shows, the same as a
cloud host shows it.

After sign-in, the browser returns to `http://localhost:<port>/callback` on this machine. So
open the sign-in URL in a browser on this same machine. On a server, use a personal access token
instead (see [Token auth](#token-auth-ci-and-headless)). When the desktop app starts the sign-in
(`AGENTAGE_SIGN_IN_RETURN=desktop`), the page then opens `agentage://signed-in`, which brings the
app to the front; the link is fixed and carries no token. Any other value keeps the plain page.

Plain `setup` ends by starting the [daemon](#daemon) when none runs and prints
`daemon running on 127.0.0.1:<port>`. The daemon needs no account. `--no-daemon` or
`AGENTAGE_NO_DAEMON=1` leave it off. When the daemon cannot start (for example `port_in_use`),
`setup` has done the account step and the status report, then exits 1 with that error (with
`--json`, the error envelope). With `AGENTAGE_TOKEN` set, `--reauth` does nothing and says so.

`setup` also installs extensions:

```bash
agentage setup --profile ./profile.json            # save a profile file and install it, no sign-in
agentage setup --profile ./profile.json --dry-run  # print the plan, write nothing
agentage setup --check                             # exit 1 when setup would change anything
agentage setup --latest                            # newest versions the ranges allow (below)
agentage setup                                     # sign in; on a new machine, install this machine's profile.json
```

`--profile <file>` validates the file (schema v1), saves it as `profile.json` (mode 0600,
keeping this machine's own `machines[<id>]` entry), records `profileSource: "file"` in
`machine.json` and installs it as plain `setup` does (below); it never signs in. Every version
must be a semver range or an
`https:` tarball URL (`npm:`, `github:`, `file:`, `http:` and local paths are refused); a refused
profile names each entry and the rule and writes nothing. `--disconnect` skips the extension
steps.

Plain `setup` signs in and installs this machine's `profile.json` once per
machine: the marker `setup.profile-installed` is written after the first try, with the ids of
the entries that were refused or failed (that first `setup` names them and exits 1). A later
plain `setup` tries only those ids, and exits 0 with one line per entry that still fails
(`<id>: <why> (still fails; the next setup tries it again)`); a failed row you removed is not
added again (`<id> was removed here; setup does not add it again`). Once none is left, plain
`setup` installs nothing and prints
`extensions the profile was installed here already; setup installs nothing (agentage extension install)`,
so an extension you removed does not come back. An `extension install` before the first `setup`
does not block it. `setup --profile <file>` is an explicit ask and is never gated: it installs
each entry of the file that is not installed yet. Either way, an entry already in
`installation.json` is left as it is (`<id> already installed`, on the daemon's `CONFLICT`
answer). Each `@agentage/extension-<id>` entry goes to the daemon by id
(`POST /host/extensions`, as `extension install <id>` sends it): an exact version as it is, a
range at the market's newest version; any other package is `<name>: not an extension, skipped`.
An entry this machine's profile turns `off` is installed disabled in one step (`enabled: false`
on the add): it never starts. The daemon runs the others; `setup` loads no extension
itself, and nothing else installs. A failed entry is reported and does not stop the others;
`setup` then exits 1 (`extension_failed`) naming each. With the daemon off (`--no-daemon`,
`AGENTAGE_NO_DAEMON=1`) it prints `extensions the daemon is off, nothing installed` and writes no
marker.
`extensions/trees/` is read-only for this cli: nothing switches or deletes it.
An entry the daemon refuses, or a package that is not `@agentage/extension-<id>`, fails `setup`
(exit 1, `extension_failed`) after the others, naming each.

### The profile on this machine

`profile.json` is this machine's own list. Plain `setup` installs it through the daemon and asks
your account for no profile; with none it prints `no local profile.json, nothing installed` on
stderr and goes on (exit 0). The lifecycle commands (`extension install`, `remove` and the
others) change only the daemon's `installation.json` (see
[Extension lifecycle](#extension-lifecycle)).

`machine.json` says where `profile.json` came from:

| `profileSource` | `profile.json` is                                                                         |
| --------------- | ----------------------------------------------------------------------------------------- |
| `file`          | from `setup --profile`: a later `setup` prints `profile    from a file (setup --profile)` |
| `default`       | this machine's own: never set from a file, or after `setup --disconnect`                  |

`setup --profile` makes no call to your account. The first signed-in `setup` records your
account in `machine.json` as `accountId`; signed in to another account later, `setup` exits 1
naming both accounts.
`agentage setup --disconnect` forgets `accountId`, and the next `agentage setup` connects the machine to the account it signs in to.
The **Sign out** button of the local dashboard does the same as `setup --disconnect`.

This machine is also one of your account's machines: every signed-in `setup` registers it (its
`machine.json` id and name, platform, `kind` `cli`, CLI version and `connected`) at the platform the site's
discovery document names; a site with none registers nothing. `setup` and `status` mark it
seen, and `setup --disconnect` marks it `disconnected`. None of these calls takes longer than 2
seconds, fails a command or prints anything; with `AGENTAGE_DEBUG=1` each prints one line on
stderr. `setup --profile` registers nothing.

### What this machine reports

The platform is only told what this machine runs; the machine installs and runs by itself. After
a plain `setup` (not `--dry-run`, `--check`, `--profile` or `--disconnect`), `extension install`, `remove`, `update` (also as a step of `agentage update`), `enable`, `disable`, `up` (once the working copy runs, and
again when it ends), `down`, `daemon start` and `daemon restart`, and from `status` when the list changed or the last
report is 12 h old, a connected, signed-in machine whose daemon runs sends the whole list with
`PUT /api/platform/machines/{id}/installations`: per extension its `id`, `version`, `mode` and `state`
and nothing else (no path). `mode` is `release` for a row from a market and `dev` for a working copy
(a folder row). `state` is `running` (the daemon says `running` or `starting`), `failed`, or `stopped`
(any other state, such as disabled). The platform marks a machine offline after 24 h without a report.
A report never fails or delays a command by more than 4 seconds, tries once, prints nothing (with
`AGENTAGE_DEBUG=1` one `report:` line), and is skipped when signed out, signed in as another account,
or with no daemon; a platform without the route (404) is tolerated.

### setup --latest

`setup --latest` is the old name of `agentage extension update` (see
[Extension lifecycle](#extension-lifecycle)): it says so on stderr and runs it.

### The plan: what setup would install

`setup --dry-run` and `setup --check` read `profile.json` (or the `--profile` file) and
`installation.json` only, never the 0.51 tree, and say what `setup` would send to the daemon:

| Verb        | Line                                        | Meaning                                                           |
| ----------- | ------------------------------------------- | ----------------------------------------------------------------- |
| `add`       | `+ add <name> <range>`                      | in the profile, not installed: setup installs it                  |
| `off`       | `o off <name> <range> (installed disabled)` | the same, turned off on this machine: installed disabled          |
| `unchanged` | (not printed)                               | installed already (or the profile was installed here)             |
| (skipped)   | `- <name>: not an extension, skipped`       | no `@agentage/extension-` prefix: the daemon can never install it |

`update` and `remove` stay in the summary and are always 0: setup changes no installed entry. A
skipped entry is not a change, so it never fails `--check`; plain `setup` prints the same line and
installs the others.

```
dry run    nothing written
registry   default    https://registry.npmjs.org
+ add @agentage/extension-notes ^1
plan: 1 to add, 0 off, 2 already installed
from       profile.json on this machine
```

The last line names the profile the plan is of: the `--profile` file, `profile.json`, or the
built-in default profile when there is no `profile.json`. Plain `setup` installs `profile.json` too.

`--check` prints the same lines without the header and exits 1 when anything would be installed
(`not converged: 1 to add, 1 to install disabled`) or when `machine.json` is missing (it is read,
never created) or does not parse (`machine.json: invalid, fix or delete it`); else 0. It writes
nothing. With `--json`, both print the plan object, `--check` adding `problems`; the shape is the
one of 0.51 plus `skipped` (the names) and `source` (the profile it is of); `current` is
`"installed"` or `null`:

```json
{
  "extensions": [
    { "verb": "add", "name": "@agentage/extension-notes", "wanted": "^1", "current": null }
  ],
  "summary": { "add": 1, "update": 0, "remove": 0, "off": 0, "unchanged": 0 },
  "skipped": [],
  "problems": [],
  "source": "profile.json"
}
```

Without `--profile` both plan against the local `profile.json`. Neither signs in. A 0.51 tree is
still checked by `extension doctor`: an `integrity` in `extensions/package-lock.json` other than
the one in the lock inside the tree shows that extension `invalid` (`integrity drift`).

A profile names its extensions and, optionally, the npm-compatible registry each scope comes
from:

```json
{
  "version": 1,
  "extensions": { "@agentage/example": "^1.0.0" },
  "registries": { "@agentage": "https://registry.npmjs.org" }
}
```

`registries` maps an npm scope to a registry URL, which must be `https:` (or `http:` on a loopback
host); anything else is refused naming the entry, e.g. `registries["@acme"]`. Scopes it does not
list, and unscoped packages, come from `https://registry.npmjs.org`. The installer writes one
`@scope:registry=<url>` line per entry into the tree's own `.npmrc`, so the same profile builds the
same tree on every machine.

After installing, `setup` prints one `install` line, loads every
extension this machine can run once, then prints the `extension doctor` rows with the result of
that load:

```
install    4 extensions in tree 3f9c1a0b7d2e4c51 (npm install)
hello   ok         @agentage/fixture-hello 1.0.0 (wants ^1.0.0)  commands: hello
secret  ok         @agentage/fixture-secret 1.0.0 (wants ^1)
throws  failed     @agentage/fixture-throws 1.0.0 (wants ^1)  "boom"
world   ok         @agentage/fixture-world 1.0.0 (wants ^1)  commands: world
```

Loading an extension imports its entry and awaits its `register(ctx)` for at most 10 seconds.
Extensions load in peer order (an extension after the extensions it peer-depends on); one that
throws or does not finish in time is `failed` with its message (`"timeout"`), the others still
load, and an extension whose peer did not load is `blocked`, naming the peer. `invalid`, `off`
and `blocked` extensions are never loaded. `AGENTAGE_TOKEN` is removed from the environment
before the first extension is imported, and what an extension prints while loading goes to
stderr. `setup` exits 1 when any extension `failed`.

Secrets an extension declares (`"secret": true` in its `configuration`) are set with
`agentage extension configure <id> <key> --secret`; `setup` neither asks for nor lists them. A
failed install loads nothing: the rows show what is still current.

Extension authors: see [`extensions.md`](extensions.md).

Extensions run with your privileges, in the daemon and in the CLI process: installing one is an act
of trust.
What they keep, and what the CLI keeps about them, lives in the config directory:

| Path              | What                                                                               |
| ----------------- | ---------------------------------------------------------------------------------- |
| `state/<id>.json` | the last load, written by the CLI: `{ at, pid, state, error, version, lastOk }`    |
| `commands.json`   | written by cli 0.51 only: who held each top-level command; read, never written now |
| `secrets.json`    | secrets per extension id (mode 0600, never synced)                                 |
| `logs/<id>.log`   | the extension's own log, one JSON line per entry (0600, kept under 1 MB)           |
| `data/<id>/`      | the extension's durable data (`ctx.data`); only `remove --purge` deletes it        |
| `cache/<id>/`     | the extension's disposable cache (`ctx.cache`), created by the extension           |

The daemon's installer runs npm 10 or newer as `node npm-cli.js` (no shell, `--ignore-scripts`,
`npm_config_*` and `NODE_OPTIONS` removed from its environment, at most 10 minutes per run). It
installs one tree per extension version under the extensions directory (`AGENTAGE_EXTENSIONS_DIR`,
default `extensions` in the config directory):

| Path                                              | What                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `extensions/packages/trees/<id>@<version>/`       | one npm tree for that version; a running extension keeps its own |
| `extensions/packages/trees/<id>@<version>/.npmrc` | the profile's `registries`, one `@scope:registry=<url>` per line |
| `extensions/packages/install.lock`                | held for the whole install; a second run waits for it            |

A finished tree is reused with no network call. If npm fails, the staged tree is removed and
npm's last lines are printed. The trees that no `installation.json` entry uses any more are
deleted after `remove` and `update` (see [the lifecycle](#extension-lifecycle)).

The tree that cli 0.51 installed (`extensions/trees/<hash>/`, named by `extensions/current`) is
read-only now: a version in it runs from there, and nothing deletes it.

## status

```bash
agentage status                   # version, update, target, sign-in state, endpoint
agentage status --json            # the same report as JSON on stdout
agentage status --token aga_...   # check with a personal access token
```

`status` also surfaces a passive hint when a newer version is available.

`status` adds three lines after the ones above, and `--json` adds four keys after the existing
ones:

| Line         | JSON key     | Meaning                                                                                                     |
| ------------ | ------------ | ----------------------------------------------------------------------------------------------------------- |
| `machine`    | `machine`    | this machine's id and name from `machine.json` (created on first use)                                       |
| `profile`    | `profile`    | `version <n> (source: file or default; cloud on a machine.json of an older cli)`, `no profile` or `invalid` |
| `extensions` | `extensions` | the extensions in `installation.json` (before the move: the profile, dev paths and tree)                    |
|              | `plan`       | the plan summary: `{ add, update, remove, off, unchanged }`                                                 |

The `daemon` line (JSON key `daemon`: `{ pid, port, version }`, or `null`) names the one daemon
of this config folder; `status` starts it when none runs, so two terminals name the same pid.
`status`, `extension up` and every other command that needs the daemon share it: one daemon per
config folder (`AGENTAGE_CONFIG_DIR`, default `~/.agentage`), started once and left running;
`agentage daemon stop` stops it.
With `AGENTAGE_NO_DAEMON=1` it starts none and the key is `null`; a start that fails prints one
`daemon: <why>` line on stderr and the key is `null`.

Signed in, `status` also marks this machine seen in your account, and
`--json` adds `machine.registered`: `true` when your account knows this machine, `false` when it
answers that it does not (`404 MACHINE_NOT_FOUND`), `null` signed out or when it cannot tell (no
answer in time, or any other answer, such as a `404` from an API without the machines route).

`--json` also adds `machine.reported` (`{ at, count }` of the last report, `null` for none), and the
text shows it as a `reported` line.

Extension code is never loaded and the only files written are `machine.json` and
`installations-report.json`. With no profile it
prints `no profile` and exits 0; an invalid `profile.json` still prints the report, then
exits 1 naming each bad entry on stderr. The rows themselves are in `extension doctor`. Once
`installation.json` exists, `status` and `extension doctor` read it, not the profile.

## Extension lifecycle

```bash
agentage extension install probe                   # the market's newest version, then it runs
agentage extension install probe@0.6.2             # that version; over an installed one: change to it, data kept
agentage extension install ./extension-demo        # a local folder, run in place (no copy)
agentage extension list                            # id, version, source (market or folder), state
agentage extension list --available                # what the market offers, with the newest versions
agentage extension update [id] [--check]           # each market extension, or one, to its newest version
agentage extension disable probe                   # stop it, keep its data
agentage extension enable probe                    # run it again
agentage extension configure probe echo.prefix=hey # set settings, no daemon restart
agentage extension configure probe token --secret  # a secret: the value from stdin, or asked on a terminal
agentage extension remove probe                    # stop and forget it; data/<id>/ stays
agentage extension remove probe --purge [--yes]    # also delete data/<id>/
```

Each command is a client of the daemon (see [daemon](#daemon)) over its `/host/extensions`
routes, and starts the daemon when none runs. The daemon holds the list in `installation.json`
in the config folder and runs each extension as its own process: its api at
`127.0.0.1:4243/api/<id>/`. A row's state is `starting`, `running`, `failed` (with the reason) or
`disabled`.

- **install** `<id>` asks the market for the newest version; `<id>@<version>` takes that
  version. `@agentage/extension-<id>` and `agentage-extension-<id>` are accepted for `<id>`. The
  daemon's installer reads the market entry, installs `<package>@<version>` exactly with
  `--ignore-scripts` into `extensions/packages/trees/<id>@<version>`, and checks that the
  package's `agentage.id` is `<id>`. A version already on disk (the daemon's own tree, or the
  tree cli 0.51 installed) runs from there with no network call. Over an
  installed id another version is a change to that version (go back), data kept; the same version
  changes nothing. A path (`.`, `./path`, `../path`, `/path`) sends the folder's real path; a
  folder another user can write to is refused. A failed start exits 1 with `extension_failed`.
  `<id>@<tag>` (a word that is not a version or a range, such as `fixture@broken`) is an npm
  dist-tag, resolved as npm does; with a market only `@agentage/extension-<id>` is asked, with no
  market `@agentage/extension-<id>`, then `agentage-extension-<id>`. After `@` only a version, a
  range with no space or a word is taken: a path, `file:`, `git+`, a URL or a flag is
  `invalid_argument` and npm is never asked (`probe@http` is the tag `http`). A new id
  whose first start fails is refused and rolled back by the daemon: exit 1 with its code and
  message (`VALIDATION_ERROR`, `<id> failed to start: <reason>`), and `--json` keeps its
  `details` (`{ "code": "START_FAILED", "reason" }`). A declared secret with no value keeps the
  row as `failed` (`needs secret <name>`, exit 1): `extension configure <id> --secret <name>=...`
  starts it.
  A package name of
  another scope and an `https:` tarball URL, which 0.51 installed, are refused
  (`invalid_argument`) with what to type instead: install the unpacked folder (`./path`).
  The installer's errors reach you with the daemon's code (see
  [The --json envelope](#the---json-envelope)). An install over an installed id is idempotent:
  the daemon's `CONFLICT` answer prints the installed row with `(already installed)`, and only
  another version, or the same id from another folder (`already_installed`), is not that.
  On a site with no market (`no_discovery` or `no_market`) a bare `<id>` resolves as 0.51 did:
  `@agentage/extension-<id>`, then `agentage-extension-<id>`, on the registry `profile.json`
  names for the scope (else npm's own), at the newest version whose `engines.agentage` fits;
  one stderr line says so (`<site> has no extension market; <id> <version> came from npm`). A
  market that answers but does not know the id falls to npm the same way, with the line
  `the market of <site> has no <id>; <id> <version> came from npm`. A market that cannot be
  reached, answers 5xx or times out stays an error. An unscoped name (`agentage-extension-<id>`)
  resolves only on a site with no market; on a site with a market it is refused and the folder
  install (`./path`) is the way.

- **list** prints the daemon's rows; a folder row shows `folder` and `--json` adds its `path`.
  `--available` reads the market (paged, 200 per page, at most 20 pages; past that it lists
  nothing and the stderr line names the cap), not the daemon. A row without a version asks the
  market's `/latest` (8 at a time); a row whose `/latest` fails or is refused is left out, one
  stderr line names each (`skipped <id> (<reason>)`), and the command exits 0. A market that
  is silent (no connection, no answer in 10 s, a 5xx, a body that is not JSON) or a site with no
  market prints no rows and one stderr line (`market not reachable: <why>`, or the
  `no_discovery` / `no_market` message), and exits 0; `--json` gives `data: []` and `meta.down`.
- **update** compares each market row with the market's newest version and changes the ones that
  differ; folders are left alone. On a site with no market, or for an id its market does not
  know, the newest version comes from npm, by the rule of install above, with one stderr line.
  An id npm cannot resolve is named and the others still update; the command then exits 1
  (`extension_failed`, `no newest version found:` and each id with why). `--check` only prints
  `<id> <from> to <to> (available)`. After a change the folder of the old version goes (below).
- **disable** and **enable** stop and start the extension; data, settings and secrets stay.
- **configure** sends `<key>=<value>` pairs as settings, or with `--secret` as secrets. Values
  are sent as text; the daemon turns each into the type the manifest declares (`5` for an
  `integer`, `true` for a `boolean`), and an undeclared key or a value of the wrong type is 400
  `INVALID_SETTING`, nothing changed. The daemon starts the extension again with the new values,
  then moves its route. A secret value is never
  printed: the line names only the keys. A single `<key>` with `--secret` reads the value from
  stdin when stdin is not a terminal, else asks for it hidden; with `--json` on a terminal it is
  refused (`confirmation_required`), never asked.
- **remove** forgets the extension's settings and secrets. While another installed extension
  (a disabled one too) peer-depends on it, it exits 1 with `needed_by_dependents` naming them; `--force` removes it
  anyway. `--purge` also deletes `data/<id>/`: on a terminal it asks first (`[y/N]`), without one
  it needs `--yes`, else exits 1 with `confirmation_required` and nothing changed.

After `remove` and `update`, each folder `extensions/packages/trees/<id>@<version>` that no
`installation.json` entry uses any more is deleted; the daemon has stopped its child before it
answers. A refused change keeps the old folder. Only the daemon's own trees are deleted, never the
0.51 tree.

Error codes: see [The --json envelope](#the---json-envelope).

`installation.json` is this machine's one list; `extension install` and `remove` do not change
`profile.json`. The commands of an installed extension
(`agentage <command>`) and `agentage --help` read `installation.json` directly, so they work while
the daemon is down.

### Repo markets

```bash
agentage extension market add acme/tools   # clone the GitHub repo, read its manifest
agentage extension market list [--json]    # name, repo, extension count (no network)
agentage extension market remove acme      # forget it; its installed extensions keep running
agentage extension install acme/hello      # from that market
agentage extension install hello           # the site market first, then the repo markets
```

A repo market is a GitHub repo (public or private) with `agentage-market.json` at its root:

```json
{
  "version": 1,
  "name": "acme",
  "extensions": [{ "id": "hello", "path": "extensions/hello", "description": "optional" }]
}
```

- `name` is the market's name (`^[a-z][a-z0-9-]*$`; `agentage` is the site market's). `path` is
  the folder of the extension's `package.json` in the same repo: `.` or a relative path, never
  `..` or an absolute path. Its `agentage.id` must be the entry's `id`, else the entry lists as
  invalid and does not install. Each symlink in the folder must resolve (through any other link)
  to a place inside it: one that leaves it, dangles or loops fails the install naming the link.
  The check runs on the copy before the build and again on the built tree. `description` prints as
  one line: control characters (ESC among them) are removed and it is cut at 200 characters; a
  `path` with a control character is invalid. Repo text in an error (an `agentage.id`, git's or
  npm's lines, a link name) prints with no control character.
- The newest release tag `v<x.y.z>` (no prerelease) picks the commit; a repo with no such tag
  gives its default branch HEAD. The tag names no version: the extension's version is its
  `package.json` `version` at that commit.
- `market add` clones into `markets/<owner>/<repo>.git` in the config folder (shallow, bare, no
  URL and no credential in it) and writes `markets.json` (`name`, `repo`, `added`). It prints one
  line: installs from this market run its build scripts as you, outside the seal, with your files
  in reach; add only a market you trust. No manifest is `no_manifest`; a bad one
  `invalid_manifest`, naming the field; a name another repo has is refused naming that repo; the
  same repo again changes nothing. A failed add writes nothing. A fetch, `market add` and
  `market remove` hold `markets/<owner>/<repo>.git.lock` beside the clone, so two cli processes
  never change one clone at once (the second waits). `markets.json` changes only under its own
  lock (`markets.json.lock`), read again under it, so two adds at once both land. Add and remove
  take the clone lock first, then the `markets.json` lock, so a repo's row and its clone change
  together: a remove and an add of one repo at once leave both or neither. A `markets.json`
  with a row this cli cannot read (a hand edit) is never rewritten: `market add` and
  `market remove` refuse, naming the file.
- git runs with your own credentials (git config, credential helper) and `GIT_TERMINAL_PROMPT=0`.
  `GH_TOKEN` or `GITHUB_TOKEN` reaches git only through its env config (an `http.extraheader` for
  `https://github.com/`): never in argv, a file or the output; the cli stores no token; a URL that
  `insteadOf` sends to another host gets no header. When GitHub refuses the token (a stale one),
  git runs once more without it, on its own credentials or none. No access, or no such repo, is
  `market_auth`, with one message (`no such repo, or no access to it`): git's 401 and 403, and its
  404, which is how GitHub answers a private repo you cannot see. The clone URL is always
  `https://github.com/<owner>/<repo>.git`, so git's `url.<base>.insteadOf` can redirect it.
- `install <market>/<id>` takes that market's newest ref (a version after `@` is refused). A bare
  `<id>` takes the site market when it lists the id; else the one repo market that lists it; in
  two repo markets it is refused naming both `<market>/<id>`; in none it resolves as before. A
  bare `<id>` that is installed already is answered from `installation.json` with no network and
  no move (it prints `already installed`); `update` or `<market>/<id>` takes the newest ref. For a
  bare `<id>`, a repo market that cannot be fetched now answers from its last good fetch: a fetch
  whose manifest is missing or invalid fails and keeps the one before, for this and for
  `market list`.
- A typed `<version>+<market>.<commit>` is refused (`install acme/hello instead`): only the cli
  builds it. The daemon refuses a version that differs from the `package.json` version at the
  commit.
- The cli sends the daemon `<version>+<market>.<commit>` (semver build metadata), so the row in
  `installation.json` names its market and commit. The daemon's installer reads that commit from
  the clone (no network), copies the folder into a staged tree, and builds it: with a `build`
  script, `npm ci` (`npm install` with no lockfile; skipped with no dependency) then
  `npm run build`; with none, only the runtime dependencies, `--ignore-scripts`. The tree is
  `extensions/packages/trees/<id>@<version>+<market>.<commit>`.
- A build script and the install scripts of its dependencies are code the repo chooses. They run
  as you, outside the seal (the seal starts with the extension, after the build), so they can read
  and write what you can. Its environment holds no credential the cli can see: no `SSH_AUTH_SOCK`,
  no git env config or askpass, no `AGENTAGE_*`, and no variable whose name ends in `TOKEN`,
  `SECRET`, `PASSWORD`, `PASSWD`, `API_KEY` or `ACCESS_KEY`; `GIT_TERMINAL_PROMPT=0`. Files such
  as `~/.npmrc`, `~/.ssh` or a git credential store stay in reach. Add only a market you trust.
- The repo's `.npmrc` is ignored: the copy drops it before npm runs. `git`, `script-shell`,
  `node-gyp` and `globalconfig` are pinned at npm's own defaults, as flags and as `npm_config_*`
  env, so no `.npmrc` (the repo's, or that of a git dependency npm prepares) can name a program.
- `allow-git=none` is pinned the same way: on an npm that knows the key (npm 12, late npm 11) a git
  dependency fails the build with `EALLOWGIT` and a line that says to publish or bundle it; an
  older npm ignores the key.
- A failed build is `BUILD_FAILED` with npm's last lines; the staged tree goes and no row is
  added.
- An installed commit is kept in the clone (`refs/agentage/installed/<id>/<commit>`) while a row
  of `installation.json` or a tree on disk names it; each install drops the pins that neither
  names any more, never the one it installs. The pin is written before the tree is committed: a
  pin that cannot be written fails the install (`INSTALL_FAILED`) and leaves no tree. So a tree lost on disk is built again from it at the next daemon start: with no
  network only when the extension has no dependency to install (else npm needs its registry, or
  its cache). A commit that is not in the clone (the market was removed and added again) leaves
  the row `failed`, naming `agentage extension update <id>`, which installs the market's newest
  ref.
- `list` shows the market of a repo row as its source; `--json` adds `market` and `commit`.
  `list --available` with repo markets prints `ID VERSION MARKET` (the site market's rows as
  `agentage`) and each invalid entry with its reason; a market that cannot be read is named in the
  `skipped` line. With no repo market it prints as before.
- `update` moves a repo row to its market's newest ref when that is a newer version, or the same
  version at another commit. When the newest ref is an older version (a tag was deleted), it says
  so and changes nothing. For a row whose market was removed it says `the market <name> is gone`
  and changes nothing. A site market that cannot be reached does not stop the repo rows: they
  update and are listed. The command then exits with the site's own code (`market_unreachable`,
  `market_timeout` or `market_failed`) when that is its only failure; when a repo row fails too, it
  exits 1 (`extension_failed`).
- Known limit: a row names its market by name, not by repo. After `market remove acme`, a
  different repo added under the name `acme` takes over the rows `acme` installed: `update` moves
  them to that repo's extension of the same id.

### The move from the old lists

The first `daemon run` on a machine that ran cli 0.51 reads the old lists once, before the daemon
starts, and moves them into `installation.json`:

| 0.51 entry                                                 | Moves as                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `profile.json` `extensions`, installed in the current tree | `{ id, version }` at the exact version that tree holds              |
| the same, in this machine's `off`                          | the same, with `enabled: false`                                     |
| `machine.json` `dev` folder                                | `{ id, source }`; `enabled: false` when `off` lists it              |
| `config.<id>` in the profile                               | that extension's settings in `settings.json` (values set later win) |

A moved version runs from the 0.51 tree as it is: no npm call, so the move works offline and the
commands of each moved extension stay in `agentage --help`. An entry is skipped, never run, when
its folder is gone, another user can write to it (the check of `install <path>`), its manifest is
invalid, it has no `agentage.id`, its id is one the kit refuses (over 32 characters, or a name the
platform owns), or it is not in the 0.51 tree (a plain `setup` on a new machine
installs those). A package whose `engines.agentage` only an older kit minor satisfies (from
`KIT_FLOOR`, 0.12, to the one below the bundled kit; each package 0.51 installed is on 0.12) moves and runs, with
every other check above; `status` and `extension doctor` show
`warning: <id>: built on kit <minor>, update the extension`. A range of
an older or a newer kit, or no `engines.agentage`, is invalid. Two entries with one `agentage.id`
are both skipped (`duplicate id`). A row the daemon's own check refuses is skipped too; the other
rows still move. Each skipped entry is listed in `installation.moved.json` beside the marker, in
the daemon log and in `daemon status` (`move skipped <entry>: <reason>`). Secrets need no move:
`secrets.json` is the same file. A moved setting gets the type the extension's manifest declares
(`"2"` becomes `2` for an `integer`); a value that fits no declared type, or a key the manifest
does not declare, is dropped and listed (`move skipped <id> setting <key>: ...`), so the extension
still starts. An extension that declares no settings keeps its values as they are.

The move writes `installation.json` and `settings.json` under the daemon's own lock
(`<file>.lock`, the kit's rules: a dead holder's lock is taken over, pid 1 counts as live, and
this process's own pid in a lock it does not hold is stale), so a daemon that serves already
never loses a write to it. A move that fails (the lock is held for over 5 s, the disk is full)
does not stop the daemon start: it writes no marker, `daemon status` shows
`move: the move stopped (<reason>); the next daemon start tries again`, and the next start moves
the rest. The marker
`installation.moved` is written once every entry is moved or skipped; with it the move
never runs again. An invalid `profile.json` or `machine.json`, or an `installation.json` or
`settings.json` that does not parse, moves nothing and writes no marker:
the daemon still starts, `daemon status` shows `move: <file> is invalid ...`, and the next start
after you fix the file moves it. A stop half way loses nothing: an id already in
`installation.json` keeps its row, and the next start adds the rest. The old files stay as they
are.

### Downgrade to 0.51

cli 0.51 finds its old state as it left it: `profile.json`, `machine.json` and the tree in
`extensions/trees/`, which this cli never changes. What you changed after the update (installs,
removes, settings in `installation.json` and `settings.json`) 0.51 does not see. Stop the daemon
first with `agentage daemon stop`, then install 0.51; 0.51 has no daemon and would leave this one
running on its port.

## extension create

```bash
agentage extension create <id> [part...] [--from <owner/repo[#branch][:folder]>] [--no-install] [--into <dir>] [--yes]
```

Makes `./extension-<id>` from a template, with no git history (the author guide, `docs/extensions.md`
"Run it locally", has the parts and the steps after the clone). `--from` names the template:

| `--from`                                        | Takes                                                                        |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| not given                                       | `agentage/kit:template`, the folder `template/` of the kit repo              |
| `owner/repo`                                    | the root of that repo's default branch (for example `acme/their-template`)   |
| `owner/repo#branch`                             | the root of that branch                                                      |
| `owner/repo:folder`, `owner/repo#branch:folder` | only that folder (dot files included); a missing folder or a link is refused |

The clone is shallow; only the folder is kept. A source other than the kit's `template` folder
asks `run it? (y/N)` first (`--yes` does not ask).

`--blank` is still accepted and has no effect: the template is already blank.

`--into <dir>` writes the extension to `<dir>/<id>` for a shared repo (`host-core`, `host-platform`,
`examples`), where each folder under `extensions/` is a whole package with its own lock file. `<dir>`
must exist (the repo's `extensions/` folder) and `<dir>/<id>` must not. The folder has no `.github`,
`.repo-class` or `.repo-doctor.yml`; `package.json` `repository` and `bugs` name the shared repo (read
from its `origin`). `create` does not edit the repo's root files: it prints them (the `MIN_EXECUTED`
floor in `ci.yml`, the extension lists in `README.md` and `CLAUDE.md`, the row in agentage/e2e).

## extension doctor

```bash
agentage extension doctor          # load every extension once, print ok or failed
agentage extension doctor --json   # { machine, profile, extensions: [...] } on stdout
```

Loads every extension this machine can run once, the way `setup` does, rewrites
`state/<id>.json` for each and prints the rows: `state` is `ok` or `failed` (with the extension's
message) for what it loaded, `blocked` for a dependent of a failed extension, and the static
state for the rest. An extension built on the extension kit is not imported by the CLI: the kit
checks that its command entry exports `create` and that its handlers are exactly the commands it
declares, `ok` or `failed` with what differs. What an extension prints while loading goes to
stderr, so `--json` stays valid JSON. Exits 1 when any extension failed, `profile.json` is
invalid, or on integrity drift.

## extension check

```bash
agentage extension check [dir]            # the rules every build runs, on the package in dir
agentage extension check --json           # { conforms, problems: [{ rule, file, line, problem }] }
agentage extension check --write          # write the committed contracts ({id}.mcpc.json) first
```

Checks a working copy against the kit's conformance rules (manifest, entries, surface, stack,
store, sealing, data) and prints `manifest ok · ... · data ok` and `PASS <id> <version> conforms (7
rules)`, or one line per problem (`sealing: src/api/index.ts:7 reads process.env`) and `FAIL n
problems in m rules` on stderr. The store rule applies the migrations on a throwaway postgres and
prints `store skipped: no docker` without docker (`build` never skips it). Exits 1 when the
package does not conform. `--write` first
writes the contracts the package commits (the kit's `writeContracts`, `@agentage/extension` >=
0.5.1) and prints `wrote <file>` for each (on stderr with `--json`), then checks.

## extension types

```bash
agentage extension types [--dir <path>] [--owner <dir>...]   # write src/agentage-env.d.ts
agentage extension types --check                             # compare only; exit 1 when it differs
```

Runs the kit's `types` tool: it writes `src/agentage-env.d.ts` from the manifest, the own keys and
those of each owner in `agentage.uses`, so `ctx.setting()`, `ctx.secret()` and `ctx.db()` are
typed. No code of another extension runs. The owners come from each `--owner` folder; with none,
from the extensions installed on this machine (`installation.json`), then from `node_modules`.
It prints `wrote src/agentage-env.d.ts` or `src/agentage-env.d.ts is up to date`. `--check`
writes nothing and exits 1 with `not_conforming` when the file differs. A used key the owner no
longer has or shares exits 1 with `not_conforming` and the kit's code in brackets
(`KEY_NOT_FOUND`, `NOT_SHARED`); a used owner found nowhere exits 1 with `not_installed`
(`OWNER_NOT_FOUND`).

## extension build

```bash
agentage extension build                       # the package in this folder, no Docker
agentage extension build --dir ../my-ext       # another package folder
agentage extension build --docker              # one image per part, on this machine
agentage extension build --container           # one image of the extension
agentage extension build --push                # one image per part, pushed, and the build record
```

With no flag it builds the package with no Docker, in any folder state (committed or not): the
package's own `build` script (when it has one; npm's output on stderr), then the contract files
the kit writes (`wrote <file>`, such as `{id}.mcpc.json` and `openapi.json`), then the kit's check
(the lines of `extension check`). It exits 1 (`not_conforming`) when the package does not
conform. `--json` answers `{ dir, built, contracts, conforms }`.

`--container` hands `container: true` to the kit's `build`: one image,
`ghcr.io/agentage/<id>:<version>` (`--registry` sets the prefix), whose command is the kit host on
port 8080 (a local run: `docker run -p 8080:8080 -e AGENTAGE_HOST_AUTH=off <image>`; the kit's
`docs/part-image.md` has the rest).
`--docker` builds one image per server part from the kit recipe, on this machine; `--push`
builds the same (`node:26-alpine`, production
dependencies, non-root), tagged `ghcr.io/agentage/<id>-<part>:<version>` with the labels
`org.opencontainers.image.revision` and `org.opencontainers.image.created`, pushes each (run
`docker login ghcr.io` first) and writes the build record `dist/agentage-extension.json` with
every image by digest; `extension release` runs this. `--registry <host/owner>` goes with
`--docker`, `--container` or `--push` (alone it is refused). Each needs `docker`, git and a committed tree.

## extension release

```bash
agentage extension release                # one extension: in release.yml, on a v* tag push
agentage extension release --changed      # one or several: in release.yml, on a merge to master
agentage extension release --changed --dry-run  # what it would release; changes nothing
```

What an extension's `release.yml` runs after `npm ci` and `npm run verify`, one `PASS <step>:` line
per step, `FAIL <step>: <reason>` and exit 1 on the first refusal. Reads `GITHUB_REF_NAME`,
`GITHUB_SHA`, `GITHUB_REPOSITORY` and `GH_TOKEN`; `NPM_TOKEN` is optional. In order: refuses the
id `template`, a commit not on `origin/master`, a tag that is not `v<version>` and an npm older
than 11.5.1 (OIDC). Then the guard: a version already released from this commit keeps its images
and record (`dist/agentage-extension.json` is downloaded) and only npm is retried; a tag moved to
another commit, or an image already pushed without a record, is refused; a GitHub or registry
call that fails or outlasts `--timeout` (default 60 s) stops the release. A new version runs
`build --push` (the part images), then, when the package has an api, mcp or worker
part, `build --container --push` (the one image `ghcr.io/agentage/<id>:<version>`, for app hosts),
and attaches `agentage-extension.json` and `agentage-container.json` to the tag's GitHub release
(created when missing), after every image is pushed: `agentage-container.json` first, then
`agentage-extension.json` in a second call (the "done" marker). The guard also refuses a pushed
one image with no record, and a re-run that finds `agentage-extension.json` without
`agentage-container.json` for a package with a server part. An id that ends in `-pages`, `-ui`,
`-api`, `-mcp` or `-worker` is refused for such a package, and so is a one-image name the registry
answers `denied` when `gh api /orgs/agentage/packages/container/<id>` shows another repo owns it (404 = a new name, go on; needs `packages: read`), before any image is pushed. If the one-image push fails
after the part images are pushed, the version is used up: the guard refuses a re-run, release a new
version. Last, `npm publish --access public --provenance --ignore-scripts`, skipped when the version is on npm
(an opted-in package of a private repo publishes with `--provenance=false`, see below).
Only an `E404` from `npm view` counts as not on npm; any other `npm view` error stops the release.
When the direct publish is not authorized, or `NPM_TOKEN` is set and the name is new, it runs `npm
stage publish` instead. `GH_TOKEN` (or `GITHUB_TOKEN`) goes only to `gh` and `NPM_TOKEN` only to
npm; both leave the environment first, so the image build and npm lifecycle scripts never see
them. A package with `"private": true` skips npm entirely (no `npm --version`, `view` or `publish`) and prints `PASS npm: private package, not published`. Needs git, `docker` and the `gh` CLI, and npm only for a package that is not private. Needs `docker login` to the registry first.

`--changed` is the release of a repo where a merge to master is the release. Run it from the repo
root: the extensions are each `extensions/<name>` with an `agentage` package, or the root package
when there is none. It reads `GITHUB_REPOSITORY` and `GITHUB_SHA` (default: `HEAD`), refuses a
commit not on `origin/master`, then fetches the tags (a default shallow checkout has none). An
extension is changed when a file in its folder differs from its last `<id>@*` tag (the highest by
number, not the push range, so a run the concurrency group dropped is caught up), when it has no
such tag yet, or when that tag has no `agentage-extension.json` record (a release that failed after
its tag). Only the folder is read: each extension keeps its own `package-lock.json` there, and a
change to a shared root file (a root lock, a workflow, a config) does not release anything.

Some files at the folder root never release an extension on their own: `/*.md`, `/docs/**`,
`/.github/**`, `/.repo-doctor.yml`, `/.gitignore`, `/.prettierrc*`, `/.editorconfig` and `/LICENSE`.
Each is anchored at the root: a deeper `.md` or `docs/` (a blog post a site serves) counts. A
`.release-ignore` file in the extension folder adds patterns (gitignore style, one per line, `#`
starts a comment, a pattern with no `/` matches at any depth, the last matching line wins) and a
`!pattern` line re-includes one. What goes into the image always counts, whatever a pattern says:
`package.json`, `package-lock.json`, `src/**` and `Dockerfile*` at the folder root (so a
Dependabot bump of the lock releases). A rename counts as two paths. An extension is changed only
when at least one changed file counts; the `changed:` line names the first 5 of them (`in a.js,
b.js`), and the `unchanged:` line names the ignored files when only those changed (`only ignored
files changed: README.md`). `--dry-run` prints the same lines.

When
the last tag is on this commit (a re-run), that version is resumed. An extension is refused (a
`FAIL history:` line) when the commit of its last tag is not an ancestor of this commit: a re-run
of an older run never gives older code a higher version. It is refused (`FAIL stuck:`, naming the
tags) when its newest 3 tags have no record: a build that always fails stops taking new tags until
a release of the last tag succeeds or a human removes those tags. A shallow checkout is deepened
(`--unshallow`) for the ancestor check. A changed
extension gets the date version `YYYY.MDD.N`: the UTC year, then month times 100 plus day (5
January is `105`, 22 November `1122`), and `N` one more than the highest `N` tagged for that id
that UTC day. The version and `repository` (the releasing repo, which the
`org.opencontainers.image.source` label and npm provenance read) go into `package.json`, its
`package-lock.json` and the contracts `check --write` writes, in the CI copy only: never committed.
Only those files may differ from `HEAD`: any other change is refused (`uncommitted_changes`) before
the tag. Then the tag `<id>@<version>` is created on the commit (a tag on another commit is refused),
before the build. When the guard or the build then fails, the tag that this run created is deleted
again if it has no record and no image (`PASS cleanup:`), so the next run takes the same `N`; else it
stays and uses up its `N` (`FAIL cleanup:` with the reason). A tag that was there before the run is
never deleted. The guard and images are as above; npm is published before the records are attached, so a
version with a record is on npm, unless npm was skipped (a private package, or a private repo, see
below). When npm fails, no record goes up:
a re-run of that commit is refused by the guard (images pushed, no record), and the next commit
takes a new `N`. The release is created with `--target <commit>`. Every changed extension is tried:
one that fails or is refused does not stop the others.

A private repo never puts its source on public npm by accident. Before the tag, a package that is
not `"private": true` reads `gh api repos/<owner>/<repo> --jq .private`: only `false` publishes.
When the repo is private, npm is skipped unless `package.json` opts in with both
`publishConfig.access` set to `"public"` and the top-level `"agentagePublishFromPrivateRepo": true`
(top level: the kit refuses unknown keys under `agentage`). npm refuses provenance from a private
repo, so the opted-in package is published, or staged, with `--provenance=false`, and the
`PASS npm:` line says `without provenance (private repository)`; a public repo keeps
`--provenance`. An answer that is not `true` or
`false`, or a call that fails, fails that extension before its tag (`FAIL npm: cannot read whether
<repo> is private`, exit 1); the next run retries with the same `N`. A skip prints one `AMBER npm: ...`
line, the images and records still go out, the row reads `released, AMBER: npm skipped`,
`published` is `false` and it alone does not make the exit code non-zero. A re-run of that commit
resumes the version and reads the visibility again. The release without `--changed` (a `v*` tag)
reads the visibility only for an opted-in package, and publishes it from a private repo the same
way; it never skips npm, and any other package keeps `--provenance`.

The run ends with one table (`id`,
`version`, `result`: `released`, `released, AMBER: npm skipped`, `failed`, `refused` or `unchanged`) and exits 1 when any failed
or was refused; the error names each one as `<id>: FAIL ...` and keeps the code of the first. `--dry-run` prints the plan and writes, tags, pushes and publishes nothing (a refused extension
still exits 1); without
`--changed` it is refused with `invalid_argument` (exit 1).

## extension up, down and token

```bash
agentage extension up                         # this folder on the daemon, watched, until Ctrl-C
agentage extension up --dir ../my-ext         # another package folder
agentage extension up --docker                # the package on Docker, as a deployment runs it
agentage extension down                       # stop the watch and remove the row up added
agentage extension down --keep-data           # keep the Docker store's volume for the next up
agentage extension token --scope probe:write  # a dev token from this folder's Docker stack
```

`up` with no flag runs the working copy on the daemon, in a terminal or not, `CI`
set or not. It checks the folder first (no `package.json` exits 1 and starts no daemon), then
starts the daemon when none runs. When the daemon does not run this folder yet, it builds the
package as `extension build` does and prints what the check refuses on stderr without stopping;
then it adds the folder as a daemon row, as `extension install <folder>` does. When the daemon
runs this folder already (after `extension create`, or an earlier `up`), the live `dist/` is not
rebuilt: one staged build (below) is reloaded instead. It prints
`up        <id> <version> on http://127.0.0.1:<port>/api/<id>/ (watching src/; Ctrl-C stops)`.

Then it watches. `dist.next/` starts as a copy of `dist/`, and every build goes there, never to
the live `dist/`: the daemon copies `dist.next/` to `dist/` at a reload (it keeps `dist.next/`)
and goes back to the last good build when the new one does not start.

- A build script that starts with plain `tsc` (`tsc` or `tsc -p <file>`) and the folder's own
  `typescript`: a warm `node <typescript>/bin/tsc --watch --noEmitOnError --outDir dist.next`
  (no `.bin` shim, so it runs on Windows too). A type or syntax error prints the compiler lines
  and `build     <n> error(s), no reload`. A tsc that exits or does not start stops `up` with
  `watch     tsc <why>; extension up stops (run it again)` and fails with `build_failed`.
- Any other build script (it writes `dist/` in place): a save under `src/` (200 ms debounce)
  copies `src/` into a stage and runs `npm run build` there (npm as `node npm-cli.js`), then
  copies its `dist/` over `dist.next/`. The stage is `<config>/cache/up-stage/<folder>-<hash>/`:
  a copy of the folder with no `.env*`, `coverage`, `.git`, `.agentage` or `dist*`, its
  `node_modules` a link to the folder's own; `up` removes it when it stops. A `../` path in the
  build script resolves from that cache folder, not from the working copy, and hoisted workspace
  modules above the folder do not resolve; such a package needs a plain `tsc` build. A build
  that fails prints its own output and `build     failed, no reload: ...`. When npm or the
  script's own tool cannot run (it does not start, or exits 127), `up` stops with `build_failed`
  (`the build tool is missing`), also at the first build of a folder the daemon already runs.
- After a build with no error: `POST /host/extensions/<id>/reload` with the host token, and one
  line: `reload    <id> reloaded: true in <ms> ms` (from the change seen to the daemon's answer), or
  `reload    <id> reloaded: false, refused: <why> (<ms> ms)`; the last good build runs. Reloads
  run one at a time, and only after tsc says a build ended clean; a build that ends during a
  reload gives one more reload after it. A step that throws prints `watch     <why>` and the
  watch goes on. A reload call waits at most 5 min; a reload call that fails (no answer, a
  timeout, no envelope) prints `reload    <id> failed: <why>`, and three in a row stop `up` with
  `daemon_unavailable`. A refused reload (`reloaded: false`) does not count.
- A change under `src/ui` runs the rest of the build script after the `tsc` step (the widget
  bundle). It writes `dist/ui` in place, is copied to `dist.next/ui`, and sends no reload: the
  daemon serves no ui part in this release; that build stops after 10 min.
- A package with `parts.app`: `up` builds `src/app` with the kit's warm esbuild
  context into `dist/app` before the first build, and copies it to `dist.next/app`, because a
  full reload replaces `dist` whole. A save under `src/app` builds only the app, copies it to
  `dist.next/app` and sends `POST /host/extensions/{id}/reload` with `{ "part": "app" }`: the
  child keeps running and the open shell re-imports the app (`app       <id> reloaded in <ms> ms`).
  A failed app build prints `app       build failed, no reload: <why>`. A save elsewhere in
  `src/` is the full build and reload. In tsc mode the tsconfig must leave `src/app` out. The
  build tools (`esbuild`, `postcss`, `tailwindcss`, `@tailwindcss/postcss`) come with the cli;
  `@agentage/components` must be in the extension's own dependencies, else `up` prints
  `app       no app build: the app build needs @agentage/components ...` and runs without the app.
  `extension build`, `extension release` and `extension create` stop with the same "needs
  @agentage/components" message when the package is not installed.

Ctrl-C stops the watch (exit 130), SIGTERM too (exit 0), and a closed terminal (SIGHUP, exit 129);
the daemon still runs the folder, and
`up` prints that `agentage extension down` removes it. Its record (`.agentage/up.json`: the pid
and start time of `up` and of its tsc, a nonce, the id, and whether `up` added the row) is in the
folder's `.agentage/`, which `up` adds to the folder's `.gitignore` when it is missing, and says so
on stderr. `up` writes it at the start, under the record's lock, so of two `up` at once the second
exits 1 (`already_running`); an `up` whose record `down` removed during its start stops with
`cancelled`. A process counts as that `up` or that tsc only when its pid lives and started at the
recorded time (`/proc` on Linux, `ps` elsewhere; never on Windows, where nothing is signalled).
A second `up` of the same folder while the first runs exits 1 (`already_running`); a tsc whose
`up` was killed is stopped by the next `up` or `down`, one line each. Port 4244 and the in-process host of 0.52 are gone. With `--json`
the lines go to stderr; stdout gets one JSON line when the row runs, `{ "ready": true, "id",
"version", "url", "port" }`, and the envelope `{ success, data: { id, version, url, port, added,
stoppedBy } }` when it stops, or the error envelope when `up` stops by itself.

`up --docker` runs the package the way a deployment does: the part images built with the release
recipe, the store with its migrations and seeds, a dev token issuer and a local gateway, and
prints one line per step as the kit reports it, the last once every part is healthy. It needs
ports 4280 and 4281 free and refuses when another working copy holds them, and git with one
commit (or `COMMIT_SHA` or `GITHUB_SHA`).

`down` stops what `up` started for the folder in `--dir`, and nothing else. It removes the
record, and the `up` of that folder sees it and stops its watch (no `up` is signalled); `down`
waits up to 10 s for it, else `stop_failed`. Then, even after a `stop_failed` or an `up` that is
gone, it removes the daemon row `up` added (no purge: `data/<id>` and its settings stay), only
when that row still runs from this folder; a row `up`
found there (`extension create`, `extension install <folder>`) is left as it was. A record of an
`up` that ended is stale: it goes, and the row it added goes too. When the folder has the Docker stack of `up --docker`
(`.agentage/compose.json`), `down` also removes its containers, network and store volume
(`--keep-data` keeps the volume). With neither, it prints `nothing runs for <dir>`.

`token --scope <scope> [--dir <path>] [--issuer <url>]` prints a token from the dev issuer
`up --docker` started for the package in `--dir`, trusted only by that stack. The issuer is
`--issuer` (default `http://localhost:4281`). It exits 1 when the stack holding that port is not
this package's, and names the one that is; `--issuer` asks that issuer and skips this check. An
issuer that is not an `http:` or `https:` URL is a usage error.

## config

```bash
agentage config list [<owner>]                 # each key: type, value, source, share
agentage config get <owner>.<key>              # one value; never a secret
agentage config set <owner>.<key>=<value> ...  # one or more settings
agentage config set <owner>.<secret>           # a declared secret, from stdin or a hidden prompt
agentage config unset <owner>.<key> ...        # back to the declared default
```

A key is `<owner>.<key>`, split on the first dot. The owner is an extension id, or `shared`: the
bucket of the `shared.<key>` values (`shared.userNickName`), one value for every installed
extension that declares that key. The ids `shared` and `config` are reserved. `config` is a client
of the daemon's value API (`GET /host/values`, `PATCH /host/values`) and starts the daemon when
none runs, as the lifecycle commands do.

- **list** prints one line per key: the key, its type, the value, `default` or `set`, and the
  share mode or, for a `shared.` key, the extensions that declare it. A secret shows its name and
  `***` or `(not set)`, never a value. A `shared.<key>` that two extensions declare with another
  type or enum adds a `conflict:` line. `--json` gives the daemon's rows, which hold no secret
  value. An owner that is not installed is 404 `NOT_FOUND`.
- **get** prints one value: text as it is, any other type as JSON; `--json` adds the type and the
  source. A secret exits 1 with `secret_refused`; an undeclared key with `invalid_argument`.
- **set** sends each `<owner>.<key>=<value>` as text; the daemon turns it into the declared type
  and checks every key before it writes any. A wrong type or an undeclared key is 400
  `INVALID_SETTING`, a secret it does not know `INVALID_SECRET`, a `shared.<key>` that two
  extensions declare with another type `SHARED_CONFLICT`; nothing changes. A secret is set only
  as a bare key, one per command: its value comes from stdin when stdin is not a terminal, else a
  hidden prompt (with `--json` on a terminal: `confirmation_required`, never asked). A secret as
  `<key>=<value>` is refused with `secret_refused` before anything is sent, as it would stay in
  the shell history; a bare key that is not a secret, or an empty value, is `invalid_argument`.
- **unset** removes the stored values; the declared default applies again. A key that no
  installed extension declares is `invalid_argument`.

After `set` and `unset` the line `set: <keys>` (or `unset:`) names the keys, never a value, then
one `restarted: <id> <version> <state>` line for the owner and each extension that reads a
changed value. A restart that failed exits 1 with `extension_failed` and its reason; the values
stay written. `extension configure <id> k=v` still sets the bare keys of one extension.

## Extension commands

```bash
agentage hello          # a command the hello extension contributes
agentage hello --help   # that command's own help
agentage --help         # extension commands listed under each extension id
```

An extension contributes the commands its `package.json` lists in `agentage.contributes.commands`,
named `<id>` or `<id>:<name>`. The CLI reads those lists without running any extension code, so
`agentage --help` shows them grouped by extension id. Running one loads only that extension and
the extensions it peer-depends on, then hands it the command line. A command that throws, or
whose extension cannot load, exits 1 with the reason. An unknown command exits 2 and lists the
core commands, then each extension's:

```
error: unknown command 'nope'
core: setup, status, update, daemon, config, agent, logs, extension
hello: hello
world: world
```

Reading the manifests never stops `setup`, `status` or `update`: an extension with a broken
manifest contributes no commands.

### Commands of an extension built on the extension kit

```bash
agentage ping            # the command ping of the probe extension
agentage ping hi         # its args, parsed and checked by the kit
agentage probe ping hi   # the same; always works
agentage probe --help    # probe's commands from its manifest, no code run
```

A manifest with `agentage.parts` is built on the extension kit. Each command in its
`agentage.commands` runs as `agentage <command>`, and always as `agentage <id> <command>`. The CLI
hands what follows the command, `--json` and `--help` included, to the kit untouched; the kit
parses the args, runs the handler the package's command entry (`parts.cli.entry`, else
`./dist/cli/index.js`) returns from `create`, and its exit code is the CLI's: 0 ok, 2 usage, 1
failure.

A kit command gets the values a server part of the same extension gets: `ctx.settings` and
`ctx.secrets` (its own), `ctx.setting('<owner>.<key>')`, `ctx.secret('<owner>.<key>')` and
`ctx.db('<name>')`. The CLI resolves them itself, with no daemon, from `settings.json`,
`secrets.json` and the manifests of the installed extensions (`installation.json`), as the daemon
does when it starts a child: own keys over their defaults, the `shared.<key>` values, and what the
owners `share` and the extension lists in `uses`. A value that is missing or not shared, a used
owner that is not installed, a stored value that does not fit its declaration, or a value file
that is not JSON exits 1 (`extension_failed`) with the kit's named error, and the command does
not run; `--help` needs no values. A database is the SQLite file
`data/_local/<owner>/sqlite/<name>/db.sqlite` (the daemon uses one folder per signed-in user in place of `_local`); the owner's migrations run on first use, a used one opens read
only unless the owner shares it to write. The command runs unsealed in the CLI process.

A command whose name is a core command, an extension id, or a command an earlier-installed
extension already took keeps only its namespaced form, `agentage <id> <command>`; the install says
so in one line, and `extension doctor` shows that form in its commands column. A holder that cli
0.51 recorded in `commands.json` keeps its command; this cli reads that file and never writes it.

## Extension context

For extension authors. `register(ctx)` gets one frozen object; its types come from
`@agentage/cli/extension`:

| Member            | What                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `id`, `version`   | `agentage.id` and the package version                                                          |
| `previousVersion` | the version that last loaded ok here (`lastOk` in `state/<id>.json`); `null` on the first load |
| `mode`            | `installed`, `dev` (a local path) or `test` (`createTestContext`)                              |
| `config`          | the profile's `config.<id>`, checked against `agentage.configuration`, defaults filled         |
| `secrets`         | `get`, `set`, `delete` over `secrets.json`                                                     |
| `data`, `cache`   | the extension's own folders                                                                    |
| `log`             | one JSON line per call in `logs/<id>.log`                                                      |
| `commands`        | `add(registrar)`: commands named `<id>` or `<id>:<name>`                                       |
| `use`             | `use(id)`: the API a peer's `register` returned                                                |
| `subscriptions`   | `push(disposable)`: disposed when the CLI is done                                              |

Registration closes when `register` resolves: from then on `commands.add` and
`subscriptions.push` throw `registration closed`, while `log`, `secrets` and `use` keep working.
A `configuration` key may declare `description` (shown after the key when `setup` asks for a
secret) and `enum` (the only values allowed; any other makes the extension `invalid`, naming the
key). `use` is typed through `ExtensionApis`, an empty interface an extension fills by declaration
merging; without an entry `use(id)` returns the untyped `ExtensionApi`:

```ts
declare module '@agentage/cli/extension' {
  interface ExtensionApis {
    hello: { greet: () => string };
  }
}
// ctx.use('hello').greet() is now typed
```

To unit-test an extension without the CLI, `@agentage/cli/extension/test` exports
`createTestContext(overrides)`. It returns a frozen `ctx` with the same members and `mode` set to
`test`: `data` and `cache` in a fresh temp dir, secrets kept in memory, and a silent `log`; any
other member can be replaced through `overrides`. Its `use` option maps peer ids to fakes, and
`ctx.use` throws for any other id unless asked with `{ optional: true }`. Its `program` option is
the commander `Command` that `ctx.commands.add` registers on, so a test runs a command by parsing
it:

```js
import { Command } from 'commander';
import { createTestContext } from '@agentage/cli/extension/test';
import { register } from './index.js';

const program = new Command('agentage').exitOverride();
await register(createTestContext({ id: 'world', program, use: { hello: { greet: () => 'hi' } } }));
await program.parseAsync(['world'], { from: 'user' }); // prints "world heard: hi"
```

## daemon

```bash
agentage daemon start     # connect to the daemon, or start it; --json: { pid, url, protocol, startedBy }
agentage daemon status    # running or not: pid, port, version, each extension and its state
agentage daemon stop      # stop the daemon and every extension; returns once its pid is gone
agentage daemon restart   # stop, then start; returns once no extension is starting (60 s)
```

`daemon start` is for a client such as the desktop: it uses the daemon that `daemon.json`
names when it answers, else it starts one, and it never prints the host token. A daemon started
with `AGENTAGE_STARTED_BY=desktop` writes `startedBy: "desktop"` into `daemon.json`; unset or
any other value writes `"cli"`.

**Sign out** in the account menu of the local dashboard (`POST /shell/sign-out`, from the
daemon's own page only) does what `agentage setup --disconnect` does, with nothing printed. The
daemon keeps running, the dashboard shows its sign-in page, and a later sign-in works as before. A
sign-out that fails answers 500; you stay signed in unless `auth.json` was already removed.

`daemon restart` waits up to 60 s for every extension to leave `starting`. When the wait runs
out it prints `warning: still starting after 60 s: <ids>` and exits 0; `--json` gives
`{ port, settled }` (`settled: false` then).

The daemon is one process on `127.0.0.1` (port 4243, `AGENTAGE_DAEMON_PORT` for another). It
runs each installed extension as a child process and serves `/api/{id}/*`, `/health` and
`/host/extensions`; a request with another `Host` (`[::1]` too) or `Origin` gets 403. `/api/*`,
`/mcp/*` and `/health` need no token. `/host/*` needs the host token: the daemon writes a
new `hostToken` into `daemon.json` (0600) at each start, and the cli sends it as
`Authorization: Bearer`, and refuses a redirect. On 401 or 403 the cli reads `daemon.json` again
and retries once, only when it still names this port and its pid answers `/health` there; a
refusal that stays is the daemon's code with `the daemon refused the host token of <file> (...);
run agentage daemon restart`. A daemon whose `daemon.json` has no `hostToken` (a daemon of cli
0.52 or older left running) is stopped and started again, with one line on stderr, printed
before the start (`daemon restarted: it ran <version> with no host token`); its extensions, data, settings and
secrets stay. `AGENTAGE_DAEMON_CLOCK_RATE` (tests only) starts the daemon with that test clock
(`clockRate`): one cron minute lasts `60 / rate` s; no flag and no setting set it.
`setup` starts it, and so does each command that needs it.

`daemon status` prints `daemon: <ok|degraded> on 127.0.0.1:<port>, pid <pid>, <version>`, then
one line per extension (`<id> <version> <state>; parts api, mcp, worker; seal on; restarts 0`
when the daemon reports them), one `pending <op> <id> since <time>` line per change the daemon took and
has not answered (`, the daemon stopped waiting; it still runs` after an install timed out), and,
when degraded, one `degraded: <reason>` line per cause: an extension `starting` or `failed` (a failed one ends with the daemon's own words, `<id> is failed: <reason>`, for example the `DATA_VERSION` refusal of a data folder of another PostgreSQL major), a
change whose undo failed (`unsynced`), an `installation.json` that cannot be read or had rows the
daemon refused, and the seal off (below the Node floor: Node 22.22.2 or 24.14.1 needed; the
extensions still run): `degraded: seal off: ...`. `extension install` prints that same reason on
stderr and never refuses. `--json` gives the `/health` fields (`pending`, `unsynced`,
`installation`, `installationError`, `seal`, `sealError`, `clockRate`; each extension with
`parts`, `seal`, `restarts`, `error` for a failed one, and `sealError` when the seal is off) and `reasons`. A second `daemon run` while a daemon owns the config folder
exits 1 (`already_running`, naming its pid and port).

A daemon counts as this machine's daemon only with proof: `/health` on the port of
`<config>/daemon.json` answers `service: "agentage-daemon"` with the same `pid` as the file.
Requests go only to a proven daemon, and `stop` signals only a proven pid (SIGTERM, then SIGKILL
after 30 s); `stop` says `stopped` only once the pid is gone, and a pid that outlives SIGKILL by
5 s is `stop_failed` naming the pid, with `daemon.json` kept. A pid in `daemon.json` must be an
integer above 1. The command reads `daemon.json` and then:

| Found                                                                | What happens                                                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| no file, or its pid is gone                                          | the stale file is removed and `agentage daemon run` starts detached, in its own process group; the command waits for `/health` (30 s)     |
| the pid lives, its port refuses the connection                       | a reused pid (`daemon.json` is written after the daemon listens): the file goes, nothing is signalled, a daemon starts                    |
| the pid lives, the port answers but not as that daemon               | `port_in_use`, naming the port and `AGENTAGE_DAEMON_PORT`; nothing starts                                                                 |
| the pid lives, `/health` does not answer (3 tries, 2 s each)         | the file stays; `daemon_unresponsive`, exit 1                                                                                             |
| a proven daemon of another protocol, or an older version             | it is stopped and started again; one line on stderr (`daemon restarted: ...`); a newer daemon serves as it is, never downgraded           |
| the port is held by another program at the start                     | `port_in_use`, naming the port and `AGENTAGE_DAEMON_PORT`                                                                                 |
| the port is held at the start by the daemon of another config folder | `port_in_use`, naming the port and its pid: it is never used as this folder's daemon; `/health` counts only with the pid of `daemon.json` |

A start that waits over 3 s, and a stop that waits over 3 s, print one line on stderr (never on
stdout, so `--json` stays one object). A start that times out checks `daemon.json` and `/health`
once more and uses a proven daemon found there; else it fails with `daemon_unavailable`, naming
`agentage daemon status` and the log path. A command that starts the daemon prints
`daemon started on 127.0.0.1:<port>` on stderr; when the command then fails (a refused install,
no market), the daemon keeps running, as the service it is, and the failure is the last line and
the exit code. `agentage update` restarts a running daemon after it installs a new cli. `AGENTAGE_NO_DAEMON=1` makes
every command that needs the daemon fail with `daemon_disabled`; nothing starts. `update` still
updates the cli and skips its extension step.
The daemon writes its output, and each extension's, to `<config>/logs/daemon.log`; at each start
a log over 5 MB moves to `daemon.log.1` (one old file is kept). A daemon that cannot bind its port
exits 3. `status`, `stop` and `restart` exit 0 when no daemon runs; `status` says when a pid does
not answer (after 3 tries of 2 s, with one wait line on stderr past 3 s) or when another program
answers on its port, and `stop` says when it removed a stale `daemon.json`. With `--json`, `data` is
`{ running, pid, port, version, status, extensions }` (or `{ running: false, unresponsive, pid,
port }`), `{ stopped }` and `{ port }`; `status` adds `move`, the report of the
[move from the old lists](#the-move-from-the-old-lists), and prints its warning and skipped entries.

## agent

```bash
agentage agent list                        # each agent, then the engine
agentage agent run memory/ask "backup?"    # ask it; Ctrl-C cancels the run
agentage agent runs                        # the newest 20 runs of all agents
agentage agent runs memory/ask --limit 50  # of one agent
agentage agent runs --status failed,expired --all
agentage agent show run_0123456789ab       # one run: facts and transcript
```

All of them use the running daemon. `runs` shows for each run: id, agent, status, trigger, model
provider, local start time, duration and title (cut to the terminal width). `show` only reads: it
looks for the id in at most 10 pages of the list, newest first, and it follows a run that still goes
on until it ends.

`list` ends with one engine line, for example `Engine: Copilot sign-in, ready.` or
`Engine: Copilot sign-in, not ready: <problem>`; a daemon that reports no engine gets no line.
Before the first model call, `run` and `show` say where the agent runs and who gets the text:
`memory/ask runs on this machine. The prompt and the text that it reads go to GitHub Copilot
(<model>).` A time under one second prints as `31 ms`, else as `1.4 s`.

`--json`: `run` prints one event a line. When the daemon refuses the run before the first event
(`AGENT_NOT_FOUND`, `VALIDATION_ERROR`, `AGENT_REFUSED`, `ENGINE_UNAVAILABLE`, `no_agent_runner`),
stdout holds one line `{ success: false, error: { code, message } }`. The others print
`{ success, data }`; `list` adds `meta: { engine: { provider, ready, problem? } }`, `runs` adds
`meta: { nextCursor, total? }`, and `show` gives in `data` the run with `output`, `steps` and
`events`.

Exit 0 done (`show` of a failed run too); 1 a run that `run` started failed, expired, was cancelled
or `AGENT_REFUSED`; 2 usage, `VALIDATION_ERROR`, `AGENT_NOT_FOUND`, `RUN_NOT_FOUND` or
`run_not_found`; 3 no daemon, no agent runner or `ENGINE_UNAVAILABLE`.

## logs

```bash
agentage logs --extension catalog --part worker --since 2h   # the last pass of a worker
agentage logs --trace <agcid>                                # one request on every host
agentage logs --extension memory --level error --since 1d    # the errors of one extension
agentage logs --extension catalog --fields job:enrich --jsonl
```

Searches the logs of the extensions that run on the hosts of the site. It is for admins only: any
other account gets `agentage logs is for admins only.` and exit 1. It uses the sign-in of `setup`
and asks for a short token on each run, which is never stored.

Filters: `--extension`, `--part`, `--level`, `--kind`, `--host`, `--apphost`, `--q` (text in the
message), `--fields` (at most 4 `key:value` pairs, all must match; needs `--extension`), `--since`
and `--until` (`30m`, `1h`, `7d` or an ISO time with its zone). `--trace <agcid>` shows one request,
oldest row first, from the last 30 days. Without flags it shows the newest 100 rows of the last
hour; `--order asc` turns the order and `--limit <n>` reads more pages.

The table shows the time (UTC), level, extension and part, message and the short fields of a row,
cut to the terminal width. `--json` prints one object `{ rows, nextCursor? }` and `--jsonl` one row
a line. Both keep every field. A failure goes only to stderr; a usage error with
`--json` is the error object, as for every command.

## update

```bash
agentage update                   # update the cli, then each market extension
agentage update --check           # only report what would change
agentage update --no-extensions   # update only the cli
```

`update` needs npm 10 or newer and prints npm's last output lines if the install fails. After
an install it restarts a running daemon, so the daemon runs the new version.

Then it does the work of `extension update`. After an install, the new cli does this work in a
child process. With no market extension in `installation.json`, it prints
`no extensions to update` and starts no daemon. With `AGENTAGE_NO_DAEMON=1` it prints
`extensions not updated: the daemon is off`, exits 0, and `--json` gives `extensions: null` and
`skipped: "daemon_disabled"`. Else it starts the daemon when none runs, with `--check` too.
`--check` sends no [installations report](#what-this-machine-reports). A failed install, or another update that holds the lock, stops the command before
this step. A failure in this step does not undo the cli update: the command exits 1 and the
error starts with `extensions not updated:`. With `--json`, `data.extensions` is the `data` of
`extension update`, or `null` when the step did not run. After a failed step,
`error.details.cli` is `{ installed, status, latest, updated }`.

## auth token

```bash
agentage auth token          # the session's access token alone on stdout
agentage auth token --json   # { accessToken, expiresAt }
```

For a local client such as the desktop, which sends the token on its own calls; not listed in
`--help`. It reads only the stored sign-in (`auth.json`): a token that ends within 60 s, or has
no known end, is refreshed first and the new one is stored. It never prints a personal access
token: signed out, or with only `AGENTAGE_TOKEN`, it exits 1 with `auth_required`. A refresh the
issuer refuses is `auth_required` too; a refresh that cannot reach it is `auth_unavailable`.

## Token auth (CI and headless)

Machines without a browser authenticate with a personal access token. Mint one in the
dashboard (**Settings**, then **API tokens**), then set `AGENTAGE_TOKEN=aga_...`, or check one
with `agentage status --token aga_...`. A token takes precedence over a stored sign-in. With
`AGENTAGE_TOKEN` set, plain `setup` opens no browser sign-in: its account step and its status step
use the token, then it starts the daemon.

## The --json envelope

Every core command takes `--json`. With it the command writes exactly one JSON object on stdout
and nothing else there (progress lines go to stderr), and never prompts:

```json
{ "success": true, "data": { "extensions": [] } }
{ "success": false, "error": { "code": "not_installed", "message": "probe is not installed" } }
```

An error exits 1, success 0; the [agent](#agent) commands also use 2 and 3. The other exit codes are 130 and 129: `extension up` (also with
`--json`) stopped by Ctrl-C or by a closed terminal, after its envelope. A `code` is stable, in one of two forms: the cli's own
codes are lowercase snake_case, the daemon's codes are UPPER_SNAKE and pass through unchanged.
An expected failure (no network, a full disk, a folder you may not write, a market that is not
there) has its own code and a one-line message, never a stack trace.

The cli's own codes:

<!-- codes: the same list as CODES in src/lib/json-codes.ts; a test keeps them equal -->

`already_installed`, `already_running`, `auth_required`, `auth_unavailable`, `build_failed`,
`cancelled`, `confirmation_required`, `daemon_disabled`, `daemon_unavailable`,
`daemon_unresponsive`, `disk_full`, `error` (any other), `extension_failed`, `integrity_drift`,
`invalid_argument`, `invalid_manifest`, `market_auth`, `market_failed`, `market_timeout`,
`market_unreachable`, `needed_by_dependents`, `network_unavailable`, `no_agent_runner`, `no_discovery`,
`no_manifest`, `no_market`, `not_allowed`, `not_conforming`,
`not_installed`, `permission_denied`, `port_in_use`, `profile_invalid`,
`release_refused`, `run_failed`, `run_not_found`,
`secret_refused`, `stop_failed`, `timeout`, `token_request_failed`,
`uncommitted_changes`, `usage`.
<!-- /codes -->

| Code                  | When                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_discovery`        | the site answers 404 for `/.well-known/agentage.json`                                                                                                                                                                  |
| `no_market`           | the site's discovery document names no market                                                                                                                                                                          |
| `market_unreachable`  | the site or its market cannot be reached (refused, no DNS name, offline), or the site answers a redirect or a page that is no JSON object (a network's sign-in page): not the discovery document                       |
| `market_failed`       | the site or its market answered another 4xx or 5xx, a 404 that is not the market's own, or a body that is not JSON                                                                                                     |
| `market_timeout`      | the market did not answer in 10 s (the site's discovery document: 5 s)                                                                                                                                                 |
| `network_unavailable` | another outbound call could not connect; the message names the host and why                                                                                                                                            |
| `timeout`             | another outbound call did not answer in its time. After an install, the daemon may still run it and shows no row until it ends: the message says so and names `agentage daemon status`, which lists it under `pending` |
| `not_allowed`         | the account, or this sign-in, may not use an extension on its host                                                                                                                                                     |
| `permission_denied`   | a file or folder (the config folder, a log) may not be read or written                                                                                                                                                 |
| `disk_full`           | a write failed: no space left on the disk, or over the quota                                                                                                                                                           |
| `already_installed`   | `install` of an id that the daemon runs from another folder                                                                                                                                                            |
| `secret_refused`      | `config get` of a secret, or a secret as `<key>=<value>` to `config set`: never printed, never typed                                                                                                                   |
| `stop_failed`         | `daemon stop` or `extension down`: the process still runs after the signals                                                                                                                                            |
| `build_failed`        | npm (the build script, `npm ci`) failed (`exited 3`, `exited by signal SIGINT`), did not finish in 10 min (SIGTERM, then SIGKILL after 5 s), or is not on the PATH; also `extension up` when its watch stops           |
| `daemon_unavailable`  | the daemon did not start, went away, answered a body that is no envelope (a 5xx page, another program), or `extension up` stopped after three failed reload calls                                                      |

`no_discovery` and `no_market` name the site and say how to choose another one
(`AGENTAGE_SITE_FQDN=<site>`). The other market
codes name the URL and why. With `AGENTAGE_DEBUG=1` a failed command also prints the original
error and its cause, with their stacks, on stderr (never on stdout).

The daemon's codes (the kit's envelope, and the cli's installer, which runs in the daemon):

| Code                                                    | When                                                                                                                                                                                                     |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOT_FOUND`                                             | no such extension (404); from the installer: no such id or version on npm, or a repo-market commit no longer in its clone                                                                                |
| `VALIDATION_ERROR`                                      | a body the daemon refuses (400); the package's `agentage.id` is another id                                                                                                                               |
| `INVALID_SETTING`                                       | `configure` or `config set` of an undeclared key, or a value of the wrong type (400)                                                                                                                     |
| `INVALID_SECRET`                                        | `config set` or `unset` of a secret no installed extension declares (400)                                                                                                                                |
| `SHARED_CONFLICT`                                       | `config set` of a `shared.<key>` two extensions declare with another type or enum (400)                                                                                                                  |
| `START_FAILED`                                          | a change whose new child did not start; the old one runs on (400)                                                                                                                                        |
| `CONFLICT`                                              | the id is installed (409, the details name its id, version and folder); `install` turns it into "already installed". Or an install of that id still runs after a timeout: the line names `daemon status` |
| `INSTALLATION_UNREADABLE`                               | `installation.json` cannot be read (409, `details.reason` such as `EACCES`); no change is written until it is fixed                                                                                      |
| `DAEMON_RUNNING`                                        | another live daemon owns the config folder (409); a second `daemon run` exits 1 with `already_running`                                                                                                   |
| `TIMEOUT`                                               | the installer did not answer in its time (504); the daemon recorded nothing: when `daemon status` no longer lists it under `pending`, run the command again (a download that finished is reused)         |
| `FORBIDDEN`                                             | a Host or Origin that is not this machine (403)                                                                                                                                                          |
| `UNAVAILABLE`                                           | the daemon has no installer (501), the extension is not running, a file of the daemon is locked by another process, other changes ran too long, or the daemon stops (503): try again                     |
| `INSTALL_FAILED`                                        | npm could not install it; the message holds npm's last lines (502)                                                                                                                                       |
| `PRIVATE_ENTRY`                                         | the market entry has no npm package (400)                                                                                                                                                                |
| `MARKET_UNREACHABLE`, `MARKET_FAILED`, `MARKET_TIMEOUT` | the market codes above, from the installer (502): with no version, or a refused answer                                                                                                                   |
| `MARKET_AUTH`                                           | not used by the installer: it reads only the repo market's clone, which the cli fetched                                                                                                                  |
| `MARKET_GONE`                                           | a repo-market version whose market is no longer in `markets.json` and is not on disk (404)                                                                                                               |
| `BUILD_FAILED`                                          | a repo-market extension did not build: the message holds npm's last lines; no tree and no row are left (400)                                                                                             |

The installer runs in the daemon, so it uses the site the daemon had when it started: to install
from another site, `AGENTAGE_SITE_FQDN=<site> agentage daemon restart`, then install.

A usage error (an unknown flag, a missing argument) exits 2 with no object; with `--json` it
exits 1 with the error object, code `usage`, and the usage line on stderr.

| Command                                               | `data`                                                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup`                                               | `{ extensions: [...] }`, the rows as `extension doctor` has them                                                                                                                      |
| `extension install`, `disable`, `enable`, `configure` | the daemon's row `{ id, version, source, state, enabled, error? }`                                                                                                                    |
| `extension list`                                      | the daemon's rows; a folder row has `source: "folder"` and `path`                                                                                                                     |
| `extension list --available`                          | `[{ id, version }]` from the market; `meta.skipped` is `[{ id, reason }]`; `meta.down` when silent; with repo markets each row adds `market` (and `commit`, `description`, `invalid`) |
| `extension market add`                                | `{ name, repo, added, extensions, already }`                                                                                                                                          |
| `extension market list`                               | `[{ name, repo, added, extensions }]`                                                                                                                                                 |
| `extension market remove`                             | `{ name, repo }`                                                                                                                                                                      |
| `extension update`                                    | `[{ id, from, to, updated }]`                                                                                                                                                         |
| `extension remove`                                    | `{ id, purged }`                                                                                                                                                                      |
| `update`                                              | `{ installed, status, latest, updated, extensions }`, `skipped` with the daemon off                                                                                                   |
| `extension create`                                    | `{ id, dir, from, kept, installed, url }`                                                                                                                                             |
| `extension build`                                     | `{ dir, built, contracts, conforms }`; the kit's result for images                                                                                                                    |
| `extension release`                                   | `{ id, version, tag, built, published }`; `--changed`: `{ released, unchanged }`, with `--dry-run` `{ dryRun, changed, unchanged }`                                                   |
| `extension up`, `down`                                | `up`: `{ id, version, url, port, stoppedBy }` (`--docker`: `{ lines }`); `down`: `{ local, lines }`                                                                                   |
| `extension token`                                     | `{ token }`; nothing else is printed                                                                                                                                                  |

`setup` with `--json` does not open a browser: when it must sign in it needs `--no-browser`, else
it fails with `confirmation_required`. `extension remove --purge` with `--json` needs `--yes`, else
`confirmation_required`.

`logs` prints its own JSON (see [logs](#logs)). `status`, `extension doctor` and `check`, and `setup` with `--dry-run` or `--check`, keep
their own JSON (described under each command) because tools read it today. An error they hit
before printing anything is the error object; after the report it stays a red line on stderr and
exit 1. A command an extension adds takes its own `--json`, which the extension owns.

## Exit codes

| Code         | Meaning                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------- |
| `0`          | Success, including `--help`, `--version`, and `status` while signed out                             |
| `1`          | A step failed: sign-in, install or update failed, a refused or invalid profile, or an invalid token |
| `2`          | Usage error: an unknown command or flag, a missing flag value, or no command                        |
| `3`          | Only `daemon run` (the daemon process): its port is in use                                          |
| `129`, `130` | Only `extension up`: stopped by a closed terminal or by Ctrl-C                                      |

`setup` and `extension doctor` also exit 1 when an
extension failed to load, `extension install` and `configure` exit 1 when it failed to start or on integrity drift, `extension build` exits 1 when a build or push
fails, `extension up`, `down` and `token` exit 1 when the kit's step fails (`token` also when the stack up is another folder's), an extension command
exits 1 when its extension cannot load (a kit-built one exits with the kit's code), `setup --check` exits 1 when
the machine is not converged.
Signed in, `setup` also exits 1 when this machine is connected to another account; when your
account cannot be reached it carries on (exit 0).

Errors go to stderr; stdout carries only command output (`status --json` stays parseable).

## Environment

The extensions directory is `AGENTAGE_EXTENSIONS_DIR` when that variable is set and not empty.
Otherwise it is `extensions` inside the config directory. The config directory is
`AGENTAGE_CONFIG_DIR` when set and not empty. Otherwise it is `.agentage` in the home directory
(`$HOME`). So `AGENTAGE_CONFIG_DIR` moves the extensions directory too, unless
`AGENTAGE_EXTENSIONS_DIR` is set. `<config>` below means the config directory.

| Variable                       | Purpose                                                                                                 | Default               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------- |
| `AGENTAGE_SITE_FQDN`           | Target host                                                                                             | `agentage.io`         |
| `AGENTAGE_CORE_URL`            | The origin of the market in place of the one the site's discovery names; the daemon reads it at start   | unset                 |
| `AGENTAGE_CONFIG_DIR`          | Config and credentials directory (`auth.json`)                                                          | `$HOME/.agentage`     |
| `AGENTAGE_TOKEN`               | Personal access token for CI and headless machines                                                      | unset                 |
| `NO_COLOR`                     | Disable colored output (any non-empty value)                                                            | unset                 |
| `AGENTAGE_EXTENSIONS_DIR`      | Extensions directory (the trees and their lock)                                                         | `<config>/extensions` |
| `AGENTAGE_DEBUG`               | `1` prints one stderr line for each call that registers this machine, and the stack of a failed command | unset                 |
| `AGENTAGE_DAEMON_PORT`         | The daemon's port on 127.0.0.1                                                                          | `4243`                |
| `AGENTAGE_NO_DAEMON`           | `1`: no daemon is started or used (`daemon_disabled`)                                                   | unset                 |
| `AGENTAGE_STARTED_BY`          | `desktop` when the desktop starts the daemon (`startedBy` in `daemon.json`)                             | `cli`                 |
| `AGENTAGE_SIGN_IN_RETURN`      | `desktop`: the sign-in page ends with the deep link `agentage://signed-in`                              | unset                 |
| `AGENTAGE_REGISTER_TIMEOUT_MS` | Time limit of `register` in milliseconds (a positive integer); tests shorten it                         | `10000`               |
| `AGENTAGE_DAEMON_CLOCK_RATE`   | Tests only: the test clock of the daemon it starts (`createDaemon({ clockRate })`)                      | unset                 |

## Files

Everything lives in the config directory, `~/.agentage` by default:

| Path                                    | What                                                  |
| --------------------------------------- | ----------------------------------------------------- |
| `~/.agentage/auth.json`                 | your sign-in, owner-only                              |
| `~/.agentage/profile.json`              | the profile: what this account wants                  |
| `~/.agentage/machine.json`              | this machine's id, name, dev extensions and account   |
| `~/.agentage/installation.json`         | this machine's extension list, written by the daemon  |
| `~/.agentage/installations-report.json` | the last report to your account: time, count, digest  |
| `~/.agentage/daemon.json`               | the running daemon: pid, port, host token; owner-only |
| `~/.agentage/extensions/`               | installed extensions, one tree per id and version     |
| `~/.agentage/state/`                    | the last run of each extension                        |
| `~/.agentage/commands.json`             | cli 0.51's command holders; read, never written       |
| `~/.agentage/settings.json`             | extension settings by id, `shared` for `shared.<key>` |
| `~/.agentage/secrets.json`              | extension secrets, the same rows; owner-only          |
| `~/.agentage/data/<id>/`                | what each extension keeps                             |
| `~/.agentage/data/_local/<id>/sqlite/`  | its SQLite databases, `<name>/db.sqlite`              |
| `~/.agentage/logs/`                     | `daemon.log` and each extension's log                 |

`status` writes `machine.json` even before you sign in.

To uninstall, run `agentage setup --disconnect`, then `npm uninstall -g @agentage/cli`, then
delete `~/.agentage`.
