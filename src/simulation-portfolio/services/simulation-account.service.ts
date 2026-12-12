import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  SimulationAccount,
  StrategyType,
  AccountStatus,
} from '../entities/simulation-account.entity';
import { SimulationDailySnapshot } from '../entities/simulation-daily-snapshot.entity';
import {
  MarketStatus,
  getTodayCST,
  inferMarketStatus,
  normalizeDateStr,
} from './account-assets.service';

export interface PortfolioAccountView extends SimulationAccount {
  /** 今日是否已有有效交易行情（用于前端区分今日 vs 休市/盘前） */
  isTodayMarketActive: boolean;
  /** 当前市场时段状态 */
  marketStatus: MarketStatus;
  /** 最近有效交易日（YYYY-MM-DD） */
  lastTradingDayDate: string | null;
  /** 最近有效交易日盈亏金额 */
  lastTradingDayProfit: number;
  /** 最近有效交易日盈亏率 % */
  lastTradingDayProfitRate: number;
}

export interface SnapshotPointDto {
  date: string;
  totalAssets: number;
  cashBalance: number;
  positionValue: number;
  totalProfit: number;
  profitRate: number;
  todayProfit: number;
  todayProfitRate: number;
  isLive?: boolean;
}

@Injectable()
export class SimulationAccountService {
  constructor(
    @InjectRepository(SimulationAccount)
    private accountRepository: Repository<SimulationAccount>,
    @InjectRepository(SimulationDailySnapshot)
    private snapshotRepository: Repository<SimulationDailySnapshot>,
  ) {}

  /**
   * 查询所有账户（管理后台使用，含所有状态）
   */
  async findAll(status?: AccountStatus): Promise<SimulationAccount[]> {
    const queryBuilder = this.accountRepository.createQueryBuilder('account');

    if (status) {
      queryBuilder.andWhere('account.status = :status', { status });
    }

    return await queryBuilder.orderBy('account.created_at', 'DESC').getMany();
  }

  /**
   * 模拟交易前台账户列表：
   * - 自动隐藏已关闭（closed）账户，保留运行中（active）与暂停只读（paused）账户；
   * - 按严格「今日」口径输出 todayProfit（非交易日/盘前归零），同时附带 lastTradingDay* 与 marketStatus。
   */
  async findPortfolioAccounts(): Promise<PortfolioAccountView[]> {
    const accounts = await this.accountRepository.find({
      where: { status: In([AccountStatus.ACTIVE, AccountStatus.PAUSED]) },
      order: { createdAt: 'DESC' },
    });

    // 运行中优先于已暂停展示
    accounts.sort((a, b) => {
      if (a.status === b.status) return 0;
      return a.status === AccountStatus.ACTIVE ? -1 : 1;
    });

    const latestSnapMap = await this.getLatestSnapshotDates(accounts.map((a) => a.id));
    return accounts.map((acc) => this.toPortfolioView(acc, latestSnapMap.get(acc.id) ?? null));
  }

  /**
   * 模拟交易前台单个账户详情（带严格今日盈亏口径）
   */
  async findPortfolioAccountById(id: string): Promise<PortfolioAccountView> {
    const account = await this.findOne(id);
    const latestSnapMap = await this.getLatestSnapshotDates([account.id]);
    return this.toPortfolioView(account, latestSnapMap.get(account.id) ?? null);
  }

  /**
   * 批量获取每个账户最新快照日期（供存量 today_profit_date 为空时回退兜底）
   */
  private async getLatestSnapshotDates(accountIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (accountIds.length === 0) return map;

    const rows = await this.snapshotRepository
      .createQueryBuilder('s')
      .select('s.account_id', 'accountId')
      .addSelect('MAX(s.snapshot_date)', 'maxDate')
      .where('s.account_id IN (:...ids)', { ids: accountIds })
      .groupBy('s.account_id')
      .getRawMany<{ accountId: string; maxDate: string | Date | null }>();

    for (const row of rows) {
      const normalized = normalizeDateStr(row.maxDate);
      if (normalized) {
        map.set(row.accountId, normalized);
      }
    }
    return map;
  }

