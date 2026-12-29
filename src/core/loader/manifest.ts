import { isRecord } from '../../lib/fs/json-file.js';
import { EXTENSION_API_VERSION } from '../../extension.js';
import { kitVersion } from '../kit-version.js';
import { isRange, satisfies } from '../semver-range.js';
import {
  cliEntryOf,
  isKitShaped,
  kitCommandsOf,
  kitShapeProblem,
  type KitCommand,
} from './kit-manifest.js';

export const ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const DEFAULT_ENGINE = '^1';

export const CORE_COMMANDS = [
  'setup',
  'status',
  'update',
  'extension',
  'config',
  'add',
  'remove',
  'help',
];
// Core commands whose name an extension may still have as its id.
export const CORE_VERBS = [...CORE_COMMANDS, 'auth', 'daemon', 'agent', 'logs'];
const DEVICE_NAMES = ['con', 'prn', 'aux', 'nul'].concat(
  ...Array.from({ length: 10 }, (_, n) => [`com${n}`, `lpt${n}`])
);
// `shared` owns the shared.<key> values (D125.2): no verb, but never an id.
const RESERVED_IDS: ReadonlySet<string> = new Set([...CORE_COMMANDS, 'shared', ...DEVICE_NAMES]);
const SUBCOMMAND = /^[a-z0-9][a-z0-9-]*$/;

// `api`: the 1.0 extension API, register(ctx); `kit`: built on the extension kit (agentage.parts).
export type ManifestKind = 'api' | 'kit';

