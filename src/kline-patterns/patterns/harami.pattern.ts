import { Injectable } from '@nestjs/common';
import { Candle, PatternResult } from '../dto/kline-pattern.dto';
import {
  EPS,
  bodyBottom,
  bodySize,
  bodyTop,
  computeRecentATR,
  hasMeaningfulBody,
  isBearish,
  isBullish,
  isValidBar,
  totalRange,
} from './candle-math.util';

/**
 * 孕线形态识别器（A 股实战平衡口径）
 * 包括：十字孕线（优先）、看涨孕线、看跌孕线
 */
@Injectable()
export class HaramiPatterns {
  /**
   * 检测所有孕线形态
   * @param candles K 线数据数组（按时间倒序，[0]为最新，[1]为前一日）
   */
  detect(candles: Candle[]): PatternResult[] {
    const patterns: PatternResult[] = [];
    if (!candles || candles.length < 2) {
      return patterns;
    }

    const current = candles[0];
    const previous = candles[1];
    if (!isValidBar(current) || !isValidBar(previous)) {
      return patterns;
    }

    const atr = computeRecentATR(candles);

    // 优先检测十字孕线
    const haramiDoji = this.detectHaramiDoji(previous, current, atr);
    if (haramiDoji) {
      patterns.push(haramiDoji);
      return patterns;
    }

    const bullishHarami = this.detectBullishHarami(previous, current, atr);
    if (bullishHarami) patterns.push(bullishHarami);

    const bearishHarami = this.detectBearishHarami(previous, current, atr);
    if (bearishHarami) patterns.push(bearishHarami);

    return patterns;
  }

  /**
   * 看涨孕线 (Bullish Harami)
   * - 前一日为有意义的阴线（实体占比 >= 50% 且达标）
   * - 当日为小阳线（实体 < 前日实体 50%），且实体完整被前日实体包含
   */
  private detectBullishHarami(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBearish(previous) || !isBullish(current)) return null;

    const prevRange = totalRange(previous);
    const prevBody = bodySize(previous);
    const currBody = bodySize(current);
    if (prevRange <= EPS || prevBody <= EPS) return null;

    if (prevBody < prevRange * 0.5) return null;
    if (!hasMeaningfulBody(previous, atr, 0.5, 0.004)) return null;

    const prevTop = bodyTop(previous);
    const prevBottom = bodyBottom(previous);
    const currTop = bodyTop(current);
    const currBottom = bodyBottom(current);

    if (currBottom < prevBottom - EPS || currTop > prevTop + EPS) return null;
    if (currBody >= prevBody * 0.5) return null;

    const confidence = this.calculateHaramiConfidence(prevBody, prevRange, currBody);
    return {
      patternType: 'bullish_harami',
      patternName: '看涨孕线',
      confidence,
      signal: 'buy',
      description: `长阴线内孕育小阳线，空头动能衰减，潜在看涨反转信号。支撑位：${Math.min(previous.low, current.low).toFixed(2)}`,
      metadata: {
        supportLevel: Math.min(previous.low, current.low),
        resistanceLevel: Math.max(previous.high, current.high),
      },
    };
  }

  /**
   * 看跌孕线 (Bearish Harami)
   * - 前一日为有意义的阳线（实体占比 >= 50% 且达标）
   * - 当日为小阴线（实体 < 前日实体 50%），且实体完整被前日实体包含
   */
  private detectBearishHarami(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBullish(previous) || !isBearish(current)) return null;

    const prevRange = totalRange(previous);
    const prevBody = bodySize(previous);
    const currBody = bodySize(current);
    if (prevRange <= EPS || prevBody <= EPS) return null;

    if (prevBody < prevRange * 0.5) return null;
    if (!hasMeaningfulBody(previous, atr, 0.5, 0.004)) return null;

    const prevTop = bodyTop(previous);
    const prevBottom = bodyBottom(previous);
    const currTop = bodyTop(current);
    const currBottom = bodyBottom(current);

    if (currBottom < prevBottom - EPS || currTop > prevTop + EPS) return null;
    if (currBody >= prevBody * 0.5) return null;

    const confidence = this.calculateHaramiConfidence(prevBody, prevRange, currBody);
    return {
      patternType: 'bearish_harami',
      patternName: '看跌孕线',
      confidence,
      signal: 'sell',
      description: `长阳线内孕育小阴线，多头动能衰减，潜在看跌反转信号。阻挡位：${Math.max(previous.high, current.high).toFixed(2)}`,
      metadata: {
        resistanceLevel: Math.max(previous.high, current.high),
        supportLevel: Math.min(previous.low, current.low),
      },
    };
  }

  /**
   * 十字孕线 (Harami Cross / Harami Doji)
   * - 前一日为有意义的长阳/长阴线
   * - 当日为标准十字星（实体 <= 自身振幅 10%），且被前日实体完整包含
   */
  private detectHaramiDoji(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    const prevRange = totalRange(previous);
    const prevBody = bodySize(previous);
    const currRange = totalRange(current);
    const currBody = bodySize(current);

    if (prevRange <= EPS || prevBody <= EPS || currRange <= EPS) return null;
    if (prevBody < prevRange * 0.5) return null;
    if (!hasMeaningfulBody(previous, atr, 0.5, 0.004)) return null;

    if (currBody > currRange * 0.1) return null;

    const prevTop = bodyTop(previous);
    const prevBottom = bodyBottom(previous);
    const currTop = bodyTop(current);
    const currBottom = bodyBottom(current);
    if (currBottom < prevBottom - EPS || currTop > prevTop + EPS) return null;

    const isPreviousBullish = isBullish(previous);
    const signal = isPreviousBullish ? 'sell' : 'buy';
    const patternName = isPreviousBullish ? '看跌十字孕线' : '看涨十字孕线';
    const description = isPreviousBullish
      ? `长阳线内出现十字星，多头势能骤停，强看跌反转警示。阻挡位：${Math.max(previous.high, current.high).toFixed(2)}`
      : `长阴线内出现十字星，空头势能骤停，强看涨反转警示。支撑位：${Math.min(previous.low, current.low).toFixed(2)}`;

    const confidence = this.calculateHaramiDojiConfidence(prevBody, prevRange, currBody, currRange);

    return {
      patternType: 'harami_doji',
      patternName,
      confidence,
      signal,
      description,
      metadata: {
        resistanceLevel: Math.max(previous.high, current.high),
        supportLevel: Math.min(previous.low, current.low),
      },
    };
  }

  private calculateHaramiConfidence(prevBody: number, prevRange: number, currBody: number): number {
    let confidence = 0.7;
    const prevBodyRatio = prevBody / prevRange;
    if (prevBodyRatio > 0.6) confidence += 0.05;
    if (prevBodyRatio > 0.8) confidence += 0.05;

    const bodyRatio = currBody / prevBody;
    if (bodyRatio < 0.3) confidence += 0.1;
    if (bodyRatio < 0.2) confidence += 0.05;

    return Math.min(1, Number(confidence.toFixed(4)));
  }

  private calculateHaramiDojiConfidence(
    prevBody: number,
    prevRange: number,
    currBody: number,
    currRange: number,
  ): number {
    let confidence = 0.8;
    const prevBodyRatio = prevBody / prevRange;
    if (prevBodyRatio > 0.6) confidence += 0.05;
    if (prevBodyRatio > 0.8) confidence += 0.05;

    const currBodyRatio = currBody / currRange;
    if (currBodyRatio < 0.05) confidence += 0.1;
    else if (currBodyRatio < 0.08) confidence += 0.05;

    return Math.min(1, Number(confidence.toFixed(4)));
  }
}
