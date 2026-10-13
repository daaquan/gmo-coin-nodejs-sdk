import { z } from 'zod';

/**
 * Result pattern for type-safe error handling
 * Recommended by mastering-typescript skill
 */
export type Result<T, E = Error | z.ZodError> =
  | { success: true; data: T; status?: number; responsetime?: string }
  | { success: false; error: E };

// ====== COMMON SCHEMAS & TYPES ======

export const SideSchema = z.enum(['BUY', 'SELL']);
export type Side = z.infer<typeof SideSchema>;

export const ExecTypeSchema = z.enum(['MARKET', 'LIMIT', 'STOP', 'OCO']);
export type ExecType = z.infer<typeof ExecTypeSchema>;

export const SettleTypeSchema = z.enum(['OPEN', 'CLOSE']);
export type SettleType = z.infer<typeof SettleTypeSchema>;

export const PriceSchema = z.string().regex(/^\d+(\.\d+)?$/, 'Invalid price format');
export const SizeSchema = z.string().regex(/^\d+(\.\d+)?$/, 'Invalid size format');

/**
 * API Response Envelope
 */
export const ApiEnvelopeSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    status: z.number(), // 0 = success
    data: dataSchema,
    responsetime: z.string(), // ISO8601
  });

export type ApiEnvelope<T> = {
  status: number;
  data: T;
  responsetime: string;
};

// ====== SYMBOLS ======

export const FxSymbols = [
  'USD_JPY', 'EUR_JPY', 'GBP_JPY', 'AUD_JPY', 'NZD_JPY',
  'CAD_JPY', 'CHF_JPY', 'ZAR_JPY', 'TRY_JPY', 'CNY_JPY',
  'HKD_JPY', 'SGD_JPY', 'INR_JPY', 'MXN_JPY', 'BRL_JPY',
  'EUR_USD', 'GBP_USD', 'AUD_USD',
] as const;
export const FxSymbolSchema = z.enum(FxSymbols);
export type FxSymbol = z.infer<typeof FxSymbolSchema>;

export const CryptoSymbols = [
  'BTC', 'ETH', 'BCH', 'LTC', 'XRP', 'XEM', 'XLM', 'BAT', 'OMG',
  'XTZ', 'QTUM', 'ENJ', 'DOT', 'ATOM', 'ADA', 'MKR', 'DAI', 'LINK',
  'SOL', 'MATIC', 'AAVE', 'UNI', 'AVAX', 'DOGE', 'SHIB',
] as const;
export const CryptoSymbolSchema = z.enum(CryptoSymbols);
export type CryptoSymbol = z.infer<typeof CryptoSymbolSchema>;

export const CryptoTradingSymbols = [
  'BTC_JPY', 'ETH_JPY', 'BCH_JPY', 'LTC_JPY', 'XRP_JPY', 'XEM_JPY',
  'XLM_JPY', 'BAT_JPY', 'OMG_JPY', 'XTZ_JPY', 'QTUM_JPY', 'ENJ_JPY',
  'DOT_JPY', 'ATOM_JPY', 'ADA_JPY', 'MKR_JPY', 'DAI_JPY', 'LINK_JPY',
  'SOL_JPY', 'MATIC_JPY', 'AAVE_JPY', 'UNI_JPY', 'AVAX_JPY', 'DOGE_JPY',
  'SHIB_JPY',
] as const;
export const CryptoTradingSymbolSchema = z.enum(CryptoTradingSymbols);
export type CryptoTradingSymbol = z.infer<typeof CryptoTradingSymbolSchema>;

// ====== FX DATA SCHEMAS ======

export const FxAssetSchema = z.object({
  equity: z.string(),
  availableAmount: z.string(),
  balance: z.string(),
  estimatedTradeFee: z.string(),
  margin: z.string(),
  marginRatio: z.string(),
  positionLossGain: z.string(),
  totalSwap: z.string(),
  transferableAmount: z.string(),
});
export type FxAsset = z.infer<typeof FxAssetSchema>;

