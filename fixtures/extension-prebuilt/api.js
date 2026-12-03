// @ts-check

/** @typedef {(method: 'get', path: string, spec: { summary: string }, handler: () => Promise<unknown>) => void} Route */

/** @param {{ route: Route }} ctx */
export const create = ({ route }) => {
  route('get', '/greet', { summary: 'the greeting' }, async () => ({ text: 'prebuilt' }));
};
