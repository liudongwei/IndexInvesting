import { STATE_LABELS } from '../indicators/state-machine';
import { MetricLatest } from '../macro/macro.service';
import { EtfMapping } from './etf-defaults';

export type SignalSession = 'post_close' | 'pre_market' | 'all' | 'intraday';
export type SignalTier = 'S' | 'A';
export type SignalAction = 'buy' | 'sell';

export interface PatternSnapshot {
  tradeDate: string;
  patternType: string;
  patternName: string;
  signal: 'buy' | 'sell' | 'neutral';
  confidence: number;
  marketPosition?: string;
  supportLevel?: number | null;
  supportLabel?: string | null;
  supportDate?: string | null;
  resistanceLevel?: number | null;
  resistanceLabel?: string | null;
  resistanceDate?: string | null;
}

export interface SparseIndicatorSignal {
  tradeDate: string;
  type: string;
  direction: string;
  basis: string;
}

export interface DailySignalInput {
  tradeDate: string;
  closePrice: number | null;
  todayState: string | null;
  todayStateBasis: string[];
  prevState: string | null;
  recentSignals: SparseIndicatorSignal[]; // 近 5 个交易日内的稀疏指标信号
  recentPatterns: PatternSnapshot[]; // 当日及前 1 个交易日的 K 线形态
  metrics?: {
    rsi?: number | null;
    adx?: number | null;
    cmf?: number | null;
    volumeRatio?: number | null;
  };
}

export interface RawEvaluatedSignal {
  action: SignalAction;
  tier: SignalTier;
  score: number;
  comboTag: string;
  reasons: string[];
  stateKey: string;
  stateLabel: string;
  matchedPattern: PatternSnapshot | null;
  supportLevel?: number | null;
  supportLabel?: string | null;
  supportDate?: string | null;
  resistanceLevel?: number | null;
  resistanceLabel?: string | null;
  resistanceDate?: string | null;
}

export interface TradeSignalItem extends RawEvaluatedSignal {
  indexId: string;
  indexCode: string;
  indexName: string;
  category: 'broad' | 'sector' | 'overseas';
  tradeDate: string;
  closePrice: number | null;
  etf: EtfMapping | null;
  upgradedFromA?: boolean;
  quoteSource?: 'index_live' | 'etf_proxy';
  proxyEtfCode?: string;
  riskRewardRatio?: number | null;
  upsidePct?: number | null;
  downsidePct?: number | null;
}

export interface MacroWeatherSummary {
  mood: 'warm' | 'neutral' | 'tight';
  moodLabel: string;
  positionAdvice: string;
  headline: string;
  asOfDate: string;
  highlights: string[];
}

export function classifyIndexSessionCategory(index: {
  code: string;
  name: string;
  exchange?: string | null;
  metadata?: Record<string, any> | null;
}): 'broad' | 'sector' | 'overseas' {
  const code = index.code || '';
  const name = index.name || '';
  const ex = index.exchange || '';
  const isOverseas =
    code.startsWith('100.') ||
    code.startsWith('122.') ||
    code.startsWith('us.') ||
    ex.includes('纳斯达克') ||
    ex.includes('纽约') ||
    ex.includes('东京') ||
    ex.includes('韩国') ||
    ex.includes('台湾') ||
    ex === 'Global' ||
    name.includes('黄金') ||
    name.includes('白银');
  if (isOverseas) return 'overseas';
  if (index.metadata?.type === 'sectors') return 'sector';
  return 'broad';
}

export function matchesSession(
  category: 'broad' | 'sector' | 'overseas',
  session: SignalSession,
): boolean {
  if (session === 'all') return true;
  if (session === 'pre_market') return category === 'overseas';
  return category === 'broad' || category === 'sector';
}

function pickBestPattern(
  patterns: PatternSnapshot[],
  dir: 'buy' | 'sell',
  minConf: number,
): PatternSnapshot | null {
  const matched = patterns
    .filter((p) => p.signal === dir && p.confidence >= minConf)
    .sort((a, b) => {
      // 优先当日形态，其次置信度更高者
      if (a.tradeDate !== b.tradeDate) return b.tradeDate.localeCompare(a.tradeDate);
      return b.confidence - a.confidence;
    });
  return matched[0] ?? null;
}

/**
 * 单日买卖信号纯函数评估（S / A 两级分层）
 */
