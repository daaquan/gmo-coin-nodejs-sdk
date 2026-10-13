import { buildHeaders } from './auth.js';
import { getGate, postGate } from './rateLimiter.js';
import { auditLogger } from './audit.js';
import { metricsCollector } from './metrics.js';
import * as T from './types.js';
import { validateCryptoOrder } from './validation.js';
import { z } from 'zod';

const FOREX_BASE = 'https://forex-api.coin.z.com/private' as const;
const CRYPTO_BASE = 'https://api.coin.z.com/private' as const;
const V = '/v1' as const;
const FETCH_TIMEOUT = 30_000;

function normalizeFxQuery<T extends Record<string, string | number | undefined> | undefined>(q: T): T {
  if (q?.offset || q?.limit || q?.pageSize) {
    console.warn('FX API does not support offset/limit pagination; use prevId/count instead.');
  }
  return q;
}

function normalizeCryptoQuery(
  q?: Record<string, string | number | undefined>,
): Record<string, string | number | undefined> | undefined {
  if (!q) return undefined;
  const { limit, prevId, count, ...rest } = q;
  if (prevId) {
    console.warn('Crypto API does not support cursor-based pagination; use limit/pageSize instead.');
  }
  const normalized: Record<string, string | number | undefined> = { ...rest };
  if (limit != null) normalized.pageSize = limit;
  else if (q.pageSize != null) normalized.pageSize = q.pageSize;
  if (count != null && normalized.pageSize == null) normalized.count = count;
  return normalized;
}

async function parseJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function errText(
  method: string,
  path: string,
  res: Response,
  json: Record<string, unknown> | null,
): string {
  const statusLine = `${res.status} ${res.statusText}`;
  const data = json?.data as { code?: string; message?: string } | undefined;
  const code = data?.code || (json?.code as string) || String(res.status);
  const msg = data?.message || (json?.message as string) || '';
  return `${method} ${path} failed: ${statusLine} code=${code} msg=${msg || JSON.stringify(json)}`;
}

abstract class BaseRestClient {
  constructor(
    protected apiKey: string,
    protected secret: string,
    protected baseUrl: string,
  ) {}

