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
 * 双根 K 线形态识别器（A 股实战平衡口径）
 * 包括：看涨吞没、看跌吞没、乌云盖顶、刺透形态、向上跳空两只乌鸦
 */
@Injectable()
export class TwoCandlePatterns {
  /**
   * 检测所有双根 K 线形态
   * @param candles K 线数据数组（按时间倒序，[0] 为最新，[1] 为前一日）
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

    const bullishEngulfing = this.detectBullishEngulfing(previous, current, atr);
    if (bullishEngulfing) patterns.push(bullishEngulfing);

    const bearishEngulfing = this.detectBearishEngulfing(previous, current, atr);
    if (bearishEngulfing) patterns.push(bearishEngulfing);

    // 只有不满足吞没形态时，才检测乌云盖顶和刺透形态
    if (!bearishEngulfing) {
      const darkCloudCover = this.detectDarkCloudCover(previous, current, atr);
      if (darkCloudCover) patterns.push(darkCloudCover);
    }

    if (!bullishEngulfing) {
      const piercingPattern = this.detectPiercingPattern(previous, current, atr);
      if (piercingPattern) patterns.push(piercingPattern);
    }

    // 向上跳空两只乌鸦（3根形态，沿用原模块归属以保持接口兼容）
    const upsideGapTwoCrows = this.detectUpsideGapTwoCrows(candles, atr);
    if (upsideGapTwoCrows) patterns.push(upsideGapTwoCrows);

    return patterns;
  }

  /**
   * 看涨吞没形态 (Bullish Engulfing)
   * - 前一日阴线、当日阳线
   * - 当日实体具备统计意义（过滤 0.05% 蚂蚁 K 线）且实体占比 >= 45%
   * - 当日实体包裹前一日实体，且至少一侧严格超出（实体 > 前日实体 1.05 倍）
   */
  private detectBullishEngulfing(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBearish(previous) || !isBullish(current)) return null;

    const prevBody = bodySize(previous);
    const currBody = bodySize(current);
    const currRange = totalRange(current);
    if (prevBody <= EPS || currRange <= EPS) return null;

    // 过滤蚂蚁 K 线：当日阳线必须是有力实体
    if (!hasMeaningfulBody(current, atr, 0.5, 0.004)) return null;
    if (currBody < currRange * 0.45) return null;

    const prevTop = bodyTop(previous);
    const prevBottom = bodyBottom(previous);
    const currTop = bodyTop(current);
    const currBottom = bodyBottom(current);

    // 实体包裹且严格大于前日实体
    if (currBottom > prevBottom + EPS || currTop < prevTop - EPS) return null;
    if (currBody <= prevBody * 1.05) return null;

    const confidence = this.calculateEngulfingConfidence(prevBody, currBody);
    const resistanceLevel = Math.max(current.high, previous.high);
    const supportLevel = Math.min(current.low, previous.low);