export function evaluateDailySignal(input: DailySignalInput): RawEvaluatedSignal | null {
  const state = input.todayState;
  if (!state || state === 'wait') return null;

  const stateLabel = STATE_LABELS[state] ?? state;
  const prevState = input.prevState;
  const recentSignals = input.recentSignals || [];
  const recentPatterns = input.recentPatterns || [];
  const todayPattern = recentPatterns.find((p) => p.tradeDate === input.tradeDate) ?? null;

  const topDiv = recentSignals.find(
    (s) => s.type === 'macdTopDivergence' || s.type === 'obvTopDivergence',
  );
  const bottomDiv = recentSignals.find(
    (s) => s.type === 'macdBottomDivergence' || s.type === 'obvBottomDivergence',
  );
  const freshBottomDiv = recentSignals.find(
    (s) =>
      (s.type === 'macdBottomDivergence' || s.type === 'obvBottomDivergence') &&
      s.tradeDate === input.tradeDate,
  );

  const sellPattern = pickBestPattern(recentPatterns, 'sell', 0.65);
  const buyPattern = pickBestPattern(recentPatterns, 'buy', 0.65);

  const levelCarrier = (preferred: PatternSnapshot | null) =>
    preferred ?? todayPattern ?? recentPatterns[0] ?? null;

  const buildResult = (
    action: SignalAction,
    tier: SignalTier,
    score: number,
    comboTag: string,
    reasons: string[],
    pattern: PatternSnapshot | null,
  ): RawEvaluatedSignal => {
    const carrier = levelCarrier(pattern);
    return {
      action,
      tier,
      score,
      comboTag,
      reasons,
      stateKey: state,
      stateLabel,
      matchedPattern: pattern,
      supportLevel: carrier?.supportLevel ?? null,
      supportLabel: carrier?.supportLabel ?? null,
      supportDate: carrier?.supportDate ?? null,
      resistanceLevel: carrier?.resistanceLevel ?? null,
      resistanceLabel: carrier?.resistanceLabel ?? null,
      resistanceDate: carrier?.resistanceDate ?? null,
    };
  };

  // ==================== 1. 卖出 / 风控信号优先检测 ====================
  if (state === 'breakdownConfirmed' && sellPattern) {
    return buildResult(
      'sell',
      'S',
      95,
      '放量破位+看跌形态共振',
      [
        `技术状态：${stateLabel}（${input.todayStateBasis[0] || '收盘跌破MA60且放量死叉'}）`,
        `蜡烛共振：${sellPattern.patternName}（置信度 ${(sellPattern.confidence * 100).toFixed(0)}%，${sellPattern.tradeDate.slice(5)}）`,
      ],
      sellPattern,
    );
  }

  if ((state === 'topWarning' || !!topDiv) && sellPattern) {
    return buildResult(
      'sell',
      'S',
      90,
      '顶部背离+见顶形态共振',
      [
        topDiv ? `指标背离：${topDiv.basis}` : `技术状态：${stateLabel}`,
        `蜡烛共振：${sellPattern.patternName}（置信度 ${(sellPattern.confidence * 100).toFixed(0)}%，${sellPattern.tradeDate.slice(5)}）`,
      ],
      sellPattern,
    );
  }

  if (state === 'breakdownConfirmed' && prevState !== 'breakdownConfirmed') {
    return buildResult(
      'sell',
      'A',
      82,
      '首次放量破位风控预警',
      [
        `状态首次切换进入 ${stateLabel}`,
        ...(input.todayStateBasis.slice(0, 2)),
      ],
      sellPattern,
    );
  }

  if (state === 'topWarning' && prevState !== 'topWarning') {
    return buildResult(
      'sell',
      'A',
      78,
      '首次顶部背离预警',
      [
        `状态首次切换进入 ${stateLabel}`,
        topDiv ? topDiv.basis : input.todayStateBasis[0] || '出现MACD/OBV顶背离',
      ],
      sellPattern,
    );
  }

  if (
    todayPattern &&
    todayPattern.signal === 'sell' &&
    todayPattern.confidence >= 0.78 &&
    (todayPattern.marketPosition === 'top' || state === 'trendHealthy')
  ) {
    return buildResult(
      'sell',
      'A',
      74,
      '高位强看跌形态警示',
      [
        `高位强反转蜡烛：${todayPattern.patternName}（置信度 ${(todayPattern.confidence * 100).toFixed(0)}%）`,
        `当前处于 ${stateLabel}，注意止盈防回撤`,
      ],
      todayPattern,
    );
  }

  // ==================== 2. 买入机会信号（严格过滤空头接飞刀） ====================
  const blockedForBuy =
    state === 'bearWeak' ||
    state === 'bearRebound' ||
    state === 'breakdownConfirmed' ||
    state === 'topWarning';
  if (blockedForBuy) {
    return null;
  }

  if (state === 'bullPullback' && buyPattern) {
    return buildResult(
      'buy',
      'S',
      94,
      '多头回踩+看涨形态共振',
      [
        `技术状态：${stateLabel}（${input.todayStateBasis[0] || 'MA60上行缩量回踩MA20'}）`,
        `蜡烛共振：${buyPattern.patternName}（置信度 ${(buyPattern.confidence * 100).toFixed(0)}%，${buyPattern.tradeDate.slice(5)}）`,
      ],
      buyPattern,
    );
  }

  if (state === 'trendStart' && buyPattern) {
    return buildResult(
      'buy',
      'S',
      92,
      '趋势启动+放量形态共振',
      [
        `技术状态：${stateLabel}（ADX上穿25+放量MACD金叉）`,
        `蜡烛共振：${buyPattern.patternName}（置信度 ${(buyPattern.confidence * 100).toFixed(0)}%，${buyPattern.tradeDate.slice(5)}）`,
      ],
      buyPattern,
    );
  }

  if ((state === 'bottomZone' || !!bottomDiv) && buyPattern) {
    return buildResult(
      'buy',
      'S',
      88,
      '底部超跌/背离+企稳共振',
      [
        bottomDiv ? `指标底背离：${bottomDiv.basis}` : `技术状态：${stateLabel}（${input.todayStateBasis[0] || 'RSI低分位或CMF转正'}）`,
        `蜡烛共振：${buyPattern.patternName}（置信度 ${(buyPattern.confidence * 100).toFixed(0)}%，${buyPattern.tradeDate.slice(5)}）`,
      ],
      buyPattern,
    );
  }

  if (state === 'trendStart' && prevState !== 'trendStart') {
    return buildResult(
      'buy',
      'A',
      80,
      '首次趋势启动突破关注',
      [
        `状态首次切换进入 ${stateLabel}`,
        ...(input.todayStateBasis.slice(0, 2)),
      ],
      buyPattern,
    );
  }

  if (state === 'bottomZone' && prevState !== 'bottomZone') {
    return buildResult(
      'buy',
      'A',
      76,
      '首次进入底部超跌观察区',
      [
        `状态首次切换进入 ${stateLabel}（适合宽基分批左侧观察）`,
        ...(input.todayStateBasis.slice(0, 1)),
      ],
      buyPattern,
    );
  }

  if (state === 'bullPullback' && prevState !== 'bullPullback') {
    return buildResult(
      'buy',
      'A',
      75,
      '多头缩量回踩MA20关注',
      [
        `状态首次切换进入 ${stateLabel}，等待企稳阳线确认`,
        ...(input.todayStateBasis.slice(0, 1)),
      ],
      buyPattern,
    );
  }

  if (freshBottomDiv) {
    return buildResult(
      'buy',
      'A',
      74,
      '底部背离拐点关注',
      [freshBottomDiv.basis, `当前状态：${stateLabel}`],
      buyPattern,
    );
  }

  return null;
}

