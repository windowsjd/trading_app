import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatCurrency,
  formatDisplayDecimal,
  formatFixedMoneyDecimal,
  formatFixedPercent,
  formatFixedSignedPercent,
  formatKstDateTime,
  formatKrw,
  formatMoney,
  formatPercent,
  formatQuantityDecimal,
  formatUsd,
  getAssetNameSubline,
  getAssetNameDisplay,
  getAssetSymbolDisplay,
  getAssetSymbolMarketDisplay,
  normalizeCurrencyCode,
} from './format.ts';

test('formatDisplayDecimal trims fractional padding without parsing identifiers', async (t) => {
  await t.test('removes only trailing fractional zeros', () => {
    assert.equal(formatDisplayDecimal('1.000000'), '1');
    assert.equal(formatDisplayDecimal('1.230000'), '1.23');
    assert.equal(formatDisplayDecimal('18.97345900'), '18.973459');
    assert.equal(formatDisplayDecimal('0.001000'), '0.001');
    assert.equal(formatDisplayDecimal('1.0200'), '1.02');
    assert.equal(formatDisplayDecimal('1.0020'), '1.002');
    assert.equal(formatDisplayDecimal('0.000100'), '0.0001');
    assert.equal(formatDisplayDecimal('10.0100'), '10.01');
    assert.equal(formatDisplayDecimal('100.0010'), '100.001');
    assert.equal(formatDisplayDecimal('30.0000'), '30');
    assert.equal(formatDisplayDecimal('30.5000'), '30.5');
  });

  await t.test('preserves integer zeros, separators and meaningful signs', () => {
    assert.equal(formatDisplayDecimal('1000'), '1000');
    assert.equal(formatDisplayDecimal('1200'), '1200');
    assert.equal(formatDisplayDecimal('1,234.00'), '1,234');
    assert.equal(formatDisplayDecimal('1,234.50'), '1,234.5');
    assert.equal(formatDisplayDecimal('1,234.56'), '1,234.56');
    assert.equal(formatDisplayDecimal('-1.2300'), '-1.23');
    assert.equal(formatDisplayDecimal('-0.0100'), '-0.01');
    assert.equal(formatDisplayDecimal('-0.00'), '0');
  });

  await t.test('does not reinterpret symbols, timestamps, UUIDs or IDs', () => {
    assert.equal(formatDisplayDecimal('000270'), '000270');
    assert.equal(formatDisplayDecimal('2026-08-25'), '2026-08-25');
    assert.equal(formatDisplayDecimal('15:30:00'), '15:30:00');
    assert.equal(
      formatDisplayDecimal('2026-08-25T03:44:48.000Z'),
      '2026-08-25T03:44:48.000Z',
    );
    assert.equal(
      formatDisplayDecimal('f1bda54a-5762-4d16-a5b0-76f56327356c'),
      'f1bda54a-5762-4d16-a5b0-76f56327356c',
    );
    assert.equal(formatDisplayDecimal('order-1000'), 'order-1000');
  });
});

test('formatKrw', async (t) => {
  await t.test('null / undefined / "" render as "-"', () => {
    assert.equal(formatKrw(null), '-');
    assert.equal(formatKrw(undefined), '-');
    assert.equal(formatKrw(''), '-');
    assert.equal(formatKrw('not-a-number'), '-');
  });

  await t.test('rounds to an integer and adds thousands separators', () => {
    assert.equal(formatKrw(1234.5678), '1,235');
    assert.equal(formatKrw('1234.4'), '1,234');
    assert.equal(formatKrw(1000000), '1,000,000');
  });

  await t.test('handles negative amounts', () => {
    assert.equal(formatKrw(-1234.5678), '-1,235');
    assert.equal(formatKrw(-999), '-999');
  });
});

test('formatUsd', async (t) => {
  await t.test('null / undefined / "" render as "-"', () => {
    assert.equal(formatUsd(null), '-');
    assert.equal(formatUsd(undefined), '-');
    assert.equal(formatUsd(''), '-');
  });

  await t.test('rounds to 2 decimals, trims padding and adds separators', () => {
    assert.equal(formatUsd(1234.5678), '1,234.57');
    assert.equal(formatUsd(1000000), '1,000,000');
    assert.equal(formatUsd('0.1'), '0.1');
    assert.equal(formatUsd(10), '10');
    assert.equal(formatUsd(10.5), '10.5');
    assert.equal(formatUsd(10.55), '10.55');
    assert.equal(formatUsd(10.556), '10.56');
    assert.equal(formatUsd('1234.00'), '1,234');
    assert.equal(formatUsd('1234.50'), '1,234.5');
  });

  await t.test('handles negative amounts', () => {
    assert.equal(formatUsd(-1234.5678), '-1,234.57');
    assert.equal(formatUsd(-0.001), '0');
  });
});

