// 模拟交易模块统一 API 客户端（遵循项目约定：VITE_API_BASE_URL 已含 /api）
const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

export type MarketStatus = 'trading' | 'settled' | 'weekend' | 'pre_market' | 'holiday';

export interface PortfolioAccount {
  id: string;
  name: string;
  strategyType: 'grid' | 'trend_right' | 'trend_left' | 'custom' | string;
  description?: string | null;
  initialCapital: number | string;
  currentBalance: number | string;
  frozenBalance: number | string;
  positionValue: number | string;
  totalAssets: number | string;
  totalProfit: number | string;
  totalProfitRate: number | string;
  /** 严格「今日」口径：非交易日/盘前为 0 */
  todayProfit: number | string;
  todayProfitRate: number | string;
  todayProfitDate: string | null;
  isTodayMarketActive: boolean;
  marketStatus: MarketStatus;
  lastTradingDayDate: string | null;
  lastTradingDayProfit: number;
  lastTradingDayProfitRate: number;
  totalBuyCount: number;
  totalSellCount: number;
  totalCommission: number | string;
  commissionRate: number | string;
  minCommission: number | string;
  status: 'active' | 'paused' | 'closed';
  startDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface TradingInstrument {
  id: string;
  code: string;
  name: string;
  fullName?: string;
  type: string;
  exchange: string;
  tencentCode: string;
  lotSize?: number;
  tradingRule: 'T+1' | 'T+0' | string;
  currency?: string;
  status: string;
}

export interface SimulationPosition {
  id: string;
  accountId: string;
  instrumentId: string;
  instrument?: {
    id?: string;
    code: string;
    name: string;
    type?: string;
    tencentCode: string;
    lotSize?: number;
    tradingRule: string;
  };
  quantity: number | string;
  availableQuantity: number | string;
  frozenQuantity: number | string;
  avgCost: number | string;
  currentPrice: number | string;
  marketValue: number | string;
  floatProfit: number | string;
  floatProfitRate: number | string;
  todayProfit: number | string;
  todayProfitDate?: string | null;
  lastTradingDayProfit?: number;
  isTodayMarketActive?: boolean;
  lastUpdateTime?: string;
}

export interface SimulationTrade {
  id: string;
  accountId: string;
  instrumentId: string;
  instrument?: {
    code: string;
    name: string;
  };
  tradeType: 'BUY' | 'SELL';
  quantity: number | string;
  price: number | string;
  amount: number | string;
  commission: number | string;
  balanceBefore?: number | string | null;
  balanceAfter?: number | string | null;
  tradeDate: string;
  tradeTime?: string;
  createdAt: string;
}

export interface SnapshotPoint {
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

export interface SnapshotsResponse {
  accountId: string;
  initialCapital: number;
  points: SnapshotPoint[];
}

export interface RealtimeQuote {
  price: number;
  prevClose?: number;
  changeAmount?: number;
  changePercent?: number;
  quoteTime?: string;
  quoteDate?: string | null;
  name: string;
}

async function parseJsonOrThrow<T>(res: Response, fallbackMsg: string): Promise<T> {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      (data && (Array.isArray(data.message) ? data.message.join('；') : data.message)) ||
      `${fallbackMsg} (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function getSimulationAccounts(): Promise<PortfolioAccount[]> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/accounts`);
  const data = await parseJsonOrThrow<PortfolioAccount[]>(res, '加载模拟账户失败');
  return Array.isArray(data) ? data : [];
}

export async function getSimulationInstruments(): Promise<TradingInstrument[]> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/instruments`);
  const data = await parseJsonOrThrow<{ data?: TradingInstrument[] }>(res, '加载交易标的失败');
  return Array.isArray(data?.data) ? data.data : [];
}

export async function getAccountPositions(accountId: string): Promise<SimulationPosition[]> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/positions/${encodeURIComponent(accountId)}`);
  const data = await parseJsonOrThrow<SimulationPosition[]>(res, '加载持仓失败');
  return Array.isArray(data) ? data : [];
}

