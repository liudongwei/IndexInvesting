import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  getSimulationAccounts,
  getSimulationInstruments,
  getAccountPositions,
  getAccountTrades,
  recalculateSimulationAccount,
  recalculateAllSimulationAccounts,
  fmtMoney,
  fmtSignedMoney,
  fmtSignedPercent,
  pnlTextClass,
  shortMonthDay,
  strategyLabel,
  toNum,
  type MarketStatus,
  type PortfolioAccount,
  type SimulationPosition,
  type SimulationTrade,
  type TradingInstrument,
} from '../services/simulation-api';
import { SimulationEquityChart } from './SimulationEquityChart';
import { SimulationOrderDrawer } from './SimulationOrderDrawer';

const LAST_ACCOUNT_STORAGE_KEY = 'sim_last_selected_account';
type SubTab = 'positions' | 'trades' | 'curve';
type TradeFilter = 'ALL' | 'BUY' | 'SELL';

function MarketStatusBadge({
  status,
  dateStr,
}: {
  status: MarketStatus;
  dateStr?: string | null;
}) {
  if (status === 'trading') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
        盘中实时
      </span>
    );
  }
  if (status === 'settled') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200">
        已收盘{dateStr ? ` · ${shortMonthDay(dateStr)}` : ''}
      </span>
    );
  }
  if (status === 'pre_market') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
        盘前未开盘
      </span>
    );
  }
  if (status === 'weekend') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 border border-gray-200">
        休市 · 周末
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 border border-gray-200">
      休市
    </span>
  );
}

/**
 * 模拟交易 - 券商一体化持仓工作台
 * - 顶部多账户切换条（「全部汇总」+ 各策略账户），记忆上次选中账户
 * - 全部汇总：合并资产总览 + 多策略横向对比卡片
 * - 单账户：全宽资产总览 + 内置「当前持仓 / 交易记录 / 收益曲线」Tab
 * - 原地滑出买卖下单抽屉，零页面跳转
 */
