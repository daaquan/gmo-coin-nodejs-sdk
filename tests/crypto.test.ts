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