import {
  AccountAssetsService,
  MARKET_PROBE_CODE,
  getTodayCST,
  parseQuoteDate,
  normalizeDateStr,
  Quote,
} from './account-assets.service';
import { SimulationAccount, AccountStatus, StrategyType } from '../entities/simulation-account.entity';
import { SimulationPosition } from '../entities/simulation-position.entity';

describe('AccountAssetsService - trading day todayProfit semantics', () => {
  const service = new AccountAssetsService({} as any);

  it('parseQuoteDate handles Tencent compact and dashed formats', () => {
    expect(parseQuoteDate('20261211161403')).toBe('2026-12-11');
    expect(parseQuoteDate('2026-12-11 15:00:03')).toBe('2026-12-11');
    expect(parseQuoteDate('')).toBeNull();
    expect(parseQuoteDate(undefined)).toBeNull();
  });

  it('normalizeDateStr normalizes YYYY-MM-DD strings safely', () => {
    expect(normalizeDateStr('2026-12-11')).toBe('2026-12-11');
    expect(normalizeDateStr(null)).toBeNull();
  });

  it('preserves last trading day profit and returns todayProfit=0 on non-trading day', async () => {
    const account = {
      id: 'acc-sat',
      name: '卫星账户',
      strategyType: StrategyType.TREND_RIGHT,
      initialCapital: 20000,
      currentBalance: 10000,
      positionValue: 10000,
      totalAssets: 20000,
      totalProfit: 0,
      totalProfitRate: 0,
      todayProfit: -49.4,
      todayProfitRate: -0.2464,
      todayProfitDate: '2020-01-03', // 非今日
      status: AccountStatus.ACTIVE,
    } as SimulationAccount;

    const position = {
      id: 'pos-1',
      accountId: 'acc-sat',
      quantity: 1000,
      availableQuantity: 1000,
      frozenQuantity: 0,
      avgCost: 10,
      currentPrice: 9.95,
      marketValue: 9950,
      floatProfit: -50,
      floatProfitRate: -0.5,
      todayProfit: -49.4,
      todayProfitDate: '2020-01-03',
      instrument: { tencentCode: 'sh510330', tradingRule: 'T+1' },
    } as unknown as SimulationPosition;

    const mockQb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const mockManager: any = {
      find: jest.fn().mockResolvedValue([position]),
      createQueryBuilder: jest.fn().mockReturnValue(mockQb),
      save: jest.fn().mockResolvedValue(undefined),
    };

    const staleQuotes = new Map<string, Quote>([
      [
        MARKET_PROBE_CODE,
        {
          tencentCode: MARKET_PROBE_CODE,
          name: '上证指数',
          price: 3300,
          prevClose: 3310,
          open: 3305,
          high: 3312,
          low: 3295,
          changeAmount: -10,
          changePercent: -0.3,
          quoteTime: '20200103150000',
          quoteDate: '2020-01-03',
        },
      ],
      [
        'sh510330',
        {
          tencentCode: 'sh510330',
          name: '沪深300ETF',
          price: 9.95,
          prevClose: 10.0,
          open: 10.0,
          high: 10.02,
          low: 9.93,
          changeAmount: -0.05,
          changePercent: -0.5,
          quoteTime: '20200103150000',
          quoteDate: '2020-01-03',
        },
      ],
    ]);

    const stats = await service.recalcAccount(mockManager, account, staleQuotes);

    // 严格「今日」口径：非交易日返回 0，不覆盖上交易日落库盈亏
    expect(stats.isTodayMarketActive).toBe(false);
    expect(stats.todayProfit).toBe(0);
    expect(stats.todayProfitRate).toBe(0);
    expect(stats.lastTradingDayDate).toBe('2020-01-03');
    expect(stats.lastTradingDayProfit).toBe(-49.4);
    expect(account.todayProfit).toBe(-49.4);
    expect(account.todayProfitDate).toBe('2020-01-03');
    expect(position.todayProfit).toBe(-49.4);
  });

  it('computes live todayProfit and stamps todayProfitDate on an active trading day', async () => {
    const todayCST = getTodayCST();
    const compactToday = todayCST.replace(/-/g, '') + '143000';

    const account = {
      id: 'acc-live',
      name: '卫星账户',
      strategyType: StrategyType.TREND_RIGHT,
      initialCapital: 20000,
      currentBalance: 10000,
      positionValue: 10000,
      totalAssets: 20000,
      totalProfit: 0,
      totalProfitRate: 0,
      todayProfit: -49.4,
      todayProfitRate: -0.2464,
      todayProfitDate: '2020-01-03',
      status: AccountStatus.ACTIVE,
    } as SimulationAccount;

    const position = {
      id: 'pos-2',
      accountId: 'acc-live',
      quantity: 1000,
      availableQuantity: 1000,
      frozenQuantity: 0,
      avgCost: 10,
      currentPrice: 10.1,
      marketValue: 10100,
      floatProfit: 100,
      floatProfitRate: 1,
      todayProfit: -49.4,
      todayProfitDate: '2020-01-03',
      instrument: { tencentCode: 'sh510330', tradingRule: 'T+1' },
    } as unknown as SimulationPosition;

    const mockQb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const mockManager: any = {
      find: jest.fn().mockResolvedValue([position]),
      createQueryBuilder: jest.fn().mockReturnValue(mockQb),
      save: jest.fn().mockResolvedValue(undefined),
    };

    const liveQuotes = new Map<string, Quote>([
      [
        MARKET_PROBE_CODE,
        {
          tencentCode: MARKET_PROBE_CODE,
          name: '上证指数',
          price: 3320,
          prevClose: 3300,
          open: 3305,
          high: 3325,
          low: 3300,
          changeAmount: 20,
          changePercent: 0.61,
          quoteTime: compactToday,
          quoteDate: todayCST,
        },
      ],
      [
        'sh510330',
        {
          tencentCode: 'sh510330',
          name: '沪深300ETF',
          price: 10.1,
          prevClose: 10.0,
          open: 10.0,
          high: 10.12,
          low: 9.98,
          changeAmount: 0.1,
          changePercent: 1.0,
          quoteTime: compactToday,
          quoteDate: todayCST,
        },
      ],
    ]);

    const stats = await service.recalcAccount(mockManager, account, liveQuotes);

    expect(stats.isTodayMarketActive).toBe(true);
    expect(stats.todayProfit).toBe(100);
    expect(account.todayProfit).toBe(100);
    expect(account.todayProfitDate).toBe(todayCST);
    expect(position.todayProfit).toBe(100);
    expect(position.todayProfitDate).toBe(todayCST);
  });
});
