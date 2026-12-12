import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { EntityManager, MoreThan } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { SimulationAccount } from '../entities/simulation-account.entity';
import { SimulationPosition } from '../entities/simulation-position.entity';
import { SimulationTrade, TradeType } from '../entities/simulation-trade.entity';

/** A 股市场会话探针（上证指数，用于精确判定今日是否开市及行情所属交易日） */
export const MARKET_PROBE_CODE = 'sh000001';

export type MarketStatus = 'trading' | 'settled' | 'weekend' | 'pre_market' | 'holiday';

/**
 * 腾讯行情（qt.gtimg.cn）解析后的行情结构
 * 字段映射（实测 v_sh510330 返回 88 段，以 ~ 分隔）：
 *   3=现价  4=昨收  5=今开  30=行情时间  31=涨跌额  32=涨跌幅%  33=最高  34=最低
 */
export interface Quote {
  tencentCode: string;
  name: string;
  /** 现价 */
  price: number;
  /** 昨收（今日盈亏的基准价） */
  prevClose: number;
  open: number;
  high: number;
  low: number;
  changeAmount: number;
  changePercent: number;
  quoteTime: string;
  /** 从 quoteTime 解析出的行情归属日期（YYYY-MM-DD） */
  quoteDate: string | null;
}

/** 账户资产核算结果 */
export interface AccountAssetStats {
  positionValue: number;
  totalAssets: number;
  totalProfit: number;
  totalProfitRate: number;
  /** 今日盈亏（非交易日/盘前严格为 0） */
  todayProfit: number;
  todayProfitRate: number;
  /** 今日开盘前总资产（今日盈亏率分母） */
  startAssets: number;
  /** 今日是否已有有效交易行情 */
  isTodayMarketActive: boolean;
  /** 本次行情归属的最新交易日 */
  marketSessionDate: string | null;
  /** 上一个有效交易日（含今日若已开市）的盈亏与日期 */
  lastTradingDayDate: string | null;
  lastTradingDayProfit: number;
  lastTradingDayProfitRate: number;
  quotes: Map<string, Quote>;
}

/** 单个标的的今日资金流水汇总 */
interface CodeFlows {
  /** 当前持仓数量 */
  qtyHeld: number;
  boughtQty: number;
  boughtAmount: number;
  soldQty: number;
  soldAmount: number;
}

const round2 = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;
const round4 = (v: number): number => Math.round((v + Number.EPSILON) * 10000) / 10000;

/** 获取北京时间当前日期（YYYY-MM-DD） */
export function getTodayCST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

/** 获取北京时间当前日期、星期与当日分钟数 */
export function getNowCSTInfo(): { date: string; weekday: number; minutesOfDay: number } {
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10) % 24;
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);

  return {
    date,
    weekday: weekdayMap[weekdayStr] ?? 1,
    minutesOfDay: hour * 60 + minute,
  };
}

/** 将 DB date / Date / ISO 字符串规范化为 YYYY-MM-DD（按北京时间） */
export function normalizeDateStr(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m && !trimmed.includes('T')) return m[1];
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(parsed);
    }
    return null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(value);
  }
  return null;
}

/** 解析腾讯行情 fields[30]（如 20261211150003 或 2026-12-11 15:00:03）为 YYYY-MM-DD */
export function parseQuoteDate(quoteTime?: string): string | null {
  if (!quoteTime) return null;
  const compact = quoteTime.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  const dashed = quoteTime.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dashed) {
    return `${dashed[1]}-${dashed[2]}-${dashed[3]}`;
  }
  return null;
}

/** 根据今日有效数据日期与当前北京时间推断市场状态 */
export function inferMarketStatus(effectiveProfitDate: string | null): MarketStatus {
  const { date, weekday, minutesOfDay } = getNowCSTInfo();
  if (weekday === 0 || weekday === 6) {
    return 'weekend';
  }
  if (effectiveProfitDate === date) {
    // A 股 15:05 后视为已收盘结算，盘中视为 trading
    return minutesOfDay >= 15 * 60 + 5 ? 'settled' : 'trading';
  }
  // 工作日 09:25 集合竞价出价前视为盘前未开盘
  if (minutesOfDay < 9 * 60 + 25) {
    return 'pre_market';
  }
  // 工作日 09:25 后仍无当日行情（且非首次开户空数据），视为休市/节假日
  return 'holiday';
}