  /**
   * 将实体转换为前端严格今日口径视图
   */
  private toPortfolioView(
    account: SimulationAccount,
    latestSnapshotDate: string | null,
  ): PortfolioAccountView {
    const todayCST = getTodayCST();
    const rawTodayProfit = Number(account.todayProfit) || 0;
    const rawTodayProfitRate = Number(account.todayProfitRate) || 0;

    // 推断落库 today_profit 的真实归属日期：优先 todayProfitDate，其次最新快照日，再其次 updatedAt（北京时间）
    const explicitDate = normalizeDateStr(account.todayProfitDate);
    const fallbackDate = latestSnapshotDate || normalizeDateStr(account.updatedAt);
    const effectiveProfitDate = explicitDate || (rawTodayProfit !== 0 ? fallbackDate : null);

    const isTodayMarketActive = effectiveProfitDate === todayCST;
    const marketStatus = inferMarketStatus(effectiveProfitDate);

    return {
      ...account,
      todayProfitDate: effectiveProfitDate,
      todayProfit: isTodayMarketActive ? rawTodayProfit : 0,
      todayProfitRate: isTodayMarketActive ? rawTodayProfitRate : 0,
      isTodayMarketActive,
      marketStatus,
      lastTradingDayDate: effectiveProfitDate || latestSnapshotDate,
      lastTradingDayProfit: rawTodayProfit,
      lastTradingDayProfitRate: rawTodayProfitRate,
    };
  }

  /**
   * 查询账户每日资产快照（用于前端收益曲线）
   * @param accountId 账户 ID
   * @param range     区间：1m | 3m | 6m | 1y | all
   */
  async getAccountSnapshots(
    accountId: string,
    range: string = 'all',
  ): Promise<{
    accountId: string;
    initialCapital: number;
    points: SnapshotPointDto[];
  }> {
    const account = await this.findOne(accountId);
    const todayCST = getTodayCST();

    const qb = this.snapshotRepository
      .createQueryBuilder('s')
      .where('s.accountId = :accountId', { accountId })
      .orderBy('s.snapshotDate', 'ASC');

    const daysMap: Record<string, number> = {
      '1m': 31,
      '3m': 93,
      '6m': 186,
      '1y': 365,
    };
    const days = daysMap[range];
    if (days) {
      const start = new Date();
      start.setTime(start.getTime() - days * 86400000);
      const startDate = normalizeDateStr(start);
      if (startDate) {
        qb.andWhere('s.snapshotDate >= :startDate', { startDate });
      }
    }

    const rows = await qb.getMany();
    const points: SnapshotPointDto[] = rows.map((r) => ({
      date: normalizeDateStr(r.snapshotDate) || '',
      totalAssets: Number(r.totalAssets) || 0,
      cashBalance: Number(r.cashBalance) || 0,
      positionValue: Number(r.positionValue) || 0,
      totalProfit: Number(r.totalProfit) || 0,
      profitRate: Number(r.profitRate) || 0,
      todayProfit: Number(r.todayProfit) || 0,
      todayProfitRate: Number(r.todayProfitRate) || 0,
    }));

    // 若今日已开市且快照表尚无今日记录（例如盘中尚未到 15:30），追加实时数据点
    const effectiveDate = normalizeDateStr(account.todayProfitDate);
    const lastDate = points.length > 0 ? points[points.length - 1].date : null;
    if (effectiveDate === todayCST && lastDate !== todayCST) {
      points.push({
        date: todayCST,
        totalAssets: Number(account.totalAssets) || Number(account.initialCapital) || 0,
        cashBalance: Number(account.currentBalance) || 0,
        positionValue: Number(account.positionValue) || 0,
        totalProfit: Number(account.totalProfit) || 0,
        profitRate: Number(account.totalProfitRate) || 0,
        todayProfit: Number(account.todayProfit) || 0,
        todayProfitRate: Number(account.todayProfitRate) || 0,
        isLive: true,
      });
    } else if (points.length === 0) {
      // 尚无历史快照的新账户，返回当前最新点供图表渲染
      const initialCap = Number(account.initialCapital) || 0;
      const curAssets = Number(account.totalAssets) || Number(account.currentBalance) || initialCap;
      const curProfit = curAssets - initialCap;
      const curRate = initialCap > 0 ? (curProfit / initialCap) * 100 : 0;
      points.push({
        date: effectiveDate || normalizeDateStr(account.startDate) || todayCST,
        totalAssets: curAssets,
        cashBalance: Number(account.currentBalance) || 0,
        positionValue: Number(account.positionValue) || 0,
        totalProfit: curProfit,
        profitRate: Number(curRate.toFixed(4)),
        todayProfit: effectiveDate === todayCST ? Number(account.todayProfit) || 0 : 0,
        todayProfitRate: effectiveDate === todayCST ? Number(account.todayProfitRate) || 0 : 0,
        isLive: true,
      });
    }

    return {
      accountId: account.id,
      initialCapital: Number(account.initialCapital) || 0,
      points,
    };
  }