    return {
      patternType: 'bullish_engulfing',
      patternName: '看涨吞没',
      confidence,
      signal: 'buy',
      description: `阳线完整包裹前日阴线实体，多头反攻强劲。支撑位：${supportLevel.toFixed(2)}，阻挡位：${resistanceLevel.toFixed(2)}`,
      metadata: {
        supportLevel,
        resistanceLevel,
      },
    };
  }

  /**
   * 看跌吞没形态 (Bearish Engulfing)
   */
  private detectBearishEngulfing(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBullish(previous) || !isBearish(current)) return null;

    const prevBody = bodySize(previous);
    const currBody = bodySize(current);
    const currRange = totalRange(current);
    if (prevBody <= EPS || currRange <= EPS) return null;

    if (!hasMeaningfulBody(current, atr, 0.5, 0.004)) return null;
    if (currBody < currRange * 0.45) return null;

    const prevTop = bodyTop(previous);
    const prevBottom = bodyBottom(previous);
    const currTop = bodyTop(current);
    const currBottom = bodyBottom(current);

    if (currBottom > prevBottom + EPS || currTop < prevTop - EPS) return null;
    if (currBody <= prevBody * 1.05) return null;

    const confidence = this.calculateEngulfingConfidence(prevBody, currBody);
    const resistanceLevel = Math.max(current.high, previous.high);
    const supportLevel = Math.min(current.low, previous.low);

    return {
      patternType: 'bearish_engulfing',
      patternName: '看跌吞没',
      confidence,
      signal: 'sell',
      description: `阴线完整包裹前日阳线实体，空头打压显著。阻挡位：${resistanceLevel.toFixed(2)}，支撑位：${supportLevel.toFixed(2)}`,
      metadata: {
        resistanceLevel,
        supportLevel,
      },
    };
  }

  /**
   * 乌云盖顶 (Dark Cloud Cover) —— A 股实战平衡口径
   * - 前一日为有意义的阳线（实体占比 >= 45% 且达标）
   * - 当日为阴线，跳空高开于前日实体顶部之上（current.open > previous.close）；
   *   若同时高开于前日最高价之上（current.open > previous.high）则额外加分
   * - 当日收盘切入前日实体中点以下，但未跌破前日开盘价（否则属看跌吞没）
   */
  private detectDarkCloudCover(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBullish(previous) || !isBearish(current)) return null;

    const prevBody = bodySize(previous);
    const prevRange = totalRange(previous);
    if (prevBody <= EPS || prevRange <= EPS) return null;
    if (prevBody < prevRange * 0.45) return null;
    if (!hasMeaningfulBody(previous, atr, 0.45, 0.004)) return null;

    // 跳空高开于前日实体顶（收盘价）之上
    if (current.open <= previous.close + EPS) return null;

    // 深入前日实体 50% 以下，但未完全吞没（收于前日开盘价之上）
    const prevBodyMid = (previous.open + previous.close) / 2;
    if (current.close >= prevBodyMid - EPS) return null;
    if (current.close <= previous.open + EPS) return null;

    // 按实体深度计算穿透率（0.5 ~ 1.0）
    const penetration = Math.min(1, Math.max(0, (previous.close - current.close) / prevBody));
    const gapsAboveHigh = current.open > previous.high;
    const confidence = Math.min(
      1,
      Number((0.62 + penetration * 0.25 + (gapsAboveHigh ? 0.08 : 0)).toFixed(4)),
    );

    const resistanceLevel = Math.max(current.high, previous.high);
    const supportLevel = previous.open;

    return {
      patternType: 'dark_cloud_cover',
      patternName: '乌云盖顶',
      confidence,
      signal: 'sell',
      description: `${gapsAboveHigh ? '跳空越过前高后' : '高开于前收之上后'}收阴深入实体 ${(penetration * 100).toFixed(0)}%，看跌反转信号。阻挡位：${resistanceLevel.toFixed(2)}，支撑位：${supportLevel.toFixed(2)}`,
      metadata: {
        resistanceLevel,
        supportLevel,
        gapsAboveHigh,
        penetration: Number(penetration.toFixed(4)),
      },
    };
  }

  /**
   * 刺透形态 (Piercing Pattern) —— A 股实战平衡口径
   * - 前一日为有意义的阴线
   * - 当日为阳线，跳空低开于前日实体底部之下（current.open < previous.close）；
   *   若同时低开于前日最低价之下则额外加分
   * - 当日收盘切入前日实体中点以上，但未突破前日开盘价（否则属看涨吞没）
   */
  private detectPiercingPattern(
    previous: Candle,
    current: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBearish(previous) || !isBullish(current)) return null;

    const prevBody = bodySize(previous);
    const prevRange = totalRange(previous);
    if (prevBody <= EPS || prevRange <= EPS) return null;
    if (prevBody < prevRange * 0.45) return null;
    if (!hasMeaningfulBody(previous, atr, 0.45, 0.004)) return null;

    // 跳空低开于前日实体底（收盘价）之下
    if (current.open >= previous.close - EPS) return null;

    // 切入前日实体 50% 以上，且未完全吞没
    const prevBodyMid = (previous.open + previous.close) / 2;
    if (current.close <= prevBodyMid + EPS) return null;
    if (current.close >= previous.open - EPS) return null;

    const penetration = Math.min(1, Math.max(0, (current.close - previous.close) / prevBody));
    const gapsBelowLow = current.open < previous.low;
    const confidence = Math.min(
      1,
      Number((0.62 + penetration * 0.25 + (gapsBelowLow ? 0.08 : 0)).toFixed(4)),
    );

    const supportLevel = Math.min(current.low, previous.low);
    const resistanceLevel = previous.open;

    return {
      patternType: 'piercing_pattern',
      patternName: '刺透形态',
      confidence,
      signal: 'buy',
      description: `${gapsBelowLow ? '跳空跌破前低后' : '低开于前收之下后'}收阳深入实体 ${(penetration * 100).toFixed(0)}%，看涨反转信号。支撑位：${supportLevel.toFixed(2)}，阻挡位：${resistanceLevel.toFixed(2)}`,
      metadata: {
        supportLevel,
        resistanceLevel,
        gapsBelowLow,
        penetration: Number(penetration.toFixed(4)),
      },
    };
  }

  /**
   * 向上跳空两只乌鸦 (Upside Gap Two Crows) —— 符合 Steve Nison 经典结构
   * 1. 第一日为有意义的阳线
   * 2. 第二日为阴线，且实体完整跳空位于第一日实体上方（second.close > first.close）
   * 3. 第三日为阴线，开盘于第二日开盘价之上（或实体上部）并吞没第二日实体（third.close < second.close），
   *    且收盘仍高于第一日收盘价（缺口尚未完全补完）
   */
  private detectUpsideGapTwoCrows(candles: Candle[], atr: number | null): PatternResult | null {
    if (candles.length < 3) return null;

    const third = candles[0];
    const second = candles[1];
    const first = candles[2];
    if (!isValidBar(first) || !isValidBar(second) || !isValidBar(third)) return null;

    // 规则 1：第一日为有意义的阳线
    if (!isBullish(first)) return null;
    if (bodySize(first) < totalRange(first) * 0.45) return null;
    if (!hasMeaningfulBody(first, atr, 0.45, 0.004)) return null;

    // 规则 2：第二日为阴线，且实体完整位于第一日实体之上（向上实体跳空）
    if (!isBearish(second)) return null;
    if (second.close <= first.close + EPS) return null;

    // 规则 3：第三日为阴线，开于第二日实体上部并向下吞没第二日收盘，同时收盘仍高于第一日收盘价
    if (!isBearish(third)) return null;
    if (third.open < second.open - bodySize(second) * 0.2) return null;
    if (third.close >= second.close - EPS) return null;
    if (third.close <= first.close + EPS) return null;

    const gapExists = third.low > first.high;
    let confidence = 0.72;
    const gapSize = (second.close - first.close) / first.close;
    if (gapSize > 0.015) confidence += 0.08;
    if (gapExists) confidence += 0.1;
    if (third.open >= second.open) confidence += 0.05;

    const resistanceLevel = Math.max(third.high, second.high, first.high);
    const supportLevel = Math.min(third.low, first.close);

    return {
      patternType: 'upside_gap_two_crows',
      patternName: '向上跳空两只乌鸦',
      confidence: Math.min(1, Number(confidence.toFixed(4))),
      signal: 'sell',
      description: `高位向上跳空后连收两阴且第三日吞没第二日实体，顶部看跌反转信号。阻挡位：${resistanceLevel.toFixed(2)}，支撑位：${supportLevel.toFixed(2)}`,
      metadata: {
        resistanceLevel,
        supportLevel,
        gapExists,
      },
    };
  }

  private calculateEngulfingConfidence(prevBody: number, currBody: number): number {
    let confidence = 0.74;
    const ratio = currBody / prevBody;
    if (ratio >= 1.5) confidence += 0.1;
    if (ratio >= 2.2) confidence += 0.08;
    return Math.min(1, Number(confidence.toFixed(4)));
  }
}