/**
 * 3 交易日同向去重冷却（若近 3 日已发过同向同级或更高级信号则抑制；从 A 升级到 S 放行并标记）
 */
export function applyCooldownDedup(
  todaySignal: RawEvaluatedSignal | null,
  priorSignals: Array<RawEvaluatedSignal | null>,
): { signal: RawEvaluatedSignal | null; upgradedFromA: boolean; suppressedByCooldown: boolean } {
  if (!todaySignal) {
    return { signal: null, upgradedFromA: false, suppressedByCooldown: false };
  }

  const sameDirPrior = priorSignals.filter(
    (s): s is RawEvaluatedSignal => !!s && s.action === todaySignal.action,
  );
  if (sameDirPrior.length === 0) {
    return { signal: todaySignal, upgradedFromA: false, suppressedByCooldown: false };
  }

  const hadPriorS = sameDirPrior.some((s) => s.tier === 'S');
  if (hadPriorS) {
    return { signal: null, upgradedFromA: false, suppressedByCooldown: true };
  }

  // 之前只有 A 级：今日升级为 S 级则放行并标注升级；否则抑制防刷屏
  if (todaySignal.tier === 'S') {
    return { signal: todaySignal, upgradedFromA: true, suppressedByCooldown: false };
  }
  return { signal: null, upgradedFromA: false, suppressedByCooldown: true };
}

/**
 * 宏观看板天气温度计（只作仓位背景，不做买卖一票否决）
 */