  /**
   * 根据ID查询账户
   * @param id 账户ID
   * @param loadRelations 是否加载关联数据（positions, trades）
   */
  async findOne(id: string, loadRelations: boolean = false): Promise<SimulationAccount> {
    const options: any = {
      where: { id },
    };

    if (loadRelations) {
      options.relations = ['positions', 'trades'];
    }

    const account = await this.accountRepository.findOne(options);
    if (!account) {
      throw new Error(`账户 ${id} 不存在`);
    }
    return account;
  }

  /**
   * 创建账户
   */
  async createAccount(
    name: string,
    strategyType: StrategyType,
    description?: string,
    initialCapital: number = 20000,
  ): Promise<SimulationAccount> {
    const account = this.accountRepository.create({
      name,
      strategyType,
      description,
      initialCapital,
      currentBalance: initialCapital,
      totalAssets: initialCapital,
      startDate: new Date(),
    });
    return await this.accountRepository.save(account);
  }

  /**
   * 更新账户信息
   */
  async updateAccount(id: string, data: Partial<SimulationAccount>): Promise<SimulationAccount> {
    const account = await this.findOne(id);
    Object.assign(account, data);
    return await this.accountRepository.save(account);
  }

  /**
   * 更新账户资产统计
   */
  async updateAccountStats(
    accountId: string,
    positionValue: number,
    todayProfit: number,
  ): Promise<void> {
    const account = await this.findOne(accountId);

    account.positionValue = positionValue;
    account.totalAssets = account.currentBalance + positionValue;
    account.totalProfit = account.totalAssets - account.initialCapital;
    account.totalProfitRate =
      account.initialCapital > 0
        ? (account.totalProfit / account.initialCapital) * 100
        : 0;
    account.todayProfit = todayProfit;
    account.todayProfitRate =
      account.totalAssets - todayProfit > 0
        ? (todayProfit / (account.totalAssets - todayProfit)) * 100
        : 0;

    await this.accountRepository.save(account);
  }

  /**
   * 扣减账户余额
   */
  async deductBalance(accountId: string, amount: number): Promise<void> {
    const account = await this.findOne(accountId);

    if (account.currentBalance < amount) {
      throw new Error(`余额不足：需要${amount.toFixed(2)}元，可用${account.currentBalance.toFixed(2)}元`);
    }

    account.currentBalance -= amount;
    await this.accountRepository.save(account);
  }

  /**
   * 增加账户余额
   */
  async addBalance(accountId: string, amount: number): Promise<void> {
    const account = await this.findOne(accountId);
    account.currentBalance += amount;
    await this.accountRepository.save(account);
  }

  /**
   * 增加交易次数统计
   */
  async incrementBuyCount(accountId: string, commission: number): Promise<void> {
    const account = await this.findOne(accountId);
    account.totalBuyCount += 1;
    account.totalCommission += commission;
    await this.accountRepository.save(account);
  }

  async incrementSellCount(accountId: string, commission: number): Promise<void> {
    const account = await this.findOne(accountId);
    account.totalSellCount += 1;
    account.totalCommission += commission;
    await this.accountRepository.save(account);
  }
}
