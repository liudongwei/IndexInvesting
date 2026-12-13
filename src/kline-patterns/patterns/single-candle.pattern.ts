import { Injectable } from '@nestjs/common';
import { Candle, PatternResult } from '../dto/kline-pattern.dto';
import {
  EPS,
  bodyBottom,
  bodySize,
  bodyTop,
  computeRecentATR,
  hasMeaningfulBody,
  hasMeaningfulRange,
  isBearish,
  isBullish,
  isValidBar,
  lowerShadow,
  totalRange,
  upperShadow,
} from './candle-math.util';

/**
 * 单根 K 线形态识别器（A 股实战平衡口径）
 *
 * 包括：
 * - 十字星（Doji）
 * - 大阳线 / 大阴线（Marubozu，光头光脚长实体）
 * - 看涨 / 看跌捉腰带线（Belt Hold，单边光脚或光头长实体；patternType 保持历史命名兼容）
 * - 锤子线 / 上吊线（Hammer / Hanging Man，依前序趋势定名）
 * - 倒锤子线 / 射击之星（Inverted Hammer / Shooting Star，依前序趋势定名）
 */
@Injectable()
export class SingleCandlePatterns {
  /**
   * 检测所有单根 K 线形态
   * @param candles K 线数据数组（按时间倒序，[0]为最新）
   */
  detect(candles: Candle[]): PatternResult[] {
    const patterns: PatternResult[] = [];
    if (!candles || candles.length < 1) {
      return patterns;
    }

    const current = candles[0];
    if (!isValidBar(current)) {
      return patterns;
    }

    const atr = computeRecentATR(candles);

    // 1. 十字星
    const doji = this.detectDoji(current, atr);
    if (doji) patterns.push(doji);

    // 2. 大阳线 / 大阴线（光头光脚）与捉腰带线（单边光脚/光头）互斥清晰，不再相互吞没
    const marubozu = this.detectMarubozu(current, atr);
    if (marubozu) {
      patterns.push(marubozu);
    } else {
      const beltHold = this.detectBeltHold(current, atr);
      if (beltHold) patterns.push(beltHold);
    }

    // 3. 锤子线 / 上吊线（由上层依据前序趋势定名，横盘/未知时不触发）
    const hammerLike = this.detectHammerLike(current, atr);
    if (hammerLike) patterns.push(hammerLike);

    // 4. 倒锤子线 / 射击之星（由上层依据前序趋势定名，横盘/未知时不触发）
    const invertedHammerLike = this.detectInvertedHammerLike(current, atr);
    if (invertedHammerLike) patterns.push(invertedHammerLike);

    return patterns;
  }

  /**
   * 锤子线 / 上吊线
   * - 必须有有效实体（非纯十字星，实体占比 >= 5%）且整根振幅达标
   * - 下影线 >= 实体 2 倍
   * - 上影线很短（<= 实体 50% 且 <= 整根振幅 15%）
   * - 实体位于价格区间上部（实体底部位置 >= 55% 且实体顶部位置 >= 75%）
   */
  private detectHammerLike(candle: Candle, atr: number | null): PatternResult | null {
    const range = totalRange(candle);
    const body = bodySize(candle);
    const lower = lowerShadow(candle);
    const upper = upperShadow(candle);

    if (range <= EPS || body <= EPS) return null;
    if (!hasMeaningfulRange(candle, atr, 0.4, 0.004)) return null;
    // 排除纯十字星（极小实体走 Doji，避免 lower / body -> Infinity）
    if (body < range * 0.05) return null;

    if (lower < body * 2) return null;
    if (upper > body * 0.5 || upper > range * 0.15) return null;

    const topPos = (bodyTop(candle) - candle.low) / range;
    const bottomPos = (bodyBottom(candle) - candle.low) / range;
    if (topPos < 0.75 || bottomPos < 0.55) return null;

    const confidence = this.calculateHammerConfidence(body, lower, upper, range);
    return {
      patternType: 'hammer_like',
      patternName: '锤子线/上吊线',
      confidence,
      signal: 'buy',
      description: '下影线较长，表明下方有支撑',
      metadata: {
        needsTrendContext: true,
        bullishName: '锤子线',
        bearishName: '上吊线',
        bullishDescription: '下影线较长且实体位于高位，表明下方承接强，潜在看涨反转信号',
        bearishDescription: '形态同锤子线，但在上升趋势顶部出现，警示高位承压回落',
        supportLevel: candle.low,
        resistanceLevel: candle.high,
      },
    };
  }

