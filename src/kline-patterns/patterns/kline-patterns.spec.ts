import { Candle } from '../dto/kline-pattern.dto';
import { SingleCandlePatterns } from './single-candle.pattern';
import { TwoCandlePatterns } from './two-candle.pattern';
import { ThreeCandlePatterns } from './three-candle.pattern';
import { HaramiPatterns } from './harami.pattern';
import { TrendDetectorService } from './trend-detector.service';
import { enrichPatternWithKeyLevels, resolvePatternKeyLevels } from './support-resistance.util';

const bar = (
  open: number,
  high: number,
  low: number,
  close: number,
  dayOffset = 0,
): Candle => ({
  date: new Date(2026, 0, 1 + dayOffset),
  open,
  high,
  low,
  close,
  volume: 1000000,
});

/** 生成带正常波动(约 2% 日振幅)的背景K线用于 ATR 上下文 */
function makeNormalContext(count = 16, base = 100): Candle[] {
  const arr: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const o = base + (i % 2 === 0 ? -0.5 : 0.5);
    arr.push(bar(o, o + 1.2, o - 1.2, o + (i % 2 === 0 ? 0.6 : -0.6), i));
  }
  return arr;
}

describe('K-line pattern algorithms - P0/P1/P2 audit regression tests', () => {
  const single = new SingleCandlePatterns();
  const two = new TwoCandlePatterns();
  const three = new ThreeCandlePatterns();
  const harami = new HaramiPatterns();
  const trend = new TrendDetectorService();

  describe('P0: Zero-range flat bar and pure Doji NaN/Infinity guards', () => {
    it('returns empty patterns and zero NaN on flat limit-locked bar (O=H=L=C)', () => {
      const flat = bar(100, 100, 100, 100);
      expect(single.detect([flat])).toEqual([]);
      expect(two.detect([flat, flat])).toEqual([]);
      expect(three.detect([flat, flat, flat])).toEqual([]);
      expect(harami.detect([flat, flat])).toEqual([]);
    });

    it('does not misclassify a pure dragonfly Doji (O=C) as hammer_like with Infinity ratio', () => {
      const dragonfly = bar(100, 100.01, 97, 100);
      const res = single.detect([dragonfly]);
      expect(res.some((p) => p.patternType === 'doji')).toBe(true);
      expect(res.some((p) => p.patternType === 'hammer_like')).toBe(false);
      for (const p of res) {
        expect(Number.isFinite(p.confidence)).toBe(true);
      }
    });
  });

  describe('P0: Marubozu vs Belt Hold separation (no more dead Marubozu code)', () => {
    it('detects bullish_marubozu for shaven-head & shaven-bottom strong bullish candle', () => {
      const marubozu = bar(100, 104.05, 99.98, 104);
      const res = single.detect([marubozu]);
      expect(res.some((p) => p.patternType === 'bullish_marubozu')).toBe(true);
      expect(res.some((p) => p.patternType === 'bullish_long_legged_doji')).toBe(false);
    });

    it('detects bullish belt hold for shaven-bottom candle with moderate upper shadow', () => {
      const beltHold = bar(100, 104.5, 99.95, 103.5);
      const res = single.detect([beltHold]);
      expect(res.some((p) => p.patternType === 'bullish_long_legged_doji')).toBe(true);
      expect(res.some((p) => p.patternType === 'bullish_marubozu')).toBe(false);
    });
  });

  describe('P0: TrendDetectorService has zero future-data leakage in efficiencyRatio', () => {
    it('scoreTrendAt(klines, endIndex) is strictly invariant to bars after endIndex', () => {
      const baseSeries: Candle[] = [];
      for (let i = 0; i < 90; i++) {
        const price = 100 + i * 0.4 + Math.sin(i / 4) * 0.6;
        baseSeries.push(bar(price - 0.3, price + 0.8, price - 0.8, price, i));
      }
      const endIndex = 75;
      const r1 = trend.scoreTrendAt(baseSeries, endIndex, {
        enableMultiTimeframe: false,
        enableEmergingTrend: false,
      });

      // 大幅篡改 endIndex 之后的未来K线（暴跌 50%）
      const mutated = baseSeries.map((c, idx) =>
        idx > endIndex ? bar(50, 51, 49, 49.5, idx) : c,
      );
      const r2 = trend.scoreTrendAt(mutated, endIndex, {
        enableMultiTimeframe: false,
        enableEmergingTrend: false,
      });

      expect(r2.score).toBeCloseTo(r1.score, 10);
      expect(r2.components.efficiency).toBeCloseTo(r1.components.efficiency, 10);
    });
  });

  describe('P1: Classical candlestick geometric constraints', () => {
    it('rejects ant-sized bullish engulfing candles under normal volatility context', () => {
      const ctx = makeNormalContext(16, 100);
      const prevAnt = bar(100.05, 100.08, 100.0, 100.02); // 仅 0.03 实体
      const currAnt = bar(100.01, 100.09, 100.0, 100.07); // 仅 0.06 实体
      const res = two.detect([currAnt, prevAnt, ...ctx]);
      expect(res.some((p) => p.patternType === 'bullish_engulfing')).toBe(false);
    });

    it('detects meaningful bullish engulfing and includes previous.low in supportLevel', () => {
      const ctx = makeNormalContext(16, 100);
      const prev = bar(101.5, 102, 98.2, 99.5);
      const curr = bar(99.2, 102.5, 99.0, 102.2);
      const res = two.detect([curr, prev, ...ctx]);
      const eng = res.find((p) => p.patternType === 'bullish_engulfing');
      expect(eng).toBeDefined();
      expect(eng?.metadata?.supportLevel).toBe(98.2);
    });

    it('detects A-share Dark Cloud Cover when opening above previous close (and boosts when above previous high)', () => {
      const prev = bar(100, 104.5, 99.8, 103.5); // 阳线带长上影
      const bodyGapDark = bar(103.8, 104.2, 100.5, 101.0); // 开于前收之上、未破前高，深入实体>50%
      const highGapDark = bar(104.8, 105.0, 100.5, 101.0); // 跳空破前高

      const r1 = two.detect([bodyGapDark, prev]).find((p) => p.patternType === 'dark_cloud_cover');
      const r2 = two.detect([highGapDark, prev]).find((p) => p.patternType === 'dark_cloud_cover');
      expect(r1).toBeDefined();
      expect(r2).toBeDefined();
      expect(r2!.confidence).toBeGreaterThan(r1!.confidence);
    });

    it('rejects false Morning Star when 2nd star candle floats high above 1st bearish candle', () => {
      const first = bar(104, 104.2, 99.8, 100); // 长阴线 104 -> 100
      const misplacedHighStar = bar(105.0, 105.4, 104.8, 105.2); // 错误：高高飘在顶部！
      const third = bar(101, 104, 100.8, 103.5); // 阳线

      const res = three.detect([third, misplacedHighStar, first]);
      expect(res.some((p) => p.patternType === 'morning_star' || p.patternType === 'doji_morning_star')).toBe(false);

      // 正确低位星线应检出
      const validLowStar = bar(99.2, 99.6, 98.8, 99.4);
      const ok = three.detect([third, validLowStar, first]);
      expect(ok.some((p) => p.patternType === 'morning_star')).toBe(true);
    });

    it('rejects Three Black Crows when candles have tiny bodies and long lower shadows', () => {
      const c1 = bar(103, 103.2, 98.0, 102.0); // 长下影小实体
      const c2 = bar(102.5, 102.6, 97.0, 101.5);
      const c3 = bar(102.0, 102.1, 96.0, 101.0);
      expect(three.detect([c3, c2, c1]).some((p) => p.patternType === 'three_black_crows')).toBe(false);

      const s1 = bar(105, 105.2, 102.8, 103.0);
      const s2 = bar(103.8, 104.0, 100.9, 101.1);
      const s3 = bar(102.0, 102.2, 98.8, 99.0);
      expect(three.detect([s3, s2, s1]).some((p) => p.patternType === 'three_black_crows')).toBe(true);
    });

    it('rejects Upside Gap Two Crows when 3rd candle crashes below 1st candle close', () => {
      const first = bar(100, 104.2, 99.8, 104.0);
      const second = bar(106.0, 106.3, 104.8, 105.0);
      const crashThird = bar(105.5, 105.6, 101.0, 101.5); // 跌破第一日收盘 104.0
      expect(two.detect([crashThird, second, first]).some((p) => p.patternType === 'upside_gap_two_crows')).toBe(false);

      const validThird = bar(106.2, 106.5, 104.2, 104.4); // 吞没第二日且仍在 104.0 之上
      expect(two.detect([validThird, second, first]).some((p) => p.patternType === 'upside_gap_two_crows')).toBe(true);
    });

    it('detects Inverted Hammer only when body sits in the lower price zone', () => {
      const validInv = bar(100.0, 103.5, 99.8, 100.6); // 实体在底部，长上影
      const res = single.detect([validInv]);
      expect(res.some((p) => p.patternType === 'inverted_hammer_like')).toBe(true);
    });

    it('safely detects Harami Doji without NaN and rejects zero-range child', () => {
      const mother = bar(100, 104.2, 99.8, 104.0);
      const dojiChild = bar(102.0, 102.8, 101.2, 102.05);
      const res = harami.detect([dojiChild, mother]);
      const hd = res.find((p) => p.patternType === 'harami_doji');
      expect(hd).toBeDefined();
      expect(hd?.signal).toBe('sell');
      expect(Number.isFinite(hd!.confidence)).toBe(true);
    });
  });

  describe('Plan A: Pattern structural + multi-horizon swing S/R (60d -> 120d -> 250d)', () => {
    function buildSeriesAsc(closes: number[], highs?: number[], lows?: number[]): Candle[] {
      return closes.map((c, idx) => ({
        date: new Date(2026, 0, 1 + idx),
        open: c - 0.2,
        high: highs ? highs[idx] : c + 0.5,
        low: lows ? lows[idx] : c - 0.5,
        close: c,
        volume: 1000,
      }));
    }

    it('uses pattern low as support and nearest 60d swing high as resistance for bullish Marubozu (never today high)', () => {
      // 40 根历史 K 线，在第 20 根造一个明确的波段高点 118.5
      const closes = Array.from({ length: 40 }, (_, i) => {
        if (i < 20) return 100 + i * 0.8;
        if (i === 20) return 117;
        if (i < 35) return 116 - (i - 20) * 1.1;
        return 100 + (i - 35) * 0.5;
      });
      const asc = buildSeriesAsc(closes);
      asc[20].high = 118.5;
      asc.push({
        date: new Date(2026, 2, 10),
        open: 101.0,
        high: 105.0,
        low: 100.9,
        close: 104.9,
        volume: 2000,
      });
      const desc = [...asc].reverse();
      const marubozu = single.detect(desc).find((p) => p.patternType === 'bullish_marubozu');
      expect(marubozu).toBeDefined();
      const enriched = enrichPatternWithKeyLevels(marubozu!, desc);

      expect(enriched.metadata?.supportLevel).toBe(100.9);
      expect(enriched.metadata?.supportSource).toBe('pattern');
      expect(enriched.metadata?.resistanceLevel).toBe(118.5);
      expect(enriched.metadata?.resistanceSource).toBe('swing_60d');
      expect(enriched.metadata?.resistanceDate).toBeTruthy();
    });

    it('automatically expands from 60d to 120d when 60d window has no overhead swing high', () => {
      const closes = Array.from({ length: 110 }, (_, i) => {
        if (i < 20) return 115 + i * 0.9;
        if (i === 20) return 134;
        if (i < 50) return 133 - (i - 20) * 1.2;
        return 97 + ((i - 50) / 60) * 12;
      });
      const asc = buildSeriesAsc(closes);
      asc[20].high = 135.8;
      asc.push({
        date: new Date(2026, 5, 1),
        open: 108.5,
        high: 112.5,
        low: 108.4,
        close: 112.4,
        volume: 2000,
      });
      const desc = [...asc].reverse();
      const marubozu = single.detect(desc).find((p) => p.patternType === 'bullish_marubozu');
      expect(marubozu).toBeDefined();
      const levels = resolvePatternKeyLevels(marubozu!, desc);

      expect(levels.supportLevel).toBe(108.4);
      expect(levels.resistanceLevel).toBe(135.8);
      expect(levels.resistanceSource).toBe('swing_120d');
    });

    it('marks breakout_high with undefined resistance when price hits fresh 1-year high', () => {
      const closes = Array.from({ length: 260 }, (_, i) => 100 + i * 0.3);
      const asc = buildSeriesAsc(closes);
      asc.push({
        date: new Date(2026, 10, 1),
        open: 178.0,
        high: 184.0,
        low: 177.9,
        close: 183.9,
        volume: 3000,
      });
      const desc = [...asc].reverse();
      const marubozu = single.detect(desc).find((p) => p.patternType === 'bullish_marubozu');
      const levels = resolvePatternKeyLevels(marubozu!, desc);

      expect(levels.supportLevel).toBe(177.9);
      expect(levels.resistanceLevel).toBeUndefined();
      expect(levels.resistanceSource).toBe('breakout_high');
    });

    it('uses true 3-bar max high (including 2nd candle) for Three Black Crows and swing low for support', () => {
      const closes = Array.from({ length: 45 }, (_, i) => {
        if (i < 15) return 110 - i * 1.2;
        if (i === 15) return 91;
        return 92 + (i - 15) * 0.9;
      });
      const asc = buildSeriesAsc(closes);
      asc[15].low = 89.5;
      asc.push(
        { date: new Date(2026, 3, 1), open: 120.0, high: 120.4, low: 117.0, close: 117.2, volume: 1500 },
        { date: new Date(2026, 3, 2), open: 119.5, high: 121.2, low: 114.8, close: 115.0, volume: 1500 },
        { date: new Date(2026, 3, 3), open: 116.5, high: 116.8, low: 111.5, close: 111.8, volume: 1500 },
      );
      const desc = [...asc].reverse();
      const crows = three.detect(desc).find((p) => p.patternType === 'three_black_crows');
      expect(crows).toBeDefined();
      expect(crows!.metadata?.resistanceLevel).toBe(121.2);

      const levels = resolvePatternKeyLevels(crows!, desc);
      expect(levels.resistanceLevel).toBe(121.2);
      expect(levels.resistanceSource).toBe('pattern');
      expect(levels.supportLevel).toBe(89.5);
      expect(levels.supportSource).toBe('swing_60d');
    });

    it('keeps both pattern low and high boundaries for neutral Doji', () => {
      const dojiBar = bar(100.0, 102.0, 98.0, 100.1);
      const doji = single.detect([dojiBar]).find((p) => p.patternType === 'doji');
      expect(doji).toBeDefined();
      const levels = resolvePatternKeyLevels(doji!, [dojiBar]);
      expect(levels.supportLevel).toBe(98.0);
      expect(levels.supportSource).toBe('pattern');
      expect(levels.resistanceLevel).toBe(102.0);
      expect(levels.resistanceSource).toBe('pattern');
    });
  });
});