test('normalizeCurrencyCode', () => {
  assert.equal(normalizeCurrencyCode('usd'), 'USD');
  assert.equal(normalizeCurrencyCode('USD '), 'USD');
  assert.equal(normalizeCurrencyCode('Usd'), 'USD');
  assert.equal(normalizeCurrencyCode('krw'), 'KRW');
  assert.equal(normalizeCurrencyCode(' KRW '), 'KRW');
  assert.equal(normalizeCurrencyCode('Krw'), 'KRW');
  assert.equal(normalizeCurrencyCode('EUR'), null);
  assert.equal(normalizeCurrencyCode(null), null);
  assert.equal(normalizeCurrencyCode(undefined), null);
});

test('formatCurrency (bare magnitude, currency shown separately)', async (t) => {
  await t.test('null / undefined / "" render as "-"', () => {
    assert.equal(formatCurrency(null, 'KRW'), '-');
    assert.equal(formatCurrency(undefined, 'USD'), '-');
    assert.equal(formatCurrency('', 'KRW'), '-');
  });

  await t.test('KRW renders as a bare integer', () => {
    assert.equal(formatCurrency(1234.5678, 'KRW'), '1,235');
    assert.equal(formatCurrency(1000000, 'KRW'), '1,000,000');
  });

  await t.test('USD rounds to 2 places and removes padding', () => {
    assert.equal(formatCurrency(1234.5678, 'USD'), '1,234.57');
    assert.equal(formatCurrency(1000000, 'USD'), '1,000,000');
    assert.equal(formatCurrency(1234.5, 'USD'), '1,234.5');
  });

  await t.test('negative amounts keep their sign', () => {
    assert.equal(formatCurrency(-1234.5678, 'KRW'), '-1,235');
    assert.equal(formatCurrency(-1234.5678, 'USD'), '-1,234.57');
  });

  await t.test('lower-case / padded currency codes are normalized', () => {
    assert.equal(formatCurrency(1234.5678, 'usd'), '1,234.57');
    assert.equal(formatCurrency(1234.5678, 'USD '), '1,234.57');
    assert.equal(formatCurrency(1234.5678, 'krw'), '1,235');
    assert.equal(formatCurrency(1234.5678, 'KRW '), '1,235');
  });

  await t.test('unknown currency falls back to a plain 2-decimal number', () => {
    // No decoration and never silently treated as KRW.
    assert.equal(formatCurrency(1234.5678, 'EUR'), '1,234.57');
    assert.equal(formatCurrency(1234.5678, null), '1,234.57');
    assert.equal(formatCurrency(1234.5678, undefined), '1,234.57');
  });
});

test('formatMoney (unit-carrying display)', async (t) => {
  await t.test('null / undefined / "" render as "-"', () => {
    assert.equal(formatMoney(null, 'KRW'), '-');
    assert.equal(formatMoney(undefined, 'USD'), '-');
    assert.equal(formatMoney('', 'KRW'), '-');
  });

  await t.test('KRW renders as an integer with the 원 unit', () => {
    assert.equal(formatMoney(1234.5678, 'KRW'), '1,235원');
    assert.equal(formatMoney(1000000, 'KRW'), '1,000,000원');
  });

  await t.test('USD renders with a $ prefix and trimmed 2-place rounding', () => {
    assert.equal(formatMoney(1234.5678, 'USD'), '$1,234.57');
    assert.equal(formatMoney(1000000, 'USD'), '$1,000,000');
    assert.equal(formatMoney(10, 'USD'), '$10');
    assert.equal(formatMoney(10.5, 'USD'), '$10.5');
  });

  await t.test('negative amounts keep their sign', () => {
    assert.equal(formatMoney(-1234.5678, 'KRW'), '-1,235원');
    assert.equal(formatMoney(-1234.5678, 'USD'), '$-1,234.57');
  });

  await t.test('lower-case / padded currency codes are normalized', () => {
    assert.equal(formatMoney(1234.5678, 'usd'), '$1,234.57');
    assert.equal(formatMoney(1234.5678, 'USD '), '$1,234.57');
    assert.equal(formatMoney(1234.5678, 'krw'), '1,235원');
    assert.equal(formatMoney(1234.5678, 'KRW '), '1,235원');
  });

  await t.test('unknown currency falls back to a plain 2-decimal number', () => {
    assert.equal(formatMoney(1234.5678, 'EUR'), '1,234.57');
    assert.equal(formatMoney(1234.5678, null), '1,234.57');
    assert.equal(formatMoney(1234.5678, undefined), '1,234.57');
  });
});