/**
 * 账户资产核算服务
 *
 * 统一「账户资产 / 今日盈亏」的唯一计算口径，供买入、卖出、5分钟更新、日终结算复用。
 *
 * 今日盈亏 = Σ 各标的今日盈亏 − 当日交易费用
 * 单标的今日盈亏 = (现价 − 昨收) × 昨仓剩余
 *                + (现价 − 今日买入均价) × 今日买入数量
 *                + (今日卖出均价 − 昨收) × 今日卖出数量
 *
 * 交易日严格口径：
 * - 通过腾讯行情 quoteTime（辅以上证 sh000001 会话探针）判定今日是否为有效交易日；
 * - 若为非交易日（周末、法定节假日）或盘前（未产生今日行情），不把上个交易日的
 *   (现价 − 昨收) 误记为今日盈亏，库中保留上个交易日的盈亏及 todayProfitDate 供展示参考。
 */
@Injectable()
export class AccountAssetsService {
  private readonly logger = new Logger(AccountAssetsService.name);

  constructor(private readonly httpService: HttpService) {}

  /**
   * 批量获取腾讯实时行情（含昨收与行情日期）
   * @param tencentCodes 例如 sh510330、sz159915
   */
  async fetchQuotes(tencentCodes: string[]): Promise<Map<string, Quote>> {
    const result = new Map<string, Quote>();
    const codes = [...new Set(tencentCodes.filter((c) => !!c))];
    if (codes.length === 0) {
      return result;
    }

    // 腾讯接口单次请求代码数量有限，分批拉取
    const BATCH_SIZE = 50;
    for (let i = 0; i < codes.length; i += BATCH_SIZE) {
      const batch = codes.slice(i, i + BATCH_SIZE);
      try {
        const url = `https://qt.gtimg.cn/q=${batch.join(',')}`;
        const response = await firstValueFrom(
          this.httpService.get(url, {
            responseType: 'arraybuffer',
            timeout: 10000,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
              Referer: 'https://gu.qq.com/',
            },
          }),
        );

        // 腾讯返回 GBK，这里按 latin1 解码只为安全切分字段，数值字段均为 ASCII
        const text = Buffer.from(response.data as ArrayBuffer).toString('latin1');
        const re = /v_([A-Za-z0-9]+)="([^"]*)"/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(text)) !== null) {
          const tencentCode = match[1];
          const fields = match[2].split('~');
          const price = parseFloat(fields[3]);
          const prevClose = parseFloat(fields[4]);
          const quoteTime = fields[30] || '';

          // 停牌/无报价时跳过，交由调用方回退到持仓现存价格
          if (!Number.isFinite(price) || price <= 0) {
            this.logger.warn(`行情无有效现价，已跳过: ${tencentCode}`);
            continue;
          }

