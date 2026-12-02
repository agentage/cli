// @ts-check

/** @typedef {{ log: (...data: unknown[]) => void }} Out */
/** @typedef {{ all: (sql: string) => Promise<Record<string, unknown>[]> }} Db */
/** @typedef {{ setting: (key: string) => unknown, secret: (key: string) => string, db: (name: string) => Db }} Values */

// The secret's length proves it arrived; its value is never printed.
/** @param {{ out: Out } & Values} ctx */
export const create = ({ out, setting, secret, db }) => ({
  read: async () => {
    const rows = await db('keeper.notes').all('SELECT body FROM notes');
    const nick = setting('shared.userNickName');
    const color = setting('keeper.color');
    const notes = rows.map((row) => row['body']).join(',');
    out.log(`nick=${nick} color=${color} token=${secret('keeper.token').length} notes=${notes}`);
    return 0;
  },
});