  /**
   * 倒锤子线 / 射击之星
   * - 必须有有效实体（非纯十字星，实体占比 >= 5%）且整根振幅达标
   * - 上影线 >= 实体 2 倍
   * - 下影线很短（<= 实体 50% 且 <= 整根振幅 15%）
   * - 实体位于价格区间下部（实体底部位置 <= 25% 且实体顶部位置 <= 45%）
   */
  private detectInvertedHammerLike(candle: Candle, atr: number | null): PatternResult | null {
    const range = totalRange(candle);
    const body = bodySize(candle);
    const upper = upperShadow(candle);
    const lower = lowerShadow(candle);

    if (range <= EPS || body <= EPS) return null;
    if (!hasMeaningfulRange(candle, atr, 0.4, 0.004)) return null;
    if (body < range * 0.05) return null;

    if (upper < body * 2) return null;
    if (lower > body * 0.5 || lower > range * 0.15) return null;

    const topPos = (bodyTop(candle) - candle.low) / range;
    const bottomPos = (bodyBottom(candle) - candle.low) / range;
    if (bottomPos > 0.25 || topPos > 0.45) return null;

    const confidence = this.calculateInvertedHammerConfidence(body, upper, lower, range);
    return {
      patternType: 'inverted_hammer_like',
      patternName: '倒锤子线/射击之星',
      confidence,
      signal: 'buy',
      description: '上影线较长，表明上方有试探',
      metadata: {
        needsTrendContext: true,
        bullishName: '倒锤子线',
        bearishName: '射击之星',
        bullishDescription: '下跌后长上影试探上方，潜在看涨反转信号（需次日阳线确认）',
        bearishDescription: '上升趋势高位长上影冲高回落，警示上方抛压沉重',
        supportLevel: candle.low,
        resistanceLevel: candle.high,
      },
    };
  }

  /**
   * 大阳线 / 大阴线 (Marubozu) —— 光头光脚长实体
   * - 实体显著（>= 0.65 * ATR 或 >= 0.8% 涨跌幅）
   * - 上下影线均极短（均 <= 整根振幅 6%），实体占比 >= 85%
   */
  private detectMarubozu(candle: Candle, atr: number | null): PatternResult | null {
    const range = totalRange(candle);
    const body = bodySize(candle);
    const upper = upperShadow(candle);
    const lower = lowerShadow(candle);

    if (range <= EPS || body <= EPS) return null;
    if (!hasMeaningfulBody(candle, atr, 0.65, 0.008)) return null;
    if (body < range * 0.85) return null;
    if (upper > range * 0.06 || lower > range * 0.06) return null;

    const bullish = isBullish(candle);
    const confidence = Math.min(1, Number((0.78 + (body / range - 0.85) * 1.4).toFixed(4)));

    return {
      patternType: bullish ? 'bullish_marubozu' : 'bearish_marubozu',
      patternName: bullish ? '大阳线' : '大阴线',
      confidence,
      signal: bullish ? 'buy' : 'sell',
      description: bullish
        ? `光头光脚大阳线，多头全程掌控。支撑位：${candle.low.toFixed(2)}，阻挡位：${candle.high.toFixed(2)}`
        : `光头光脚大阴线，空头全程压制。阻挡位：${candle.high.toFixed(2)}，支撑位：${candle.low.toFixed(2)}`,
      metadata: {
        supportLevel: candle.low,
        resistanceLevel: candle.high,
      },
    };
  }

