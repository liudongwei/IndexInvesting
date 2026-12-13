import { Candle, PatternResult } from '../dto/kline-pattern.dto';
import { EPS, computeRecentATR } from './candle-math.util';

export type LevelSource =
  | 'pattern'
  | 'swing_60d'
  | 'swing_120d'
  | 'swing_250d'
  | 'range_250d'
  | 'breakout_high'
  | 'breakdown_low';

export interface ResolvedKeyLevels {
  supportLevel?: number;
  supportSource: LevelSource;
  supportLabel: string;
  supportDate?: string;
  resistanceLevel?: number;
  resistanceSource: LevelSource;
  resistanceLabel: string;
  resistanceDate?: string;
}

const THREE_BAR_TYPES = new Set([
  'morning_star',
  'doji_morning_star',
  'evening_star',
  'doji_evening_star',
  'three_white_soldiers',
  'three_black_crows',
  'upside_gap_two_crows',
]);

const TWO_BAR_TYPES = new Set([
  'bullish_engulfing',
  'bearish_engulfing',
  'dark_cloud_cover',
  'piercing_pattern',
  'bullish_harami',
  'bearish_harami',
  'harami_doji',
]);

export function getPatternBarCount(patternType?: string): number {
  if (!patternType) return 1;
  if (THREE_BAR_TYPES.has(patternType)) return 3;
  if (TWO_BAR_TYPES.has(patternType)) return 2;
  return 1;
}

function fmtDateLocal(v: Date | string): string {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    return v.slice(0, 10);
  }
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface PivotHit {
  price: number;
  date: string;
  source: LevelSource;
  label: string;
}

const HORIZONS: Array<{
  lookback: number;
  radius: number;
  highSource: LevelSource;
  highLabel: string;
  lowSource: LevelSource;
  lowLabel: string;
}> = [
  {
    lookback: 60,
    radius: 3,
    highSource: 'swing_60d',
    highLabel: '近60日前高',
    lowSource: 'swing_60d',
    lowLabel: '近60日前低',
  },
  {
    lookback: 120,
    radius: 4,
    highSource: 'swing_120d',
    highLabel: '近120日前高',
    lowSource: 'swing_120d',
    lowLabel: '近120日前低',
  },
  {
    lookback: 250,
    radius: 5,
    highSource: 'swing_250d',
    highLabel: '近250日前高',
    lowSource: 'swing_250d',
    lowLabel: '近250日前低',
  },
];

/**
 * 分层回溯寻找最近的有效波段阻挡位（严格高于 refPrice + minBuffer）
 * 优先近 60 日（短波段），未找到则自动扩窗至 120 日（半年）、250 日（1年），最后检查 250 日区间前高兜底。
 */
export function findNearestSwingResistance(
  candlesDesc: Candle[],
  refPrice: number,
  patternBars: number,
  atr: number | null,
): PivotHit | null {
  if (!candlesDesc || candlesDesc.length <= patternBars + 2) return null;

  // 转为时间正序（asc[n - 1] 为最新交易日，无未来函数）
  const asc = [...candlesDesc].reverse();
  const n = asc.length;
  const minBuffer = Math.max(refPrice * 0.004, (atr ?? 0) * 0.3);
  const threshold = refPrice + minBuffer;

  for (const h of HORIZONS) {
    const startIdx = Math.max(h.radius, n - h.lookback);
    const endIdx = Math.min(n - 1 - h.radius, n - 1 - patternBars);
    if (startIdx > endIdx) continue;

    let best: { price: number; date: string } | null = null;
    for (let i = startIdx; i <= endIdx; i++) {
      const candidate = asc[i].high;
      if (candidate < threshold - EPS) continue;

      let isPivot = true;
      for (let j = i - h.radius; j < i; j++) {
        if (asc[j].high > candidate + EPS) {
          isPivot = false;
          break;
        }
      }
      if (!isPivot) continue;
      for (let j = i + 1; j <= i + h.radius; j++) {
        // 右侧严格大于（保证平顶优先取最右侧、即最近的那个点）
        if (asc[j].high >= candidate - EPS) {
          isPivot = false;
          break;
        }
      }
      if (!isPivot) continue;

      // 取离当前收盘价最近的上方有效阻力位（价格最低且高于 threshold）
      if (!best || candidate < best.price - EPS || (Math.abs(candidate - best.price) <= EPS && i > 0)) {
        best = { price: candidate, date: fmtDateLocal(asc[i].date) };
      }
    }

    if (best) {
      return {
        price: Number(best.price.toFixed(4)),
        date: best.date,
        source: h.highSource,
        label: h.highLabel,
      };
    }
  }

  // 兜底：若近 250 日单边下跌无内部枢轴，但区间边界存在显著高于当前收盘价的前期高点
  const rangeStart = Math.max(0, n - 250);
  const rangeEnd = n - 1 - patternBars;
  if (rangeStart <= rangeEnd) {
    let maxBar: Candle | null = null;
    for (let i = rangeStart; i <= rangeEnd; i++) {
      if (!maxBar || asc[i].high >= maxBar.high) {
        maxBar = asc[i];
      }
    }
    if (maxBar && maxBar.high >= threshold - EPS) {
      return {
        price: Number(maxBar.high.toFixed(4)),
        date: fmtDateLocal(maxBar.date),
        source: 'range_250d',
        label: '近250日高点',
      };
    }
  }

  return null;
}

/**
 * 分层回溯寻找最近的有效波段支撑位（严格低于 refPrice - minBuffer）
 * 优先近 60 日（短波段），未找到则自动扩窗至 120 日（半年）、250 日（1年），最后检查 250 日区间前低兜底。
 */
