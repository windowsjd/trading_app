import { spawnSync } from 'node:child_process';

const itDb = process.env.USD_KRW_RATE_DB_INTEGRATION === '1' ? it : it.skip;

describe('USD/KRW rate policy PostgreSQL integration', () => {
  itDb(
    'serves exchanges, orders and settlement through open, closed, outage and reopen',
    () => {
      const result = spawnSync(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['tsx', 'scripts/usd-krw-rate-integration.ts'],
        {
          cwd: process.cwd(),
          env: { ...process.env, NODE_ENV: 'test' },
          encoding: 'utf8',
          timeout: 180_000,
        },
      );
      if (result.status !== 0) throw new Error(result.stdout + result.stderr);
      expect(result.stdout).toContain('usd krw rate db integration ok');
    },
    190_000,
  );
});