test('formatPercent', async (t) => {
  await t.test('null / undefined / "" render as "-"', () => {
    assert.equal(formatPercent(null), '-');
    assert.equal(formatPercent(undefined), '-');
    assert.equal(formatPercent(''), '-');
  });

  await t.test('rounds to the requested precision and trims padding', () => {
    assert.equal(formatPercent(12.3456), '12.35');
    assert.equal(formatPercent(-1.5), '-1.5');
    assert.equal(formatPercent(12.3456, 1), '12.3');
    assert.equal(formatPercent(5), '5');
    assert.equal(formatPercent(5.2), '5.2');
    assert.equal(formatPercent(5.25), '5.25');
    assert.equal(formatPercent(5.256), '5.26');
    assert.equal(formatPercent(-0.001), '0');
  });
});

test('fixed 2-decimal display formatters and quantity comma formatting', () => {
  assert.equal(formatFixedPercent('0'), '0.00');
  assert.equal(formatFixedPercent('-0.5'), '-0.50');
  assert.equal(formatFixedPercent('0.1'), '0.10');
  assert.equal(formatFixedPercent('-0.001'), '0.00');
  assert.equal(formatFixedPercent(null), '-');

  assert.equal(formatFixedSignedPercent('0'), '0.00%');
  assert.equal(formatFixedSignedPercent('-0.5'), '-0.50%');
  assert.equal(formatFixedSignedPercent('0.1'), '+0.10%');
  assert.equal(formatFixedSignedPercent('-47.64'), '-47.64%');
  assert.equal(formatFixedSignedPercent('-0.001'), '0.00%');
  assert.equal(formatFixedSignedPercent(null), '-');

  assert.equal(formatFixedMoneyDecimal('-429.5', 'USD', true), '-$429.50');
  assert.equal(formatFixedMoneyDecimal('472.01', 'USD'), '$472.01');
  assert.equal(formatFixedMoneyDecimal('0', 'USD', true), '$0.00');
  assert.equal(formatFixedMoneyDecimal('1000', 'KRW', true), '+1,000원');

  assert.equal(formatQuantityDecimal('3710.77547000'), '3,710.77547');
  assert.equal(formatQuantityDecimal('10.000000'), '10');
  assert.equal(formatQuantityDecimal('0.00080500'), '0.000805');
  assert.equal(formatQuantityDecimal('1234567'), '1,234,567');
  assert.equal(formatQuantityDecimal(null), '-');
});

