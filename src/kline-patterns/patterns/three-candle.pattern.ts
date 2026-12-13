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
  lowerShadow,
  totalRange,
  upperShadow,
} from './candle-math.util';

/**
 * 三根 K 线形态识别器（A 股实战平衡口径）
 * 包括：十字启明星、十字黄昏之星、启明星、黄昏之星、三只乌鸦、三个白兵
 */
@Injectable()
export class ThreeCandlePatterns {
  /**
   * 检测所有三根 K 线形态
   * @param candles K 线数据数组（按时间倒序，[0]为最新，[1]为前一日，[2]为前两日）
   */
  detect(candles: Candle[]): PatternResult[] {
    const patterns: PatternResult[] = [];
    if (!candles || candles.length < 3) {
      return patterns;
    }

    const third = candles[0];
    const second = candles[1];
    const first = candles[2];
    if (!isValidBar(first) || !isValidBar(second) || !isValidBar(third)) {
      return patterns;
    }

    const atr = computeRecentATR(candles);

    // 十字启明星 / 普通启明星互斥（十字版优先）
    const dojiMorningStar = this.detectMorningStar(first, second, third, atr, true);
    if (dojiMorningStar) {
      patterns.push(dojiMorningStar);
    } else {
      const morningStar = this.detectMorningStar(first, second, third, atr, false);
      if (morningStar) patterns.push(morningStar);
    }

    // 十字黄昏之星 / 普通黄昏之星互斥（十字版优先）
    const dojiEveningStar = this.detectEveningStar(first, second, third, atr, true);
    if (dojiEveningStar) {
      patterns.push(dojiEveningStar);
    } else {
      const eveningStar = this.detectEveningStar(first, second, third, atr, false);
      if (eveningStar) patterns.push(eveningStar);
    }

    const threeBlackCrows = this.detectThreeBlackCrows(first, second, third, atr);
    if (threeBlackCrows) patterns.push(threeBlackCrows);

    const threeWhiteSoldiers = this.detectThreeWhiteSoldiers(first, second, third, atr);
    if (threeWhiteSoldiers) patterns.push(threeWhiteSoldiers);

    return patterns;
  }

  /**
   * 启明星 / 十字启明星
   * 1. 第一日为有意义的阴线（实体占比 >= 45% 且达标）
   * 2. 第二日为星线（十字版：实体 <= 10% 振幅；普通版：实体 <= 第一日实体 40%）
   * 3. 严格星线位置约束：第二日实体必须位于低位（顶部 <= 第一日实体中点，且底部 <= 第一日收盘 + 25% 实体）
   * 4. 第三日为有力阳线，收盘深入第一日实体中点之上
   */
  private detectMorningStar(
    first: Candle,
    second: Candle,
    third: Candle,
    atr: number | null,
    requireDoji: boolean,
  ): PatternResult | null {
    if (!isBearish(first) || !isBullish(third)) return null;

    const firstBody = bodySize(first);
    const secondBody = bodySize(second);
    const thirdBody = bodySize(third);
    const firstRange = totalRange(first);
    const secondRange = totalRange(second);
    const thirdRange = totalRange(third);

    if (firstBody < firstRange * 0.45 || thirdBody < thirdRange * 0.45) return null;
    if (!hasMeaningfulBody(first, atr, 0.45, 0.004)) return null;
    if (!hasMeaningfulBody(third, atr, 0.45, 0.004)) return null;

    if (requireDoji) {
      if (secondBody > secondRange * 0.1) return null;
    } else {
      if (secondBody > firstBody * 0.4) return null;
    }

    // 严格星线位置：星线不能飘在第一根阴线中上部
    const firstMid = (first.open + first.close) / 2;
    const firstBottom = bodyBottom(first); // 阴线收盘价
    const secondTop = bodyTop(second);
    const secondBottom = bodyBottom(second);
    if (secondTop > firstMid + EPS) return null;
    if (secondBottom > firstBottom + firstBody * 0.25) return null;

    // 第三日阳线必须收复第一日阴线一半以上
    if (third.close <= firstMid + EPS) return null;

    const hasDownGap = secondTop < firstBottom;
    let confidence = requireDoji ? 0.8 : 0.72;
    if (hasDownGap) confidence += 0.1;
    if (thirdBody >= firstBody) confidence += 0.08;

    const supportLevel = Math.min(first.low, second.low, third.low);
    const resistanceLevel = Math.max(first.high, third.high);

    return {
      patternType: requireDoji ? 'doji_morning_star' : 'morning_star',
      patternName: requireDoji ? '十字启明星' : '启明星',
      confidence: Math.min(1, Number(confidence.toFixed(4))),
      signal: 'buy',
      description: `${requireDoji ? '阴线-低位十字星-阳线' : '阴线-低位小星线-阳线'}组合${hasDownGap ? '（含向下实体跳空）' : ''}，底部看涨反转信号。支撑位：${supportLevel.toFixed(2)}`,
      metadata: {
        supportLevel,
        resistanceLevel,
        hasGap: hasDownGap,
      },
    };
  }

