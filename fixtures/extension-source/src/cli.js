// @ts-check

/** @typedef {{ log: (...data: unknown[]) => void }} Out */

/** @param {{ out: Out, args: Record<string, unknown> }} ctx */
export const create = ({ out, args }) => ({
  shout: async () => {
    const text = typeof args['text'] === 'string' ? args['text'] : 'built from source';
    out.log(text.toUpperCase());
    return 0;
  },
});
