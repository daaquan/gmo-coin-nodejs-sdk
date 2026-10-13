import { afterEach, describe, expect, it, vi } from 'vitest';

import { CryptoPrivateRestClient, FxPrivateRestClient } from '../src/rest.js';

/**
 * `/v1/executions` and `/v1/latestExecutions` answer `{ list, pagination? }` on
 * both venues, while both clients were typed as returning the bare array and
 * handed the envelope through untouched — every caller had to unwrap `list`
 * itself, behind a type that said there was nothing to unwrap.
 *
 * Payloads below are verbatim from live accounts, 2026-10-13. Note the ids are
 * JSON numbers on **both** venues, and forex rows carry `amount` /
 * `settledSwap`, which crypto rows do not.
 */
const CRYPTO_CLOSE = {
  executionId: 1680603520, fee: '0', lossGain: '-326', orderId: 9031133949,
  positionId: 294765952, price: '12961307', settleType: 'CLOSE', side: 'SELL',
  size: '0.001', symbol: 'BTC_JPY', timestamp: '2026-10-13T00:00:58.661Z',
};
const CRYPTO_OPEN = {
  executionId: 1680296392, fee: '0', lossGain: '0', orderId: 9028693633,
  positionId: 294765952, price: '13287120', settleType: 'OPEN', side: 'BUY',
  size: '0.001', symbol: 'BTC_JPY', timestamp: '2026-10-12T08:00:57.521Z',
};
const FX_CLOSE = {
  amount: '281.673', executionId: 20369315, fee: '-3.807', lossGain: '272.4',
  orderId: 28105711, positionId: 9891689, price: '158.625', settleType: 'CLOSE',
  settledSwap: '13.08', side: 'SELL', size: '1200', symbol: 'USD_JPY',
  timestamp: '2026-10-12T23:00:06.779Z',
};

function mockData(data: unknown) {
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ status: 0, data, responsetime: '2026-10-13T03:53:39.863Z' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  ) as unknown as typeof fetch;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe('crypto executions', () => {
  const client = () => new CryptoPrivateRestClient('key', 'secret');

  it('unwraps latestExecutions and keeps every field as GMO sent it', async () => {
    mockData({ list: [CRYPTO_CLOSE, CRYPTO_OPEN], pagination: { count: 2, currentPage: 1 } });
    const result = await client().getLatestExecutions({ symbol: 'BTC_JPY', count: '2' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([CRYPTO_CLOSE, CRYPTO_OPEN]);
  });

  it('reads a symbol never traded — a bare {} — as an empty list', async () => {
    mockData({});
    const result = await client().getLatestExecutions({ symbol: 'DOGE_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([]);
  });

  it('unwraps executions by executionId', async () => {
    mockData({ list: [CRYPTO_CLOSE] });
    const result = await client().getExecutions({ executionId: '1680603520' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]!.lossGain).toBe('-326');
  });

  it('keeps a field GMO adds later instead of rejecting the row', async () => {
    mockData({ list: [{ ...CRYPTO_CLOSE, somethingGmoAddedToday: 'x' }] });
    const result = await client().getLatestExecutions({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]).toMatchObject({ somethingGmoAddedToday: 'x' });
  });

  it('fails when the identity fields are actually missing', async () => {
    mockData({ list: [{ symbol: 'BTC_JPY' }] });
    const result = await client().getLatestExecutions({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(false);
  });
});

describe('fx executions', () => {
  const client = () => new FxPrivateRestClient('key', 'secret');

  it('unwraps latestExecutions without stripping amount / settledSwap / positionId', async () => {
    mockData({ list: [FX_CLOSE] });
    const result = await client().getLatestExecutions({ symbol: 'USD_JPY', count: '1' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([FX_CLOSE]);
  });

  it('reads an untraded symbol — { list: [] } — as an empty list', async () => {
    mockData({ list: [] });
    const result = await client().getLatestExecutions({ symbol: 'NZD_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([]);
  });

  it('unwraps executions by executionId', async () => {
    mockData({ list: [FX_CLOSE] });
    const result = await client().getExecutions({ executionId: '20369315' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]!.amount).toBe('281.673');
  });
});