export const FxActiveOrderSchema = z.object({
  rootOrderId: z.number(),
  clientOrderId: z.string().optional(),
  orderId: z.number(),
  symbol: z.string(),
  side: SideSchema,
  orderType: z.enum(['NORMAL', 'IFD', 'OCO', 'IFDOCO']),
  executionType: ExecTypeSchema,
  settleType: SettleTypeSchema,
  size: z.string(),
  price: z.string().optional(),
  status: z.enum(['WAITING', 'ORDERED', 'MODIFYING', 'EXECUTED', 'EXPIRED']),
  cancelType: z.enum(['PRICE_BOUND', 'OCO']).optional(),
  expiry: z.string().optional(),
  timestamp: z.string(),
});
export type FxActiveOrder = z.infer<typeof FxActiveOrderSchema>;

/**
 * One fill from `/v1/executions` or `/v1/latestExecutions`, on either venue.
 *
 * Verified against live responses 2026-10-13:
 * - The ids are JSON **numbers** on both venues (the old FX schema said
 *   string). They are passed through as sent — not stringified — because
 *   callers have only ever seen the raw values.
 * - `lossGain` / `fee` / `settleType` / `positionId` are on every real row but
 *   optional here, and unknown keys pass through: a fill reader that drops the
 *   whole list because GMO added a field loses realized PnL silently.
 */
const ExecutionIdSchema = z.union([z.string(), z.number()]);
export const CryptoExecutionSchema = z
  .object({
    executionId: ExecutionIdSchema,
    orderId: ExecutionIdSchema,
    positionId: ExecutionIdSchema.optional(),
    symbol: z.string(),
    side: SideSchema,
    settleType: z.string().optional(),
    size: z.string(),
    price: z.string(),
    lossGain: z.string().optional(),
    fee: z.string().optional(),
    timestamp: z.string(),
  })
  .passthrough();
export type CryptoExecution = z.infer<typeof CryptoExecutionSchema>;

/** Forex fills also carry the settled cash (`amount`) and swap; crypto fills do not. */
export const FxExecutionSchema = CryptoExecutionSchema.extend({
  amount: z.string().optional(),
  settledSwap: z.string().optional(),
}).passthrough();
export type FxExecution = z.infer<typeof FxExecutionSchema>;

// FX position summary shape differs between endpoints/accounts.
// Observed variants:
// - { symbol, side, size, price }
// - { symbol, side, sumSize, avgPrice }
// - { symbol, side, sumPositionSize, averagePositionRate } (actual GMO FX API)
// Normalize to { symbol, side, size, price }.
// FX open positions API returns { list: [...] } inside data envelope.
// Each row carries the open position state and the current snapshot lossGain/totalSwap.
export const FxOpenPositionSchema = z.object({
  positionId: z.number(),
  symbol: z.string(),
  side: SideSchema,
  size: z.string(),
  orderedSize: z.string().optional(),
  price: z.string(),
  lossGain: z.string().optional(),
  totalSwap: z.string().optional(),
  timestamp: z.string(),
});
export type FxOpenPosition = z.infer<typeof FxOpenPositionSchema>;

export const FxPositionSummarySchema = z
  .object({
    symbol: z.string(),
    side: SideSchema,
    size: z.string().optional(),
    price: z.string().optional(),
    sumSize: z.string().optional(),
    avgPrice: z.string().optional(),
    sumPositionSize: z.string().optional(),
    averagePositionRate: z.string().optional(),
    positionLossGain: z.string().optional(),
    sumOrderedSize: z.string().optional(),
    sumTotalSwap: z.string().optional(),
  })
  .transform((x) => ({
    symbol: x.symbol,
    side: x.side,
    size: x.size ?? x.sumSize ?? x.sumPositionSize,
    price: x.price ?? x.avgPrice ?? x.averagePositionRate,
    positionLossGain: x.positionLossGain,
    sumTotalSwap: x.sumTotalSwap,
  }))
  .refine((x) => !!x.size && !!x.price, { message: 'Missing size/price fields in positionSummary item' });
export type FxPositionSummary = z.infer<typeof FxPositionSummarySchema>;

// ====== CRYPTO DATA SCHEMAS ======

export const CryptoAssetSchema = z.object({
  symbol: z.string(),
  amount: z.string(),
  available: z.string(),
});
export type CryptoAsset = z.infer<typeof CryptoAssetSchema>;

