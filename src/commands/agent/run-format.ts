export const secs = (ms: unknown): string => `${(Number(ms) / 1000).toFixed(1)} s`;

export const startTime = (iso: string): string => {
  const at = new Date(iso);
  const two = (n: number): string => String(n).padStart(2, '0');
  if (Number.isNaN(at.getTime())) return '-';
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${day} ${two(at.getHours())}:${two(at.getMinutes())}`;
};
