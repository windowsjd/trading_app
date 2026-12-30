import { spawnSync } from 'node:child_process';

const itDb =
  process.env.ASSET_PRICE_SNAPSHOT_RETENTION_DB_INTEGRATION === '1'
    ? it
    : it.skip;

describe('asset price snapshot retention PostgreSQL integration', () => {
  // One after the other: they share a database, and each leaves it empty.
  itDb.each([
    [
      'deletes exactly the unreferenced, superseded, out-of-retention rows and nothing that is evidence',
      'asset-price-snapshot-retention-integration.ts',
      'asset price snapshot retention integration ok:',
    ],
    [
      'applies the 48-hour policy at its boundary, after a switch from 14 days and around a general season',
      'asset-price-snapshot-retention-policy-integration.ts',
      'asset price snapshot retention policy ok:',
    ],
    [
      'deletes the same rows as the statement it replaced and reads a bounded number per statement',
      'asset-price-snapshot-retention-parity-integration.ts',
      'asset price snapshot retention parity ok:',
    ],
  ])(
    '%s',
    (_, script, success) => {
      const result = spawnSync('pnpm', ['tsx', `scripts/${script}`], {
        cwd: process.cwd(),
        env: process.env,
        encoding: 'utf8',
        timeout: 170000,
        maxBuffer: 16 * 1024 * 1024,
      });
      if (result.status !== 0)
        throw new Error(
          `${result.stdout.slice(-4000)}\n${result.stderr.slice(-4000)}`,
        );
      expect(result.stdout.includes(success)).toBe(true);
    },
    180000,
  );
});