  /**
   * 黄昏之星 / 十字黄昏之星
   * 1. 第一日为有意义的阳线
   * 2. 第二日为星线（十字版：实体 <= 10% 振幅；普通版：实体 <= 第一日实体 40%）
   * 3. 严格星线位置约束：第二日实体必须位于高位（底部 >= 第一日实体中点，且顶部 >= 第一日收盘 - 25% 实体）
   * 4. 第三日为有力阴线，收盘跌破第一日实体中点之下
   */
  private detectEveningStar(
    first: Candle,
    second: Candle,
    third: Candle,
    atr: number | null,
    requireDoji: boolean,
  ): PatternResult | null {
    if (!isBullish(first) || !isBearish(third)) return null;

    const firstBody = bodySize(first);
    const secondBody = bodySize(second);
    const thirdBody = bodySize(third);
    const firstRange = totalRange(first);
    const secondRange = totalRange(second);
    const thirdRange = totalRange(third);

    if (firstBody < firstRange * 0.45 || thirdBody < thirdRange * 0.45) return null;
    if (!hasMeaningfulBody(first, atr, 0.45, 0.004)) return null;
    if (!hasMeaningfulBody(third, atr, 0.45, 0.004)) return null;

    if (requireDoji) {
      if (secondBody > secondRange * 0.1) return null;
    } else {
      if (secondBody > firstBody * 0.4) return null;
    }

    // 严格星线位置：星线不能掉到第一根阳线中下部
    const firstMid = (first.open + first.close) / 2;
    const firstTop = bodyTop(first); // 阳线收盘价
    const secondTop = bodyTop(second);
    const secondBottom = bodyBottom(second);
    if (secondBottom < firstMid - EPS) return null;
    if (secondTop < firstTop - firstBody * 0.25) return null;

    // 第三日阴线必须跌破第一日阳线中点
    if (third.close >= firstMid - EPS) return null;

    const hasUpGap = secondBottom > firstTop;
    let confidence = requireDoji ? 0.8 : 0.72;
    if (hasUpGap) confidence += 0.1;
    if (thirdBody >= firstBody) confidence += 0.08;

    const resistanceLevel = Math.max(first.high, second.high, third.high);
    const supportLevel = Math.min(first.low, third.low);

    return {
      patternType: requireDoji ? 'doji_evening_star' : 'evening_star',
      patternName: requireDoji ? '十字黄昏之星' : '黄昏之星',
      confidence: Math.min(1, Number(confidence.toFixed(4))),
      signal: 'sell',
      description: `${requireDoji ? '阳线-高位十字星-阴线' : '阳线-高位小星线-阴线'}组合${hasUpGap ? '（含向上实体跳空）' : ''}，顶部看跌反转信号。阻挡位：${resistanceLevel.toFixed(2)}`,
      metadata: {
        resistanceLevel,
        supportLevel,
        hasGap: hasUpGap,
      },
    };
  }