export function findNearestSwingSupport(
  candlesDesc: Candle[],
  refPrice: number,
  patternBars: number,
  atr: number | null,
): PivotHit | null {
  if (!candlesDesc || candlesDesc.length <= patternBars + 2) return null;

  const asc = [...candlesDesc].reverse();
  const n = asc.length;
  const minBuffer = Math.max(refPrice * 0.004, (atr ?? 0) * 0.3);
  const threshold = refPrice - minBuffer;

  for (const h of HORIZONS) {
    const startIdx = Math.max(h.radius, n - h.lookback);
    const endIdx = Math.min(n - 1 - h.radius, n - 1 - patternBars);
    if (startIdx > endIdx) continue;

    let best: { price: number; date: string } | null = null;
    for (let i = startIdx; i <= endIdx; i++) {
      const candidate = asc[i].low;
      if (candidate > threshold + EPS) continue;

      let isPivot = true;
      for (let j = i - h.radius; j < i; j++) {
        if (asc[j].low < candidate - EPS) {
          isPivot = false;
          break;
        }
      }
      if (!isPivot) continue;
      for (let j = i + 1; j <= i + h.radius; j++) {
        if (asc[j].low <= candidate + EPS) {
          isPivot = false;
          break;
        }
      }
      if (!isPivot) continue;

      // 取离当前收盘价最近的下方有效支撑位（价格最高且低于 threshold）
      if (!best || candidate > best.price + EPS || (Math.abs(candidate - best.price) <= EPS && i > 0)) {
        best = { price: candidate, date: fmtDateLocal(asc[i].date) };
      }
    }

    if (best) {
      return {
        price: Number(best.price.toFixed(4)),
        date: best.date,
        source: h.lowSource,
        label: h.lowLabel,
      };
    }
  }

  // 兜底：若近 250 日单边上涨无内部枢轴，但区间边界存在显著低于当前收盘价的前期低点
  const rangeStart = Math.max(0, n - 250);
  const rangeEnd = n - 1 - patternBars;
  if (rangeStart <= rangeEnd) {
    let minBar: Candle | null = null;
    for (let i = rangeStart; i <= rangeEnd; i++) {
      if (!minBar || asc[i].low <= minBar.low) {
        minBar = asc[i];
      }
    }
    if (minBar && minBar.low <= threshold + EPS) {
      return {
        price: Number(minBar.low.toFixed(4)),
        date: fmtDateLocal(minBar.date),
        source: 'range_250d',
        label: '近250日低点',
      };
    }
  }

  return null;
}

/**
 * 方案 A：形态结构位 + 分层回溯波段上下文位（60日 → 120日 → 250日）
 * - 看涨形态（buy）：形态确立侧为形态低点支撑；阻挡侧由前置波段前高给出（若创近1年新高则明确留空标注）
 * - 看跌形态（sell）：形态确立侧为形态高点阻挡；支撑侧由前置波段前低给出（若创近1年新低则明确留空标注）
 * - 中性形态（neutral，如十字星）：形态自身高低点即上下短期突破边界
 */
export function resolvePatternKeyLevels(
  pattern: PatternResult,
  candlesDesc: Candle[],
): ResolvedKeyLevels {
  const barCount = Math.min(getPatternBarCount(pattern.patternType), candlesDesc.length);
  const slice = candlesDesc.slice(0, Math.max(1, barCount));
  const current = candlesDesc[0];
  const patternLow = Number(Math.min(...slice.map((c) => c.low)).toFixed(4));
  const patternHigh = Number(Math.max(...slice.map((c) => c.high)).toFixed(4));
  const atr = computeRecentATR(candlesDesc);

  if (pattern.signal === 'buy') {
    const swingRes = findNearestSwingResistance(candlesDesc, current.close, barCount, atr);
    return {
      supportLevel: patternLow,
      supportSource: 'pattern',
      supportLabel: '形态支撑',
      resistanceLevel: swingRes?.price,
      resistanceSource: swingRes ? swingRes.source : 'breakout_high',
      resistanceLabel: swingRes ? swingRes.label : '创近1年新高',
      resistanceDate: swingRes?.date,
    };
  }

  if (pattern.signal === 'sell') {
    const swingSup = findNearestSwingSupport(candlesDesc, current.close, barCount, atr);
    return {
      supportLevel: swingSup?.price,
      supportSource: swingSup ? swingSup.source : 'breakdown_low',
      supportLabel: swingSup ? swingSup.label : '创近1年新低',
      supportDate: swingSup?.date,
      resistanceLevel: patternHigh,
      resistanceSource: 'pattern',
      resistanceLabel: '形态阻挡',
    };
  }

  // 中性形态（十字星等）：短期震荡上下沿
  return {
    supportLevel: patternLow,
    supportSource: 'pattern',
    supportLabel: '形态下沿',
    resistanceLevel: patternHigh,
    resistanceSource: 'pattern',
    resistanceLabel: '形态上沿',
  };
}

/**
 * 将方案 A 的精准支撑/阻挡位注入 PatternResult.metadata
 */
export function enrichPatternWithKeyLevels(
  pattern: PatternResult,
  candlesDesc: Candle[],
): PatternResult {
  if (!candlesDesc || candlesDesc.length === 0) return pattern;
  const levels = resolvePatternKeyLevels(pattern, candlesDesc);
  return {
    ...pattern,
    metadata: {
      ...pattern.metadata,
      supportLevel: levels.supportLevel,
      supportSource: levels.supportSource,
      supportLabel: levels.supportLabel,
      supportDate: levels.supportDate,
      resistanceLevel: levels.resistanceLevel,
      resistanceSource: levels.resistanceSource,
      resistanceLabel: levels.resistanceLabel,
      resistanceDate: levels.resistanceDate,
    },
  };
}
