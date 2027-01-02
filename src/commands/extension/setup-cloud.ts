import chalk from 'chalk';
import { type Account } from '../../core/profile/cloud.js';
import {
  forgetAccount,
  loadMachine,
  readMachine,
  setAccount,
  type MachineFile,
} from '../../core/profile/machine.js';
import { defaultProfile, readProfile } from '../../core/profile/profile.js';
import { disconnectMachine, registerMachine } from '../../core/profile/register.js';
import { type Profile } from '../../core/profile/schema.js';
import { line } from './line.js';
import { checkAccount, type EditDeps, type ProfileDeps } from './sync.js';

export interface AccountSetupDeps extends EditDeps {
  signOut: () => Promise<void>;
}

const FILE_NOTE = 'from a file (setup --profile)';

// profile.json: null when absent; an invalid one stops setup naming each problem.
const localCopy = (): Profile | null => {
  const parsed = readProfile();
  if (parsed === null) return null;
  if (parsed.ok) return parsed.profile;
  throw new Error(`profile.json is invalid:\n${parsed.errors.map((e) => `  ${e}`).join('\n')}`);
};

// Plain setup installs this machine's profile.json; with none, nothing, and setup goes on.
const fromLocalCopy = async (deps: ProfileDeps): Promise<void> => {
  const local = localCopy();
  if (local === null) return console.error(chalk.dim('no local profile.json, nothing installed'));
  await deps.installProfile(local);
};

const profileFrom = async (machine: MachineFile, deps: ProfileDeps): Promise<void> => {
  if (machine.profileSource !== 'file') return fromLocalCopy(deps);
  console.log(line('profile', FILE_NOTE));
  return deps.installProfile(localCopy() ?? defaultProfile());
};

// The first signed-in setup records the account; another account is refused until --disconnect.
const connect = async (account: Account): Promise<MachineFile> => {
  const machine = await loadMachine();
  const userId = await checkAccount(account, machine);
  return userId === null || machine.accountId !== null ? machine : setAccount(userId);
};

// Registration runs alongside the profile, so it never delays setup by more than its 2 s.
export const accountSetup = async (deps: ProfileDeps): Promise<void> => {
  const account = await deps.account();
  if (account === null) return fromLocalCopy(deps);
  const platform = await account.platform();
  const machine = await connect(account);
  const registered = platform ? registerMachine(account.machines, machine) : false;
  try {
    await profileFrom(machine, deps);
  } finally {
    if (await registered) console.log(line('registered', `${machine.id} at ${platform}`));
  }
};

// setup --disconnect: the account marks this machine disconnected, then it forgets the account.
export const disconnect = async (
  deps: Pick<AccountSetupDeps, 'account' | 'signOut'>
): Promise<void> => {
  const machine = readMachine();
  const account = await deps.account();
  const platform = account === null ? null : await account.platform().catch(() => null);
  if (machine !== null && account !== null && platform !== null)
    await disconnectMachine(account.machines, machine.id);
  await deps.signOut();
  if (machine !== null) await forgetAccount();
};
