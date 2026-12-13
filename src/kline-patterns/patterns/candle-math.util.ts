import { Candle } from '../dto/kline-pattern.dto';

export const EPS = 1e-9;

export function bodySize(c: Candle): number {
  return Math.abs(c.close - c.open);
}

export function totalRange(c: Candle): number {
  return c.high - c.low;
}

export function bodyTop(c: Candle): number {
  return Math.max(c.open, c.close);
}

export function bodyBottom(c: Candle): number {
  return Math.min(c.open, c.close);
}

export function upperShadow(c: Candle): number {
  return Math.max(0, c.high - bodyTop(c));
}

export function lowerShadow(c: Candle): number {
  return Math.max(0, bodyBottom(c) - c.low);
}

export function isBullish(c: Candle): boolean {
  return c.close > c.open + EPS;
}

export function isBearish(c: Candle): boolean {
  return c.open > c.close + EPS;
}

/** 基础合法性检查：排除一字板（totalRange === 0）或畸形 OHLC，彻底杜绝 0/0 = NaN */
export function isValidBar(c: Candle | undefined | null): c is Candle {
  if (!c) return false;
  return (
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close) &&
    c.open > 0 &&
    c.close > 0 &&
    c.high - c.low > EPS
  );
}

/**
 * 基于倒序 K 线数组计算近期平均真实波幅 ATR（用于相对实体大小门槛，过滤“蚂蚁 K 线”）。
 * 当传入 K 线不足 5 根（例如极简单元测试仅传 1~3 根）时返回 null，调用方回退到自身价格比例门槛。
 */
export function computeRecentATR(candlesDesc: Candle[], period = 14): number | null {
  if (!candlesDesc || candlesDesc.length < 5) return null;
  const count = Math.min(period, candlesDesc.length - 1);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < count; i++) {
    const curr = candlesDesc[i];
    const prev = candlesDesc[i + 1];
    if (!curr || !prev) continue;
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close),
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      valid++;
    }
  }
  return valid > 0 ? sum / valid : null;
}

/**
 * 判断实体是否具备统计意义（过滤 0.02% 微小蚂蚁 K 线）：
 * - 有近期 ATR 上下文时：实体 >= atrFactor * ATR；
 * - 无足够上下文时：实体 >= minPricePct * open（如 0.3%）。
 */
export function hasMeaningfulBody(
  c: Candle,
  atr: number | null,
  atrFactor = 0.45,
  minPricePct = 0.003,
): boolean {
  const body = bodySize(c);
  if (body <= EPS) return false;
  if (atr !== null && atr > EPS) {
    return body >= atr * atrFactor;
  }
  return c.open > EPS ? body / c.open >= minPricePct : false;
}

/**
 * 判断整根 K 线振幅是否具备统计意义（用于十字星/锤子线等小实体形态过滤平盘噪点）。
 */
export function hasMeaningfulRange(
  c: Candle,
  atr: number | null,
  atrFactor = 0.35,
  minPricePct = 0.003,
): boolean {
  const range = totalRange(c);
  if (range <= EPS) return false;
  if (atr !== null && atr > EPS) {
    return range >= atr * atrFactor;
  }
  return c.open > EPS ? range / c.open >= minPricePct : false;
}
