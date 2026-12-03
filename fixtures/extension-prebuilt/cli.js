// @ts-check

/** @typedef {{ log: (...data: unknown[]) => void }} Out */

/** @param {{ out: Out }} ctx */
export const create = ({ out }) => ({
  greet: async () => {
    out.log('prebuilt, no build');
    return 0;
  },
});
