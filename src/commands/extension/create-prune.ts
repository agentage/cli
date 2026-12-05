// What else goes with a dropped part: manifest keys the kit refuses without it, the store's SQL, the contract file of api and mcp,
// and the dev dependencies no kept file imports or configures.
export const PRUNE: Record<string, { keys?: string[][]; paths?: string[]; dev?: string[] }> = {
  cli: { keys: [['agentage', 'commands']] },
  mcp: { keys: [['agentage', 'settings', 'mcp.listing']], paths: ['template.mcpc.json'] },
  api: { paths: ['openapi.json'] },
  store: { paths: ['migrations', 'seeds'] },
  app: {
    keys: [['agentage', 'app']],
    paths: ['src/app-part.test.tsx', 'src/app-lint.test.ts'],
    dev: ['@agentage/components', 'jsdom'],
  },
  ui: { dev: ['@agentage/widget', '@axe-core/playwright'] },
};

// Used by app and by ui: dropped only when both are.
const REACT = ['react', 'react-dom', '@types/react', '@types/react-dom'];

// eslint, tsconfig and playwright config still name playwright, jsx-a11y and react-hooks: those stay.
export const devDropped = (kept: string[]): string[] => [
  ...Object.entries(PRUNE).flatMap(([part, { dev = [] }]) => (kept.includes(part) ? [] : dev)),
  ...(kept.includes('app') || kept.includes('ui') ? [] : REACT),
];

// npm ci tolerates packages left in the lock, but its root entry should match package.json.
export const syncLockRoot = (root: Record<string, unknown>, dev: Record<string, unknown>): void => {
  const locked = root['devDependencies'] as Record<string, string> | undefined;
  if (!locked) return;
  for (const name of Object.keys(locked)) if (!(name in dev)) delete locked[name];
};