export function SimulationDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [accounts, setAccounts] = useState<PortfolioAccount[]>([]);
  const [instruments, setInstruments] = useState<TradingInstrument[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);

  // 'ALL' 或具体 accountId
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    const fromUrl = searchParams.get('account');
    if (fromUrl) return fromUrl;
    try {
      return localStorage.getItem(LAST_ACCOUNT_STORAGE_KEY) || 'ALL';
    } catch {
      return 'ALL';
    }
  });

  const [activeSubTab, setActiveSubTab] = useState<SubTab>(() => {
    const t = searchParams.get('tab');
    if (t === 'trades' || t === 'curve' || t === 'positions') return t;
    return 'positions';
  });
  const [tradeFilter, setTradeFilter] = useState<TradeFilter>('ALL');

  // 单账户详情数据
  const [positions, setPositions] = useState<SimulationPosition[]>([]);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [trades, setTrades] = useState<SimulationTrade[]>([]);
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [curveRefreshKey, setCurveRefreshKey] = useState(0);

  // 刷新行情与 Toast 状态
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 下单抽屉状态
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSide, setDrawerSide] = useState<'BUY' | 'SELL'>('BUY');
  const [drawerAccountId, setDrawerAccountId] = useState<string>('');
  const [drawerCode, setDrawerCode] = useState<string>('');

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // 加载账户与标的池
  const loadAccounts = useCallback(async (silent = false) => {
    if (!silent) setLoadingAccounts(true);
    setAccountsError(null);
    try {
      const list = await getSimulationAccounts();
      setAccounts(list);
      return list;
    } catch (err) {
      setAccountsError(err instanceof Error ? err.message : '加载模拟账户失败');
      return [] as PortfolioAccount[];
    } finally {
      if (!silent) setLoadingAccounts(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
    getSimulationInstruments()
      .then(setInstruments)
      .catch((err) => console.error('加载标的池失败:', err));
  }, [loadAccounts]);

  // 校验选中账户是否仍有效（若已关闭/删除，回退到全部汇总）
  useEffect(() => {
    if (loadingAccounts || accounts.length === 0) return;
    if (selectedAccountId !== 'ALL' && !accounts.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId('ALL');
      try {
        localStorage.setItem(LAST_ACCOUNT_STORAGE_KEY, 'ALL');
      } catch {
        /* ignore */
      }
    }
  }, [loadingAccounts, accounts, selectedAccountId]);

  // 处理旧路由跳转过来的 action=buy|sell 或 tab 参数
  useEffect(() => {
    if (loadingAccounts || accounts.length === 0) return;
    const action = searchParams.get('action');
    if (action === 'buy' || action === 'sell') {
      const activeAcc =
        (selectedAccountId !== 'ALL'
          ? accounts.find((a) => a.id === selectedAccountId && a.status === 'active')
          : null) || accounts.find((a) => a.status === 'active');
      if (activeAcc) {
        setDrawerSide(action === 'buy' ? 'BUY' : 'SELL');
        setDrawerAccountId(activeAcc.id);
        setDrawerCode(searchParams.get('code') || '');
        setDrawerOpen(true);
      }
      // 消费掉一次性 action 参数，防止刷新重复弹窗
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      next.delete('code');
      setSearchParams(next, { replace: true });
    }
  }, [loadingAccounts, accounts, searchParams, selectedAccountId, setSearchParams]);

  // 切换账户（同步 localStorage 与 URL）
  const handleSelectAccount = (id: string) => {
    setSelectedAccountId(id);
    try {
      localStorage.setItem(LAST_ACCOUNT_STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
    const next = new URLSearchParams(searchParams);
    if (id === 'ALL') {
      next.delete('account');
    } else {
      next.set('account', id);
    }
    setSearchParams(next, { replace: true });
  };

  const handleSelectSubTab = (tab: SubTab) => {
    setActiveSubTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  // 加载当前单账户持仓与交易记录
  const loadAccountDetail = useCallback(async (accId: string) => {
    if (!accId || accId === 'ALL') return;
    setLoadingPositions(true);
    setLoadingTrades(true);
    try {
      const [posList, tradeList] = await Promise.all([
        getAccountPositions(accId),
        getAccountTrades(accId, 100),
      ]);
      setPositions(posList.filter((p) => toNum(p.quantity) > 0));
      setTrades(tradeList);
    } catch (err) {
      console.error('加载账户明细失败:', err);
    } finally {
      setLoadingPositions(false);
      setLoadingTrades(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAccountId && selectedAccountId !== 'ALL') {
      loadAccountDetail(selectedAccountId);
    }
  }, [selectedAccountId, loadAccountDetail]);

  // 刷新实时行情
  const handleRefreshMarket = async () => {
    if (refreshing || accounts.length === 0) return;
    setRefreshing(true);
    try {
      if (selectedAccountId === 'ALL') {
        const res = await recalculateAllSimulationAccounts();
        await loadAccounts(true);
        showToast('success', res.message || '已刷新全部账户行情');
      } else {
        const res = await recalculateSimulationAccount(selectedAccountId);
        await Promise.all([loadAccounts(true), loadAccountDetail(selectedAccountId)]);
        setCurveRefreshKey((k) => k + 1);
        showToast('success', res.message || '已刷新账户行情');
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '刷新行情失败');
    } finally {
      setRefreshing(false);
    }
  };

  // 打开下单抽屉
  const openOrderDrawer = (side: 'BUY' | 'SELL', accId: string, code = '') => {
    setDrawerSide(side);
    setDrawerAccountId(accId);
    setDrawerCode(code);
    setDrawerOpen(true);
  };

  const handleOrderSuccess = async ({
    accountId: tradedAccountId,
    message,
  }: {
    accountId: string;
    message: string;
  }) => {
    showToast('success', message);
    handleSelectAccount(tradedAccountId);
    await Promise.all([loadAccounts(true), loadAccountDetail(tradedAccountId)]);
    setCurveRefreshKey((k) => k + 1);
  };

  const currentAccount = useMemo(
    () =>
      selectedAccountId === 'ALL'
        ? null
        : accounts.find((a) => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId],
  );

  // 全部汇总聚合统计
  const summary = useMemo(() => {
    let initialCapital = 0;
    let totalAssets = 0;
    let currentBalance = 0;
    let positionValue = 0;
    let todayProfit = 0;
    let lastTradingDayProfit = 0;
    let isAnyTodayActive = false;
    let latestDate: string | null = null;
    let status: MarketStatus = 'weekend';

    for (const acc of accounts) {
      const cap = toNum(acc.initialCapital);
      const assets = toNum(acc.totalAssets) || toNum(acc.currentBalance) + toNum(acc.positionValue);
      initialCapital += cap;
      totalAssets += assets;
      currentBalance += toNum(acc.currentBalance);
      positionValue += toNum(acc.positionValue);
      todayProfit += toNum(acc.todayProfit);
      lastTradingDayProfit += toNum(acc.lastTradingDayProfit);
      if (acc.isTodayMarketActive) isAnyTodayActive = true;
      if (acc.lastTradingDayDate && (!latestDate || acc.lastTradingDayDate > latestDate)) {
        latestDate = acc.lastTradingDayDate;
      }
      status = acc.marketStatus;
    }
    if (isAnyTodayActive && accounts.some((a) => a.marketStatus === 'trading')) {
      status = 'trading';
    } else if (isAnyTodayActive && accounts.some((a) => a.marketStatus === 'settled')) {
      status = 'settled';
    }

    const totalProfit = totalAssets - initialCapital;
    const totalProfitRate = initialCapital > 0 ? (totalProfit / initialCapital) * 100 : 0;
    const positionRatio = totalAssets > 0 ? (positionValue / totalAssets) * 100 : 0;
    const todayBase = totalAssets - todayProfit;
    const todayProfitRate = todayBase > 0 ? (todayProfit / todayBase) * 100 : 0;
    const lastBase = totalAssets - lastTradingDayProfit;
    const lastTradingDayProfitRate = lastBase > 0 ? (lastTradingDayProfit / lastBase) * 100 : 0;

    return {
      initialCapital,
      totalAssets,
      currentBalance,
      positionValue,
      totalProfit,
      totalProfitRate,
      positionRatio,
      todayProfit,
      todayProfitRate,
      lastTradingDayProfit,
      lastTradingDayProfitRate,
      isTodayMarketActive: isAnyTodayActive,
      lastTradingDayDate: latestDate,
      marketStatus: status,
    };
  }, [accounts]);

  const filteredTrades = useMemo(() => {
    if (tradeFilter === 'ALL') return trades;
    return trades.filter((t) => t.tradeType === tradeFilter);
  }, [trades, tradeFilter]);

  const formatTradeTime = (t: SimulationTrade) => {
    if (t.createdAt) {
      const d = new Date(t.createdAt);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
    }
    return t.tradeDate || '-';
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-12">
      {/* 顶部标题区 */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900">模拟交易</h1>
            <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
              多策略模拟盘持仓工作台 · 实时行情与收益曲线
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefreshMarket}
            disabled={refreshing || loadingAccounts || accounts.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 hover:border-blue-500 disabled:opacity-50 transition-colors"
          >
            <svg
              className={`w-4 h-4 ${refreshing ? 'animate-spin text-blue-600' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            {refreshing ? '刷新中...' : '刷新行情'}
          </button>
        </div>
      </div>

      {/* 主内容 */}
      <main className="max-w-7xl mx-auto px-4 py-5 space-y-5">
        {loadingAccounts ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : accountsError ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-5 text-sm text-red-700 flex items-center justify-between">
            <span>{accountsError}</span>
            <button
              onClick={() => loadAccounts()}
              className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-medium hover:bg-red-700"
            >
              重试
            </button>
          </div>
        ) : accounts.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-10 text-center text-gray-500">
            暂无运行中的模拟账户，请先在管理后台创建模拟交易账户
          </div>
        ) : (
          <>
            {/* 多账户切换条 */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => handleSelectAccount('ALL')}
                className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition-all whitespace-nowrap ${
                  selectedAccountId === 'ALL'
                    ? 'bg-gray-900 text-white border-gray-900 shadow-sm'
                    : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'
                }`}
              >
                <span>全部汇总</span>
                <span
                  className={`text-xs ${
                    selectedAccountId === 'ALL' ? 'text-gray-300' : 'text-gray-400'
                  }`}
                >
                  {accounts.length}个账户
                </span>
              </button>

              {accounts.map((acc) => {
                const active = selectedAccountId === acc.id;
                const rate = toNum(acc.totalProfitRate);
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => handleSelectAccount(acc.id)}
                    className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition-all whitespace-nowrap ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white text-gray-700 border-gray-200 hover:border-blue-400'
                    }`}
                  >
                    <span>{acc.name}</span>
                    {acc.status === 'paused' && (
                      <span
                        className={`text-[11px] px-1.5 py-0.2 rounded ${
                          active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        暂停
                      </span>
                    )}
                    <span
                      className={`text-xs tabular-nums ${
                        active ? 'text-blue-100' : pnlTextClass(rate)
                      }`}
                    >
                      {fmtSignedPercent(rate)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ============ 视图 A：全部账户汇总 + 策略横向对比 ============ */}
            {selectedAccountId === 'ALL' && (
              <div className="space-y-5">
                {/* 合并资产大卡 */}
                <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-gray-100">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-base sm:text-lg font-bold text-gray-900">
                        全部模拟盘汇总
                      </h2>
                      <MarketStatusBadge
                        status={summary.marketStatus}
                        dateStr={summary.lastTradingDayDate}
                      />
                    </div>
                    <span className="text-xs text-gray-400">
                      点击下方任意策略卡片进入持仓明细与快捷下单
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5">
                    {/* 合并总资产 */}
                    <div>
                      <div className="text-xs text-gray-500">合并总资产</div>
                      <div className="text-2xl sm:text-3xl font-bold text-gray-900 tabular-nums mt-1">
                        ¥{fmtMoney(summary.totalAssets)}
                      </div>
                      <div className="mt-3 space-y-1.5">
                        <div className="flex justify-between text-xs text-gray-500 tabular-nums">
                          <span>
                            整体仓位{' '}
                            <strong className="text-gray-800">
                              {summary.positionRatio.toFixed(1)}%
                            </strong>
                          </span>
                          <span>
                            市值 ¥{fmtMoney(summary.positionValue)} / 现金 ¥
                            {fmtMoney(summary.currentBalance)}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all"
                            style={{ width: `${Math.min(100, summary.positionRatio)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* 合并今日盈亏（严格今日口径） */}
                    <div className="md:border-l md:border-gray-100 md:pl-6">
                      <div className="text-xs text-gray-500">今日盈亏</div>
                      <div
                        className={`text-2xl font-bold tabular-nums mt-1 ${pnlTextClass(
                          summary.todayProfit,
                        )}`}
                      >
                        {fmtSignedMoney(summary.todayProfit)}
                        <span className="text-sm font-medium ml-1.5">
                          ({fmtSignedPercent(summary.todayProfitRate)})
                        </span>
                      </div>
                      {!summary.isTodayMarketActive ? (
                        <div className="text-xs text-gray-500 mt-2 tabular-nums">
                          {summary.lastTradingDayDate ? (
                            <>
                              上交易日({shortMonthDay(summary.lastTradingDayDate)})：
                              <span
                                className={`font-semibold ${pnlTextClass(
                                  summary.lastTradingDayProfit,
                                )}`}
                              >
                                {fmtSignedMoney(summary.lastTradingDayProfit)} (
                                {fmtSignedPercent(summary.lastTradingDayProfitRate)})
                              </span>
                            </>
                          ) : (
                            '当前休市 / 尚未产生今日盈亏'
                          )}
                        </div>
                      ) : (
                        <div className="text-xs text-gray-400 mt-2">
                          昨收基准口径（已扣除当日手续费）
                        </div>
                      )}
                    </div>

                    {/* 合并累计盈亏 */}
                    <div className="md:border-l md:border-gray-100 md:pl-6">
                      <div className="text-xs text-gray-500">合并累计盈亏</div>
                      <div
                        className={`text-2xl font-bold tabular-nums mt-1 ${pnlTextClass(
                          summary.totalProfit,
                        )}`}
                      >
                        {fmtSignedMoney(summary.totalProfit)}
                        <span className="text-sm font-medium ml-1.5">
                          ({fmtSignedPercent(summary.totalProfitRate)})
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-2 tabular-nums">
                        合并初始本金 ¥{fmtMoney(summary.initialCapital)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 多策略账户横向对比卡片 */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {accounts.map((acc) => {
                    const assets =
                      toNum(acc.totalAssets) ||
                      toNum(acc.currentBalance) + toNum(acc.positionValue);
                    const posVal = toNum(acc.positionValue);
                    const ratio = assets > 0 ? (posVal / assets) * 100 : 0;
                    const todayPnl = toNum(acc.todayProfit);
                    const totalPnl = toNum(acc.totalProfit);
                    const totalRate = toNum(acc.totalProfitRate);

                    return (
                      <div
                        key={acc.id}
                        onClick={() => handleSelectAccount(acc.id)}
                        className="cursor-pointer group bg-white rounded-2xl border border-gray-200 hover:border-blue-500 hover:shadow-md transition-all p-5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-base font-bold text-gray-900 group-hover:text-blue-600 transition-colors truncate">
                                {acc.name}
                              </h3>
                              <span className="px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-600">
                                {strategyLabel(acc.strategyType)}
                              </span>
                              {acc.status === 'paused' && (
                                <span className="px-2 py-0.5 rounded text-xs bg-amber-100 text-amber-700">
                                  已暂停
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-gray-500 mt-1 tabular-nums">
                              仓位 {ratio.toFixed(1)}% · 现金 ¥{fmtMoney(acc.currentBalance)}
                            </div>
                          </div>
                          <span className="text-xs text-gray-400 group-hover:text-blue-600 shrink-0">
                            进入 →
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="text-xs text-gray-500">总资产</div>
                            <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                              ¥{fmtMoney(assets)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs text-gray-500">累计盈亏</div>
                            <div
                              className={`text-sm font-bold tabular-nums mt-0.5 ${pnlTextClass(
                                totalPnl,
                              )}`}
                            >
                              {fmtSignedMoney(totalPnl)}
                            </div>
                            <div className={`text-xs tabular-nums ${pnlTextClass(totalRate)}`}>
                              {fmtSignedPercent(totalRate)}
                            </div>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-gray-100 flex items-start justify-between gap-2 text-xs">
                          <span className="text-gray-500">今日盈亏</span>
                          <div className="text-right tabular-nums">
                            <div className={`font-semibold ${pnlTextClass(todayPnl)}`}>
                              {fmtSignedMoney(todayPnl)} ({fmtSignedPercent(acc.todayProfitRate)})
                            </div>
                            {!acc.isTodayMarketActive && acc.lastTradingDayDate && (
                              <div className="text-gray-400 mt-0.5">
                                上交易日({shortMonthDay(acc.lastTradingDayDate)})：
                                <span className={pnlTextClass(acc.lastTradingDayProfit)}>
                                  {fmtSignedMoney(acc.lastTradingDayProfit)}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ============ 视图 B：单账户券商一体化工作台 ============ */}
            {currentAccount && (() => {
              const assets =
                toNum(currentAccount.totalAssets) ||
                toNum(currentAccount.currentBalance) + toNum(currentAccount.positionValue);
              const posVal = toNum(currentAccount.positionValue);
              const posRatio = assets > 0 ? (posVal / assets) * 100 : 0;
              const isPaused = currentAccount.status === 'paused';

              return (
                <div className="space-y-5">
                  {/* 上半区：全宽资产总览卡 */}
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-gray-100">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="text-lg font-bold text-gray-900">{currentAccount.name}</h2>
                        <span className="px-2 py-0.5 rounded-md text-xs bg-gray-100 text-gray-600">
                          {strategyLabel(currentAccount.strategyType)}
                        </span>
                        {isPaused ? (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
                            已暂停（只读）
                          </span>
                        ) : (
                          <MarketStatusBadge
                            status={currentAccount.marketStatus}
                            dateStr={currentAccount.lastTradingDayDate}
                          />
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isPaused}
                          onClick={() => openOrderDrawer('BUY', currentAccount.id)}
                          title={isPaused ? '已暂停账户不可下单' : '买入标的'}
                          className="px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors shadow-sm"
                        >
                          + 买入下单
                        </button>
                        <button
                          type="button"
                          disabled={isPaused || positions.length === 0}
                          onClick={() => openOrderDrawer('SELL', currentAccount.id)}
                          title={
                            isPaused
                              ? '已暂停账户不可下单'
                              : positions.length === 0
                                ? '当前无持仓'
                                : '卖出持仓'
                          }
                          className="px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium bg-white border border-green-600 text-green-700 hover:bg-green-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                        >
                          卖出
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-5">
                      {/* 总资产 + 仓位条 */}
                      <div className="md:col-span-4 space-y-2.5">
                        <div className="text-xs text-gray-500">
                          账户总资产（初始本金 ¥{fmtMoney(currentAccount.initialCapital, 0)}）
                        </div>
                        <div className="text-2xl sm:text-3xl font-bold text-gray-900 tabular-nums">
                          ¥{fmtMoney(assets)}
                        </div>
                        <div className="space-y-1.5 pt-0.5">
                          <div className="flex justify-between text-xs text-gray-500 tabular-nums">
                            <span>
                              当前仓位{' '}
                              <strong className="text-gray-800">{posRatio.toFixed(1)}%</strong>
                            </span>
                            <span>可用现金 ¥{fmtMoney(currentAccount.currentBalance)}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-600 transition-all"
                              style={{ width: `${Math.min(100, posRatio)}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* 今日盈亏（严格今日口径 + 上交易日小字） */}
                      <div className="md:col-span-4 md:border-l md:border-gray-100 md:pl-5 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2 text-xs text-gray-500">
                            <span>今日盈亏</span>
                            {!currentAccount.isTodayMarketActive && (
                              <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 text-[11px]">
                                未产生今日盈亏
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-2xl font-bold tabular-nums mt-1 ${pnlTextClass(
                              currentAccount.todayProfit,
                            )}`}
                          >
                            {fmtSignedMoney(currentAccount.todayProfit)}
                            <span className="text-sm font-medium ml-1.5">
                              ({fmtSignedPercent(currentAccount.todayProfitRate)})
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 text-xs text-gray-500 tabular-nums">
                          {!currentAccount.isTodayMarketActive ? (
                            currentAccount.lastTradingDayDate ? (
                              <>
                                上交易日({shortMonthDay(currentAccount.lastTradingDayDate)})：
                                <span
                                  className={`font-semibold ${pnlTextClass(
                                    currentAccount.lastTradingDayProfit,
                                  )}`}
                                >
                                  {fmtSignedMoney(currentAccount.lastTradingDayProfit)} (
                                  {fmtSignedPercent(currentAccount.lastTradingDayProfitRate)})
                                </span>
                              </>
                            ) : (
                              '休市 / 尚无历史交易盈亏'
                            )
                          ) : (
                            '昨收基准口径（已扣除当日手续费）'
                          )}
                        </div>
                      </div>

                      {/* 累计盈亏 + 辅助统计 */}
                      <div className="md:col-span-4 md:border-l md:border-gray-100 md:pl-5 flex flex-col justify-between">
                        <div>
                          <div className="text-xs text-gray-500">累计盈亏</div>
                          <div
                            className={`text-2xl font-bold tabular-nums mt-1 ${pnlTextClass(
                              currentAccount.totalProfit,
                            )}`}
                          >
                            {fmtSignedMoney(currentAccount.totalProfit)}
                            <span className="text-sm font-medium ml-1.5">
                              ({fmtSignedPercent(currentAccount.totalProfitRate)})
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 tabular-nums">
                          <span>
                            持仓市值{' '}
                            <strong className="text-gray-800">¥{fmtMoney(posVal)}</strong>
                          </span>
                          <span>
                            买/卖{' '}
                            <strong className="text-gray-800">
                              {currentAccount.totalBuyCount || 0}/
                              {currentAccount.totalSellCount || 0}
                            </strong>
                          </span>
                          <span>
                            累计佣金{' '}
                            <strong className="text-gray-800">
                              ¥{fmtMoney(currentAccount.totalCommission)}
                            </strong>
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 下半区：持仓 / 交易记录 / 收益曲线 一体化卡片 */}
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                    <div className="px-4 sm:px-5 pt-3 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-6">
                        {(
                          [
                            { key: 'positions', label: `当前持仓 (${positions.length})` },
                            { key: 'trades', label: `交易记录 (${trades.length})` },
                            { key: 'curve', label: '收益曲线' },
                          ] as { key: SubTab; label: string }[]
                        ).map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => handleSelectSubTab(t.key)}
                            className={`pb-3 text-sm font-semibold border-b-2 transition-colors ${
                              activeSubTab === t.key
                                ? 'border-blue-600 text-blue-600'
                                : 'border-transparent text-gray-500 hover:text-gray-900'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      {activeSubTab === 'trades' && (
                        <div className="pb-2 flex items-center gap-1 text-xs">
                          {(['ALL', 'BUY', 'SELL'] as TradeFilter[]).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setTradeFilter(f)}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                                tradeFilter === f
                                  ? 'bg-blue-600 text-white'
                                  : 'text-gray-600 hover:bg-gray-100'
                              }`}
                            >
                              {f === 'ALL' ? '全部' : f === 'BUY' ? '仅买入' : '仅卖出'}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Tab 1：当前持仓 */}
                    {activeSubTab === 'positions' && (
                      <div>
                        {loadingPositions ? (
                          <div className="py-12 flex items-center justify-center">
                            <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                          </div>
                        ) : positions.length === 0 ? (
                          <div className="p-10 text-center space-y-3">
                            <p className="text-sm text-gray-500">当前空仓，暂无持仓标的</p>
                            {!isPaused && (
                              <button
                                type="button"
                                onClick={() => openOrderDrawer('BUY', currentAccount.id)}
                                className="px-4 py-2 bg-red-600 text-white rounded-lg text-xs font-semibold hover:bg-red-700"
                              >
                                + 立即买入建仓
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            {/* 桌面端高密度券商表格 */}
                            <div className="hidden md:block overflow-x-auto">
                              <table className="min-w-full divide-y divide-gray-200">
                                <thead className="bg-gray-50">
                                  <tr>
                                    <th className="px-5 py-3 text-left text-xs font-medium text-gray-500">
                                      标的 / 代码
                                    </th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                      市值 / 真实仓位
                                    </th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                      持仓 / 可用
                                    </th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                      现价 / 动态成本
                                    </th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                      今日盈亏
                                    </th>
                                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                      浮动盈亏
                                    </th>
                                    <th className="px-5 py-3 text-right text-xs font-medium text-gray-500">
                                      快捷操作
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="bg-white divide-y divide-gray-100">
                                  {positions.map((pos) => {
                                    const mv = toNum(pos.marketValue);
                                    const assetRatio = assets > 0 ? (mv / assets) * 100 : 0;
                                    const qty = toNum(pos.quantity);
                                    const avail = toNum(pos.availableQuantity);
                                    const frozen = toNum(pos.frozenQuantity);
                                    const posToday = toNum(pos.todayProfit);
                                    const posLastDay = toNum(pos.lastTradingDayProfit);
                                    const code = pos.instrument?.code || '';

                                    return (
                                      <tr key={pos.id} className="hover:bg-gray-50/80 transition-colors">
                                        <td className="px-5 py-3.5 whitespace-nowrap">
                                          <div className="text-sm font-semibold text-gray-900">
                                            {pos.instrument?.name || '-'}
                                          </div>
                                          <div className="flex items-center gap-1.5 mt-0.5">
                                            <span className="text-xs font-mono text-gray-500">
                                              {code || '-'}
                                            </span>
                                            {pos.instrument?.tradingRule && (
                                              <span className="text-[11px] px-1.5 rounded bg-gray-100 text-gray-500">
                                                {pos.instrument.tradingRule}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-4 py-3.5 text-right whitespace-nowrap tabular-nums">
                                          <div className="text-sm font-semibold text-gray-900">
                                            ¥{fmtMoney(mv)}
                                          </div>
                                          <div className="text-xs text-gray-400">
                                            占总资产 {assetRatio.toFixed(1)}%
                                          </div>
                                        </td>
                                        <td className="px-4 py-3.5 text-right whitespace-nowrap tabular-nums">
                                          <div className="text-sm text-gray-900">
                                            {qty.toLocaleString()}
                                          </div>
                                          <div
                                            className={`text-xs ${
                                              frozen > 0 ? 'text-amber-600' : 'text-gray-400'
                                            }`}
                                          >
                                            可用 {avail.toLocaleString()}
                                            {frozen > 0 ? ' (T+1冻)' : ''}
                                          </div>
                                        </td>
                                        <td className="px-4 py-3.5 text-right whitespace-nowrap tabular-nums">
                                          <div className="text-sm font-medium text-gray-900">
                                            ¥{fmtMoney(pos.currentPrice, 3)}
                                          </div>
                                          <div className="text-xs text-gray-400">
                                            成本 ¥{fmtMoney(pos.avgCost, 3)}
                                          </div>
                                        </td>
                                        <td className="px-4 py-3.5 text-right whitespace-nowrap tabular-nums">
                                          <div
                                            className={`text-sm font-semibold ${pnlTextClass(
                                              posToday,
                                            )}`}
                                          >
                                            {fmtSignedMoney(posToday)}
                                          </div>
                                          {!pos.isTodayMarketActive &&
                                            Math.abs(posLastDay) > 1e-9 && (
                                              <div className="text-xs text-gray-400">
                                                上日{' '}
                                                <span className={pnlTextClass(posLastDay)}>
                                                  {fmtSignedMoney(posLastDay)}
                                                </span>
                                              </div>
                                            )}
                                        </td>
                                        <td className="px-4 py-3.5 text-right whitespace-nowrap tabular-nums">
                                          <div
                                            className={`text-sm font-semibold ${pnlTextClass(
                                              pos.floatProfit,
                                            )}`}
                                          >
                                            {fmtSignedMoney(pos.floatProfit)}
                                          </div>
                                          <div
                                            className={`text-xs ${pnlTextClass(
                                              pos.floatProfitRate,
                                            )}`}
                                          >
                                            {fmtSignedPercent(pos.floatProfitRate)}
                                          </div>
                                        </td>
                                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={isPaused}
                                              onClick={() =>
                                                openOrderDrawer('BUY', currentAccount.id, code)
                                              }
                                              className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-40 transition-colors"
                                            >
                                              加仓
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isPaused || avail <= 0}
                                              onClick={() =>
                                                openOrderDrawer('SELL', currentAccount.id, code)
                                              }
                                              className="px-2.5 py-1 rounded-md text-xs font-medium bg-green-50 text-green-700 hover:bg-green-100 disabled:opacity-40 transition-colors"
                                            >
                                              卖出
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {/* 移动端券商卡片列表 */}
                            <div className="md:hidden divide-y divide-gray-100">
                              {positions.map((pos) => {
                                const mv = toNum(pos.marketValue);
                                const assetRatio = assets > 0 ? (mv / assets) * 100 : 0;
                                const qty = toNum(pos.quantity);
                                const avail = toNum(pos.availableQuantity);
                                const posToday = toNum(pos.todayProfit);
                                const code = pos.instrument?.code || '';

                                return (
                                  <div key={pos.id} className="p-4 space-y-3">
                                    <div className="flex items-start justify-between gap-2">
                                      <div>
                                        <div className="text-sm font-semibold text-gray-900">
                                          {pos.instrument?.name}{' '}
                                          <span className="text-xs font-mono text-gray-400">
                                            {code}
                                          </span>
                                        </div>
                                        <div className="text-xs text-gray-500 mt-0.5 tabular-nums">
                                          市值 ¥{fmtMoney(mv)} · 仓位 {assetRatio.toFixed(1)}%
                                        </div>
                                      </div>
                                      <div className="text-right tabular-nums">
                                        <div
                                          className={`text-sm font-bold ${pnlTextClass(
                                            pos.floatProfit,
                                          )}`}
                                        >
                                          {fmtSignedMoney(pos.floatProfit)}
                                        </div>
                                        <div
                                          className={`text-xs ${pnlTextClass(pos.floatProfitRate)}`}
                                        >
                                          {fmtSignedPercent(pos.floatProfitRate)}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-3 gap-2 text-xs tabular-nums bg-gray-50 rounded-lg p-2.5">
                                      <div>
                                        <div className="text-gray-400">持仓/可用</div>
                                        <div className="font-medium text-gray-800 mt-0.5">
                                          {qty}/{avail}
                                        </div>
                                      </div>
                                      <div>
                                        <div className="text-gray-400">现价/成本</div>
                                        <div className="font-medium text-gray-800 mt-0.5">
                                          {fmtMoney(pos.currentPrice, 3)} /{' '}
                                          {fmtMoney(pos.avgCost, 3)}
                                        </div>
                                      </div>
                                      <div className="text-right">
                                        <div className="text-gray-400">今日盈亏</div>
                                        <div
                                          className={`font-medium mt-0.5 ${pnlTextClass(posToday)}`}
                                        >
                                          {fmtSignedMoney(posToday)}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        disabled={isPaused}
                                        onClick={() =>
                                          openOrderDrawer('BUY', currentAccount.id, code)
                                        }
                                        className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-red-50 text-red-600 disabled:opacity-40"
                                      >
                                        加仓买入
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isPaused || avail <= 0}
                                        onClick={() =>
                                          openOrderDrawer('SELL', currentAccount.id, code)
                                        }
                                        className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-green-50 text-green-700 disabled:opacity-40"
                                      >
                                        卖出
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Tab 2：交易记录 */}
                    {activeSubTab === 'trades' && (
                      <div>
                        {loadingTrades ? (
                          <div className="py-12 flex items-center justify-center">
                            <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                          </div>
                        ) : filteredTrades.length === 0 ? (
                          <div className="p-10 text-center text-sm text-gray-500">
                            暂无符合条件的交易记录
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-gray-200">
                              <thead className="bg-gray-50">
                                <tr>
                                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500">
                                    成交时间
                                  </th>
                                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500">
                                    方向
                                  </th>
                                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500">
                                    标的
                                  </th>
                                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                    成交价
                                  </th>
                                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                    数量
                                  </th>
                                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                    成交金额
                                  </th>
                                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500">
                                    手续费
                                  </th>
                                  <th className="px-5 py-3 text-right text-xs font-medium text-gray-500">
                                    交易后余额
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="bg-white divide-y divide-gray-100 text-sm tabular-nums">
                                {filteredTrades.map((t) => (
                                  <tr key={t.id} className="hover:bg-gray-50/80">
                                    <td className="px-5 py-3 whitespace-nowrap text-xs text-gray-500">
                                      {formatTradeTime(t)}
                                    </td>
                                    <td className="px-4 py-3 whitespace-nowrap">
                                      <span
                                        className={`px-2 py-0.5 rounded text-xs font-semibold ${
                                          t.tradeType === 'BUY'
                                            ? 'bg-red-50 text-red-600'
                                            : 'bg-green-50 text-green-700'
                                        }`}
                                      >
                                        {t.tradeType === 'BUY' ? '买入' : '卖出'}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 whitespace-nowrap">
                                      <span className="font-medium text-gray-900">
                                        {t.instrument?.name || '-'}
                                      </span>
                                      <span className="text-xs font-mono text-gray-400 ml-1.5">
                                        {t.instrument?.code || ''}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 text-right text-gray-900">
                                      ¥{fmtMoney(t.price, 3)}
                                    </td>
                                    <td className="px-4 py-3 text-right text-gray-900">
                                      {toNum(t.quantity).toLocaleString()}
                                    </td>
                                    <td className="px-4 py-3 text-right text-gray-900">
                                      ¥{fmtMoney(t.amount)}
                                    </td>
                                    <td className="px-4 py-3 text-right text-xs text-gray-500">
                                      ¥{fmtMoney(t.commission)}
                                    </td>
                                    <td className="px-5 py-3 text-right text-gray-700">
                                      {t.balanceAfter !== null && t.balanceAfter !== undefined
                                        ? `¥${fmtMoney(t.balanceAfter)}`
                                        : '-'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Tab 3：收益曲线 */}
                    {activeSubTab === 'curve' && (
                      <SimulationEquityChart
                        accountId={currentAccount.id}
                        refreshKey={curveRefreshKey}
                      />
                    )}
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </main>

      {/* 原地买卖下单抽屉 */}
      <SimulationOrderDrawer
        open={drawerOpen}
        initialSide={drawerSide}
        initialAccountId={drawerAccountId}
        initialCode={drawerCode}
        accounts={accounts}
        instruments={instruments}
        cachedPositions={positions}
        cachedAccountId={selectedAccountId !== 'ALL' ? selectedAccountId : undefined}
        onClose={() => setDrawerOpen(false)}
        onSuccess={handleOrderSuccess}
      />

      {/* 全局 Toast 提示 */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-medium text-white ${
            toast.type === 'success' ? 'bg-gray-900' : 'bg-red-600'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
