import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { CronConfig } from './entities/cron-config.entity';
import { CreateCronConfigDto } from './dto/create-cron-config.dto';
import { UpdateCronConfigDto } from './dto/update-cron-config.dto';
import { IndexSyncService } from '../indices/index-sync.service';
import { MACronService } from '../moving-averages/ma-cron.service';
import { TrendCronService } from '../trend-analysis/trend-cron.service';
import { DynamicTrendService } from '../dynamic-trend/dynamic-trend.service';
import { KLinePatternService } from '../kline-patterns/kline-pattern.service';
import { Index } from '../indices/entities/index.entity';
import { KLinePatternCronService } from '../kline-patterns/kline-pattern-cron.service';
import { KLinePattern } from '../kline-patterns/entities/kline-pattern.entity';
import { PositionUpdateService } from '../simulation-portfolio/services/position-update.service';
import { MacroCollectorService } from '../macro/macro-collector.service';
import { NotificationService } from '../notification/notification.service';
import { TradeSignalService } from '../notification/trade-signal.service';
import { IndicatorsCronService } from '../indicators/indicators-cron.service';

// 预定义的 Cron 任务配置
export const DEFAULT_CRON_CONFIGS: Partial<CronConfig>[] = [
  {
    taskName: 'aStockSync',
    cronExpression: '5 15 * * *',
    displayName: 'A股数据同步',
    description: 'A股收盘后同步数据（15:05）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'hkStockSync',
    cronExpression: '15 16 * * *',
    displayName: '港股数据同步',
    description: '港股收盘后同步数据（16:15）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'taiwanStockSync',
    cronExpression: '35 13 * * *',
    displayName: '台湾市场数据同步',
    description: '台湾市场收盘后同步数据（13:35）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'japanKoreaStockSync',
    cronExpression: '35 14 * * *',
    displayName: '日韩市场数据同步',
    description: '日韩市场收盘后同步数据（14:35）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'europeStockSync',
    cronExpression: '35 0 * * *',
    displayName: '欧洲市场数据同步',
    description: '欧洲市场收盘后同步数据（00:35）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'usStockSync',
    cronExpression: '5 5 * * *',
    displayName: '美股数据同步',
    description: '美股收盘后同步数据（05:05）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'preciousMetalSync',
    cronExpression: '5 7 * * *',
    displayName: '贵金属数据同步',
    description: '贵金属结算后同步数据（07:05）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'dailyMACalculation',
    cronExpression: '30 6 * * *',
    displayName: '每日MA计算',
    description: '每天早上6:30计算移动平均线（增量模式）',
    category: '指标计算',
    isEnabled: false, // 已改为实时计算，默认禁用
  },
  {
    taskName: 'weeklyFullMACalculation',
    cronExpression: '0 2 * * 0',
    displayName: '每周全量MA计算',
    description: '每周日凌晨2:00全量重新计算MA',
    category: '指标计算',
    isEnabled: true,
  },
  {
    taskName: 'dailyTrendAnalysis',
    cronExpression: '0 7 * * *',
    displayName: '每日趋势分析',
    description: '每天早上7:00执行趋势分析（增量模式，作为数据同步后的兜底备份）',
    category: '趋势分析',
    isEnabled: true, // 启用作为兜底备份
  },
  {
    taskName: 'dynamicTrendCalculation',
    cronExpression: '*/10 9-15 * * 1-5',
    displayName: '动态趋势计算',
    description: '交易时间内每10分钟执行一次动态趋势计算（工作日9:00-15:00）',
    category: '动态趋势',
    isEnabled: true,
  },
  {
    taskName: 'dynamicTrendCleanOldData',
    cronExpression: '0 0 * * *',
    displayName: '清理旧动态数据',
    description: '每天凌晨清理旧的动态趋势数据（保留最近10次）',
    category: '动态趋势',
    isEnabled: true,
  },
  {
    taskName: 'klinePatternDailyBatch',
    cronExpression: '30 16 * * *',
    displayName: 'K线形态每日批量分析',
    description: '每个交易日16:30执行，计算当日所有指数的静态K线形态',
    category: 'K线形态',
    isEnabled: true,
  },
  {
    taskName: 'klinePatternRealtime',
    cronExpression: '*/5 9-15 * * 1-5',
    displayName: 'K线形态实时分析',
    description: '工作日上午9:30-15:00，每5分钟执行一次实时K线形态分析',
    category: 'K线形态',
    isEnabled: true,
  },
  {
    taskName: 'klinePatternCleanRealtime',
    cronExpression: '0 0 * * *',
    displayName: '清理K线形态实时数据',
    description: '每天凌晨清理当天的实时K线形态数据（保留静态终态数据）',
    category: 'K线形态',
    isEnabled: true,
  },
  // 模拟交易任务
  {
    taskName: 'macroDailyCollect',
    cronExpression: '10 22 * * *',
    displayName: '宏观数据采集',
    description: '每天22:10采集宏观看板全部指标（新浪/腾讯/中债/美债/东财；东财被拦时次日重试，面板可手动执行）',
    category: '数据同步',
    isEnabled: true,
  },
  {
    taskName: 'macroDailyNotify',
    cronExpression: '0 9 * * *',
    displayName: '宏观数据日报推送',
    description: '每天9:00推送昨日宏观看板各指标数据到飞书群（webhook在通知配置页设置；失败记录到lastError次日重试）',
    category: '通知',
    isEnabled: true,
  },
  {
    taskName: 'tradeSignalIntradayNotify',
    cronExpression: '15,45 9-11,13-14 * * 1-5',
    displayName: 'ETF买卖信号推送(盘中每30分钟+14:45尾盘)',
    description: '交易时段 09:45/10:15/10:45/11:15/13:15/13:45/14:15/14:45 纯内存实时推演指标+蜡烛图（指数直连+ETF实时代理），仅新增或A→S升级才推飞书，无新信号静默',
    category: '通知',
    isEnabled: true,
  },
  {
    taskName: 'tradeSignalPostCloseNotify',
    cronExpression: '0 17 * * 1-5',
    displayName: 'ETF买卖信号推送(盘后A/H+行业)',
    description: '工作日17:00先幂等补齐当日A股/行业指标，再扫描S/A级买卖共振标的与宏观天气推送飞书群（无信号日发极简报平安）',
    category: '通知',
    isEnabled: true,
  },
  {
    taskName: 'tradeSignalPreMarketNotify',
    cronExpression: '45 8 * * 2-6',
    displayName: 'ETF买卖信号推送(盘前海外+贵金属)',
    description: '周二至周六08:45先幂等刷新隔夜美股/贵金属指标，再扫描海外与贵金属S/A级信号及宏观天气推送飞书群',
    category: '通知',
    isEnabled: true,
  },
  {
    taskName: 'indicatorBatchAStock',
    cronExpression: '25 15 * * *',
    displayName: '指标计算(A股批次)',
    description: '每天15:25全量重算A股/台湾/日韩指数技术指标并落库（15:10数据同步后；跳过守卫幂等，无新数据零写入）',
    category: '指标计算',
    isEnabled: true,
  },
  {
    taskName: 'indicatorBatchHkStock',
    cronExpression: '25 16 * * *',
    displayName: '指标计算(港股批次)',
    description: '每天16:25全量重算港股指数技术指标并落库（16:00收盘后）',
    category: '指标计算',
    isEnabled: true,
  },
  {
    taskName: 'indicatorBatchUsPrecious',
    cronExpression: '30 6 * * *',
    displayName: '指标计算(美股+贵金属批次)',
    description: '每天06:30全量重算美股/贵金属/欧洲等其余市场技术指标并落库（欧美收盘+贵金属结算后）',
    category: '指标计算',
    isEnabled: true,
  },
  {
    taskName: 'simulationPositionUpdateMorning',
    cronExpression: '*/5 9-11 * * 1-5',
    displayName: '模拟持仓更新(早盘)',
    description: '工作日上午9:00-11:30，每5分钟更新模拟持仓价格和账户统计',
    category: '模拟交易',
    isEnabled: true,
  },
  {
    taskName: 'simulationPositionUpdateAfternoon',
    cronExpression: '*/5 13-15 * * 1-5',
    displayName: '模拟持仓更新(午盘)',
    description: '工作日下午13:00-15:00，每5分钟更新模拟持仓价格和账户统计',
    category: '模拟交易',
    isEnabled: true,
  },
  {
    taskName: 'simulationDailyProfitCalculation',
    cronExpression: '30 15 * * 1-5',
    displayName: '模拟日终盈亏计算',
    description: '每个交易日15:30执行，计算模拟账户当日盈亏并生成快照',
    category: '模拟交易',
    isEnabled: true,
  },
];