test('getAssetNameDisplay', async (t) => {
  await t.test('hides pure numeric stock symbols while keeping the name', () => {
    assert.deepEqual(getAssetNameDisplay({ name: '삼성전자', symbol: '005930' }), {
      primary: '삼성전자',
      secondary: null,
    });
    assert.deepEqual(getAssetNameDisplay({ name: 'Kia', symbol: '000270' }), {
      primary: 'Kia',
      secondary: null,
    });
    assert.deepEqual(getAssetNameDisplay({ name: 'SK Hynix', symbol: '000660' }), {
      primary: 'SK Hynix',
      secondary: null,
    });
    assert.deepEqual(getAssetNameDisplay({ name: '005930', symbol: '005930' }), {
      primary: '-',
      secondary: null,
    });
  });

  await t.test('keeps useful non-numeric symbols as secondary text', () => {
    assert.deepEqual(getAssetNameDisplay({ name: 'Apple', symbol: 'AAPL' }), {
      primary: 'Apple',
      secondary: 'AAPL',
    });
    assert.deepEqual(
      getAssetNameDisplay({ name: '1inch', symbol: '1INCHUSDT' }),
      { primary: '1inch', secondary: '1INCHUSDT' },
    );
  });

  await t.test('falls back to symbol as primary when name is missing', () => {
    assert.deepEqual(getAssetNameDisplay({ name: null, symbol: 'AAPL' }), {
      primary: 'AAPL',
      secondary: null,
    });
    assert.deepEqual(getAssetNameDisplay({ symbol: 'BTCUSDT' }), {
      primary: 'BTCUSDT',
      secondary: null,
    });
  });

  await t.test('name-only keeps secondary null', () => {
    assert.deepEqual(getAssetNameDisplay({ name: 'Tesla', symbol: null }), {
      primary: 'Tesla',
      secondary: null,
    });
  });

  await t.test('identical name and symbol are not duplicated', () => {
    assert.deepEqual(getAssetNameDisplay({ name: 'AAPL', symbol: 'AAPL' }), {
      primary: 'AAPL',
      secondary: null,
    });
  });

  await t.test('empty asset renders as "-"', () => {
    assert.deepEqual(getAssetNameDisplay(null), { primary: '-', secondary: null });
    assert.deepEqual(getAssetNameDisplay({}), { primary: '-', secondary: null });
  });

  await t.test('a US listing with a Korean name shows it first and keeps the English name', () => {
    assert.deepEqual(getAssetNameDisplay({ name: 'Apple Inc.', symbol: 'AAPL', market: 'NAS' }), {
      primary: '애플', secondary: 'AAPL', english: 'Apple Inc.',
    });
    assert.deepEqual(getAssetNameDisplay({ name: 'NVIDIA Corp.', symbol: 'NVDA', market: 'NAS' }), {
      primary: '엔비디아', secondary: 'NVDA', english: 'NVIDIA Corp.',
    });
    // Without its English name the Korean one still leads, with nothing to repeat.
    assert.deepEqual(getAssetNameDisplay({ name: null, symbol: 'AAPL', market: 'NAS' }), { primary: '애플', secondary: 'AAPL' });
    // Another market's symbol, no market, or no Korean name at the source: unchanged.
    for (const asset of [{ name: 'Apple Inc.', symbol: 'AAPL', market: 'NYS' }, { name: 'Apple Inc.', symbol: 'AAPL' },
      { name: 'AT&T Inc.', symbol: 'T', market: 'NYS' }, { name: 'KLA Corp.', symbol: 'KLAC', market: 'NAS' }]) {
      assert.deepEqual(getAssetNameDisplay(asset), { primary: asset.name, secondary: asset.symbol }, JSON.stringify(asset));
    }
  });

  await t.test('a KRX listing shows its KRX listing name with its code, leading zeros kept', () => {
    assert.deepEqual(getAssetNameDisplay({ name: 'Samsung Electronics', symbol: '005930', market: 'KRX' }), {
      primary: '삼성전자', secondary: '005930', code: '005930',
    });
    // The listing short name, not the company name; Latin-letter names stay as listed.
    assert.equal(getAssetNameDisplay({ name: 'Hyundai Motor', symbol: '005380', market: 'KRX' }).primary, '현대차');
    assert.equal(getAssetNameDisplay({ name: 'LS ELECTRIC', symbol: '010120', market: 'KRX' }).primary, 'LS ELECTRIC');
    assert.equal(getAssetNameDisplay({ name: 'KEPCO', symbol: '015760', market: 'KRX' }).primary, '한국전력');
    // A code outside the map keeps its own name (never translated), still with its code.
    assert.deepEqual(getAssetNameDisplay({ name: 'New Listing', symbol: '900010', market: 'KRX' }), {
      primary: 'New Listing', secondary: '900010', code: '900010',
    });
    // Without market KRX nothing is guessed from a numeric symbol.
    assert.deepEqual(getAssetNameDisplay({ name: 'Samsung Electronics', symbol: '005930' }), {
      primary: 'Samsung Electronics', secondary: null,
    });
  });

  await t.test('the line under a Korean name keeps the English name and symbol; other assets keep their own line', () => {
    const line = (asset: { name?: string | null; symbol?: string | null; market?: string | null }) =>
      getAssetNameSubline(getAssetNameDisplay(asset));
    assert.equal(line({ name: 'Apple Inc.', symbol: 'AAPL', market: 'NAS' }), '(Apple Inc.) · AAPL');
    assert.equal(line({ name: 'Berkshire Hathaway Inc. Class B', symbol: 'BRK.B', market: 'NYS' }),
      `(Berkshire Hathaway Inc. Class B) · BRK.B`);
    // A KRX listing: its code in parentheses, leading zeros kept.
    assert.equal(line({ name: 'Samsung Electronics', symbol: '005930', market: 'KRX' }), '(005930)');
    assert.equal(line({ name: 'New Listing', symbol: '900010', market: 'KRX' }), '(900010)');
    // No English name to repeat, no market (never guessed from the symbol), the
    // same symbol on another market, or a coin: no such line.
    for (const asset of [{ name: null, symbol: 'AAPL', market: 'NAS' }, { name: 'Apple Inc.', symbol: 'AAPL' },
      { name: 'Apple Inc.', symbol: 'AAPL', market: 'NYS' }, { name: 'Samsung Electronics', symbol: '005930' },
      { name: 'Bitcoin', symbol: 'BTCUSDT', market: 'BINANCE' }])
      assert.equal(line(asset) === null, true, JSON.stringify(asset));
  });
});

