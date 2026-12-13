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
import {
  MacroWeatherSummary,
  PatternSnapshot,
  RawEvaluatedSignal,
  SignalSession,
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
}

@Injectable()
export class TradeSignalService {
  private readonly logger = new Logger(TradeSignalService.name);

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
  ) {}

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
