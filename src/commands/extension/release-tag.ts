import { ensureEmpty, type Exec, type GuardInput } from './release-guard.js';
import { fail, step } from './release-steps.js';

// True only when this run made the ref: a tag that was there before is never this run's to delete.
const createTag = async ({ repo, sha, tag }: GuardInput, run: Exec): Promise<boolean> => {
  const ref = ['-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`];
  const made = await run('gh', ['api', `repos/${repo}/git/refs`, ...ref]);
  if (made.ok) {
    step(`tag: ${tag} created on ${sha}`);
    return true;
  }
  if (!/Reference already exists/.test(made.err)) fail(`tag: ${made.err}`);
  const at = await run('gh', ['api', `repos/${repo}/git/ref/tags/${tag}`, '--jq', '.object.sha']);
  const on = at.out.trim();
  if (on !== sha) fail(`tag: ${tag} is on ${on || at.err}, not ${sha}: a moved tag is refused`);
  step(`tag: ${tag} is on ${sha}`);
  return false;
};

// Never throws: the error of the failed step is the one to report.
const dropTag = async (g: GuardInput, run: Exec): Promise<void> => {
  try {
    await ensureEmpty(g, run);
    const ref = `repos/${g.repo}/git/refs/tags/${g.tag}`;
    const gone = await run('gh', ['api', '-X', 'DELETE', ref]);
    if (!gone.ok) throw new Error(gone.err);
    step(`cleanup: ${g.tag} deleted: this run made it, it has no record and no image`);
  } catch (e) {
    console.log(`FAIL cleanup: ${g.tag} stays: ${(e as Error).message}`);
  }
};

// Covers the image step only: after it the images are pushed, or npm may hold the version.
export const withTag = async <T>(g: GuardInput, run: Exec, images: () => Promise<T>) => {
  const made = await createTag(g, run);
  try {
    return await images();
  } catch (e) {
    if (made) await dropTag(g, run);
    throw e;
  }
};
