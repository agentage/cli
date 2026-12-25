import type * as Kit from '@agentage/extension/contracts';

// Types only: the kit is never loaded at startup, and a newer daemon must not fail a parse.
// Wide is the one leniency: a word the kit adds later (a state, an op) passes through as it is.
type Wide<T, K extends keyof T> = Omit<T, K> & Record<K, string>;

// The kit's literal types: a value the kit changes fails the type-check here.
// A daemon of another protocol is restarted.
export const PROTOCOL: typeof Kit.DAEMON_PROTOCOL = 1;
export const DAEMON_SERVICE: typeof Kit.DAEMON_SERVICE = 'agentage-daemon';

// The states the cli acts on; any other one is only shown.
export const FAILED = 'failed' satisfies Kit.DaemonState;
export const STARTING = 'starting' satisfies Kit.DaemonState;

export type DaemonFile = Kit.DaemonFile;

export type HealthEntry = Wide<Kit.DaemonHealth['extensions'][number], 'state'>;
export type PendingChange = Wide<NonNullable<Kit.DaemonHealth['pending']>[number], 'op'>;
export type Health = Wide<Omit<Kit.DaemonHealth, 'extensions' | 'pending'>, 'status'> & {
  extensions: HealthEntry[];
  pending?: PendingChange[];
};

export type HostSummary = Wide<Kit.DaemonExtension, 'state'>;
export type HostReload = Wide<Kit.DaemonReload, 'state'>;
// The daemon may add fields to a row: `extension list --json` shows them.
export type HostRow = Wide<Kit.DaemonExtensionRow, 'state'> & Record<string, unknown>;

// `writes` is absent in the row of an older daemon.
export type AgentRow = Pick<Kit.AgentRow, 'id' | 'title' | 'tools' | 'model'> &
  Partial<Pick<Kit.AgentRow, 'writes'>>;
