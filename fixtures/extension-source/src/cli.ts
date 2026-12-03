interface Out {
  log: (...data: unknown[]) => void;
}

interface Context {
  out: Out;
  args: Record<string, unknown>;
}

export const create = ({ out, args }: Context) => ({
  shout: async (): Promise<number> => {
    const text = typeof args['text'] === 'string' ? args['text'] : 'built from source';
    out.log(text.toUpperCase());
    return 0;
  },
});