@Injectable()
export class CronConfigService implements OnModuleInit {
  private readonly logger = new Logger(CronConfigService.name);

  constructor(
    @InjectRepository(CronConfig)
    private cronConfigRepo: Repository<CronConfig>,
    private schedulerRegistry: SchedulerRegistry,
    private indexSyncService: IndexSyncService,
    private maCronService: MACronService,
    private trendCronService: TrendCronService,
    private dynamicTrendService: DynamicTrendService,
    private klinePatternService: KLinePatternService,
    private klinePatternCronService: KLinePatternCronService,
    private positionUpdateService: PositionUpdateService,
    private macroCollectorService: MacroCollectorService,
    private notificationService: NotificationService,
    private tradeSignalService: TradeSignalService,
    private indicatorsCronService: IndicatorsCronService,
  ) {}

  async onModuleInit() {
    this.logger.log('初始化 Cron 配置服务...');
    await this.initializeDefaultConfigs();
    await this.initializeCronJobs();
  }

  /**
   * 初始化默认配置（如果不存在）
   */
  private async initializeDefaultConfigs() {
    for (const config of DEFAULT_CRON_CONFIGS) {
      const exists = await this.cronConfigRepo.findOne({
        where: { taskName: config.taskName },
      });
      if (!exists) {
        await this.cronConfigRepo.save(config);
        this.logger.log(`创建默认 Cron 配置: ${config.taskName}`);
      }
    }
  }