  /**
   * 捉腰带线 (Belt Hold) —— 单边光脚（看涨）或单边光头（看跌）长实体
   * 与光头光脚大阳/大阴线分离：允许另一端带有适度影线（6% ~ 35% 振幅），不再吞没 Marubozu。
   * patternType 保持 bullish_long_legged_doji / bearish_long_legged_doji 以兼容历史库记录。
   */
  private detectBeltHold(candle: Candle, atr: number | null): PatternResult | null {
    const range = totalRange(candle);
    const body = bodySize(candle);
    const upper = upperShadow(candle);
    const lower = lowerShadow(candle);

    if (range <= EPS || body <= EPS) return null;
    if (!hasMeaningfulBody(candle, atr, 0.55, 0.006)) return null;
    if (body < range * 0.6) return null;

    // 看涨捉腰带线：阳线、光脚（几乎无下影）、带适度上影
    if (isBullish(candle) && lower <= range * 0.05 && upper > range * 0.06 && upper <= range * 0.35) {
      const confidence = Math.min(1, Number((0.72 + (body / range - 0.6) * 0.6).toFixed(4)));
      return {
        patternType: 'bullish_long_legged_doji',
        patternName: '看涨捉腰带线',
        confidence,
        signal: 'buy',
        description: `开盘即最低价且收出长阳线，多头承接有力。支撑位：${candle.low.toFixed(2)}，阻挡位：${candle.high.toFixed(2)}`,
        metadata: {
          supportLevel: candle.low,
          resistanceLevel: candle.high,
        },
      };
    }

    // 看跌捉腰带线：阴线、光头（几乎无上影）、带适度下影
    if (isBearish(candle) && upper <= range * 0.05 && lower > range * 0.06 && lower <= range * 0.35) {
      const confidence = Math.min(1, Number((0.72 + (body / range - 0.6) * 0.6).toFixed(4)));
      return {
        patternType: 'bearish_long_legged_doji',
        patternName: '看跌捉腰带线',
        confidence,
        signal: 'sell',
        description: `开盘即最高价且收出长阴线，空头抛压显著。阻挡位：${candle.high.toFixed(2)}，支撑位：${candle.low.toFixed(2)}`,
        metadata: {
          resistanceLevel: candle.high,
          supportLevel: candle.low,
        },
      };
    }

    return null;
  }

  /**
   * 十字星 (Doji) - 多空均衡警示
   * - 整根振幅需具统计意义（排除极微平盘）
   * - 实体 <= 整根振幅 8%
   */
  private detectDoji(candle: Candle, atr: number | null): PatternResult | null {
    const range = totalRange(candle);
    const body = bodySize(candle);

    if (range <= EPS || body > range * 0.08) return null;
    if (!hasMeaningfulRange(candle, atr, 0.3, 0.0025)) return null;

    const upper = upperShadow(candle);
    const lower = lowerShadow(candle);
    const maxShadow = Math.max(upper, lower);
    const symmetry = maxShadow > EPS ? Math.min(upper, lower) / maxShadow : 0.5;
    const confidence = Math.min(1, Number((0.45 + symmetry * 0.45).toFixed(4)));

    return {
      patternType: 'doji',
      patternName: '十字星',
      confidence,
      signal: 'neutral',
      description: '开收盘高度接近，多空力量均衡，警惕变盘信号',
      metadata: {
        supportLevel: candle.low,
        resistanceLevel: candle.high,
      },
    };
  }

  private calculateHammerConfidence(
    body: number,
    lower: number,
    upper: number,
    range: number,
  ): number {
    let confidence = 0.7;
    const ratio = lower / body;
    if (ratio >= 3) confidence += 0.1;
    if (ratio >= 4) confidence += 0.08;
    if (upper <= range * 0.05) confidence += 0.07;
    if (body / range >= 0.2 && body / range <= 0.33) confidence += 0.05;
    return Math.min(1, Number(confidence.toFixed(4)));
  }

  private calculateInvertedHammerConfidence(
    body: number,
    upper: number,
    lower: number,
    range: number,
  ): number {
    let confidence = 0.65;
    const ratio = upper / body;
    if (ratio >= 3) confidence += 0.1;
    if (ratio >= 4) confidence += 0.08;
    if (lower <= range * 0.05) confidence += 0.07;
    return Math.min(1, Number(confidence.toFixed(4)));
  }
}
