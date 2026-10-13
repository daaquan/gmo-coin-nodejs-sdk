import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CryptoPrivateRestClient } from '../src/rest.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

vi.mock('../src/rateLimiter.js', () => ({
  getGate: { wait: vi.fn().mockResolvedValue(undefined) },
  postGate: { wait: vi.fn().mockResolvedValue(undefined) },
}));

describe('CryptoPrivateRestClient', () => {
  let client: CryptoPrivateRestClient;
  const mockApiKey = 'test-api-key';
  const mockSecret = 'test-secret';

  beforeEach(() => {
    client = new CryptoPrivateRestClient(mockApiKey, mockSecret);
    mockFetch.mockClear();
  });

  describe('getAssets', () => {
    it('should return assets on successful response', async () => {
      const mockData = [
        { symbol: 'BTC', amount: '0.5', available: '0.5' },
      ];
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 0, data: mockData, responsetime: '2025-01-01T00:00:00.000Z' }),
      });

      const result = await client.getAssets();
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toHaveLength(1);
        expect(result.data[0].symbol).toBe('BTC');
      }
    });

    it('should return success: false on API error response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 1, message: 'Auth failed' }),
      });

      const result = await client.getAssets();
      expect(result.success).toBe(false);
    });
  });

  describe('getMargin', () => {
    // Verbatim from a live GET /private/v1/account/margin on 2026-07-26, on a
    // funded account with no open position. Note the absent marginRatio.
    const liveNoPosition = {
      actualProfitLoss: '20000',
      availableAmount: '20000',
      availableAmountForSpot: '20000',
      margin: '0',
      marginCallStatus: 'NORMAL',
      profitLoss: '0',
      transferableAmount: '20000',
      cryptoShortfallStatus: 'NORMAL',
    };

    it('parses a live response that omits marginRatio (no open position)', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 0, data: liveNoPosition, responsetime: '2026-07-26T11:34:51.759Z' }),
      });

      const result = await client.getMargin();
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.actualProfitLoss).toBe('20000');
        expect(result.data.availableAmount).toBe('20000');
        expect(result.data.marginCallStatus).toBe('NORMAL');
        expect(result.data.marginRatio).toBeUndefined();
      }
    });

    it('parses marginRatio once a position is open', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 0,
          data: { ...liveNoPosition, margin: '5282', marginRatio: '378.6', profitLoss: '-120' },
          responsetime: '2026-07-26T11:34:51.759Z',
        }),
      });

      const result = await client.getMargin();
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.marginRatio).toBe('378.6');
    });

    it('keeps an unrecognised marginCallStatus instead of rejecting the payload', async () => {
      // A kill switch reads this response. Failing the parse over an unknown
      // status string would cost the balance too, which is strictly worse.
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 0,
          data: { ...liveNoPosition, marginCallStatus: 'SOME_NEW_STATE' },
          responsetime: '2026-07-26T11:34:51.759Z',
        }),
      });

      const result = await client.getMargin();
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.marginCallStatus).toBe('SOME_NEW_STATE');
    });

    it('passes unknown fields through', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 0,
          data: { ...liveNoPosition, someFutureField: '1' },
          responsetime: '2026-07-26T11:34:51.759Z',
        }),
      });

      const result = await client.getMargin();
      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.data as Record<string, unknown>).someFutureField).toBe('1');
      }
    });

    it('hits /v1/account/margin', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 0, data: liveNoPosition, responsetime: '2026-07-26T11:34:51.759Z' }),
      });

      await client.getMargin();
      const [url] = mockFetch.mock.calls[0];
      expect(String(url)).toBe('https://api.coin.z.com/private/v1/account/margin');
    });

    it('returns success: false on an API error response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 1, messages: [{ message_code: 'ERR-5012', message_string: 'Invalid API-KEY' }] }),
      });

      const result = await client.getMargin();
      expect(result.success).toBe(false);
    });
  });

  describe('getExchangeFeeHistory', () => {
    // The response example from the crypto API docs (endpoint added 2026-08-29).
    // Not a live payload: a key without this endpoint's permission gets ERR-5012.
    const docsExample = {
      pagination: {
        cursor:
          'AbzejT4z9R01mjvOj_APz3Y34AQmWAQenEVr07RfrVCbAmJZi9vgFexNTqKFYU9uW7rArTHokipb0gXMElEvu2v90QAey3haCOB9',
      },
      list: [
        {
          symbol: 'BTC_JPY',
          feeType: 'LEVERAGE_FEE',
          deliveryDate: '20260615',
          deliveryDatetime: '2026-06-15T21:01:23.456Z',
          deliveryAmount: '-120',
        },
        {
          symbol: 'BTC',
          feeType: 'SPOT_FEE_REFUND',
          deliveryDate: '20260615',
          deliveryDatetime: '2026-06-15T21:01:21.229Z',
          deliveryAmount: '4',
        },
      ],
      lastFinalizedDate: '20260615',
    };

    function respond(data: unknown) {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 0, data, responsetime: '2026-07-03T11:48:57.996Z' }),
      });
    }

    it('parses rows, the cursor and lastFinalizedDate', async () => {
      respond(docsExample);
      const result = await client.getExchangeFeeHistory({ fromDate: '20260609', toDate: '20260615' });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.list).toHaveLength(2);
        expect(result.data.list[0]).toMatchObject({ feeType: 'LEVERAGE_FEE', deliveryAmount: '-120' });
        expect(result.data.pagination?.cursor).toBe(docsExample.pagination.cursor);
        expect(result.data.lastFinalizedDate).toBe('20260615');
      }
    });

    it('reads an empty window as no rows rather than a failure', async () => {
      // No row is created for a day with no position, and the docs omit
      // lastFinalizedDate until the account's first daily run.
      respond({});
      const result = await client.getExchangeFeeHistory({ fromDate: '20260609' });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.list).toEqual([]);
        expect(result.data.lastFinalizedDate).toBeUndefined();
      }
    });

    it('keeps an unrecognised feeType instead of rejecting the payload', async () => {
      respond({ list: [{ ...docsExample.list[0], feeType: 'SOME_NEW_FEE' }] });
      const result = await client.getExchangeFeeHistory({ fromDate: '20260615' });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.list[0]?.feeType).toBe('SOME_NEW_FEE');
    });

    it('hits /v1/account/exchangeFee/history with the query as given', async () => {
      respond(docsExample);
      await client.getExchangeFeeHistory({ fromDate: '20260609', toDate: '20260615', count: 100, cursor: 'abc' });
      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(String(url));
      expect(parsed.origin + parsed.pathname).toBe('https://api.coin.z.com/private/v1/account/exchangeFee/history');
      expect(Object.fromEntries(parsed.searchParams)).toEqual({
        fromDate: '20260609',
        toDate: '20260615',
        count: '100',
        cursor: 'abc',
      });
    });

    it('returns success: false when the key lacks the permission', async () => {
      // Verbatim answer to a key that can read /v1/account/margin but was not
      // granted this endpoint (2026-10-13).
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 1,
          messages: [{ message_code: 'ERR-5012', message_string: 'Invalid API-KEY, IP, or permissions for action.' }],
        }),
      });
      const result = await client.getExchangeFeeHistory({ fromDate: '20261006', toDate: '20261012' });
      expect(result.success).toBe(false);
    });
  });

  describe('placeOrder', () => {
    it('should place MARKET order successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ status: 0, data: { rootOrderId: '12345' } }),
      });

      const result = await client.placeOrder({
        symbol: 'BTC',
        side: 'BUY',
        executionType: 'MARKET',
        size: '0.5',
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.rootOrderId).toBe('12345');
      }
    });
  });
});