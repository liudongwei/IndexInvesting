import type { TrendRankingResponse, TrendRankingByDateResponse, TrendRankingItem, TrendAnalysisResponse } from '../types/trend';
import type { IndexItem, IndexFormData, IndexSyncResult } from '../types/index';
import type { IndexHistoryResponse } from '../types/history';
import type { CronConfig } from '../types/cron';
import type { MovingAverageResponse } from '../types/moving-average';
import type { KLinePatternResponse, QueryPatternParams } from '../types/kline-pattern';
import { INDEX_TYPE, type IndexType } from '../types/index-type';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

// 指数趋势历史数据项
export interface IndexTrendHistoryItem extends TrendRankingItem {
  tradeDate: string;
  index?: {
    id: string;
    code: string;
    name: string;
    officialCode?: string;
  };
}

// 指数趋势历史响应
export interface IndexTrendHistoryResponse {
  success: boolean;
  count: number;
  total: number;
  data: IndexTrendHistoryItem[];
}

// 指数详情
export interface IndexDetail {
  id: string;
  code: string;
  name: string;
  officialCode?: string;
  exchange?: string;
  isActive: boolean;
}

/**
 * 获取最新趋势排名
 * @param type 指数类型: 'indices' | 'sectors'，不传则默认返回 indices
 */