  /**
   * 初始化所有启用的 Cron 任务
   */
  async initializeCronJobs() {
    const configs = await this.cronConfigRepo.find({
      where: { isEnabled: true },
    });

    for (const config of configs) {
      try {
        this.addCronJob(config);
        this.logger.log(`启动 Cron 任务: ${config.taskName} (${config.cronExpression})`);
      } catch (error) {
        this.logger.error(`启动 Cron 任务失败 ${config.taskName}: ${error.message}`);
      }
    }
  }

  /**
   * 添加 Cron 任务
   */
  private addCronJob(config: CronConfig) {
    // 如果已存在，先删除
    if (this.schedulerRegistry.doesExist('cron', config.taskName)) {
      this.deleteCronJob(config.taskName);
    }

    const job = new CronJob(config.cronExpression, async () => {
      this.logger.log(`执行 Cron 任务: ${config.taskName}`);
      const startTime = Date.now();
      
      try {
        await this.executeTask(config.taskName);
        
        // 更新执行记录
        await this.cronConfigRepo.update(config.taskName, {
          lastExecutedAt: new Date(),
          executionCount: () => 'executionCount + 1',
          lastError: '',
        });
        
        this.logger.log(`Cron 任务完成: ${config.taskName} (${Date.now() - startTime}ms)`);
      } catch (error) {
        this.logger.error(`Cron 任务失败 ${config.taskName}: ${error.message}`);
        await this.cronConfigRepo.update(config.taskName, {
          lastExecutedAt: new Date(),
          lastError: error.message,
        });
      }
    });

    this.schedulerRegistry.addCronJob(config.taskName, job);
    job.start();
  }