export function evaluateMacroWeather(metrics: MetricLatest[]): MacroWeatherSummary {
  const byKey = new Map(metrics.map((m) => [m.metric, m]));
  const cnh = byKey.get('usdcnh');
  const us10 = byKey.get('us_10y_yield');
  const cn30 = byKey.get('cn_30y_yield');
  const dxy = byKey.get('dxy');
  const gold = byKey.get('gold_usd');
  const cb = byKey.get('etf_511380');

  let pressureScore = 0; // >0 偏紧，<0 偏暖
  const highlights: string[] = [];

  if (cnh?.hasData) {
    const chgPct = cnh.prevValue ? ((cnh.value / cnh.prevValue - 1) * 100) : 0;
    highlights.push(`离岸汇率 ${cnh.value.toFixed(4)}(${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)`);
    if (cnh.value >= 7.28 || chgPct >= 0.35) pressureScore += 1;
    else if (cnh.value <= 7.12 || chgPct <= -0.3) pressureScore -= 1;
  }

  if (us10?.hasData) {
    const bp = us10.prevValue !== null ? (us10.value - us10.prevValue) * 100 : 0;
    highlights.push(`美债10Y ${us10.value.toFixed(2)}%(${bp >= 0 ? '+' : ''}${bp.toFixed(1)}bp)`);
    if (us10.value >= 4.5 || bp >= 6) pressureScore += 1;
    else if (us10.value <= 4.0 || bp <= -6) pressureScore -= 1;
  }

  if (us10?.hasData && cn30?.hasData) {
    const spread = cn30.value - us10.value;
    highlights.push(`中30-美10利差 ${spread.toFixed(2)}%`);
  }

  if (dxy?.hasData) {
    const chgPct = dxy.prevValue ? ((dxy.value / dxy.prevValue - 1) * 100) : 0;
    if (chgPct >= 0.5) pressureScore += 1;
    else if (chgPct <= -0.5) pressureScore -= 1;
  }

  if (gold?.hasData) {
    const chgPct = gold.prevValue ? ((gold.value / gold.prevValue - 1) * 100) : 0;
    highlights.push(`黄金 $${gold.value.toFixed(0)}(${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)`);
  }

  if (cb?.hasData) {
    const chgPct = cb.prevValue ? ((cb.value / cb.prevValue - 1) * 100) : 0;
    highlights.push(`转债ETF ${cb.value.toFixed(3)}(${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)`);
    if (chgPct >= 0.5) pressureScore -= 0.5;
    else if (chgPct <= -0.5) pressureScore += 0.5;
  }

  const dates = metrics.filter((m) => m.hasData && m.date).map((m) => m.date).sort();
  const asOfDate = dates.length > 0 ? dates[dates.length - 1] : '';

  let mood: 'warm' | 'neutral' | 'tight' = 'neutral';
  let moodLabel = '🌤️ 中性 · 结构轮动';
  let positionAdvice = '外部流动平稳，按信号与关键位正常分批执行';
  if (pressureScore >= 1.5) {
    mood = 'tight';
    moodLabel = '🌧️ 偏紧 · 控仓轻试';
    positionAdvice = '汇率或美债上行承压，买入宜轻仓分批、严格守支撑位';
  } else if (pressureScore <= -1) {
    mood = 'warm';
    moodLabel = '☀️ 偏暖 · 风险偏好友好';
    positionAdvice = '外部流动性友好，S级顺势共振信号可按计划正常建仓';
  }

  return {
    mood,
    moodLabel,
    positionAdvice,
    headline: `${moodLabel}（${positionAdvice}）`,
    asOfDate,
    highlights,
  };
}

function formatSignalLine(item: TradeSignalItem): string {
  const tierTag = item.upgradedFromA ? `[${item.tier}级·升级]` : `[${item.tier}级]`;
  const etfPart = item.etf ? ` → **${item.etf.name} (${item.etf.code})**` : '';
  const pricePart = item.closePrice !== null ? ` · 收 ${item.closePrice.toFixed(2)}` : '';
  const supPart =
    typeof item.supportLevel === 'number'
      ? `支 ${item.supportLevel.toFixed(2)}(${item.supportLabel || '支撑'}${item.supportDate ? ' ' + item.supportDate.slice(5, 10) : ''})`
      : `支 —(${item.supportLabel || '无'})`;
  const resPart =
    typeof item.resistanceLevel === 'number'
      ? `阻 ${item.resistanceLevel.toFixed(2)}(${item.resistanceLabel || '阻挡'}${item.resistanceDate ? ' ' + item.resistanceDate.slice(5, 10) : ''})`
      : `阻 —(${item.resistanceLabel || '无'})`;
  const rrPart =
    item.action === 'buy' &&
    typeof item.riskRewardRatio === 'number' &&
    Number.isFinite(item.riskRewardRatio) &&
    item.riskRewardRatio > 0
      ? ` · 盈亏空间比 ${item.riskRewardRatio.toFixed(1)}:1`
      : item.action === 'sell' &&
        typeof item.downsidePct === 'number' &&
        Number.isFinite(item.downsidePct)
      ? ` · 距下方支撑 -${item.downsidePct.toFixed(1)}%`
      : '';
  const candlePart = item.matchedPattern
    ? ` | 形态：${item.matchedPattern.patternName}(${(item.matchedPattern.confidence * 100).toFixed(0)}%)`
    : '';
  const srcPart =
    item.quoteSource === 'etf_proxy'
      ? ` [盘中·ETF代理${item.proxyEtfCode ? ' ' + item.proxyEtfCode : ''}]`
      : item.quoteSource === 'index_live'
      ? ' [盘中·指数直连]'
      : '';

  return [
    `- **${tierTag} ${item.indexName}**${etfPart}${pricePart}${srcPart}`,
    `  组合：${item.comboTag} | 状态：${item.stateLabel}${candlePart}`,
    `  关键位：${supPart} / ${resPart}${rrPart}`,
  ].join('\n');
}