export async function getLatestRanking(type?: IndexType): Promise<TrendRankingResponse> {
  const indexType = type || INDEX_TYPE.INDICES;
  const url = `${API_BASE_URL}/trend-analysis/ranking/latest?type=${indexType}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取指定日期的趋势排名
 * @param date 日期
 * @param type 指数类型: 'indices' | 'sectors'，不传则默认返回 indices
 */
export async function getRankingByDate(date: string, type?: IndexType): Promise<TrendRankingByDateResponse> {
  const indexType = type || INDEX_TYPE.INDICES;
  const url = `${API_BASE_URL}/trend-analysis/ranking/by-date?date=${date}&type=${indexType}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 东财指数信息
 */
export interface EastmoneyIndex {
  id: string;
  code: string;
  name: string;
  officialCode?: string;
  eastmoneyCode: string;
  eastmoneyUrl: string;
  lastSyncDate?: string;
  gapDays?: number | null;
  suggestedLimit?: number;
  marketGroup?: 'asia' | 'cn_hk' | 'us_metal';
}

/**
 * 获取所有配置了东财数据源的指数
 * @param lmt 可选固定拉取期数（不传则按缺口动态计算）
 */
export async function getEastmoneyIndices(
  lmt?: number,
): Promise<{ success: boolean; count: number; data: EastmoneyIndex[] }> {
  const qs = typeof lmt === 'number' && lmt > 0 ? `?lmt=${lmt}` : '';
  const response = await fetch(`${API_BASE_URL}/indices/eastmoney-indices${qs}`);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 导入东财JSON数据
 */
export async function importEastmoneyJson(data: object, indexId?: string): Promise<{
  success: boolean;
  message: string;
  indexId?: string;
  indexName?: string;
  indexCode?: string;
  total: number;
  imported: number;
  skipped: number;
  dateRange?: { start: string; end: string };
}> {
  const response = await fetch(`${API_BASE_URL}/indices/import-eastmoney-json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data, indexId }),
  });
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 根据代码查询指数详情
 */
export async function getIndexByCode(code: string): Promise<IndexDetail | null> {
  const response = await fetch(`${API_BASE_URL}/indices/by-code/${encodeURIComponent(code)}`);
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  const data = await response.json();
  // 如果返回的是成功响应包装格式
  if (data && typeof data === 'object' && 'success' in data) {
    return data.success ? data : null;
  }
  // 直接返回指数对象
  return data;
}

/**
 * 根据官方代码查询指数详情
 */
export async function getIndexByOfficialCode(officialCode: string): Promise<IndexDetail | null> {
  const response = await fetch(`${API_BASE_URL}/indices/by-official-code/${encodeURIComponent(officialCode)}`);
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  const data = await response.json();
  // 如果返回的是成功响应包装格式
  if (data && typeof data === 'object' && 'success' in data) {
    return data.success ? data : null;
  }
  // 直接返回指数对象
  return data;
}

/**
 * 获取指定指数的趋势历史数据
 */
export async function getIndexTrendHistory(
  indexId: string,
  limit: number = 20,
  offset: number = 0,
): Promise<IndexTrendHistoryResponse> {
  const response = await fetch(
    `${API_BASE_URL}/trend-analysis/${encodeURIComponent(indexId)}?limit=${limit}&offset=${offset}`,
  );
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取所有指数列表
 */
export async function getIndices(): Promise<IndexItem[]> {
  const response = await fetch(`${API_BASE_URL}/indices`);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  const data = await response.json();
  // 如果返回的是数组直接返回，如果是包装格式则取 data 字段
  return Array.isArray(data) ? data : data.data || [];
}

/**
 * 创建新指数
 */
export async function createIndex(formData: IndexFormData): Promise<IndexItem> {
  const response = await fetch(`${API_BASE_URL}/indices`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(formData),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `创建失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 更新指数信息
 */
export async function updateIndex(id: string, formData: IndexFormData): Promise<IndexItem> {
  const response = await fetch(`${API_BASE_URL}/indices/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(formData),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `更新失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 删除指数
 */
export async function deleteIndex(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/indices/${id}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `删除失败: ${response.status}`);
  }
}

/**
 * 同步指数数据
 */
export async function syncIndexData(id: string): Promise<IndexSyncResult> {
  const response = await fetch(`${API_BASE_URL}/indices/${id}/sync`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `同步失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取指数历史交易数据
 * @param indexId 指数ID
 * @param limit 限制条数（向后兼容，不传则使用分页）
 * @param startDate 开始日期
 * @param endDate 结束日期
 * @param page 页码（从1开始，启用后端分页）
 * @param pageSize 每页条数（启用后端分页）
 */
export async function getIndexHistory(
  indexId: string,
  limit: number = 100,
  startDate?: string,
  endDate?: string,
  page?: number,
  pageSize?: number,
): Promise<IndexHistoryResponse> {
  let url = `${API_BASE_URL}/indices/${encodeURIComponent(indexId)}/history?limit=${limit}`;
  if (startDate) url += `&startDate=${startDate}`;
  if (endDate) url += `&endDate=${endDate}`;
  if (page !== undefined) url += `&page=${page}`;
  if (pageSize !== undefined) url += `&pageSize=${pageSize}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 删除单条历史数据
 */
export async function deleteHistoryItem(
  indexId: string,
  historyId: string,
): Promise<{ success: boolean; message: string }> {
  const response = await fetch(
    `${API_BASE_URL}/indices/${encodeURIComponent(indexId)}/history/${encodeURIComponent(historyId)}`,
    {
      method: 'DELETE',
    },
  );
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `删除失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 按日期范围删除历史数据
 */
export async function deleteHistoryByDateRange(
  indexId: string,
  startDate: string,
  endDate: string,
): Promise<{ success: boolean; message: string; deletedCount: number }> {
  const url = `${API_BASE_URL}/indices/${encodeURIComponent(indexId)}/history?startDate=${startDate}&endDate=${endDate}`;
  const response = await fetch(url, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `删除失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取所有 Cron 配置
 */
export async function getCronConfigs(): Promise<CronConfig[]> {
  const response = await fetch(`${API_BASE_URL}/admin/cron-configs`);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 更新 Cron 配置
 */
export async function updateCronConfig(
  taskName: string,
  data: Partial<CronConfig>,
): Promise<CronConfig> {
  const response = await fetch(`${API_BASE_URL}/admin/cron-configs/${taskName}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `更新失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 切换 Cron 任务启用状态
 */
export async function toggleCronConfig(taskName: string): Promise<CronConfig> {
  const response = await fetch(`${API_BASE_URL}/admin/cron-configs/${taskName}/toggle`, {
    method: 'PATCH',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `切换失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 立即执行一次 Cron 任务
 */
export async function runCronTaskOnce(
  taskName: string,
): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/admin/cron-configs/${taskName}/run`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `执行失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取 Cron 任务运行状态
 */
export async function getCronJobStatus(
  taskName: string,
): Promise<{ running: boolean; nextRun?: Date }> {
  const response = await fetch(`${API_BASE_URL}/admin/cron-configs/${taskName}/status`);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取指数的MA数据
 */
export async function getMovingAverages(
  indexId: string,
  limit: number = 100,
  page?: number,
  pageSize?: number,
): Promise<MovingAverageResponse> {
  let url = `${API_BASE_URL}/moving-averages/${encodeURIComponent(indexId)}?limit=${limit}`;
  if (page !== undefined) url += `&page=${page}`;
  if (pageSize !== undefined) url += `&pageSize=${pageSize}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 删除单条MA数据
 */
export async function deleteMovingAverage(id: string): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/moving-averages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `删除失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取指数的趋势分析数据
 */
export async function getTrendAnalysis(
  indexId: string,
  limit: number = 20,
  offset: number = 0,
  page?: number,
  pageSize?: number,
): Promise<TrendAnalysisResponse> {
  let url = `${API_BASE_URL}/trend-analysis/${encodeURIComponent(indexId)}?limit=${limit}&offset=${offset}`;
  if (page !== undefined) url += `&page=${page}`;
  if (pageSize !== undefined) url += `&pageSize=${pageSize}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 删除单条趋势分析数据
 */
export async function deleteTrendAnalysis(id: string): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/trend-analysis/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `删除失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 批量重新同步所有指数数据
 */
export async function bulkResync(data: {
  startDate: string;
  endDate: string;
  type?: string;
  onlyActive?: string;
}): Promise<{ success: boolean; message: string; data?: any }> {
  const response = await fetch(`${API_BASE_URL}/indices/resync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `批量同步失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 更新东财 Cookie
 */
export async function updateEastmoneyCookie(cookie: string): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/indices/eastmoney/cookie`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookie }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `Cookie更新失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 批量计算所有指数的MA数据
 */
export async function calculateAllMA(type?: string): Promise<{
  success: boolean;
  total: number;
  successCount: number;
  failedCount: number;
}> {
  const url = type ? `${API_BASE_URL}/moving-averages/calculate-all?type=${type}` : `${API_BASE_URL}/moving-averages/calculate-all`;
  const response = await fetch(url, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `MA计算失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 批量重新计算所有指数的最近N个交易日MA数据
 */
export async function recalculateRecentAllMA(days: number, type?: string): Promise<{
  success: boolean;
  total: number;
  successCount: number;
  failedCount: number;
}> {
  const url = type 
    ? `${API_BASE_URL}/moving-averages/recalculate-recent-all?days=${days}&type=${type}`
    : `${API_BASE_URL}/moving-averages/recalculate-recent-all?days=${days}`;
  const response = await fetch(url, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `MA重算失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 执行增量趋势分析
 */
export async function analyzeIncremental(type?: string): Promise<{
  success: boolean;
  total: number;
}> {
  const url = type ? `${API_BASE_URL}/trend-analysis/analyze-incremental?type=${type}` : `${API_BASE_URL}/trend-analysis/analyze-incremental`;
  const response = await fetch(url, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `趋势分析失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 按日期范围重新计算趋势分析
 */
export async function recalculateTrend(data: {
  startDate: string;
  endDate: string;
  type?: string;
}): Promise<{ success: boolean; total: number; message?: string }> {
  const response = await fetch(`${API_BASE_URL}/trend-analysis/recalculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `趋势重算失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 多条件查询趋势分析数据（支持分页）
 * @param indexId 可选，指数ID
 * @param tradeDate 可选，交易日（精确匹配某一天）
 * @param page 页码
 * @param pageSize 每页条数
 * @param sortByDeviation 可选，是否按偏离率从高到低排序
 */
export async function queryTrendAnalysis(params?: {
  indexId?: string;
  tradeDate?: string;
  page?: number;
  pageSize?: number;
  sortByDeviation?: boolean;
}): Promise<{
  success: boolean;
  count: number;
  total: number;
  data: any[];
}> {
  let url = `${API_BASE_URL}/trend-analysis?`;
  if (params) {
    if (params.indexId) url += `indexId=${params.indexId}&`;
    if (params.tradeDate) url += `tradeDate=${params.tradeDate}&`;
    if (params.page !== undefined) url += `page=${params.page}&`;
    if (params.pageSize !== undefined) url += `pageSize=${params.pageSize}&`;
    if (params.sortByDeviation !== undefined) url += `sortByDeviation=${params.sortByDeviation}&`;
  }
  
  const response = await fetch(url);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `查询失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取最新动态趋势数据
 * @param type 指数类型: 'indices' | 'sectors'
 */
export async function getLatestDynamicTrend(type?: IndexType): Promise<{
  success: boolean;
  calculationTime: string;
  totalCount: number;
  data: any[];
}> {
  const indexType = type || INDEX_TYPE.INDICES;
  const url = `${API_BASE_URL}/dynamic-trend/latest?type=${indexType}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 手动触发动态趋势计算
 */
export async function triggerDynamicTrendCalculation(): Promise<{
  success: boolean;
  message: string;
}> {
  const response = await fetch(`${API_BASE_URL}/dynamic-trend/calculate`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `计算失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 获取参与K线形态计算的指数列表
 */
export async function getKlinePatternIndices(): Promise<{
  success: boolean;
  count: number;
  data: IndexItem[];
}> {
  const response = await fetch(`${API_BASE_URL}/indices/kline-pattern-participants`);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return response.json();
}

/**
 * 按条件查询K线形态数据（支持分页）
 */
export async function queryKLinePatterns(params?: QueryPatternParams): Promise<KLinePatternResponse> {
  let url = `${API_BASE_URL}/kline-patterns/query?`;
  if (params) {
    if (params.indexId) url += `indexId=${params.indexId}&`;
    if (params.startDate) url += `startDate=${params.startDate}&`;
    if (params.endDate) url += `endDate=${params.endDate}&`;
    if (params.isRealtime !== undefined) url += `isRealtime=${params.isRealtime}&`;
    if (params.trendState) url += `trendState=${params.trendState}&`;
    if (params.patternName) url += `patternName=${encodeURIComponent(params.patternName)}&`;
    if (params.signal) url += `signal=${params.signal}&`;
    if (params.marketPosition) url += `marketPosition=${params.marketPosition}&`;
    if (params.page !== undefined) url += `page=${params.page}&`;
    if (params.pageSize !== undefined) url += `pageSize=${params.pageSize}&`;
  }
  
  // 移除末尾的 '&' 如果存在
  if (url.endsWith('&')) {
    url = url.slice(0, -1);
  }
  
  const response = await fetch(url);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `查询失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 批量计算K线形态（用于验证）
 */
export async function calculateKLinePatternVerify(params: {
  tradeDate?: string;
  indexId?: string;
  indexIds?: string[];
  saveToDb?: boolean;
}): Promise<{
  success: boolean;
  message: string;
  data: any[];
  total: number;
}> {
  const response = await fetch(`${API_BASE_URL}/kline-patterns/calculate-verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `计算失败: ${response.status}`);
  }
  return response.json();
}

/**
 * 修改当前登录用户密码（需登录；Authorization 由全局 fetch 拦截器自动附加）
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const msg = Array.isArray(error.message) ? error.message.join('；') : error.message;
    throw new Error(msg || `修改失败: ${response.status}`);
  }
  return response.json();
}

/** 通知配置接口类型 */
export interface NotificationConfigData {
  id: string;
  channel: string;
  webhookUrl: string;
  signSecret: string | null;
  enabled: boolean;
}

/** 获取通知渠道配置 */
export async function getNotificationConfig(): Promise<{ config: NotificationConfigData | null }> {
  const response = await fetch(`${API_BASE_URL}/admin/notification-config`);
  if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
  return response.json();
}

/** 保存通知渠道配置 */
export async function saveNotificationConfig(
  webhookUrl: string,
  signSecret: string | null,
  enabled: boolean,
): Promise<{ config: NotificationConfigData }> {
  const response = await fetch(`${API_BASE_URL}/admin/notification-config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ webhookUrl, signSecret, enabled }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const msg = Array.isArray(error.message) ? error.message.join('；') : error.message;
    throw new Error(msg || `保存失败: ${response.status}`);
  }
  return response.json();
}

/** 发送测试消息到飞书群 */
export async function sendNotificationTest(): Promise<{ success: boolean; message: string }> {
  const response = await fetch(`${API_BASE_URL}/admin/notification-config/test`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const msg = Array.isArray(error.message) ? error.message.join('；') : error.message;
    throw new Error(msg || `测试失败: ${response.status}`);
  }
  return response.json();
}

export type SignalSession = 'post_close' | 'pre_market' | 'all' | 'intraday';

export interface TradeSignalItem {
  indexId: string;
  indexCode: string;
  indexName: string;
  category: 'broad' | 'sector' | 'overseas';
  tradeDate: string;
  closePrice: number | null;
  action: 'buy' | 'sell';
  tier: 'S' | 'A';
  score: number;
  comboTag: string;
  reasons: string[];
  stateKey: string;
  stateLabel: string;
  matchedPattern: {
    tradeDate: string;
    patternType: string;
    patternName: string;
    signal: 'buy' | 'sell' | 'neutral';
    confidence: number;
  } | null;
  supportLevel?: number | null;
  supportLabel?: string | null;
  supportDate?: string | null;
  resistanceLevel?: number | null;
  resistanceLabel?: string | null;
  resistanceDate?: string | null;
  etf: { code: string; name: string } | null;
  upgradedFromA?: boolean;
  quoteSource?: 'index_live' | 'etf_proxy';
  proxyEtfCode?: string;
  upsidePct?: number | null;
  downsidePct?: number | null;
  riskRewardRatio?: number | null;
}

export interface TradeSignalScanResult {
  tradeDate: string;
  session: SignalSession;
  scannedCount: number;
  suppressedCount: number;
  buys: TradeSignalItem[];
  sells: TradeSignalItem[];
  macroWeather: {
    mood: 'warm' | 'neutral' | 'tight';
    moodLabel: string;
    positionAdvice: string;
    headline: string;
    asOfDate: string;
    highlights: string[];
  };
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

export interface EtfMappingRow {
  indexId: string;
  code: string;
  officialCode: string | null;
  name: string;
  category: 'broad' | 'sector' | 'overseas';
  participateInKlinePattern: boolean;
  etf: { code: string; name: string } | null;
  isCustomEtf: boolean;
}

export async function getTradeSignalPreview(params?: {
  date?: string;
  session?: SignalSession;
}): Promise<{ success: boolean; data: TradeSignalScanResult }> {
  const sp = new URLSearchParams();
  if (params?.date) sp.set('date', params.date);
  if (params?.session) sp.set('session', params.session);
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  const response = await fetch(`${API_BASE_URL}/trade-signals/preview${qs}`);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `获取信号失败: ${response.status}`);
  }
  return response.json();
}

export async function notifyTradeSignalsNow(params?: {
  date?: string;
  session?: SignalSession;
}): Promise<{ success: boolean; message: string; data: TradeSignalScanResult }> {
  const response = await fetch(`${API_BASE_URL}/trade-signals/notify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params || {}),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const msg = Array.isArray(error.message) ? error.message.join('；') : error.message;
    throw new Error(msg || `推送失败: ${response.status}`);
  }
  return response.json();
}

export async function getTradeSignalEtfMappings(): Promise<{
  success: boolean;
  total: number;
  data: EtfMappingRow[];
}> {
  const response = await fetch(`${API_BASE_URL}/trade-signals/etf-mappings`);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `获取ETF映射失败: ${response.status}`);
  }
  return response.json();
}

export async function updateTradeSignalEtfMapping(
  indexId: string,
  payload: { etfCode?: string; etfName?: string },
): Promise<{ success: boolean; data: { indexId: string; etf: { code: string; name: string } | null } }> {
  const response = await fetch(`${API_BASE_URL}/trade-signals/etf-mappings/${indexId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `保存失败: ${response.status}`);
  }
  return response.json();
}