test('asset symbol display policy', async (t) => {
  await t.test('hides only pure numeric symbols', () => {
    assert.equal(getAssetSymbolDisplay('000270'), null);
    assert.equal(getAssetSymbolDisplay('005930'), null);
    assert.equal(getAssetSymbolDisplay('000660'), null);
    assert.equal(getAssetSymbolDisplay('AAPL'), 'AAPL');
    assert.equal(getAssetSymbolDisplay('NVDA'), 'NVDA');
    assert.equal(getAssetSymbolDisplay('BTCUSDT'), 'BTCUSDT');
    assert.equal(getAssetSymbolDisplay('ETHUSDT'), 'ETHUSDT');
    assert.equal(getAssetSymbolDisplay('1INCHUSDT'), '1INCHUSDT');
    assert.equal(getAssetSymbolDisplay(' 000270 '), null);
  });

  await t.test('keeps market text without an empty separator', () => {
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: '000270', market: 'KRX' }),
      'KRX',
    );
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: 'AAPL', market: 'NASDAQ' }),
      'AAPL · NASDAQ',
    );
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: '000270', market: null }),
      null,
    );
  });

  await t.test('shows a crypto symbol without the BINANCE provider label', () => {
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: 'BTCUSDT', market: 'BINANCE' }),
      'BTCUSDT',
    );
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: '1INCHUSDT', market: ' binance ' }),
      '1INCHUSDT',
    );
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: null, market: 'BINANCE' }),
      null,
    );
    // Other market labels are unchanged (stocks, the futures list label).
    assert.equal(
      getAssetSymbolMarketDisplay({ symbol: 'BTCUSDT', market: 'USDⓈ-M 무기한' }),
      'BTCUSDT · USDⓈ-M 무기한',
    );
  });
});

test('formatKstDateTime', async (t) => {
  await t.test('converts UTC instants to fixed KST minute precision', () => {
    assert.equal(
      formatKstDateTime('2026-06-29T07:45:12.702Z'),
      '2026-06-29 16:45',
    );
    assert.equal(
      formatKstDateTime('2026-08-25T03:44:48.000Z'),
      '2026-08-25 12:44',
    );
  });

  await t.test('handles date rollover and explicit KST offsets', () => {
    assert.equal(
      formatKstDateTime('2026-12-31T15:30:00.000Z'),
      '2027-01-01 00:30',
    );
    assert.equal(
      formatKstDateTime('2026-08-25T12:44:48+09:00'),
      '2026-08-25 12:44',
    );
    assert.equal(
      formatKstDateTime(new Date('2026-08-25T03:44:48.000Z')),
      '2026-08-25 12:44',
    );
  });

  await t.test('returns a placeholder for missing and invalid values', () => {
    assert.equal(formatKstDateTime(null), '-');
    assert.equal(formatKstDateTime(undefined), '-');
    assert.equal(formatKstDateTime(''), '-');
    assert.equal(formatKstDateTime('not-a-date'), '-');
    assert.equal(formatKstDateTime(new Date(Number.NaN)), '-');
    assert.equal(formatKstDateTime('2026-08-25'), '-');
    assert.equal(formatKstDateTime('2026-08-25T12:44:48'), '-');
  });

  await t.test('does not expose seconds, milliseconds or offsets', () => {
    const display = formatKstDateTime('2026-06-29T07:45:12.702Z');
    assert.match(display, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u);
    assert.ok(!display.includes(':12'));
    assert.ok(!display.includes('.702'));
    assert.ok(!display.includes('Z'));
    assert.ok(!display.includes('+09:00'));
  });

  await t.test('is independent of the process/device timezone', () => {
    const previousTimezone = process.env.TZ;
    try {
      process.env.TZ = 'America/New_York';
      const newYork = formatKstDateTime('2026-08-25T03:44:48.000Z');
      process.env.TZ = 'Europe/London';
      const london = formatKstDateTime('2026-08-25T03:44:48.000Z');
      assert.equal(newYork, '2026-08-25 12:44');
      assert.equal(london, '2026-08-25 12:44');
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});
