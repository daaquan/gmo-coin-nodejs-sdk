import { afterEach, describe, expect, it, vi } from 'vitest';

import { CryptoPrivateRestClient } from '../src/rest.js';

/**
 * GMO's crypto leverage list endpoints answer `{ list, pagination }`, and
 * `openPositions` rows carry `size`/`price`, not the `sumSize`/`avgPrice`/
 * `sumPrice` this SDK used to require (those are `positionSummary` fields).
 * Both bugs turned a live open position into a failed Result, so an account
 * holding a position looked exactly like a flat one.
 *
 * Payloads below are verbatim from a live account, 2026-08-06.
 */
const OPEN_POSITION = {
  leverage: '2',
  lossGain: '111',
  losscutPrice: '7565166',
  orderdSize: '0',
  positionId: 289764415,
  price: '10086887',
  side: 'BUY',
  size: '0.001',
  symbol: 'BTC_JPY',
  timestamp: '2026-08-04T16:00:19.415Z',
};

const POSITION_SUMMARY = {
  averagePositionRate: '10086887',
  positionLossGain: '111',
  side: 'BUY',
  sumOrderQuantity: '0',
  sumPositionQuantity: '0.001',
  symbol: 'BTC_JPY',
};

const ACTIVE_ORDER = {
  executedSize: '0',
  executionType: 'LIMIT',
  losscutPrice: '0',
  orderId: 223456789,
  price: '9800000',
  rootOrderId: 123456789,
  settleType: 'OPEN',
  side: 'BUY',
  size: '0.001',
  status: 'ORDERED',
  symbol: 'BTC_JPY',
  timeInForce: 'FAS',
  timestamp: '2026-08-06T10:07:01.228Z',
};

function mockData(data: unknown) {
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ status: 0, data, responsetime: '2026-08-06T10:06:23.674Z' }), {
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

function client() {
  return new CryptoPrivateRestClient('key', 'secret');
}

describe('crypto getOpenPositions', () => {
  it('parses the { list, pagination } envelope', async () => {
    mockData({ list: [OPEN_POSITION], pagination: { count: 100, currentPage: 1 } });
    const result = await client().getOpenPositions({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0]!.size).toBe('0.001');
    expect(result.data[0]!.price).toBe('10086887');
    expect(result.data[0]!.side).toBe('BUY');
    expect(result.data[0]!.positionId).toBe(289764415);
  });

  it('reads a flat account\'s bare {} as an empty list', async () => {
    mockData({});
    const result = await client().getOpenPositions({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([]);
  });

  it('still accepts a bare array', async () => {
    mockData([OPEN_POSITION]);
    const result = await client().getOpenPositions();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toHaveLength(1);
  });

  it('keeps unknown fields instead of rejecting the row', async () => {
    mockData({ list: [{ ...OPEN_POSITION, somethingGmoAddedToday: 'x' }] });
    const result = await client().getOpenPositions();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]).toMatchObject({ somethingGmoAddedToday: 'x' });
  });

  it('fails when the identity fields are actually missing', async () => {
    mockData({ list: [{ symbol: 'BTC_JPY' }] });
    const result = await client().getOpenPositions();
    expect(result.success).toBe(false);
  });
});

describe('crypto getActiveOrders', () => {
  it('parses numeric order ids as strings', async () => {
    mockData({ list: [ACTIVE_ORDER] });
    const result = await client().getActiveOrders({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]!.orderId).toBe('223456789');
    expect(result.data[0]!.rootOrderId).toBe('123456789');
  });

  it('does not reject an unlisted status value', async () => {
    mockData({ list: [{ ...ACTIVE_ORDER, status: 'MODIFYING' }] });
    const result = await client().getActiveOrders();
    expect(result.success).toBe(true);
  });

  it('reads no active orders as an empty list', async () => {
    mockData({});
    const result = await client().getActiveOrders();
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual([]);
  });
});

describe('crypto getPositionSummary', () => {
  it('unwraps the list and keeps the crypto field names', async () => {
    mockData({ list: [POSITION_SUMMARY] });
    const result = await client().getPositionSummary({ symbol: 'BTC_JPY' });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data[0]!.sumPositionQuantity).toBe('0.001');
    expect(result.data[0]!.averagePositionRate).toBe('10086887');
  });
});