  /**
   * 执行任务映射
   */
  private async executeTask(taskName: string) {
    switch (taskName) {
      // 数据同步任务
      case 'aStockSync':
        return this.indexSyncService.handleAStockSync();
      case 'hkStockSync':
        return this.indexSyncService.handleHKStockSync();
      case 'taiwanStockSync':
        return this.indexSyncService.handleTaiwanStockSync();
      case 'japanKoreaStockSync':
        return this.indexSyncService.handleJapanKoreaStockSync();
      case 'europeStockSync':
        return this.indexSyncService.handleEuropeStockSync();
      case 'usStockSync':
        return this.indexSyncService.handleUSStockSync();
      case 'preciousMetalSync':
        return this.indexSyncService.handlePreciousMetalSync();

      // 宏观数据采集任务
      case 'macroDailyCollect':
        return this.macroCollectorService.collectAll();

      // 通知任务
      case 'macroDailyNotify':
        return this.notificationService.notifyMacroDaily();
      case 'tradeSignalIntradayNotify': {
        // 过滤 09:15 盘前未开盘 与 11:45 午间休市时段（仅保留 09:45~11:15 与 13:15~14:45）
        const hhmm = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Shanghai',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date());
        if (hhmm < '09:35' || (hhmm > '11:32' && hhmm < '13:05')) {
          return { pushed: false, message: `非盘中连续交易时段(${hhmm})，跳过` };
        }
        return this.tradeSignalService.notifyIntradayTradeSignals({
          forcePush: false,
          requireTodayQuote: true,
        });
      }
      case 'tradeSignalPostCloseNotify':
        await this.indicatorsCronService.runBatch('aStock').catch((e) => {
          this.logger.warn(`盘后信号推送前刷新A股指标失败(忽略继续): ${e.message}`);
        });
        return this.tradeSignalService.notifyTradeSignals({ session: 'post_close' });
      case 'tradeSignalPreMarketNotify':
        await this.indicatorsCronService.runBatch('usPrecious').catch((e) => {
          this.logger.warn(`盘前信号推送前刷新海外指标失败(忽略继续): ${e.message}`);
        });
        return this.tradeSignalService.notifyTradeSignals({ session: 'pre_market' });

      // 技术指标批次任务
      case 'indicatorBatchAStock':
        return this.indicatorsCronService.runBatch('aStock');
      case 'indicatorBatchHkStock':
        return this.indicatorsCronService.runBatch('hkStock');
      case 'indicatorBatchUsPrecious':
        return this.indicatorsCronService.runBatch('usPrecious');

      // MA 计算任务
      case 'dailyMACalculation':
        return this.maCronService.handleDailyMACalculation();
      case 'weeklyFullMACalculation':
        return this.maCronService.handleWeeklyFullCalculation();

      // 趋势分析任务
      case 'dailyTrendAnalysis':
        return this.trendCronService.handleDailyTrendAnalysis();

      // 动态趋势任务
      case 'dynamicTrendCalculation':
        return this.dynamicTrendService.calculateAndRank();
      case 'dynamicTrendCleanOldData':
        return this.dynamicTrendService.cleanOldData(10);

      // K线形态分析任务
      case 'klinePatternDailyBatch':
        return this.klinePatternCronService.handleDailyBatchAnalysis();
      case 'klinePatternRealtime':
        return this.klinePatternCronService.handleRealtimeAnalysis();
      case 'klinePatternCleanRealtime':
        return this.klinePatternService.cleanTodayRealtimeData();

      // 模拟交易任务
      case 'simulationPositionUpdateMorning':
      case 'simulationPositionUpdateAfternoon':
        return this.positionUpdateService.updatePositionsRealTime();
      case 'simulationDailyProfitCalculation':
        return this.positionUpdateService.calculateTodayProfit();

      default:
        throw new Error(`未知的任务名称: ${taskName}`);
    }
  }