/**
 * 生成飞书群机器人交互卡片 Markdown 文案
 */
export function formatFeishuTradeSignalMessage(params: {
  tradeDate: string;
  session: SignalSession;
  buys: TradeSignalItem[];
  sells: TradeSignalItem[];
  macroWeather: MacroWeatherSummary;
  scannedCount: number;
  suppressedCount: number;
  siteUrl?: string;
  intradayTime?: string;
  liveDirectCount?: number;
  liveProxyCount?: number;
}): { title: string; markdown: string } {
  const isIntraday = params.session === 'intraday';
  const sessionLabel =
    isIntraday
      ? `盘中实时 ${params.intradayTime || ''} · 未收盘`.trim()
      : params.session === 'post_close'
      ? '盘后 A股/港股/行业'
      : params.session === 'pre_market'
      ? '盘前 海外/贵金属'
      : '全市场汇总';
  const title = isIntraday
    ? `⚡ 盘中实时 ETF 信号｜${params.tradeDate} ${params.intradayTime || ''}`.trim()
    : `🎯 ETF 买卖信号｜${params.tradeDate}（${sessionLabel}）`;
  const siteUrl = params.siteUrl || 'https://index.72bian.top';

  const sections: string[] = [];

  if (isIntraday) {
    sections.push(
      `> ⚡ **盘中实时推演（未收盘）**：直连指数 ${params.liveDirectCount ?? 0} 只 + ETF 实时代理 ${params.liveProxyCount ?? 0} 只。未收盘前形态与量比可能随行情波动，请结合分时确认。`,
    );
  }

  // 1. 宏观天气一行温度计
  const macroLine = [
    `**🌡️ 宏观天气**：${params.macroWeather.headline}`,
    params.macroWeather.highlights.length > 0
      ? `${params.macroWeather.highlights.join(' · ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  sections.push(macroLine);

  // 2. 无信号日极简报平安
  if (params.buys.length === 0 && params.sells.length === 0) {
    sections.push(
      isIntraday
        ? `✅ 当前盘中扫描 ${params.scannedCount} 只指数，**无新增 S/A 级买卖信号**。`
        : `✅ 今日扫描 ${params.scannedCount} 只指数，**无新增 S/A 级买卖信号**${params.suppressedCount > 0 ? `（已自动去重 ${params.suppressedCount} 条 3 日内重复信号）` : ''}，继续按原计划持有或观望。`,
    );
  } else {
    if (params.buys.length > 0) {
      const sCount = params.buys.filter((b) => b.tier === 'S').length;
      const aCount = params.buys.length - sCount;
      sections.push(
        `**🔴 买入关注（S级 ${sCount} · A级 ${aCount}）**\n${params.buys.map(formatSignalLine).join('\n')}`,
      );
    }

    if (params.sells.length > 0) {
      const sCount = params.sells.filter((s) => s.tier === 'S').length;
      const aCount = params.sells.length - sCount;
      sections.push(
        `**🟢 卖出 / 风控警示（S级 ${sCount} · A级 ${aCount}）**\n${params.sells.map(formatSignalLine).join('\n')}`,
      );
    }
  }

  sections.push(
    `扫描 ${params.scannedCount} 只 · 去重 ${params.suppressedCount} 条 · [打开买卖信号中心](${siteUrl}/admin/trade-signals) · 仅作量化筛选辅助，不构成投资建议`,
  );

  return { title, markdown: sections.join('\n\n') };
}