export async function getAccountTrades(accountId: string, limit = 100): Promise<SimulationTrade[]> {
  const res = await fetch(
    `${API_BASE}/simulation/portfolio/trades/${encodeURIComponent(accountId)}?limit=${limit}`,
  );
  const data = await parseJsonOrThrow<SimulationTrade[]>(res, '加载交易记录失败');
  return Array.isArray(data) ? data : [];
}

export async function getAccountSnapshots(
  accountId: string,
  range: '1m' | '3m' | '6m' | '1y' | 'all' = 'all',
): Promise<SnapshotsResponse> {
  const res = await fetch(
    `${API_BASE}/simulation/portfolio/snapshots/${encodeURIComponent(accountId)}?range=${range}`,
  );
  return parseJsonOrThrow<SnapshotsResponse>(res, '加载收益曲线失败');
}

export async function getRealtimeQuote(tencentCode: string): Promise<RealtimeQuote> {
  const res = await fetch(
    `${API_BASE}/simulation/portfolio/realtime-price/${encodeURIComponent(tencentCode)}`,
  );
  return parseJsonOrThrow<RealtimeQuote>(res, '获取实时行情失败');
}

export async function buySimulationStock(payload: {
  accountId: string;
  instrumentCode: string;
  quantity: number;
}): Promise<{ success: boolean; message: string; data?: any }> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/buy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, '买入失败');
}

export async function sellSimulationStock(payload: {
  accountId: string;
  instrumentCode: string;
  quantity: number;
}): Promise<{ success: boolean; message: string; data?: any }> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/sell`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, '卖出失败');
}

export async function recalculateSimulationAccount(
  accountId: string,
): Promise<{ success: boolean; message: string }> {
  const res = await fetch(
    `${API_BASE}/simulation/portfolio/recalculate/${encodeURIComponent(accountId)}`,
    { method: 'POST' },
  );
  return parseJsonOrThrow(res, '刷新账户行情失败');
}

export async function recalculateAllSimulationAccounts(): Promise<{
  success: boolean;
  message: string;
  count?: number;
}> {
  const res = await fetch(`${API_BASE}/simulation/portfolio/recalculate-all`, {
    method: 'POST',
  });
  return parseJsonOrThrow(res, '刷新全部账户行情失败');
}

// ============ 通用数值/配色工具（A股红涨绿跌，0 值中性灰不带 +） ============

export function toNum(val: number | string | null | undefined): number {
  if (val === null || val === undefined || val === '') return 0;
  const n = typeof val === 'string' ? parseFloat(val) : val;
  return Number.isFinite(n) ? n : 0;
}

export function fmtMoney(val: number | string | null | undefined, decimals = 2): string {
  const n = toNum(val);
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtSignedMoney(val: number | string | null | undefined, decimals = 2): string {
  const n = toNum(val);
  if (Math.abs(n) < 1e-9) return `¥${fmtMoney(0, decimals)}`;
  return `${n > 0 ? '+' : '-'}¥${fmtMoney(Math.abs(n), decimals)}`;
}

export function fmtSignedPercent(val: number | string | null | undefined, decimals = 2): string {
  const n = toNum(val);
  if (Math.abs(n) < 1e-9) return `${(0).toFixed(decimals)}%`;
  return `${n > 0 ? '+' : ''}${n.toFixed(decimals)}%`;
}

export function pnlTextClass(val: number | string | null | undefined): string {
  const n = toNum(val);
  if (Math.abs(n) < 1e-9) return 'text-gray-500';
  return n > 0 ? 'text-red-600' : 'text-green-600';
}

export function strategyLabel(strategyType: string): string {
  switch (strategyType) {
    case 'grid':
      return '网格交易';
    case 'trend_right':
      return '右侧趋势';
    case 'trend_left':
      return '左侧逆向';
    case 'custom':
      return '自定义策略';
    default:
      return strategyType || '模拟策略';
  }
}

export function shortMonthDay(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const m = dateStr.match(/^\d{4}-(\d{2}-\d{2})/);
  return m ? m[1] : dateStr;
}
