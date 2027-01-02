import { quietSignOut } from '../../lib/auth/sign-in.js';
import { signedInAccount } from '../extension/account.js';
import { disconnect } from '../extension/setup-cloud.js';

// The shell's Sign out is `setup --disconnect`; a rejection makes the route answer 500.
export const daemonSignOut =
  (deps = { account: signedInAccount, signOut: quietSignOut }) =>
  (): Promise<void> =>
    disconnect(deps);
