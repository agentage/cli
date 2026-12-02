// @ts-check

/** @typedef {{ log: (...data: unknown[]) => void }} Out */
/** @typedef {{ run: (sql: string, params?: unknown[]) => Promise<unknown>, all: (sql: string) => Promise<Record<string, unknown>[]> }} Db */

/** @param {{ out: Out, args: Record<string, unknown>, settings: Record<string, unknown>, db: (name: string) => Db }} ctx */
export const create = ({ out, args, settings, db }) => ({
  note: async () => {
    await db('notes').run('INSERT INTO notes (body) VALUES (?)', [String(args['text'])]);
    const rows = await db('notes').all('SELECT body FROM notes');
    out.log(`color=${settings['color']} notes=${rows.length}`);
    return 0;
  },
});
