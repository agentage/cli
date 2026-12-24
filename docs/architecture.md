# Architecture

The cli is a client. The daemon on the same machine runs the extensions.

```mermaid
flowchart LR
  person([Person or script]) --> cli[agentage cli]
  cli -->|HTTP on 127.0.0.1| daemon[Daemon: app host program]
  daemon --> ext[Extensions, one child process each]
  cli --> files[(Config folder: ~/.agentage)]
  daemon --> files
  cli -->|sign-in| auth[Identity service]
  cli -->|register the machine| platform[Platform]
  cli -->|discovery and market| site[Site and market]
  daemon -->|install trees| npm[(npm registry)]
  cli -->|create, repo markets| github[(GitHub)]
  cli -->|check, build, release| kit[Extension kit library]
```

| Part                        | What it does                                                                   | Who calls it                | It calls                                                |
| --------------------------- | ------------------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------- |
| cli                         | The commands of `agentage`                                                     | A person or a script        | The daemon, the identity service, the platform, the kit |
| Daemon                      | The app host program `@agentage/apphost`: installs and runs extensions         | The cli, local HTTP clients | The extensions, the package registry                    |
| Extensions                  | `register(ctx)` packages load in the cli; kit packages run parts in the daemon | cli, daemon                 | Their own targets                                       |
| Kit (`@agentage/extension`) | Rules, build and the command runner of kit packages                            | cli, daemon                 | Docker for images                                       |
| Config folder               | Sign-in, extension list, data and logs                                         | cli, daemon                 | Nothing                                                 |

How each command behaves is in [reference.md](reference.md). The source layout is in [CLAUDE.md](../CLAUDE.md).
