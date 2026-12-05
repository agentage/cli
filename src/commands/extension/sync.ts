import { type Npm } from '../../core/installer/npm.js';
import { type Account } from '../../core/profile/cloud.js';
import { accountMismatch, type MachineFile } from '../../core/profile/machine.js';
import { type Profile } from '../../core/profile/schema.js';
import { type AccountOf } from './account.js';

// npm and the account: the seams of setup.
export interface EditDeps {
  npm: () => Promise<Npm>;
  account: AccountOf;
}

// Plain setup: how the profile's extensions are installed (through the daemon).
export interface ProfileDeps extends EditDeps {
  installProfile: (profile: Profile) => Promise<void>;
}

// The signed-in account's id, refused when this machine is connected to another account.
export const checkAccount = async (account: Account, machine: MachineFile) => {
  const userId = await account.id();
  const mismatch = accountMismatch(machine, userId);
  if (mismatch) throw mismatch;
  return userId;
};
