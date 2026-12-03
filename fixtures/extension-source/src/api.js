// @ts-check

/** @typedef {(method: 'get', path: string, spec: { summary: string }, handler: () => Promise<unknown>) => void} Route */

/** @param {{ route: Route }} ctx */
export const create = ({ route }) => {
  route('get', '/shout', { summary: 'the default text in upper case' }, async () => ({
    text: 'BUILT FROM SOURCE',
  }));
};
