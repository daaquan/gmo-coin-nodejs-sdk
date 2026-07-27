import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CryptoPublicRestClient, FxPublicRestClient } from '../src/rest-public.js';

/**
 * GMO's public `/v1/ticker` returns an ARRAY on both venues, with or without
 * `?symbol=`. Only FxPublicRestClient overrode getTicker to handle that, so
 * every crypto caller got a ZodError ("data: expected object, received array")
 * — including anything reading a BTC_JPY quote.
 */
const TICKER = {
  ask: '10694572',
  bid: '10693648',
  high: '10742203',
  last: '10693215',
  low: '10580247',
  symbol: 'BTC_JPY',
  timestamp: '2026-07-27T06:58:00.839Z',
  volume: '813.82',
};

function mockTickerResponse(data: unknown) {
  return vi.fn(async () =>
    new Response(JSON.stringify({ status: 0, data, responsetime: TICKER.timestamp }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  );
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe('public getTicker with the venue array response', () => {
  let fetchMock: ReturnType<typeof mockTickerResponse>;

  beforeEach(() => {
    fetchMock = mockTickerResponse([TICKER]);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  it('parses the crypto array response instead of failing on it', async () => {
    const result = await new CryptoPublicRestClient().getTicker('BTC_JPY');
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.symbol).toBe('BTC_JPY');
    expect(result.data.bid).toBe('10693648');
  });

  it('still parses the forex array response', async () => {
    const usdjpy = { ...TICKER, symbol: 'USD_JPY' };
    globalThis.fetch = mockTickerResponse([usdjpy]) as unknown as typeof fetch;
    const result = await new FxPublicRestClient().getTicker('USD_JPY');
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.symbol).toBe('USD_JPY');
  });

  it('picks the requested symbol when the venue answers with every symbol', async () => {
    globalThis.fetch = mockTickerResponse([
      { ...TICKER, symbol: 'ETH_JPY', bid: '1' },
      TICKER,
    ]) as unknown as typeof fetch;
    const result = await new CryptoPublicRestClient().getTicker('BTC_JPY');
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.bid).toBe('10693648');
  });

  it('reports a missing symbol as a failed Result, not a wrong quote', async () => {
    const result = await new CryptoPublicRestClient().getTicker('XRP_JPY');
    expect(result.success).toBe(false);
  });

  it('returns a Result — not a bare Ticker — on a cache hit', async () => {
    // The base implementation cached `result.data` but read it back as a
    // `Result`, so the second call resolved to an object whose `.success` was
    // undefined and callers threw `undefined` instead of returning a quote.
    const client = new CryptoPublicRestClient();
    await client.getTicker('BTC_JPY');
    const cached = await client.getTicker('BTC_JPY');
    expect(cached.success).toBe(true);
    if (!cached.success) return;
    expect(cached.data.symbol).toBe('BTC_JPY');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
