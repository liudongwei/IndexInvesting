import {
  applyCooldownDedup,
  evaluateDailySignal,
  evaluateMacroWeather,
  formatFeishuTradeSignalMessage,
  type DailySignalInput,
  type PatternSnapshot,
} from './trade-signal.engine';
import type { MetricLatest } from '../macro/macro.service';

const makePattern = (overrides: Partial<PatternSnapshot> = {}): PatternSnapshot => ({
  tradeDate: '2026-12-11',
  patternType: 'hammer_like',
  patternName: '锤子线',
  signal: 'buy',
  confidence: 0.82,
  marketPosition: 'up',
  supportLevel: 1280.5,
  supportLabel: '形态支撑',
  resistanceLevel: 1410.0,
  resistanceLabel: '近60日前高',
  resistanceDate: '2026-10-28',
  ...overrides,
});

const baseInput = (overrides: Partial<DailySignalInput> = {}): DailySignalInput => ({
  tradeDate: '2026-12-11',
  closePrice: 1320,
  todayState: 'bullPullback',
  todayStateBasis: ['收盘 1320 回踩 MA20，MA60 上行，DIF > 0'],
  prevState: 'trendHealthy',
  recentSignals: [],
  recentPatterns: [],
  ...overrides,
});

describe('TradeSignalEngine - S/A fusion, dedup & Feishu formatting', () => {
  it('fires S-tier buy on bullPullback + bullish candlestick resonance', () => {
    const res = evaluateDailySignal(
      baseInput({
        todayState: 'bullPullback',
        recentPatterns: [makePattern()],
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.action).toBe('buy');
    expect(res!.tier).toBe('S');
    expect(res!.comboTag).toContain('多头回踩');
    expect(res!.supportLevel).toBe(1280.5);
    expect(res!.resistanceLevel).toBe(1410.0);
  });

  it('blocks buy signal when index is in bearWeak (no falling-knife catching)', () => {
    const res = evaluateDailySignal(
      baseInput({
        todayState: 'bearWeak',
        prevState: 'bearWeak',
        recentPatterns: [makePattern({ confidence: 0.92 })],
      }),
    );
    expect(res).toBeNull();
  });

  it('fires S-tier sell on topWarning / divergence + bearish candlestick resonance', () => {
    const res = evaluateDailySignal(
      baseInput({
        todayState: 'topWarning',
        prevState: 'topWarning',
        recentSignals: [
          {
            tradeDate: '2026-12-10',
            type: 'macdTopDivergence',
            direction: 'bearish',
            basis: 'MACD顶背离',
          },
        ],
        recentPatterns: [
          makePattern({
            patternType: 'dark_cloud_cover',
            patternName: '乌云盖顶',
            signal: 'sell',
            confidence: 0.85,
          }),
        ],
      }),
    );
    expect(res).not.toBeNull();
    expect(res!.action).toBe('sell');
    expect(res!.tier).toBe('S');
    expect(res!.comboTag).toContain('顶部背离');
  });

  it('fires A-tier buy only on first-time transition into bottomZone (not repeated days)', () => {
    const firstDay = evaluateDailySignal(
      baseInput({
        todayState: 'bottomZone',
        prevState: 'rangebound',
        recentPatterns: [],
      }),
    );
    expect(firstDay?.action).toBe('buy');
    expect(firstDay?.tier).toBe('A');

    const repeatedDay = evaluateDailySignal(
      baseInput({
        todayState: 'bottomZone',
        prevState: 'bottomZone',
        recentPatterns: [],
      }),
    );
    expect(repeatedDay).toBeNull();
  });

  it('suppresses duplicate A-tier within 3 days, but allows A -> S upgrade', () => {
    const aBuy = evaluateDailySignal(
      baseInput({ todayState: 'bullPullback', prevState: 'trendHealthy' }),
    );
    const sBuy = evaluateDailySignal(
      baseInput({
        todayState: 'bullPullback',
        prevState: 'bullPullback',
        recentPatterns: [makePattern()],
      }),
    );

    const dupA = applyCooldownDedup(aBuy, [aBuy, null, null]);
    expect(dupA.signal).toBeNull();
    expect(dupA.suppressedByCooldown).toBe(true);

    const upgrade = applyCooldownDedup(sBuy, [aBuy, null, null]);
    expect(upgrade.signal?.tier).toBe('S');
    expect(upgrade.upgradedFromA).toBe(true);

    const dupS = applyCooldownDedup(sBuy, [null, sBuy, null]);
    expect(dupS.signal).toBeNull();
    expect(dupS.suppressedByCooldown).toBe(true);
  });

  it('evaluates tight vs warm macro weather correctly and renders heartbeat on empty day', () => {
    const m = (metric: string, value: number, prevValue: number): MetricLatest => ({
      metric,
      date: '2026-12-11',
      value,
      prevDate: '2026-12-10',
      prevValue,
      daysStale: 0,
      source: 'sina',
      minDate: '2025-01-01',
      hasData: true,
    });

    const tight = evaluateMacroWeather([
      m('usdcnh', 7.31, 7.27),
      m('us_10y_yield', 4.62, 4.54),
      m('cn_30y_yield', 2.05, 2.05),
    ]);
    expect(tight.mood).toBe('tight');

    const card = formatFeishuTradeSignalMessage({
      tradeDate: '2026-12-11',
      session: 'post_close',
      buys: [],
      sells: [],
      macroWeather: tight,
      scannedCount: 46,
      suppressedCount: 2,
    });
    expect(card.title).toContain('2026-12-11');
    expect(card.markdown).toContain('无新增 S/A 级买卖信号');
    expect(card.markdown).toContain('宏观天气');
  });
});
