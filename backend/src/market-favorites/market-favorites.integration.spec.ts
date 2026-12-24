import { spawnSync } from 'node:child_process';
const itDb = process.env.MARKET_FAVORITES_DB_INTEGRATION === '1' ? it : it.skip;
describe('market favorites PostgreSQL + HTTP invariants', () => {
  itDb(
    'members, guests, idempotent stars and the favorites-only list',
    () => {
      const result = spawnSync(
        'pnpm',
        ['tsx', 'scripts/market-favorites-integration.ts'],
        {
          cwd: process.cwd(),
          env: process.env,
          encoding: 'utf8',
          timeout: 120000,
        },
      );
      // A timeout, signal or spawn error has no exit code: name it.
      if (result.status !== 0)
        throw new Error(
          `market favorites integration exited ${result.status ?? result.signal ?? result.error?.message}\n${result.stdout}${result.stderr}`,
        );
      expect(result.stdout).toContain('market favorites PostgreSQL + HTTP ok');
    },
    150000,
  );
});
