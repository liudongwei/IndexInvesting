import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Index } from '../indices/entities/index.entity';
import { IndexHistory } from '../indices/entities/index-history.entity';
import { IndicatorState } from '../indicators/entities/indicator-state.entity';
import { IndicatorSignal } from '../indicators/entities/indicator-signal.entity';
import { IndicatorValue } from '../indicators/entities/indicator-value.entity';
import { KLinePattern } from '../kline-patterns/entities/kline-pattern.entity';
import { MacroService } from '../macro/macro.service';
import { NotificationService } from './notification.service';
import { EtfMapping, resolveIndexEtf } from './etf-defaults';
import { computeIndicatorSeries, type Candle as IndCandle } from '../indicators/indicator-calculator';
import { detectSignals } from '../indicators/signal-detector';
import { classifyAll, type MaRowLite } from '../indicators/state-machine';
import { TrendDetectorService } from '../kline-patterns/patterns/trend-detector.service';
import { SingleCandlePatterns } from '../kline-patterns/patterns/single-candle.pattern';
import { TwoCandlePatterns } from '../kline-patterns/patterns/two-candle.pattern';
import { ThreeCandlePatterns } from '../kline-patterns/patterns/three-candle.pattern';
import { HaramiPatterns } from '../kline-patterns/patterns/harami.pattern';
import { MarketPositionClassifier } from '../kline-patterns/patterns/market-position.classifier';
import { enrichPatternWithKeyLevels } from '../kline-patterns/patterns/support-resistance.util';
import type { Candle as PatternCandle, PatternResult } from '../kline-patterns/dto/kline-pattern.dto';
import {
  buildIntradayBar,
  fetchTencentBatchQuotes,
  toTencentDirectSymbol,
  toTencentEtfSymbol,
} from './intraday-quote.util';
import {
  MacroWeatherSummary,
  PatternSnapshot,
  RawEvaluatedSignal,
  SignalAction,
  SignalSession,
  SignalTier,
  SparseIndicatorSignal,
  TradeSignalItem,
  applyCooldownDedup,
  classifyIndexSessionCategory,
  evaluateDailySignal,
  evaluateMacroWeather,
  formatFeishuTradeSignalMessage,
  matchesSession,
} from './trade-signal.engine';

export interface TradeSignalScanResult {
  tradeDate: string;
  session: SignalSession;
  scannedCount: number;
  suppressedCount: number;
  buys: TradeSignalItem[];
  sells: TradeSignalItem[];
  macroWeather: MacroWeatherSummary;
  feishuPreview: {
    title: string;
    markdown: string;
  };
  intradayMeta?: {
    timeCst: string;
    isLiveToday: boolean;
    liveDirectCount: number;
    liveProxyCount: number;
  };
}

@Injectable()
export class TradeSignalService {
  private readonly logger = new Logger(TradeSignalService.name);

  // 盘中纯内存实时分析器（复用现有纯函数算法，不污染历史库）
  private readonly trendDetector = new TrendDetectorService();
  private readonly singlePatterns = new SingleCandlePatterns();
  private readonly twoPatterns = new TwoCandlePatterns();
  private readonly threePatterns = new ThreeCandlePatterns();
  private readonly haramiPatterns = new HaramiPatterns();
  private readonly positionClassifier = new MarketPositionClassifier();

  // 盘中同日增量去重缓存（同一交易日已推过的信号不再重复打扰，A->S 升级或反转才推）
  private intradayCacheDate = '';
  private intradayPushed = new Map<string, { action: SignalAction; tier: SignalTier }>();

  constructor(
    @InjectRepository(Index)
    private readonly indexRepo: Repository<Index>,
    @InjectRepository(IndexHistory)
    private readonly historyRepo: Repository<IndexHistory>,
    @InjectRepository(IndicatorState)
    private readonly stateRepo: Repository<IndicatorState>,
    @InjectRepository(IndicatorSignal)
    private readonly signalRepo: Repository<IndicatorSignal>,
    @InjectRepository(IndicatorValue)
    private readonly valueRepo: Repository<IndicatorValue>,
    @InjectRepository(KLinePattern)
    private readonly patternRepo: Repository<KLinePattern>,
    private readonly macroService: MacroService,
    private readonly notificationService: NotificationService,
  ) {
    // 静默盘中批量计算时的 TrendDetector debug 日志
    const tdAny = this.trendDetector as any;
    if (tdAny.logger && typeof tdAny.logger.debug === 'function') {
      tdAny.logger.debug = () => {};
    }
  }