  protected async _request<TResp>(
    method: 'GET' | 'POST' | 'DELETE' | 'PUT',
    path: string,
    options: {
      qs?: Record<string, string | number | undefined>;
      body?: unknown;
      schema?: z.ZodSchema<any>;
    } = {},
  ): Promise<T.Result<TResp>> {
    const { qs, body, schema } = options;
    const gate = method === 'GET' ? getGate : postGate;
    await gate.wait();

    const url = new URL(this.baseUrl + path);
    if (qs) {
      for (const [k, v] of Object.entries(qs)) {
        if (v != null) url.searchParams.set(k, String(v));
      }
    }

    const payload = body ? JSON.stringify(body) : null;
    const headers = buildHeaders(this.apiKey, this.secret, method, path, payload ?? '');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
    const startTime = Date.now();

    try {
      const fetchOptions: any = {
        method,
        headers,
        signal: controller.signal,
      };
      if (payload !== null) fetchOptions.body = payload;

      const res = await fetch(url, fetchOptions);
      const json = await parseJson(res);
      const duration = Date.now() - startTime;
      const isError = !res.ok || (json && json.status !== 0);
      const errorMsg = isError ? errText(method, path, res, json) : null;

      metricsCollector.recordRequest(method, path, res.status, duration, errorMsg ?? undefined);
      
      const auditOptions: any = { requestBody: body };
      if (isError) auditOptions.responseData = json;
      if (errorMsg) auditOptions.error = errorMsg;
      auditLogger.log(method, path, res.status, duration, auditOptions);

      if (isError || !json) {
        return { success: false, error: new Error(errorMsg ?? 'Unknown error') };
      }

      if (schema) {
        const envelope = T.ApiEnvelopeSchema(schema);
        const parsed = envelope.safeParse(json);
        if (!parsed.success) return { success: false, error: parsed.error };
        return {
          success: true,
          data: parsed.data.data as TResp,
          status: parsed.data.status,
          responsetime: parsed.data.responsetime,
        };
      }

      const result: T.Result<TResp> = {
        success: true,
        data: json.data as TResp,
      };
      if (typeof json.status === 'number') result.status = json.status;
      if (typeof json.responsetime === 'string') result.responsetime = json.responsetime;
      return result;
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      return { success: false, error };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class FxPrivateRestClient extends BaseRestClient {
  constructor(apiKey: string, secret: string, baseUrl = FOREX_BASE) {
    super(apiKey, secret, baseUrl);
  }

  getAssets() {
    return this._request<T.FxAsset>('GET', `${V}/account/assets`, { schema: T.FxAssetSchema });
  }

  async getActiveOrders(q?: { symbol?: string } & T.PaginationOptions) {
    // FX API returns { list: [...] } inside data envelope.
    const schema = z.union([
      z.object({ list: z.array(T.FxActiveOrderSchema) }),
      z.array(T.FxActiveOrderSchema),
    ]);
    const opts: any = { schema };
    if (q) opts.qs = normalizeFxQuery(q);

    const res = await this._request<{ list: T.FxActiveOrder[] } | T.FxActiveOrder[]>('GET', `${V}/activeOrders`, opts);
    if (!res.success) return res;
    const data = Array.isArray(res.data) ? res.data : res.data.list;
    return { success: true, data, status: res.status, responsetime: res.responsetime } as T.Result<T.FxActiveOrder[]>;
  }

  // Both answer { list } (empty: { list: [] }), not the bare array; the
  // envelope helper is the crypto one because the shape is the same there.
  getExecutions(q: { executionId: string }) {
    const schema = T.cryptoListEnvelope(T.FxExecutionSchema);
    return this._request<T.FxExecution[]>('GET', `${V}/executions`, { qs: q, schema });
  }

  getLatestExecutions(q: { symbol: string; count?: string }) {
    const schema = T.cryptoListEnvelope(T.FxExecutionSchema);
    return this._request<T.FxExecution[]>('GET', `${V}/latestExecutions`, { qs: q, schema });
  }

  async getOpenPositions(q?: { symbol?: string } & T.PaginationOptions) {
    // FX API returns { list: [...] } inside data envelope.
    const schema = z.object({ list: z.array(T.FxOpenPositionSchema) });
    const opts: any = { schema };
    if (q) opts.qs = normalizeFxQuery(q);

    const res = await this._request<{ list: T.FxOpenPosition[] }>(
      'GET',
      `${V}/openPositions`,
      opts,
    );
    if (!res.success) return res;
    return { success: true, data: res.data.list } as T.Result<T.FxOpenPosition[]>;
  }

  async getPositionSummary(q?: { symbol?: string }) {
    // FX API returns { list: [...] } inside data envelope.
    const schema = z.object({ list: z.array(T.FxPositionSummarySchema) });
    const opts: any = { schema };
    if (q) opts.qs = normalizeFxQuery(q);

    const res = await this._request<{ list: T.FxPositionSummary[] }>(
      'GET',
      `${V}/positionSummary`,
      opts,
    );
    if (!res.success) return res;
    return { success: true, data: res.data.list } as T.Result<T.FxPositionSummary[]>;
  }

  placeOrder(body: unknown) {
    return this._request<any>('POST', `${V}/order`, { body });
  }

  speedOrder(body: unknown) {
    return this._request<any>('POST', `${V}/speedOrder`, { body });
  }

  placeIfdOrder(body: unknown) {
    return this._request<any>('POST', `${V}/ifdOrder`, { body });
  }

  placeIfdocoOrder(body: unknown) {
    return this._request<any>('POST', `${V}/ifoOrder`, { body });
  }

  changeOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeOrder`, { body });
  }

  changeIfdOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeIfdOrder`, { body });
  }

  changeIfdocoOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeIfoOrder`, { body });
  }

  cancelOrders(body: { rootOrderIds: number[] }) {
    return this._request<any>('POST', `${V}/cancelOrders`, { body });
  }

  cancelBulk(body: unknown) {
    return this._request<any>('POST', `${V}/cancelBulkOrder`, { body });
  }

  closeOrder(body: unknown) {
    return this._request<any>('POST', `${V}/closeOrder`, { body });
  }
}

export class CryptoPrivateRestClient extends BaseRestClient {
  constructor(apiKey: string, secret: string, baseUrl = CRYPTO_BASE) {
    super(apiKey, secret, baseUrl);
  }

  getAssets() {
    return this._request<T.CryptoAsset[]>('GET', `${V}/account/assets`, {
      schema: z.array(T.CryptoAssetSchema),
    });
  }

  /**
   * Leverage account margin: equity, available amount, margin call status.
   *
   * `getAssets` does not cover this — it returns spot coin balances, so a
   * leverage strategy sizing off it has no equity figure to work with.
   */
  getMargin() {
    return this._request<T.CryptoAccountMargin>('GET', `${V}/account/margin`, {
      schema: T.CryptoAccountMarginSchema,
    });
  }

  /**
   * Leverage fee and fee-refund history, one row per business day × symbol ×
   * fee type. `fromDate`/`toDate` are business days as `YYYYMMDD`, at most 7
   * apart; a further page is fetched with `pagination.cursor` and the same
   * dates. Requires the API key's permission for this endpoint (ERR-5012
   * without it). See `CryptoExchangeFeeHistorySchema` for the field notes.
   */
  getExchangeFeeHistory(q: { fromDate: string; toDate?: string; count?: number; cursor?: string }) {
    return this._request<T.CryptoExchangeFeeHistory>('GET', `${V}/account/exchangeFee/history`, {
      qs: q,
      schema: T.CryptoExchangeFeeHistorySchema,
    });
  }

  // The list endpoints below (bar getOrders) answer { list, pagination } — or a bare {}
  // when there is nothing to report — so they go through cryptoListEnvelope
  // rather than a bare z.array(). See the helper's note in types.ts.
  getOpenPositions(q?: { symbol?: string } & T.PaginationOptions) {
    const opts: any = { schema: T.cryptoListEnvelope(T.CryptoOpenPositionSchema) };
    if (q) opts.qs = normalizeCryptoQuery(q);
    return this._request<T.CryptoOpenPosition[]>('GET', `${V}/openPositions`, opts);
  }

  getActiveOrders(q?: { symbol?: string } & T.PaginationOptions) {
    const opts: any = { schema: T.cryptoListEnvelope(T.CryptoActiveOrderSchema) };
    if (q) opts.qs = normalizeCryptoQuery(q);
    return this._request<T.CryptoActiveOrder[]>('GET', `${V}/activeOrders`, opts);
  }

  getOrders(q?: Record<string, string | number | undefined>) {
    const opts: any = {};
    if (q) opts.qs = q;
    return this._request<any[]>('GET', `${V}/orders`, opts);
  }

  getExecutions(q?: Record<string, string | number | undefined>) {
    const opts: any = { schema: T.cryptoListEnvelope(T.CryptoExecutionSchema) };
    if (q) opts.qs = normalizeCryptoQuery(q);
    return this._request<T.CryptoExecution[]>('GET', `${V}/executions`, opts);
  }

  getLatestExecutions(q?: Record<string, string | number | undefined>) {
    const opts: any = { schema: T.cryptoListEnvelope(T.CryptoExecutionSchema) };
    if (q) opts.qs = normalizeCryptoQuery(q);
    return this._request<T.CryptoExecution[]>('GET', `${V}/latestExecutions`, opts);
  }

  getPositionSummary(q?: { symbol?: string }) {
    const opts: any = { schema: T.cryptoListEnvelope(T.CryptoPositionSummarySchema) };
    if (q) opts.qs = q;
    return this._request<T.CryptoPositionSummary[]>('GET', `${V}/positionSummary`, opts);
  }

  placeOrder(body: unknown) {
    validateCryptoOrder(body);
    return this._request<any>('POST', `${V}/order`, { body });
  }

  placeOcoOrder(body: unknown) {
    return this.placeOrder(body);
  }

  placeIfdOrder(body: unknown) {
    return this.placeOrder(body);
  }

  placeIfdocoOrder(body: unknown) {
    return this.placeOrder(body);
  }

  cancelOrder(order: string | number | { orderId: string | number }) {
    const body = typeof order === 'object' ? order : { orderId: order };
    return this._request<any>('POST', `${V}/cancelOrder`, { body });
  }

  changeOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeOrder`, { body });
  }

  changeOcoOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeOrder`, { body });
  }

  changeIfdOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeOrder`, { body });
  }

  changeIfdocoOrder(body: unknown) {
    return this._request<any>('POST', `${V}/changeOrder`, { body });
  }

  cancelOrders(body: { orderIds?: Array<string | number>; rootOrderIds?: Array<string | number> }) {
    const requestBody = body.orderIds ? body : { orderIds: body.rootOrderIds ?? [] };
    return this._request<any>('POST', `${V}/cancelOrders`, { body: requestBody });
  }

  cancelBulk(body: unknown) {
    return this._request<any>('POST', `${V}/cancelBulkOrder`, { body });
  }

  closeOrder(body: unknown) {
    return this._request<any>('POST', `${V}/closeOrder`, { body });
  }

  closeBulkOrder(body: unknown) {
    return this._request<any>('POST', `${V}/closeBulkOrder`, { body });
  }

  changeLosscutPrice(body: { positionId: number; losscutPrice: string }) {
    return this._request<any>('POST', `${V}/changeLosscutPrice`, { body });
  }

  async closePosition(symbol: string, size: string, side?: 'BUY' | 'SELL') {
    let closeSide = side;
    if (!closeSide) {
      const resp = await this.getOpenPositions({ symbol });
      if (!resp.success || !resp.data[0]) throw new Error(`No open position for ${symbol}`);
      // The close order takes the opposite side. Inferring it from the size's
      // sign (the previous approach) always answered SELL — GMO reports crypto
      // position sizes unsigned, so a short was closed with another SELL.
      closeSide = resp.data[0].side === 'BUY' ? 'SELL' : 'BUY';
    }
    return this.placeOrder({ symbol, side: closeSide, executionType: 'MARKET', size, timeInForce: 'FAK' });
  }

  getSupportedSymbols(): string[] {
    return [...T.CryptoSymbols];
  }

  getSupportedTradingSymbols(): string[] {
    return [...T.CryptoTradingSymbols];
  }
}