  /**
   * 删除 Cron 任务
   */
  private deleteCronJob(name: string) {
    try {
      if (this.schedulerRegistry.doesExist('cron', name)) {
        this.schedulerRegistry.deleteCronJob(name);
      }
    } catch (error) {
      this.logger.warn(`删除 Cron 任务失败 ${name}: ${error.message}`);
    }
  }

  /**
   * 获取所有配置
   */
  async findAll(): Promise<CronConfig[]> {
    return this.cronConfigRepo.find({ order: { category: 'ASC', taskName: 'ASC' } });
  }

  /**
   * 获取单个配置
   */
  async findOne(taskName: string): Promise<CronConfig | null> {
    return this.cronConfigRepo.findOne({ where: { taskName } });
  }

  /**
   * 创建配置
   */
  async create(dto: CreateCronConfigDto): Promise<CronConfig> {
    const config = this.cronConfigRepo.create(dto);
    const saved = await this.cronConfigRepo.save(config);
    
    if (saved.isEnabled) {
      this.addCronJob(saved);
    }
    
    return saved;
  }

  /**
   * 更新配置
   */
  async update(taskName: string, dto: UpdateCronConfigDto): Promise<CronConfig> {
    const config = await this.cronConfigRepo.findOne({ where: { taskName } });
    if (!config) {
      throw new Error(`配置不存在: ${taskName}`);
    }

    // 更新数据库
    await this.cronConfigRepo.update(taskName, dto);
    const updated = await this.cronConfigRepo.findOne({ where: { taskName } });
    if (!updated) {
      throw new Error(`更新后找不到配置: ${taskName}`);
    }

    // 重新调度任务
    if (this.schedulerRegistry.doesExist('cron', taskName)) {
      this.deleteCronJob(taskName);
    }
    
    if (updated.isEnabled) {
      this.addCronJob(updated);
    }

    return updated;
  }

  /**
   * 切换任务启用状态
   */
  async toggle(taskName: string): Promise<CronConfig> {
    const config = await this.cronConfigRepo.findOne({ where: { taskName } });
    if (!config) {
      throw new Error(`配置不存在: ${taskName}`);
    }

    const newStatus = !config.isEnabled;
    await this.cronConfigRepo.update(taskName, { isEnabled: newStatus });
    const updated = await this.cronConfigRepo.findOne({ where: { taskName } });
    if (!updated) {
      throw new Error(`切换状态后找不到配置: ${taskName}`);
    }

    if (newStatus) {
      this.addCronJob(updated);
      this.logger.log(`启用 Cron 任务: ${taskName}`);
    } else {
      this.deleteCronJob(taskName);
      this.logger.log(`禁用 Cron 任务: ${taskName}`);
    }

    return updated;
  }

  /**
   * 删除配置
   */
  async remove(taskName: string): Promise<void> {
    this.deleteCronJob(taskName);
    await this.cronConfigRepo.delete(taskName);
  }

  /**
   * 立即执行一次任务
   */
  async runOnce(taskName: string): Promise<{ success: boolean; message: string }> {
    const config = await this.cronConfigRepo.findOne({ where: { taskName } });
    if (!config) {
      throw new Error(`配置不存在: ${taskName}`);
    }

    try {
      this.logger.log(`手动执行 Cron 任务: ${taskName}`);
      await this.executeTask(taskName);
      
      await this.cronConfigRepo.update(taskName, {
        lastExecutedAt: new Date(),
        executionCount: () => 'executionCount + 1',
      });
      
      return { success: true, message: `任务 ${taskName} 执行成功` };
    } catch (error) {
      await this.cronConfigRepo.update(taskName, {
        lastError: error.message,
      });
      return { success: false, message: error.message };
    }
  }

  /**
   * 获取任务运行状态
   */
  getJobStatus(taskName: string): { running: boolean; nextRun?: Date } {
    try {
      const job = this.schedulerRegistry.getCronJob(taskName);
      if (!job) {
        return { running: false };
      }
      return {
        running: true,
        nextRun: job.nextDate().toJSDate(),
      };
    } catch {
      return { running: false };
    }
  }
}