  private fmtDate(v: Date | string): string {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
    const d = v instanceof Date ? v : new Date(v);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /**
   * 扫描指定日期（不传则取各指数最新可用交易日）与时段的 S/A 级买卖信号
   */
  async scanSignals(options?: {
    date?: string;
    session?: SignalSession;
  }): Promise<TradeSignalScanResult> {
    const session: SignalSession = options?.session ?? 'all';
    const requestedDate =
      options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date) ? options.date : null;

    // 1. 拉取活跃指数并按 session 过滤
    const allActive = await this.indexRepo.find({
      where: { isActive: true },
      order: { code: 'ASC' },
    });
    const targets = allActive
      .map((idx) => ({
        idx,
        category: classifyIndexSessionCategory(idx),
      }))
      .filter((t) => matchesSession(t.category, session));

    // 2. 宏观看板天气温度计
    const macroOverview = await this.macroService.getOverview();
    const macroWeather = evaluateMacroWeather(macroOverview.metrics);

    if (targets.length === 0) {
      const fallbackDate = requestedDate || this.fmtDate(new Date());
      const feishuPreview = formatFeishuTradeSignalMessage({
        tradeDate: fallbackDate,
        session,
        buys: [],
        sells: [],
        macroWeather,
        scannedCount: 0,
        suppressedCount: 0,
      });
      return {
        tradeDate: fallbackDate,
        session,
        scannedCount: 0,
        suppressedCount: 0,
        buys: [],
        sells: [],
        macroWeather,
        feishuPreview,
      };
    }

    const targetIds = targets.map((t) => t.idx.id);

    // 3. 确定基准截止日期（若未指定，取这批指数在 indicator_states 里的最大日期）
    let effectiveDate = requestedDate;
    if (!effectiveDate) {
      const maxRow = await this.stateRepo
        .createQueryBuilder('s')
        .select(`MAX(s."tradeDate")::text`, 'maxDate')
        .where('s."indexId" IN (:...ids)', { ids: targetIds })
        .getRawOne<{ maxDate: string | null }>();
      effectiveDate = maxRow?.maxDate ? maxRow.maxDate.slice(0, 10) : this.fmtDate(new Date());
    }

    // 向前多拉 25 个自然日（足够覆盖 5 个交易日状态 + 3 日冷却 + 5 日稀疏信号 + 2 日 K 线形态）
    const endDt = new Date(`${effectiveDate}T00:00:00Z`);
    const startDt = new Date(endDt.getTime() - 28 * 86400000);
    const windowStart = startDt.toISOString().slice(0, 10);

    // 4. 批量拉取 4 张表（4 条 SQL 搞定全部 52 只，零 N+1 查询）
    const [stateRows, signalRows, patternRows, histRows, valRows] = await Promise.all([
      this.stateRepo
        .createQueryBuilder('s')
        .where('s."indexId" IN (:...ids)', { ids: targetIds })
        .andWhere('s."tradeDate" >= :start AND s."tradeDate" <= :end', {
          start: windowStart,
          end: effectiveDate,
        })
        .orderBy('s."tradeDate"', 'ASC')
        .getMany(),
      this.signalRepo
        .createQueryBuilder('g')
        .where('g."indexId" IN (:...ids)', { ids: targetIds })
        .andWhere('g."tradeDate" >= :start AND g."tradeDate" <= :end', {
          start: windowStart,
          end: effectiveDate,
        })
        .orderBy('g."tradeDate"', 'ASC')
        .getMany(),
      this.patternRepo
        .createQueryBuilder('p')
        .where('p."indexId" IN (:...ids)', { ids: targetIds })
        .andWhere('p."isRealtime" = false')
        .andWhere('p."tradeDate" >= :start AND p."tradeDate" <= :end', {
          start: windowStart,
          end: effectiveDate,
        })
        .orderBy('p."tradeDate"', 'ASC')
        .getMany(),
      this.historyRepo
        .createQueryBuilder('h')
        .where('h."indexId" IN (:...ids)', { ids: targetIds })
        .andWhere('h."tradeDate" >= :start AND h."tradeDate" <= :end', {
          start: windowStart,
          end: effectiveDate,
        })
        .orderBy('h."tradeDate"', 'ASC')
        .getMany(),
      this.valueRepo
        .createQueryBuilder('v')
        .where('v."indexId" IN (:...ids)', { ids: targetIds })
        .andWhere('v."tradeDate" >= :start AND v."tradeDate" <= :end', {
          start: windowStart,
          end: effectiveDate,
        })
        .orderBy('v."tradeDate"', 'ASC')
        .getMany(),
    ]);

    const groupByIndex = <T extends { indexId: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) {
        const list = m.get(r.indexId);
        if (list) list.push(r);
        else m.set(r.indexId, [r]);
      }
      return m;
    };

    const statesMap = groupByIndex(stateRows);
    const signalsMap = groupByIndex(signalRows);
    const patternsMap = groupByIndex(patternRows);
    const histsMap = groupByIndex(histRows);
    const valsMap = groupByIndex(valRows);

    const buys: TradeSignalItem[] = [];
    const sells: TradeSignalItem[] = [];
    let suppressedCount = 0;