          result.set(tencentCode, {
            tencentCode,
            name: fields[1] || '',
            price,
            prevClose: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : price,
            open: parseFloat(fields[5]) || 0,
            high: parseFloat(fields[33]) || 0,
            low: parseFloat(fields[34]) || 0,
            changeAmount: parseFloat(fields[31]) || 0,
            changePercent: parseFloat(fields[32]) || 0,
            quoteTime,
            quoteDate: parseQuoteDate(quoteTime),
          });
        }
      } catch (error) {
        this.logger.error(
          `获取腾讯行情失败 [${batch.join(',')}]: ${(error as Error).message}`,
        );
      }
    }

    return result;
  }

  /**
   * 从已拉取的行情集合中提取最新 A 股市场交易日（优先取上证探针 sh000001）
   */
  getMarketSessionDate(quotes: Map<string, Quote>): string | null {
    const probeDate = quotes.get(MARKET_PROBE_CODE)?.quoteDate;
    if (probeDate) {
      return probeDate;
    }
    let latest: string | null = null;
    for (const q of quotes.values()) {
      if (q.quoteDate && (!latest || q.quoteDate > latest)) {
        latest = q.quoteDate;
      }
    }
    return latest;
  }

  /**
   * 重算账户资产统计并落库（持仓 + 账户）
   *
   * @param manager    EntityManager（事务内请传 queryRunner.manager，保证一致性）
   * @param account    账户实体（currentBalance 需为最新值）
   * @param quotes     可选：已获取的行情，避免重复请求
   */
  async recalcAccount(
    manager: EntityManager,
    account: SimulationAccount,
    quotes?: Map<string, Quote>,
  ): Promise<AccountAssetStats> {
    const accountId = account.id;
    const todayCST = getTodayCST();

    // 1. 当前持仓
    const positions = await manager.find(SimulationPosition, {
      where: { accountId, quantity: MoreThan(0) },
      relations: { instrument: true },
    });

    // 2. 今日成交（按 Asia/Shanghai 日期统计，避免 DB 时区偏差）
    const todayTrades = await manager
      .createQueryBuilder(SimulationTrade, 't')
      .leftJoinAndSelect('t.instrument', 'i')
      .where('t.accountId = :accountId', { accountId })
      .andWhere('t.tradeDate = :todayCST', { todayCST })
      .getMany();

    // 3. 按标的汇总今日流水
    const flows = new Map<string, CodeFlows>();
    const ensureFlows = (code: string): CodeFlows => {
      let f = flows.get(code);
      if (!f) {
        f = { qtyHeld: 0, boughtQty: 0, boughtAmount: 0, soldQty: 0, soldAmount: 0 };
        flows.set(code, f);
      }
      return f;
    };

    for (const pos of positions) {
      const code = pos.instrument?.tencentCode;
      if (code) {
        ensureFlows(code).qtyHeld += Number(pos.quantity);
      }
    }

    let todayCommission = 0;
    for (const trade of todayTrades) {
      const code = trade.instrument?.tencentCode;
      if (!code) continue;
      const f = ensureFlows(code);
      const qty = Number(trade.quantity);
      const amount = Number(trade.amount);
      todayCommission += Number(trade.commission) || 0;

      if (trade.tradeType === TradeType.BUY) {
        f.boughtQty += qty;
        f.boughtAmount += amount;
      } else {
        f.soldQty += qty;
        f.soldAmount += amount;
      }
    }

    // 4. 补齐缺失行情（并附带 sh000001 探针以准确判定今日是否开市）
    const quoteMap = new Map<string, Quote>(quotes ?? []);
    const missing = [...flows.keys()].filter((code) => !quoteMap.has(code));
    if (!quoteMap.has(MARKET_PROBE_CODE)) {
      missing.push(MARKET_PROBE_CODE);
    }
    if (missing.length > 0) {
      const fetched = await this.fetchQuotes(missing);
      for (const [code, quote] of fetched) {
        quoteMap.set(code, quote);
      }
    }

    // 判定今日是否为有效交易日（以腾讯行情真实日期为准）
    const marketSessionDate = this.getMarketSessionDate(quoteMap);
    const isMarketSessionToday = marketSessionDate === todayCST;

    // 5. 更新持仓快照字段 + 汇总持仓市值
    let positionValue = 0;
    for (const pos of positions) {
      const qty = Number(pos.quantity);
      const avgCost = Number(pos.avgCost);
      const code = pos.instrument?.tencentCode;
      const quote = code ? quoteMap.get(code) : undefined;
      const price = quote?.price ?? Number(pos.currentPrice);
      const marketValue = round2(price * qty);

      positionValue += marketValue;
      pos.currentPrice = price;
      pos.marketValue = marketValue;
      pos.floatProfit = round2((price - avgCost) * qty);
      pos.floatProfitRate = avgCost > 0 ? round4(((price - avgCost) / avgCost) * 100) : 0;
      pos.lastUpdateTime = new Date();

      // T+1 可用数量：总持仓 − 今日买入（T+0 全部可用），保持库存值随口径正确
      const isT1 = pos.instrument?.tradingRule === 'T+1';
      const boughtTodayQty = isT1 && code
        ? (flows.get(code)?.boughtQty ?? 0)
        : 0;
      pos.availableQuantity = Math.max(0, qty - boughtTodayQty);
      pos.frozenQuantity = isT1 ? boughtTodayQty : 0;

      // 仅当今日为有效交易日（且行情日期为今日）时，才刷新持仓级今日盈亏
      if (isMarketSessionToday) {
        const quoteIsToday = !quote?.quoteDate || quote.quoteDate === todayCST;
        const prevClose = quoteIsToday ? (quote?.prevClose ?? price) : price;
        const f = code ? flows.get(code) : undefined;
        let posToday = (price - prevClose) * (qty - (f?.boughtQty ?? 0));
        if (f && f.boughtQty > 0) {
          const avgBuyPrice = f.boughtAmount / f.boughtQty;
          posToday += (price - avgBuyPrice) * f.boughtQty;
        }
        if (f && f.soldQty > 0) {
          const avgSellPrice = f.soldAmount / f.soldQty;
          posToday += (avgSellPrice - prevClose) * f.soldQty;
        }
        pos.todayProfit = round2(posToday);
        pos.todayProfitDate = todayCST;
      } else if (!pos.todayProfitDate && marketSessionDate) {
        // 存量数据首次补齐所属交易日，不覆盖上交易日盈亏数值
        pos.todayProfitDate = marketSessionDate;
      }
    }
    positionValue = round2(positionValue);

    // 6. 账户汇总（总资产/总盈亏随时保持最新）
    const currentBalance = Number(account.currentBalance);
    const initialCapital = Number(account.initialCapital);
    const totalAssets = round2(currentBalance + positionValue);

    account.positionValue = positionValue;
    account.totalAssets = totalAssets;
    account.totalProfit = round2(totalAssets - initialCapital);
    account.totalProfitRate = initialCapital > 0 ? round4((account.totalProfit / initialCapital) * 100) : 0;

    let displayTodayProfit = 0;
    let displayTodayProfitRate = 0;
    let startAssets = totalAssets;

    if (isMarketSessionToday) {
      // 今日有效开市：按昨收基准精确重算今日盈亏（含今日已清仓标的）
      let todayProfit = 0;
      for (const [code, f] of flows) {
        const quote = quoteMap.get(code);
        const avgSellPrice = f.soldQty > 0 ? f.soldAmount / f.soldQty : 0;
        const price = quote?.price ?? avgSellPrice;
        const quoteIsToday = !quote?.quoteDate || quote.quoteDate === todayCST;
        const prevClose = quoteIsToday ? (quote?.prevClose ?? price) : price;

        let codeProfit = (price - prevClose) * (f.qtyHeld - f.boughtQty);
        if (f.boughtQty > 0) {
          const avgBuyPrice = f.boughtAmount / f.boughtQty;
          codeProfit += (price - avgBuyPrice) * f.boughtQty;
        }
        if (f.soldQty > 0) {
          codeProfit += (avgSellPrice - prevClose) * f.soldQty;
        }
        todayProfit += codeProfit;
      }
      todayProfit = round2(todayProfit - todayCommission);
      startAssets = round2(totalAssets - todayProfit);

      account.todayProfit = todayProfit;
      account.todayProfitRate = startAssets > 0 ? round4((todayProfit / startAssets) * 100) : 0;
      account.todayProfitDate = todayCST;

      displayTodayProfit = account.todayProfit;
      displayTodayProfitRate = account.todayProfitRate;
    } else {
      // 非交易日或开盘前：保留上交易日盈亏与日期，不将其冒充为今日盈亏
      if (!account.todayProfitDate && marketSessionDate && Number(account.todayProfit) !== 0) {
        account.todayProfitDate = marketSessionDate;
      }
      displayTodayProfit = 0;
      displayTodayProfitRate = 0;
    }

    if (positions.length > 0) {
      await manager.save(SimulationPosition, positions);
    }
    await manager.save(SimulationAccount, account);

    return {
      positionValue,
      totalAssets,
      totalProfit: account.totalProfit,
      totalProfitRate: account.totalProfitRate,
      todayProfit: displayTodayProfit,
      todayProfitRate: displayTodayProfitRate,
      startAssets,
      isTodayMarketActive: isMarketSessionToday,
      marketSessionDate,
      lastTradingDayDate: normalizeDateStr(account.todayProfitDate) || marketSessionDate,
      lastTradingDayProfit: Number(account.todayProfit) || 0,
      lastTradingDayProfitRate: Number(account.todayProfitRate) || 0,
      quotes: quoteMap,
    };
  }
}