  /**
   * 三只乌鸦 (Three Black Crows)
   * - 连续三根有力阴线（每根实体占比 >= 50%，下影线 <= 30% 振幅，平均实体达标）
   * - 收盘价依次走低，且次日/第三日开盘在前一日实体范围内
   */
  private detectThreeBlackCrows(
    first: Candle,
    second: Candle,
    third: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBearish(first) || !isBearish(second) || !isBearish(third)) return null;
    if (second.close >= first.close - EPS || third.close >= second.close - EPS) return null;

    const bars = [first, second, third];
    for (const c of bars) {
      const range = totalRange(c);
      const body = bodySize(c);
      if (body < range * 0.5) return null;
      if (lowerShadow(c) > range * 0.3) return null;
    }

    const avgBody = (bodySize(first) + bodySize(second) + bodySize(third)) / 3;
    const avgRange = (totalRange(first) + totalRange(second) + totalRange(third)) / 3;
    if (atr !== null && atr > EPS && avgBody < atr * 0.4) return null;
    if (atr === null && avgBody / first.open < 0.003) return null;

    // 每日开盘在前一日实体内（含边界）
    if (second.open < first.close - EPS || second.open > first.open + EPS) return null;
    if (third.open < second.close - EPS || third.open > second.open + EPS) return null;

    const bodyRatio = avgRange > EPS ? avgBody / avgRange : 0.5;
    const confidence = Math.min(1, Number((0.62 + bodyRatio * 0.35).toFixed(4)));

    return {
      patternType: 'three_black_crows',
      patternName: '三只乌鸦',
      confidence,
      signal: 'sell',
      description: `连续三根实体饱满的阴线步步走低，空头主导。阻挡位：${first.high.toFixed(2)}`,
      metadata: {
        resistanceLevel: first.high,
        supportLevel: third.low,
      },
    };
  }

  /**
   * 三个白兵 (Three White Soldiers)
   * - 连续三根有力阳线（每根实体占比 >= 50%，上影线 <= 30% 振幅，平均实体达标）
   * - 收盘价依次走高，且次日/第三日开盘在前一日实体范围内
   */
  private detectThreeWhiteSoldiers(
    first: Candle,
    second: Candle,
    third: Candle,
    atr: number | null,
  ): PatternResult | null {
    if (!isBullish(first) || !isBullish(second) || !isBullish(third)) return null;
    if (second.close <= first.close + EPS || third.close <= second.close + EPS) return null;

    const bars = [first, second, third];
    for (const c of bars) {
      const range = totalRange(c);
      const body = bodySize(c);
      if (body < range * 0.5) return null;
      if (upperShadow(c) > range * 0.3) return null;
    }

    const avgBody = (bodySize(first) + bodySize(second) + bodySize(third)) / 3;
    const avgRange = (totalRange(first) + totalRange(second) + totalRange(third)) / 3;
    if (atr !== null && atr > EPS && avgBody < atr * 0.4) return null;
    if (atr === null && avgBody / first.open < 0.003) return null;

    // 每日开盘在前一日实体内（含边界）
    if (second.open < first.open - EPS || second.open > first.close + EPS) return null;
    if (third.open < second.open - EPS || third.open > second.close + EPS) return null;

    const bodyRatio = avgRange > EPS ? avgBody / avgRange : 0.5;
    const confidence = Math.min(1, Number((0.62 + bodyRatio * 0.35).toFixed(4)));

    return {
      patternType: 'three_white_soldiers',
      patternName: '三个白兵',
      confidence,
      signal: 'buy',
      description: `连续三根实体饱满的阳线稳步推升，多头强势。支撑位：${first.low.toFixed(2)}`,
      metadata: {
        supportLevel: first.low,
        resistanceLevel: third.high,
      },
    };
  }
}