export interface ManifestInfo {
  kind: ManifestKind;
  name: string | null;
  version: string | null;
  id: string | null;
  engine: string;
  entry: string | null;
  commands: string[];
  peers: string[];
  optionalPeers: string[];
  // Read as data; checked against the profile's config by checkConfig.
  configuration: Record<string, unknown>;
  // kit only: agentage.commands with their summaries, for help without running code.
  kitCommands: KitCommand[];
  // kit only: what is wrong with the block's shape.
  shape: string | null;
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const fromConditions = (value: unknown, depth = 0): string | null => {
  if (typeof value === 'string') return value;
  if (!isRecord(value) || depth > 3) return null;
  return fromConditions(value['import'], depth + 1) ?? fromConditions(value['default'], depth + 1);
};

// Node semantics: a present `exports` field is authoritative, `main` only applies without it.
const entryOf = (pkg: Record<string, unknown>): string | null => {
  const exp = pkg['exports'];
  if (exp === undefined) return str(pkg['main']);
  if (isRecord(exp) && '.' in exp) return fromConditions(exp['.']);
  const subpathsOnly = isRecord(exp) && Object.keys(exp).some((key) => key.startsWith('.'));
  return subpathsOnly ? null : fromConditions(exp);
};

const optionalPeersOf = (meta: Record<string, unknown>): string[] =>
  Object.entries(meta)
    .filter(([, m]) => isRecord(m) && m['optional'] === true)
    .map(([name]) => name);

const kitInfo = (pkg: Record<string, unknown>, agentage: Record<string, unknown>): ManifestInfo => {
  const kitCommands = kitCommandsOf(agentage['commands']);
  return {
    kind: 'kit',
    name: str(pkg['name']),
    version: str(pkg['version']),
    id: str(agentage['id']),
    engine: str(record(pkg['engines'])['agentage']) ?? '',
    entry: cliEntryOf(agentage['parts']),
    commands: kitCommands.map((command) => command.name),
    peers: [],
    optionalPeers: [],
    configuration: {},
    kitCommands,
    shape: kitShapeProblem(agentage),
  };
};

export const manifestInfo = (pkg: Record<string, unknown>): ManifestInfo => {
  const agentage = record(pkg['agentage']);
  if (isKitShaped(agentage)) return kitInfo(pkg, agentage);
  return {
    kind: 'api',
    name: str(pkg['name']),
    version: str(pkg['version']),
    id: str(agentage['id']),
    engine: str(record(pkg['engines'])['agentage']) ?? DEFAULT_ENGINE,
    entry: entryOf(pkg),
    commands: [...new Set(strings(record(agentage['contributes'])['commands']))],
    peers: Object.keys(record(pkg['peerDependencies'])),
    optionalPeers: optionalPeersOf(record(pkg['peerDependenciesMeta'])),
    configuration: record(agentage['configuration']),
    kitCommands: [],
    shape: null,
  };
};

const idProblem = (id: string | null): string | null => {
  if (id === null) return 'agentage.id is missing';
  if (!ID_PATTERN.test(id)) return `agentage.id "${id}" must match [a-z][a-z0-9-]*`;
  return RESERVED_IDS.has(id) ? `agentage.id "${id}" is reserved` : null;
};

// `against` names what the range must match: the extension API, or the kit.
const engineProblem = (engine: string, version: string, against: string): string | null => {
  if (!isRange(engine)) return `engines.agentage "${engine}" is not a supported range`;
  if (satisfies(version, engine)) return null;
  return `engines.agentage "${engine}" does not match ${against} ${version}`;
};

// C10 (D8): the oldest kit minor this cli runs; it moves only with a breaking ctx change.
export const KIT_FLOOR = '0.12';

// KIT_FLOOR up to the bundled minor: they share its parts and command contract (the update smoke).
export const olderKitMinors = (kit: string = kitVersion()): string[] => {
  const [major, minor] = kit.split('.').map(Number);
  const [floorMajor, floor] = KIT_FLOOR.split('.').map(Number);
  if (major !== floorMajor || minor === undefined || floor === undefined) return [];
  return Array.from({ length: Math.max(0, minor - floor) }, (_, i) => `${major}.${floor + i}`);
};

const versionsOf = (minor: string): string[] =>
  Array.from({ length: 100 }, (_, patch) => `${minor}.${patch}`);

const olderMinorOf = (engine: string, kit: string): string | null => {
  if (!isRange(engine) || satisfies(kit, engine)) return null;
  const minors = olderKitMinors(kit);
  return minors.find((minor) => versionsOf(minor).some((v) => satisfies(v, engine))) ?? null;
};

export const olderKitWarning = (minor: string): string =>
  `built on kit ${minor}, update the extension`;

// A range this kit does not satisfy and an older hosted minor does: a warning, never a problem.
export const onPreviousKit = (engine: string, kit: string = kitVersion()): boolean =>
  olderMinorOf(engine, kit) !== null;

export const kitWarning = (info: ManifestInfo, kit: string = kitVersion()): string | null => {
  const minor = info.kind === 'kit' ? olderMinorOf(info.engine, kit) : null;
  return minor ? olderKitWarning(minor) : null;
};

const kitRangeProblem = (engine: string, kit: string): string | null => {
  if (engine === '') return 'engines.agentage is missing';
  return onPreviousKit(engine, kit) ? null : engineProblem(engine, kit, 'kit');
};

// A kit-shaped range is over the kit's version; it has no default.
const kitProblem = (info: ManifestInfo, kit: string): string | null =>
  idProblem(info.id) ?? info.shape ?? kitRangeProblem(info.engine, kit);

// Commands are named after the id, so no two extensions, nor the core, can claim one.
const commandsProblem = (id: string, commands: string[]): string | null => {
  const ownSub = (name: string) =>
    name.startsWith(`${id}:`) && SUBCOMMAND.test(name.slice(id.length + 1));
  const bad = commands.find((name) => name !== id && !ownSub(name));
  if (bad === undefined) return null;
  return `agentage.contributes.commands: "${bad}" must be "${id}" or "${id}:<name>"`;
};

// Static checks only: the manifest is read as data and the entry is never imported.
export const manifestProblem = (
  pkg: string,
  info: ManifestInfo,
  api: string = EXTENSION_API_VERSION,
  kit: string = kitVersion()
): string | null => {
  if (info.name !== pkg) return `package.json name ${JSON.stringify(info.name)} is not ${pkg}`;
  if (info.kind === 'kit') return kitProblem(info, kit);
  return (
    idProblem(info.id) ??
    engineProblem(info.engine, api, 'extension API') ??
    (info.entry === null ? 'no entry point (exports or main)' : null) ??
    commandsProblem(info.id ?? '', info.commands)
  );
};
