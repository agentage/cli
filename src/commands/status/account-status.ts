import { type Account } from '../../core/profile/cloud.js';
import { seenMachine } from '../../core/profile/register.js';
import { gatherExtensions, type ExtensionsGather } from '../extension/rows.js';
import { defaultReportDeps, reportInstallations, type ReportDeps } from '../extension/report.js';

// `status`: marks this machine seen (does the account know it?), reports what it runs when that
// changed or is 12 h old, and names its platform.
export const gatherWithAccount = async (
  account: Account | null,
  deps: ReportDeps = defaultReportDeps
): Promise<ExtensionsGather> => {
  const gathered = await gatherExtensions();
  const { machine } = gathered.status;
  const platform = account === null ? null : await account.platform().catch(() => null);
  const registered =
    account === null || platform === null ? null : await seenMachine(account.machines, machine.id);
  if (registered === true)
    await reportInstallations('changed', { ...deps, account: async () => account });
  const last = account === null ? null : deps.last();
  const reported = last && { at: last.at, count: last.count };
  const status = { ...gathered.status, machine: { ...machine, registered, platform, reported } };
  return { ...gathered, status };
};