    for (const { idx, category } of targets) {
      const idxStates = (statesMap.get(idx.id) || []).map((s) => ({
        date: this.fmtDate(s.tradeDate),
        stateKey: s.stateKey,
        basis: Array.isArray(s.basis) ? s.basis : [],
      }));
      if (idxStates.length === 0) continue;

      // 若用户明确指定日期，只评该日（或该指数截至该日的最新交易日，若相差超过 3 天则跳过休市过久的标的）
      const latestIdxState = idxStates[idxStates.length - 1];
      const evalDate = latestIdxState.date;
      if (requestedDate) {
        const diffDays = Math.abs(
          (new Date(`${requestedDate}T00:00:00Z`).getTime() -
            new Date(`${evalDate}T00:00:00Z`).getTime()) /
            86400000,
        );
        if (diffDays > 4) continue;
      }

      const idxSignals: SparseIndicatorSignal[] = (signalsMap.get(idx.id) || []).map((g) => ({
        tradeDate: this.fmtDate(g.tradeDate),
        type: g.type,
        direction: g.direction,
        basis: g.basis,
      }));

      const idxPatterns: PatternSnapshot[] = (patternsMap.get(idx.id) || []).map((p) => {
        const meta = p.metadata || {};
        const allP = Array.isArray(meta.allPatterns) ? meta.allPatterns : [];
        const matched = allP.find((x: any) => x.patternType === p.patternType) ?? allP[0];
        const fallback = matched?.metadata || {};
        return {
          tradeDate: this.fmtDate(p.tradeDate),
          patternType: p.patternType,
          patternName: p.patternName,
          signal: p.signal as 'buy' | 'sell' | 'neutral',
          confidence: Number(p.confidence),
          marketPosition: p.marketPosition,
          supportLevel:
            typeof meta.supportLevel === 'number'
              ? meta.supportLevel
              : typeof fallback.supportLevel === 'number'
              ? fallback.supportLevel
              : null,
          supportLabel: meta.supportLabel ?? fallback.supportLabel ?? null,
          supportDate: meta.supportDate ?? fallback.supportDate ?? null,
          resistanceLevel:
            typeof meta.resistanceLevel === 'number'
              ? meta.resistanceLevel
              : typeof fallback.resistanceLevel === 'number'
              ? fallback.resistanceLevel
              : null,
          resistanceLabel: meta.resistanceLabel ?? fallback.resistanceLabel ?? null,
          resistanceDate: meta.resistanceDate ?? fallback.resistanceDate ?? null,
        };
      });

      const closeByDate = new Map<string, number>();
      for (const h of histsMap.get(idx.id) || []) {
        closeByDate.set(this.fmtDate(h.tradeDate), Number(h.closePrice));
      }
      const valByDate = new Map<string, IndicatorValue>();
      for (const v of valsMap.get(idx.id) || []) {
        valByDate.set(this.fmtDate(v.tradeDate), v);
      }

      // 评估最后 4 个交易日（当日 + 前 3 个交易日用于 3 日冷却去重）
      const evalAt = (pos: number): RawEvaluatedSignal | null => {
        if (pos < 0 || pos >= idxStates.length) return null;
        const d = idxStates[pos].date;
        const prevD = pos > 0 ? idxStates[pos - 1].date : null;
        const fiveAgoIdx = Math.max(0, pos - 4);
        const fiveAgoDate = idxStates[fiveAgoIdx].date;

        const recentSigs = idxSignals.filter((s) => s.tradeDate >= fiveAgoDate && s.tradeDate <= d);
        const recentPats = idxPatterns.filter(
          (p) => p.tradeDate === d || (prevD !== null && p.tradeDate === prevD),
        );
        const v = valByDate.get(d);

        return evaluateDailySignal({
          tradeDate: d,
          closePrice: closeByDate.get(d) ?? null,
          todayState: idxStates[pos].stateKey,
          todayStateBasis: idxStates[pos].basis,
          prevState: pos > 0 ? idxStates[pos - 1].stateKey : null,
          recentSignals: recentSigs,
          recentPatterns: recentPats,
          metrics: v
            ? {
                rsi: v.rsi !== null ? Number(v.rsi) : null,
                adx: v.adx !== null ? Number(v.adx) : null,
                cmf: v.cmf !== null ? Number(v.cmf) : null,
                volumeRatio: v.volumeRatio !== null ? Number(v.volumeRatio) : null,
              }
            : undefined,
        });
      };

      const lastPos = idxStates.length - 1;
      const todayRaw = evalAt(lastPos);
      const priorRaw = [evalAt(lastPos - 1), evalAt(lastPos - 2), evalAt(lastPos - 3)];
      const { signal, upgradedFromA, suppressedByCooldown } = applyCooldownDedup(todayRaw, priorRaw);

      if (suppressedByCooldown) {
        suppressedCount++;
        continue;
      }
      if (!signal) continue;

      const closePrice = closeByDate.get(evalDate) ?? null;
      let upsidePct: number | null = null;
      let downsidePct: number | null = null;
      let riskRewardRatio: number | null = null;

      if (closePrice !== null && closePrice > 0) {
        if (typeof signal.resistanceLevel === 'number' && signal.resistanceLevel > closePrice) {
          upsidePct = Number((((signal.resistanceLevel - closePrice) / closePrice) * 100).toFixed(2));
        }
        if (typeof signal.supportLevel === 'number' && signal.supportLevel < closePrice) {
          downsidePct = Number((((closePrice - signal.supportLevel) / closePrice) * 100).toFixed(2));
        }
        if (upsidePct !== null && downsidePct !== null && downsidePct > 0.1) {
          riskRewardRatio = Number((upsidePct / downsidePct).toFixed(2));
        }
      }

      const item: TradeSignalItem = {
        ...signal,
        indexId: idx.id,
        indexCode: idx.code,
        indexName: idx.name,
        category,
        tradeDate: evalDate,
        closePrice,
        etf: resolveIndexEtf(idx.code, idx.metadata),
        upgradedFromA,
        upsidePct,
        downsidePct,
        riskRewardRatio,
      };

      if (item.action === 'buy') buys.push(item);
      else sells.push(item);
    }

