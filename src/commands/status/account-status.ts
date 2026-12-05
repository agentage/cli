import { type Account } from '../../core/profile/cloud.js';
import { seenMachine } from '../../core/profile/register.js';
import { gatherExtensions, type ExtensionsGather } from '../extension/rows.js';

// `status`: marks this machine seen (does the account know it?) and names its platform.
export const gatherWithAccount = async (account: Account | null): Promise<ExtensionsGather> => {
  const gathered = await gatherExtensions();
  const { machine } = gathered.status;
  const platform = account === null ? null : await account.platform().catch(() => null);
  const registered =
    account === null || platform === null ? null : await seenMachine(account.machines, machine.id);
  const status = { ...gathered.status, machine: { ...machine, registered, platform } };
  return { ...gathered, status };
};