/**
 * `GET /private/v1/account/margin` — the leverage (レバレッジ) account's cash
 * position. Distinct from `getAssets`, which returns per-coin spot balances and
 * carries no equity or margin figures at all.
 *
 * Field notes, from live responses on 2026-07-26:
 * - `actualProfitLoss` is the account's total valuation, not a P/L, despite the
 *   name. It is the figure to size against; `profitLoss` is the unrealised one.
 * - `marginRatio` is ABSENT while no position is open — GMO omits it rather
 *   than sending 0 or null, presumably to avoid dividing by a zero margin. It
 *   is therefore optional here; a required field would parse fine in every test
 *   and then throw on the first live position.
 * - `marginCallStatus` and `cryptoShortfallStatus` are left as plain strings.
 *   Modelling them as an enum means an unrecognised value fails the whole
 *   payload, and this response is what a kill switch reads: losing the balance
 *   because a status string is new is worse than not recognising the status.
 *   Callers should treat anything other than `NORMAL` as degraded.
 * - unknown keys pass through: GMO has added fields here without notice.
 */
export const CryptoAccountMarginSchema = z
  .object({
    actualProfitLoss: z.string(),
    availableAmount: z.string(),
    availableAmountForSpot: z.string().optional(),
    margin: z.string(),
    marginCallStatus: z.string(),
    marginRatio: z.string().optional(),
    profitLoss: z.string(),
    transferableAmount: z.string().optional(),
    cryptoShortfallStatus: z.string().optional(),
  })
  .passthrough();
export type CryptoAccountMargin = z.infer<typeof CryptoAccountMarginSchema>;

/**
 * `GET /private/v1/account/exchangeFee/history` (added by GMO 2026-08-29) — the
 * leverage fee (0.04%/day on each position held across 06:00 JST) and the
 * fee-rounding refunds. One row per business day × symbol × fee type, newest
 * first. The only API source for the leverage fee: it never appears on an
 * execution, so a P/L read off `lossGain` alone omits it.
 *
 * Field notes, from the docs (a key without this endpoint's permission gets
 * ERR-5012, so no live payload has been seen yet):
 * - `deliveryAmount` is signed JPY: negative when charged, positive on a refund.
 * - `deliveryDate` is the business day (06:00 JST to 05:59 the next day).
 * - `lastFinalizedDate` is absent until the account's first daily run; rows up
 *   to it are final. No row is created for a day with no position, so `list`
 *   defaults to empty rather than being required.
 * - `feeType` (`LEVERAGE_FEE` / `LEVERAGE_FEE_REFUND` / `SPOT_FEE_REFUND`) is a
 *   plain string, for the same reason as `marginCallStatus` above.
 */
export const CryptoExchangeFeeSchema = z
  .object({
    symbol: z.string(),
    feeType: z.string(),
    deliveryDate: z.string(),
    deliveryDatetime: z.string(),
    deliveryAmount: z.string(),
  })
  .passthrough();
export type CryptoExchangeFee = z.infer<typeof CryptoExchangeFeeSchema>;

export const CryptoExchangeFeeHistorySchema = z
  .object({
    list: z.array(CryptoExchangeFeeSchema).default([]),
    pagination: z.object({ cursor: z.string().optional() }).passthrough().optional(),
    lastFinalizedDate: z.string().optional(),
  })
  .passthrough();
export type CryptoExchangeFeeHistory = z.infer<typeof CryptoExchangeFeeHistorySchema>;

/**
 * `data` on the crypto leverage list endpoints, in every shape GMO sends it.
 *
 * `openPositions` / `activeOrders` / `positionSummary` answer
 * `{ list, pagination }` when there is something to report and a bare `{}` when
 * there is not (verified against a live leverage account 2026-08-06). The
 * endpoints were typed as a bare array here, so every call failed validation
 * with `data: expected array, received object` — including one holding an open
 * position, which is indistinguishable from a flat account to any caller that
 * treats a failed Result as "nothing".
 *
 * The array branch is kept because it costs nothing and GMO has changed this
 * envelope before.
 */