    // S 级优先，其次按评分降序
    const sortItems = (a: TradeSignalItem, b: TradeSignalItem) => {
      if (a.tier !== b.tier) return a.tier === 'S' ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.indexCode.localeCompare(b.indexCode);
    };
    buys.sort(sortItems);
    sells.sort(sortItems);

    const feishuPreview = formatFeishuTradeSignalMessage({
      tradeDate: effectiveDate,
      session,
      buys,
      sells,
      macroWeather,
      scannedCount: targets.length,
      suppressedCount,
    });

    return {
      tradeDate: effectiveDate,
      session,
      scannedCount: targets.length,
      suppressedCount,
      buys,
      sells,
      macroWeather,
      feishuPreview,
    };
  }

  /**
   * 盘中纯内存实时扫描（A 股宽基 + 港股 + 行业指数）：
   * - 腾讯直连实时指数报价 + 其余东财行业指数用场内 ETF 实时报价映射合成盘中 K 线
   * - 纯内存实时重算 MA20/MA60、10 态指标状态机、稀疏背离信号、蜡烛图形态与方案 A 支撑阻挡位
   * - 零数据库写入，绝不污染静态历史表
   */
  async scanIntradaySignals(options?: {
    requireTodayQuote?: boolean;
  }): Promise<TradeSignalScanResult> {
    const requireTodayQuote = options?.requireTodayQuote === true;
    const now = new Date();
    const cstFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(cstFmt.formatToParts(now).map((p) => [p.type, p.value]));
    const todayCst = `${parts.year}-${parts.month}-${parts.day}`;
    const timeCst = `${parts.hour}:${parts.minute}`;

    const allActive = await this.indexRepo.find({
      where: { isActive: true },
      order: { code: 'ASC' },
    });
    // 盘中主要覆盖 A 股宽基 / 港股 / 行业指数（46 只，避开 QDII 隔夜溢价失真）
    const targets = allActive
      .map((idx) => ({
        idx,
        category: classifyIndexSessionCategory(idx),
        etf: resolveIndexEtf(idx.code, idx.metadata),
      }))
      .filter((t) => t.category === 'broad' || t.category === 'sector');

    const macroOverview = await this.macroService.getOverview();
    const macroWeather = evaluateMacroWeather(macroOverview.metrics);

    if (targets.length === 0) {
      const feishuPreview = formatFeishuTradeSignalMessage({
        tradeDate: todayCst,
        session: 'intraday',
        buys: [],
        sells: [],
        macroWeather,
        scannedCount: 0,
        suppressedCount: 0,
        intradayTime: timeCst,
        liveDirectCount: 0,
        liveProxyCount: 0,
      });
      return {
        tradeDate: todayCst,
        session: 'intraday',
        scannedCount: 0,
        suppressedCount: 0,
        buys: [],
        sells: [],
        macroWeather,
        feishuPreview,
        intradayMeta: { timeCst, isLiveToday: false, liveDirectCount: 0, liveProxyCount: 0 },
      };
    }

    // 1. 批量拉取腾讯直连指数实时行情 + 代表性 ETF 实时行情（仅 2 次批量 HTTP，0 封 IP 风险）
    const directSymbols: string[] = [];
    const etfSymbols: string[] = [];
    for (const t of targets) {
      const ds = toTencentDirectSymbol(t.idx.code);
      if (ds) directSymbols.push(ds);
      const es = toTencentEtfSymbol(t.etf);
      if (es) etfSymbols.push(es);
    }

    const [directQuotes, etfQuotes] = await Promise.all([
      fetchTencentBatchQuotes(directSymbols),
      fetchTencentBatchQuotes(etfSymbols),
    ]);

    // 2. 单条窗口函数 SQL 批量拉取全部 46 只指数近 280 根已收盘历史 K 线
    const targetIds = targets.map((t) => t.idx.id);
    const histRows: Array<{
      indexId: string;
      tradeDate: string;
      openPrice: string;
      highPrice: string;
      lowPrice: string;
      closePrice: string;
      volume: string | null;
      turnover: string | null;
    }> = await this.historyRepo.query(
      `
      SELECT "indexId", "tradeDate"::text AS "tradeDate",
             "openPrice", "highPrice", "lowPrice", "closePrice", volume, turnover
      FROM (
        SELECT "indexId", "tradeDate", "openPrice", "highPrice", "lowPrice", "closePrice", volume, turnover,
               ROW_NUMBER() OVER (PARTITION BY "indexId" ORDER BY "tradeDate" DESC) AS rn
        FROM index_histories
        WHERE "indexId" = ANY($1::uuid[])
      ) sub
      WHERE rn <= 280
      ORDER BY "indexId", "tradeDate" ASC
      `,
      [targetIds],
    );

    const histByIndex = new Map<string, IndCandle[]>();
    for (const r of histRows) {
      const list = histByIndex.get(r.indexId) || [];
      list.push({
        date: String(r.tradeDate).slice(0, 10),
        open: Number(r.openPrice),
        high: Number(r.highPrice),
        low: Number(r.lowPrice),
        close: Number(r.closePrice),
        volume: r.volume !== null ? Number(r.volume) : null,
        turnover: r.turnover !== null ? Number(r.turnover) : null,
      });
      histByIndex.set(r.indexId, list);
    }

    const buys: TradeSignalItem[] = [];
    const sells: TradeSignalItem[] = [];
    let suppressedCount = 0;
    let liveDirectCount = 0;
    let liveProxyCount = 0;
    let effectiveDate = todayCst;
    let anyTodayQuote = false;

    for (const { idx, category, etf } of targets) {
      const baseBars = histByIndex.get(idx.id);
      if (!baseBars || baseBars.length < 65) continue;

      const directSym = toTencentDirectSymbol(idx.code);
      const etfSym = toTencentEtfSymbol(etf);
      let directQ = directSym ? directQuotes.get(directSym) ?? null : null;
      let etfQ = etfSym ? etfQuotes.get(etfSym) ?? null : null;

      if (requireTodayQuote) {
        if (directQ && directQ.tradeDate !== todayCst) directQ = null;
        if (etfQ && etfQ.tradeDate !== todayCst) etfQ = null;
      }

      const lastHist = baseBars[baseBars.length - 1];
      const prevForProxy =
        directQ || !etfQ
          ? lastHist.close
          : lastHist.date === etfQ.tradeDate && baseBars.length >= 2
          ? baseBars[baseBars.length - 2].close
          : lastHist.close;

      // 计算前 5 日均量（用于折算等效全日量）
      const volSlice = baseBars
        .slice(-6, lastHist.date === (directQ?.tradeDate || etfQ?.tradeDate) ? -1 : undefined)
        .slice(-5)
        .map((b) => b.volume || 0)
        .filter((v) => v > 0);
      const avgLast5Vol =
        volSlice.length > 0 ? volSlice.reduce((a, b) => a + b, 0) / volSlice.length : 0;

      const isHk = idx.code.toLowerCase().startsWith('hk');
      const liveBar = buildIntradayBar({
        directQuote: directQ,
        etfQuote: etfQ,
        etfCode: etf?.code,
        prevIndexClose: prevForProxy,
        avgLast5IndexVol: avgLast5Vol,
        isHkMarket: isHk,
        now,
      });

      if (!liveBar) continue;
      if (liveBar.tradeDate === todayCst) anyTodayQuote = true;
      if (liveBar.quoteSource === 'index_live') liveDirectCount++;
      else liveProxyCount++;

      // 合并盘中 K 线到内存序列（不修改数据库）
      const merged: IndCandle[] = [...baseBars];
      const liveCandle: IndCandle = {
        date: liveBar.tradeDate,
        open: liveBar.open,
        high: liveBar.high,
        low: liveBar.low,
        close: liveBar.close,
        volume: liveBar.projectedVolume,
        turnover: null,
      };
      if (merged[merged.length - 1].date === liveCandle.date) {
        merged[merged.length - 1] = liveCandle;
      } else if (liveCandle.date > merged[merged.length - 1].date) {
        merged.push(liveCandle);
      }

      const n = merged.length;
      if (n < 65) continue;
      effectiveDate = liveCandle.date;

      // 3. 纯内存计算 MA20 / MA60
      const maMap = new Map<string, MaRowLite>();
      let sum20 = 0;
      let sum60 = 0;
      for (let i = 0; i < n; i++) {
        sum20 += merged[i].close;
        sum60 += merged[i].close;
        if (i >= 20) sum20 -= merged[i - 20].close;
        if (i >= 60) sum60 -= merged[i - 60].close;
        maMap.set(merged[i].date, {
          date: merged[i].date,
          ma20: i >= 19 ? Number((sum20 / 20).toFixed(2)) : null,
          ma60: i >= 59 ? Number((sum60 / 60).toFixed(2)) : null,
        });
      }

      // 4. 纯内存计算 10 态技术指标状态机 + 稀疏信号
      const series = computeIndicatorSeries(merged);
      const sparseSignals = detectSignals(series);
      const posMap = new Map<string, string>();

      // 为最近 5 天实时计算 K 线形态与阶段位置（供今日 + 前 3 日冷却评估使用）
      const patternByDate = new Map<string, PatternSnapshot>();
      const startEvalPos = Math.max(60, n - 5);
      for (let pos = startEvalPos; pos < n; pos++) {
        const sliceDesc: PatternCandle[] = [];
        for (let k = pos; k >= 0; k--) {
          const b = merged[k];
          const [y, m, d] = b.date.split('-').map(Number);
          sliceDesc.push({
            date: new Date(y, (m || 1) - 1, d || 1),
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
          });
        }
        const { primaryPattern, marketPosition } = this.analyzePatternInMemory(sliceDesc);
        if (marketPosition) posMap.set(merged[pos].date, marketPosition);
        if (primaryPattern) {
          const pm = primaryPattern.metadata || {};
          patternByDate.set(merged[pos].date, {
            tradeDate: merged[pos].date,
            patternType: primaryPattern.patternType,
            patternName: primaryPattern.patternName,
            signal: primaryPattern.signal,
            confidence: primaryPattern.confidence,
            marketPosition,
            supportLevel: typeof pm.supportLevel === 'number' ? pm.supportLevel : null,
            supportLabel: pm.supportLabel ?? null,
            supportDate: pm.supportDate ?? null,
            resistanceLevel: typeof pm.resistanceLevel === 'number' ? pm.resistanceLevel : null,
            resistanceLabel: pm.resistanceLabel ?? null,
            resistanceDate: pm.resistanceDate ?? null,
          });
        }
      }

      const states = classifyAll(series, maMap, posMap, sparseSignals);

      const evalAt = (pos: number): RawEvaluatedSignal | null => {
        if (pos < 0 || pos >= n) return null;
        const d = merged[pos].date;
        const prevD = pos > 0 ? merged[pos - 1].date : null;
        const fiveAgoDate = merged[Math.max(0, pos - 4)].date;
        const recentSigs: SparseIndicatorSignal[] = sparseSignals
          .filter((s) => s.date >= fiveAgoDate && s.date <= d)
          .map((s) => ({ tradeDate: s.date, type: s.type, direction: s.direction, basis: s.basis }));
        const recentPats: PatternSnapshot[] = [];
        const pToday = patternByDate.get(d);
        if (pToday) recentPats.push(pToday);
        if (prevD) {
          const pPrev = patternByDate.get(prevD);
          if (pPrev) recentPats.push(pPrev);
        }

        return evaluateDailySignal({
          tradeDate: d,
          closePrice: merged[pos].close,
          todayState: states[pos].stateKey,
          todayStateBasis: states[pos].basis,
          prevState: pos > 0 ? states[pos - 1].stateKey : null,
          recentSignals: recentSigs,
          recentPatterns: recentPats,
          metrics: {
            rsi: series.rsi[pos],
            adx: series.adx[pos],
            cmf: series.cmf[pos],
            volumeRatio: series.volumeRatio[pos],
          },
        });
      };

      const lastPos = n - 1;
      const todayRaw = evalAt(lastPos);
      const priorRaw = [evalAt(lastPos - 1), evalAt(lastPos - 2), evalAt(lastPos - 3)];
      const { signal, upgradedFromA, suppressedByCooldown } = applyCooldownDedup(todayRaw, priorRaw);

      if (suppressedByCooldown) {
        suppressedCount++;
        continue;
      }
      if (!signal) continue;

      const closePrice = liveCandle.close;
      let upsidePct: number | null = null;
      let downsidePct: number | null = null;
      let riskRewardRatio: number | null = null;
      if (closePrice > 0) {
        if (typeof signal.resistanceLevel === 'number' && signal.resistanceLevel > closePrice) {
          upsidePct = Number((((signal.resistanceLevel - closePrice) / closePrice) * 100).toFixed(2));
        }
        if (typeof signal.supportLevel === 'number' && signal.supportLevel < closePrice) {
          downsidePct = Number((((closePrice - signal.supportLevel) / closePrice) * 100).toFixed(2));
        }
        if (upsidePct !== null && downsidePct !== null && downsidePct > 0.1) {
          riskRewardRatio = Number((upsidePct / downsidePct).toFixed(2));
        }
      }

      const item: TradeSignalItem = {
        ...signal,
        indexId: idx.id,
        indexCode: idx.code,
        indexName: idx.name,
        category,
        tradeDate: liveCandle.date,
        closePrice,
        etf,
        upgradedFromA,
        quoteSource: liveBar.quoteSource,
        proxyEtfCode: liveBar.proxyEtfCode,
        upsidePct,
        downsidePct,
        riskRewardRatio,
      };
      if (item.action === 'buy') buys.push(item);
      else sells.push(item);
    }

    const sortItems = (a: TradeSignalItem, b: TradeSignalItem) => {
      if (a.tier !== b.tier) return a.tier === 'S' ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.indexCode.localeCompare(b.indexCode);
    };
    buys.sort(sortItems);
    sells.sort(sortItems);

    const feishuPreview = formatFeishuTradeSignalMessage({
      tradeDate: effectiveDate,
      session: 'intraday',
      buys,
      sells,
      macroWeather,
      scannedCount: liveDirectCount + liveProxyCount,
      suppressedCount,
      intradayTime: timeCst,
      liveDirectCount,
      liveProxyCount,
    });

    return {
      tradeDate: effectiveDate,
      session: 'intraday',
      scannedCount: liveDirectCount + liveProxyCount,
      suppressedCount,
      buys,
      sells,
      macroWeather,
      feishuPreview,
      intradayMeta: {
        timeCst,
        isLiveToday: anyTodayQuote,
        liveDirectCount,
        liveProxyCount,
      },
    };
  }

  /**
   * 盘中每 30 分钟定时推送（仅新增或 A->S 升级时发飞书，无新增静默；休市日自动跳过）
   */
  async notifyIntradayTradeSignals(options?: {
    forcePush?: boolean;
    requireTodayQuote?: boolean;
  }): Promise<{ pushed: boolean; message: string; result: TradeSignalScanResult }> {
    const forcePush = options?.forcePush === true;
    const requireTodayQuote = options?.requireTodayQuote ?? !forcePush;

    const scan = await this.scanIntradaySignals({ requireTodayQuote });
    if (requireTodayQuote && scan.scannedCount === 0) {
      const msg = '盘中扫描跳过：今日非交易日或暂无当日实时行情';
      this.logger.log(msg);
      return { pushed: false, message: msg, result: scan };
    }

    // 跨日自动清空同日盘中去重缓存
    if (this.intradayCacheDate !== scan.tradeDate) {
      this.intradayCacheDate = scan.tradeDate;
      this.intradayPushed.clear();
    }

    const filterDelta = (items: TradeSignalItem[]) => {
      if (forcePush) return items;
      const out: TradeSignalItem[] = [];
      for (const item of items) {
        const prev = this.intradayPushed.get(item.indexId);
        if (!prev) {
          out.push(item);
        } else if (prev.action !== item.action) {
          out.push(item);
        } else if (prev.tier === 'A' && item.tier === 'S') {
          out.push({ ...item, upgradedFromA: true });
        }
      }
      return out;
    };

    const deltaBuys = filterDelta(scan.buys);
    const deltaSells = filterDelta(scan.sells);

    if (!forcePush && deltaBuys.length === 0 && deltaSells.length === 0) {
      const msg = `盘中扫描完成(${scan.intradayMeta?.timeCst || ''})：无新增或升级信号，静默不打扰`;
      this.logger.log(msg);
      return { pushed: false, message: msg, result: scan };
    }

    const card = formatFeishuTradeSignalMessage({
      tradeDate: scan.tradeDate,
      session: 'intraday',
      buys: deltaBuys,
      sells: deltaSells,
      macroWeather: scan.macroWeather,
      scannedCount: scan.scannedCount,
      suppressedCount: scan.suppressedCount,
      intradayTime: scan.intradayMeta?.timeCst,
      liveDirectCount: scan.intradayMeta?.liveDirectCount,
      liveProxyCount: scan.intradayMeta?.liveProxyCount,
    });

    await this.notificationService.sendMarkdown(card.title, card.markdown);

    for (const item of [...deltaBuys, ...deltaSells]) {
      this.intradayPushed.set(item.indexId, { action: item.action, tier: item.tier });
    }

    const msg = `盘中实时信号已推送飞书（${scan.tradeDate} ${scan.intradayMeta?.timeCst || ''}）：买入 ${deltaBuys.length} 条，卖出/风控 ${deltaSells.length} 条`;
    this.logger.log(msg);
    return {
      pushed: true,
      message: msg,
      result: { ...scan, buys: deltaBuys, sells: deltaSells, feishuPreview: card },
    };
  }

  /** 纯内存单日 K 线形态 + 方案 A 支撑/阻挡位计算（与 KLinePatternService 同口径） */
  private analyzePatternInMemory(candlesDesc: PatternCandle[]): {
    primaryPattern: PatternResult | null;
    marketPosition: string;
  } {
    if (candlesDesc.length < 3) {
      return { primaryPattern: null, marketPosition: 'unknown' };
    }
    const trendCandles = candlesDesc.slice(0, 100);
    const priorTrendCandles = candlesDesc.length > 66 ? candlesDesc.slice(1, 101) : trendCandles;
    const trendAnalysis = this.trendDetector.analyzeTrend(priorTrendCandles);
    const position = this.positionClassifier.classify(candlesDesc);

    let singles = this.singlePatterns
      .detect(trendCandles)
      .map((p) => {
        if (!p.metadata?.needsTrendContext) return p;
        if (trendAnalysis.trendState !== 'uptrend' && trendAnalysis.trendState !== 'downtrend') {
          return null;
        }
        const isUp = trendAnalysis.trendState === 'uptrend';
        return {
          ...p,
          patternName: isUp ? p.metadata.bearishName : p.metadata.bullishName,
          description: isUp ? p.metadata.bearishDescription : p.metadata.bullishDescription,
          signal: (isUp ? 'sell' : 'buy') as 'buy' | 'sell',
        };
      })
      .filter((p): p is PatternResult => p !== null);

    const doubles = this.twoPatterns.detect(trendCandles);
    const triples = this.threePatterns.detect(trendCandles);
    const haramis = this.haramiPatterns.detect(trendCandles);

    if (haramis.some((p) => p.patternType === 'harami_doji')) {
      singles = singles.filter((p) => p.patternType !== 'doji');
    }

    const enriched = [...singles, ...doubles, ...triples, ...haramis].map((p) =>
      enrichPatternWithKeyLevels(p, candlesDesc),
    );
    const reweighted = enriched.map((p) => {
      const factor = this.positionClassifier.confidenceFactor(p.signal, position.position);
      if (factor >= 1 || p.signal === 'neutral') return p;
      return {
        ...p,
        confidence: Math.round(p.confidence * factor * 10000) / 10000,
      };
    });
    reweighted.sort((a, b) => b.confidence - a.confidence);
    return {
      primaryPattern: reweighted[0] ?? null,
      marketPosition: position.position,
    };
  }

  /**
   * 扫描并推送飞书群机器人卡片（供定时任务或后台「一键推送」调用）
   */
  async notifyTradeSignals(options?: {
    date?: string;
    session?: SignalSession;
  }): Promise<{ message: string; result: TradeSignalScanResult }> {
    const result = await this.scanSignals(options);
    await this.notificationService.sendMarkdown(
      result.feishuPreview.title,
      result.feishuPreview.markdown,
    );
    const msg = `已推送飞书（${result.tradeDate} · ${result.session}）：买入 ${result.buys.length} 条，卖出/风控 ${result.sells.length} 条，去重 ${result.suppressedCount} 条`;
    this.logger.log(msg);
    return { message: msg, result };
  }

  /**
   * 获取全部活跃指数及其 ETF 映射列表
   */
  async listEtfMappings(): Promise<
    Array<{
      indexId: string;
      code: string;
      officialCode: string | null;
      name: string;
      category: 'broad' | 'sector' | 'overseas';
      participateInKlinePattern: boolean;
      etf: EtfMapping | null;
      isCustomEtf: boolean;
    }>
  > {
    const indices = await this.indexRepo.find({
      where: { isActive: true },
      order: { code: 'ASC' },
    });

    return indices.map((idx) => {
      const hasCustom = !!(idx.metadata?.etf && idx.metadata.etf.code);
      return {
        indexId: idx.id,
        code: idx.code,
        officialCode: idx.officialCode ?? null,
        name: idx.name,
        category: classifyIndexSessionCategory(idx),
        participateInKlinePattern: idx.metadata?.participateInKlinePattern === true,
        etf: resolveIndexEtf(idx.code, idx.metadata),
        isCustomEtf: hasCustom,
      };
    });
  }

  /**
   * 更新单只指数对应的场内 ETF 映射（存入 indices.metadata.etf）
   */
  async updateEtfMapping(
    indexId: string,
    dto: { etfCode?: string; etfName?: string },
  ): Promise<{ indexId: string; etf: EtfMapping | null }> {
    const idx = await this.indexRepo.findOne({ where: { id: indexId } });
    if (!idx) {
      throw new NotFoundException(`指数不存在: ${indexId}`);
    }

    const metadata = { ...(idx.metadata || {}) };
    const code = (dto.etfCode || '').trim();
    const name = (dto.etfName || '').trim();
    if (code) {
      metadata.etf = { code, name: name || code };
    } else {
      delete metadata.etf;
    }

    await this.indexRepo.update(indexId, { metadata });
    return { indexId, etf: resolveIndexEtf(idx.code, metadata) };
  }

  /**
   * 批量开启所有活跃指数参与 K 线形态计算，并写入缺失的默认 ETF 映射（幂等）
   */
  async enableAllActiveForSignalsAndSeedEtfs(): Promise<{
    totalActive: number;
    enabledKlineCount: number;
    seededEtfCount: number;
  }> {
    const indices = await this.indexRepo.find({ where: { isActive: true } });
    let enabledKlineCount = 0;
    let seededEtfCount = 0;

    for (const idx of indices) {
      const meta = { ...(idx.metadata || {}) };
      let changed = false;

      if (meta.participateInKlinePattern !== true) {
        meta.participateInKlinePattern = true;
        enabledKlineCount++;
        changed = true;
      }

      if (!meta.etf?.code) {
        const def = resolveIndexEtf(idx.code, null);
        if (def) {
          meta.etf = def;
          seededEtfCount++;
          changed = true;
        }
      }

      if (changed) {
        await this.indexRepo.update(idx.id, { metadata: meta });
      }
    }

    return {
      totalActive: indices.length,
      enabledKlineCount,
      seededEtfCount,
    };
  }
}
