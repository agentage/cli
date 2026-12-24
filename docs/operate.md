# Operate

| Topic                   | How                                                                                         | Page                                             |
| ----------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Release                 | A `chore(release)` PR, then `release.yml` publishes to npm.                                 | [release.md](release.md)                         |
| A bad published version | Publish a newer fixed version.                                                              | [release.md](release.md#a-bad-published-version) |
| Health of a machine     | `agentage status` and `agentage daemon status`.                                             | [reference.md](reference.md#daemon)              |
| Logs                    | `logs/daemon.log` and `logs/<id>.log` in the config folder. `AGENTAGE_DEBUG=1` prints more. | [reference.md](reference.md#files)               |
| Alarms and backup       | The cli runs on the machine of the user, so it has no service alarm and no backup.          |                                                  |