export function cryptoListEnvelope<S extends z.ZodTypeAny>(row: S) {
  return z
    .union([z.array(row), z.object({ list: z.array(row).optional() })])
    .transform((value) => (Array.isArray(value) ? value : (value.list ?? [])));
}

/** GMO sends the crypto order ids as JSON numbers; FX sends strings. */
const IdSchema = z.union([z.string(), z.number()]).transform(String);

/**
 * `GET /private/v1/openPositions` — one row per open leverage position.
 *
 * Field notes, from a live response on 2026-08-06:
 * - The previous shape here (`sumSize` / `avgPrice` / `sumPrice`) belongs to
 *   `positionSummary`, not this endpoint. Those three were required, so a real
 *   position never parsed. See {@link CryptoPositionSummarySchema}.
 * - `price` is the position's entry rate, `size` its quantity. `orderdSize`
 *   (GMO's spelling, not a typo here) is the amount already under a close order.
 * - Everything but the identity fields is optional and unknown keys pass
 *   through: this response is read by position reconciliation, and losing the
 *   whole list because GMO added a field is worse than not knowing the field.
 */
export const CryptoOpenPositionSchema = z
  .object({
    positionId: z.number(),
    symbol: z.string(),
    side: SideSchema,
    size: z.string(),
    orderdSize: z.string().optional(),
    price: z.string(),
    lossGain: z.string().optional(),
    leverage: z.string().optional(),
    losscutPrice: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .passthrough();
export type CryptoOpenPosition = z.infer<typeof CryptoOpenPositionSchema>;

/**
 * `GET /private/v1/positionSummary` — positions collapsed per symbol+side.
 *
 * Distinct field names from both `openPositions` and the FX venue
 * (`sumPositionQuantity` / `averagePositionRate`), verified live 2026-08-06.
 */
export const CryptoPositionSummarySchema = z
  .object({
    symbol: z.string(),
    side: SideSchema,
    sumPositionQuantity: z.string(),
    sumOrderQuantity: z.string().optional(),
    averagePositionRate: z.string(),
    positionLossGain: z.string().optional(),
  })
  .passthrough();
export type CryptoPositionSummary = z.infer<typeof CryptoPositionSummarySchema>;

export const CryptoActiveOrderSchema = z
  .object({
    rootOrderId: IdSchema,
    orderId: IdSchema,
    symbol: z.string(),
    side: SideSchema,
    executionType: ExecTypeSchema,
    size: z.string(),
    executedSize: z.string().optional(),
    price: z.string().optional(),
    losscutPrice: z.string().optional(),
    // Plain string, not an enum: GMO documents WAITING / ORDERED / MODIFYING
    // here and has added values before. An unrecognised status must not reject
    // the whole order list.
    status: z.string(),
    timestamp: z.string(),
  })
  .passthrough();
export type CryptoActiveOrder = z.infer<typeof CryptoActiveOrderSchema>;

// ====== PUBLIC DATA SCHEMAS ======

export const TickerSchema = z.object({
  symbol: z.string(),
  bid: z.string(),
  ask: z.string(),
  high: z.string().optional(),
  low: z.string().optional(),
  volume: z.string().optional(),
  timestamp: z.string(),
  status: z.string().optional(),
});
export type Ticker = z.infer<typeof TickerSchema>;

// ====== PAGINATION ======

export const PaginationOptionsSchema = z.object({
  prevId: z.string().optional(),
  offset: z.string().optional(),
  limit: z.string().optional(),
  pageSize: z.string().optional(), // Deprecated
  count: z.string().optional(),
});
export type PaginationOptions = z.infer<typeof PaginationOptionsSchema>;

export type FxOrderReq = {
  symbol: string;
  side: Side;
  executionType: ExecType;
  size: string;
  limitPrice?: string;
  stopPrice?: string;
  oco?: {
    limitPrice: string;
    stopPrice: string;
  };
  clientOrderId?: string;
  expireDate?: string;
  settleType?: SettleType;
};

export type CryptoOrderReq = {
  symbol: string;
  side: Side;
  executionType: 'MARKET' | 'LIMIT' | 'STOP';
  size: string;
  price?: string;
  losscutPrice?: string;
  timeInForce?: 'FAS' | 'FAK' | 'FOK' | 'SOK';
  [key: string]: unknown;
};
