# Release the cli

How `@agentage/cli` itself is released. A merge does not publish; the next release run does.

`prepare-release.yml` runs daily at 19:37 UTC, and the kit release dispatches it with the input
`kit=<version>`, plus `apphost=<version>` when it published a new apphost. A dispatch by hand works
too. It opens a `chore(release): X.Y.Z` PR and arms auto-merge; with `kit` or `apphost`, the same PR
pins those versions and bumps at least a patch. An `apphost` pin also moves the shell version in
`e2e/daemon-shell.test.ts`. With nothing new it opens no PR. `dry_run` only prints the plan. On the
merge, `release.yml` runs verify and the cli tier of the shared end-to-end gate (in a private repo)
on the packed cli, then publishes to npm with OIDC trusted publishing and provenance, and pushes the
tag `vX.Y.Z`. It skips a version already on npm. After a publish, the `chain` job dispatches
`chain.yml` in `agentage/kit` with `cli=X.Y.Z`.

- The `chain` job is red: the cli is published. Re-run that job only.
- A run with `kit` or `apphost` waits up to 15 minutes for a release in flight. If it is then red,
  dispatch it again after the publish.
- A run is red with `release is stuck`: the open release PR, or the version commit with no tag, is
  older than 24 hours. Merge or close the PR, or finish the publish (see the next points). A daily
  run can report it one day late.
- A kit or apphost minor or major is a hand PR.

- The publish worked but the tag push failed: push the tag by hand on the release commit
  (`git tag vX.Y.Z <release commit> && git push origin vX.Y.Z`); never publish again. The `chain`
  job was skipped: run `gh workflow run chain.yml -R agentage/kit -f cli=X.Y.Z`.
- The cli tier failed: fix the cli or the e2e test, then dispatch `release.yml` again.
- `release.yml` runs only the `@smoke` tests of that cli tier on the candidate. The
  lifecycle, execution and reload tests of the gate run on its own PRs against the published
  cli.
- Before the release PR merges, check: the PR checks of the release commit are green, and the cli
  project of the gate passes in full against the packed tarball of that commit
  (`AGENTAGE_CLI_TARBALL=<tgz> npm run test:cli -- --retries=0`).

## A bad published version

The release line goes forward only. `release.yml` skips a version that is on npm already.

1. Revert the bad commit on `master` with a PR.
2. Dispatch `prepare-release.yml` with `bump: patch`. Its release publishes the fixed version.
3. Until then, a user goes back with `npm install -g @agentage/cli@<good version>` and `agentage daemon restart` (a newer daemon that runs is not downgraded by itself). `agentage update` installs the newest version again.
4. The owner can mark the bad version with `npm deprecate @agentage/cli@<bad version> "<reason>"`. Do not unpublish it.
