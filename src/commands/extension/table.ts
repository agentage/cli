// Columns padded to the widest cell; trailing spaces trimmed.
export const table = (rows: string[][]): string[] => {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length))) ?? [];
  return rows.map((r) =>
    r
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd()
  );
};

// Whole characters only, so an emoji is never split.
export const cut = (text: string, room: number): string => {
  const chars = Array.from(text);
  if (chars.length <= room) return text;
  return room > 3 ? `${chars.slice(0, room - 3).join('')}...` : '';
};
