import { useState, useEffect } from 'react';
import type { IndexItem } from '../types/index';
import { getKlinePatternIndices, calculateKLinePatternVerify } from '../services/api';
import {
  PatternMiniKLineModal,
  type MiniCandle,
  type PatternPreviewTarget,
} from './PatternMiniKLineModal';

interface CalculateResult {
  indexId: string;
  indexName: string;
  indexCode?: string;
  officialCode?: string;
  tradeDate: string;
  success: boolean;
  savedToDb?: boolean;
  trendState?: 'uptrend' | 'downtrend' | 'sideways' | 'unknown';
  trendScore?: number;
  marketPosition?: 'top' | 'bottom' | 'up' | 'down' | 'flat' | 'unknown';
  positionDescription?: string;
  primaryPattern?: {
    patternType: string;
    patternName: string;
    confidence: number;
    signal: 'buy' | 'sell' | 'neutral';
    supportLevel?: number;
    supportSource?: string;
    supportLabel?: string;
    supportDate?: string;
    resistanceLevel?: number;
    resistanceSource?: string;
    resistanceLabel?: string;
    resistanceDate?: string;
  } | null;
  allPatterns?: Array<{
    patternType: string;
    patternName: string;
    confidence: number;
    signal: 'buy' | 'sell' | 'neutral';
    description?: string;
    metadata?: {
      supportLevel?: number;
      supportSource?: string;
      supportLabel?: string;
      supportDate?: string;
      resistanceLevel?: number;
      resistanceSource?: string;
      resistanceLabel?: string;
      resistanceDate?: string;
      [key: string]: any;
    };
  }>;
  recentCandles?: MiniCandle[];
  error?: string;
  message?: string;
}

export function KLinePatternVerification() {
  const [indices, setIndices] = useState<IndexItem[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<string[]>([]);
  const [tradeDate, setTradeDate] = useState<string>('');
  const [saveToDb, setSaveToDb] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<CalculateResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<PatternPreviewTarget | null>(null);

  // 加载参与K线形态计算的指数列表
  const loadIndices = async () => {
    try {
      const response = await getKlinePatternIndices();
      setIndices(response.data);
    } catch (err) {
      console.error('加载指数列表失败:', err);
      setError('加载指数列表失败');
    }
  };

  useEffect(() => {
    loadIndices();
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setTradeDate(dateStr);
  }, []);

  // 处理全选/取消全选
  const handleSelectAll = () => {
    if (selectedIndices.length === indices.length) {
      setSelectedIndices([]);
    } else {
      setSelectedIndices(indices.map((idx) => idx.id));
    }
  };

  // 处理单个选择
  const handleSelectIndex = (indexId: string) => {
    if (selectedIndices.includes(indexId)) {
      setSelectedIndices(selectedIndices.filter((id) => id !== indexId));
    } else {
      setSelectedIndices([...selectedIndices, indexId]);
    }
  };

  // 执行计算
  const handleCalculate = async () => {
    if (!tradeDate) {
      setError('请选择交易日期');
      return;
    }

    if (selectedIndices.length === 0) {
      setError('请至少选择一个指数');
      return;
    }

    setLoading(true);
    setError(null);
    setResults([]);

    try {
      const data = await calculateKLinePatternVerify({
        tradeDate,
        indexIds: selectedIndices,
        saveToDb,
      });

      if (data.success) {
        setResults(data.data);
      } else {
        setError(data.message || '计算失败');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '计算失败');
    } finally {
      setLoading(false);
    }
  };

  // A股标准红涨绿跌：上升趋势=红，下降趋势=绿
  const getTrendStateConfig = (state?: string) => {
    switch (state) {
      case 'uptrend':
        return { text: '上升趋势', className: 'bg-red-100 text-red-800' };
      case 'downtrend':
        return { text: '下降趋势', className: 'bg-green-100 text-green-800' };
      case 'sideways':
        return { text: '横盘趋势', className: 'bg-gray-100 text-gray-700' };
      default:
        return { text: state || '未知', className: 'bg-gray-100 text-gray-500' };
    }
  };

  // 市场阶段位置（A股标准红涨绿跌）
  const getMarketPositionConfig = (pos?: string) => {
    switch (pos) {
      case 'top':
        return { text: '顶部区', className: 'bg-amber-100 text-amber-800' };
      case 'bottom':
        return { text: '底部区', className: 'bg-sky-100 text-sky-800' };
      case 'up':
        return { text: '上涨中段', className: 'bg-red-100 text-red-800' };
      case 'down':
        return { text: '下跌中段', className: 'bg-green-100 text-green-800' };
      case 'flat':
        return { text: '横盘中段', className: 'bg-gray-100 text-gray-700' };
      default:
        return { text: '未知', className: 'bg-gray-100 text-gray-500' };
    }
  };

  // 买卖信号（A股标准：看涨=红，看跌=绿）
  const getSignalConfig = (signal: string) => {
    switch (signal) {
      case 'buy':
        return { text: '看涨', className: 'bg-red-100 text-red-800' };
      case 'sell':
        return { text: '看跌', className: 'bg-green-100 text-green-800' };
      case 'neutral':
        return { text: '中性', className: 'bg-gray-100 text-gray-700' };
      default:
        return { text: signal, className: 'bg-gray-100 text-gray-700' };
    }
  };

  // 安全格式化日期（避免 'YYYY-MM-DD' 被 UTC 解析跨天）
  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '-';
    if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
      return dateStr.slice(0, 10);
    }
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-gray-50">
      {/* 页面头部 */}
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">K线形态计算验证</h1>
            <p className="text-sm text-gray-500 mt-1">
              批量试算指定交易日的 K 线形态与趋势上下文，支持迷你 K 线图逐根核验
            </p>
          </div>
        </div>
      </header>

      {/* 主内容 */}
      <main className="max-w-7xl mx-auto px-4 py-6">
        {/* 控制面板 */}
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 mb-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                交易日期
              </label>
              <input
                type="date"
                value={tradeDate}
                onChange={(e) => setTradeDate(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex items-end">
              <button
                onClick={handleCalculate}
                disabled={loading || !tradeDate || selectedIndices.length === 0}
                className={`w-full px-4 py-2 text-white rounded-lg text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
                  saveToDb
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    计算中...
                  </span>
                ) : saveToDb ? (
                  `计算并覆盖写入库 (${selectedIndices.length} 个指数)`
                ) : (
                  `开始只读试算 (${selectedIndices.length} 个指数)`
                )}
              </button>
            </div>
          </div>

          {/* 落库模式开关 */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveToDb}
                onChange={(e) => setSaveToDb(e.target.checked)}
                className="w-4 h-4 text-amber-600 border-gray-300 rounded focus:ring-amber-500"
              />
              <span className="text-sm font-medium text-gray-800">
                覆盖写入数据库
              </span>
            </label>
            <span className="text-xs text-gray-500">
              {saveToDb
                ? '已开启写库：将用本次计算结果覆写该日静态记录；若无形态则自动清理该日残留旧记录'
                : '默认只读试算：不会修改或污染正式形态数据库，适合算法调试与回溯核验'}
            </span>
          </div>

          {/* 指数选择 */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-gray-700">
                选择指数（共 {indices.length} 个）
              </label>
              <button
                onClick={handleSelectAll}
                className="text-sm text-blue-600 hover:text-blue-700"
              >
                {selectedIndices.length === indices.length ? '取消全选' : '全选'}
              </button>
            </div>
            <div className="border border-gray-200 rounded-lg p-4 max-h-64 overflow-y-auto">
              {indices.length === 0 ? (
                <div className="text-center text-gray-500 py-4">暂无数据</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {indices.map((index) => (
                    <label
                      key={index.id}
                      className="flex items-center gap-2 p-2 rounded hover:bg-gray-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedIndices.includes(index.id)}
                        onChange={() => handleSelectIndex(index.id)}
                        className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                      />
                      <span className="text-sm text-gray-700">
                        {index.name} ({index.code})
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 错误提示 */}
          {error && (
            <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
              {error}
            </div>
          )}
        </div>

        {/* 计算结果 */}
        {results.length > 0 && (
          <div className="bg-white rounded-lg shadow-sm border border-gray-200">
            <div className="px-6 py-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">计算结果</h2>
                <p className="text-sm text-gray-500 mt-1">
                  成功: {results.filter((r) => r.success).length} / 失败:{' '}
                  {results.filter((r) => !r.success).length} / 检出形态:{' '}
                  {results.filter((r) => r.success && r.primaryPattern).length}
                </p>
              </div>
              <span className="text-xs text-gray-500">
                配色标准：A 股红涨绿跌（看涨/上升=红，看跌/下降=绿）
              </span>
            </div>

            <div className="divide-y divide-gray-200">
              {results.map((result, index) => (
                <div key={`${result.indexId}-${index}`} className="p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-medium text-gray-900">
                          {result.indexName}
                          {result.indexCode && (
                            <span className="ml-2 text-sm text-gray-500">({result.indexCode})</span>
                          )}
                        </h3>
                        {result.success && (
                          <span
                            className={`px-2 py-0.5 text-xs font-medium rounded-full ${
                              result.savedToDb
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {result.savedToDb ? '已写入库' : '只读试算'}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-gray-500 mt-1">
                        交易日: {formatDate(result.tradeDate)}
                      </p>
                      {result.message && (
                        <p
                          className={`text-xs mt-1 ${
                            result.message.includes('已按') || result.message.includes('实时')
                              ? 'text-amber-600 font-medium'
                              : 'text-gray-400'
                          }`}
                        >
                          {result.message}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {result.success &&
                        result.recentCandles &&
                        result.recentCandles.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewTarget({
                                indexName: result.indexName,
                                indexCode: result.indexCode,
                                tradeDate: formatDate(result.tradeDate),
                                trendState: result.trendState,
                                trendScore: result.trendScore,
                                marketPosition: result.marketPosition,
                                positionDescription: result.positionDescription,
                                primaryPattern: result.primaryPattern,
                                allPatterns: result.allPatterns,
                                recentCandles: result.recentCandles || [],
                              })
                            }
                            className="px-3 py-1 text-xs font-medium rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors"
                          >
                            看图核验 ({result.recentCandles.length}日K)
                          </button>
                        )}
                      <span
                        className={`px-3 py-1 text-xs font-medium rounded-full ${
                          result.success
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {result.success ? '成功' : '失败'}
                      </span>
                    </div>
                  </div>

                  {result.success ? (
                    <div className="space-y-4">
                      {/* 主要形态与趋势上下文 */}
                      <div
                        className={`rounded-lg p-4 ${
                          result.primaryPattern ? 'bg-blue-50/70 border border-blue-100' : 'bg-gray-50 border border-gray-200'
                        }`}
                      >
                        <h4
                          className={`text-sm font-medium mb-3 ${
                            result.primaryPattern ? 'text-blue-900' : 'text-gray-700'
                          }`}
                        >
                          {result.primaryPattern ? '主要形态' : '趋势与位置（当日无达标形态）'}
                        </h4>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                          <div>
                            <p className="text-xs text-gray-500">前置趋势</p>
                            <div className="flex items-center gap-1.5 mt-1">
                              <span
                                className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full ${
                                  getTrendStateConfig(result.trendState).className
                                }`}
                              >
                                {getTrendStateConfig(result.trendState).text}
                              </span>
                              {typeof result.trendScore === 'number' && (
                                <span className="text-xs text-gray-500">
                                  ({result.trendScore.toFixed(2)})
                                </span>
                              )}
                            </div>
                          </div>
                          <div>
                            <p className="text-xs text-gray-500">阶段位置</p>
                            <span
                              title={result.positionDescription}
                              className={`inline-block mt-1 px-2 py-0.5 text-xs font-medium rounded-full ${
                                getMarketPositionConfig(result.marketPosition).className
                              }`}
                            >
                              {getMarketPositionConfig(result.marketPosition).text}
                            </span>
                          </div>
                          <div>
                            <p className="text-xs text-gray-500">形态名称</p>
                            <p className="text-sm font-medium text-gray-900 mt-1">
                              {result.primaryPattern ? result.primaryPattern.patternName : '无'}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-gray-500">置信度</p>
                            {result.primaryPattern ? (
                              <div className="flex items-center gap-2 mt-1">
                                <div className="flex-1 w-20 bg-gray-200 rounded-full h-2">
                                  <div
                                    className="bg-blue-600 h-2 rounded-full"
                                    style={{ width: `${result.primaryPattern.confidence * 100}%` }}
                                  ></div>
                                </div>
                                <span className="text-sm text-gray-600">
                                  {(result.primaryPattern.confidence * 100).toFixed(1)}%
                                </span>
                              </div>
                            ) : (
                              <p className="text-sm text-gray-400 mt-1">-</p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-gray-500">信号</p>
                            {result.primaryPattern ? (
                              <span
                                className={`inline-block mt-1 px-2 py-0.5 text-xs font-medium rounded-full ${
                                  getSignalConfig(result.primaryPattern.signal).className
                                }`}
                              >
                                {getSignalConfig(result.primaryPattern.signal).text}
                              </span>
                            ) : (
                              <p className="text-sm text-gray-400 mt-1">-</p>
                            )}
                          </div>
                        </div>

                        {/* 主形态关键支撑/阻挡位 */}
                        {result.primaryPattern && (
                          <div className="mt-3 pt-3 border-t border-blue-200/70 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <div className="flex items-center justify-between bg-white/80 rounded-md px-3 py-2 border border-sky-100">
                              <span className="text-sky-700 font-medium">
                                支撑位
                                {result.primaryPattern.supportLabel && (
                                  <span className="ml-1.5 font-normal text-gray-500">
                                    ({result.primaryPattern.supportLabel}
                                    {result.primaryPattern.supportDate
                                      ? ` · ${result.primaryPattern.supportDate.slice(5, 10)}`
                                      : ''}
                                    )
                                  </span>
                                )}
                              </span>
                              <span className="font-mono font-semibold text-gray-900">
                                {typeof result.primaryPattern.supportLevel === 'number'
                                  ? result.primaryPattern.supportLevel.toFixed(2)
                                  : '—'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between bg-white/80 rounded-md px-3 py-2 border border-amber-100">
                              <span className="text-amber-700 font-medium">
                                阻挡位
                                {result.primaryPattern.resistanceLabel && (
                                  <span className="ml-1.5 font-normal text-gray-500">
                                    ({result.primaryPattern.resistanceLabel}
                                    {result.primaryPattern.resistanceDate
                                      ? ` · ${result.primaryPattern.resistanceDate.slice(5, 10)}`
                                      : ''}
                                    )
                                  </span>
                                )}
                              </span>
                              <span className="font-mono font-semibold text-gray-900">
                                {typeof result.primaryPattern.resistanceLevel === 'number'
                                  ? result.primaryPattern.resistanceLevel.toFixed(2)
                                  : '—'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 所有检测到的形态 */}
                      {result.allPatterns && result.allPatterns.length > 0 && (
                        <div>
                          <h4 className="text-sm font-medium text-gray-900 mb-2">
                            所有检测到的形态 ({result.allPatterns.length} 个)
                          </h4>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {result.allPatterns.map((pattern, pIndex) => {
                              const supportLevel = pattern.metadata?.supportLevel;
                              const resistanceLevel = pattern.metadata?.resistanceLevel;

                              return (
                                <div
                                  key={pIndex}
                                  className="border border-gray-200 rounded-lg p-3"
                                >
                                  <p className="text-xs text-gray-500">{pattern.patternType}</p>
                                  <p className="text-sm font-medium text-gray-900 mt-1">
                                    {pattern.patternName}
                                  </p>

                                  {/* 显示支撑位和阻挡位（含来源标签与波段日期） */}
                                  {(typeof supportLevel === 'number' ||
                                    typeof resistanceLevel === 'number' ||
                                    pattern.metadata?.supportLabel ||
                                    pattern.metadata?.resistanceLabel) && (
                                    <div className="mt-2 space-y-1">
                                      <div className="flex items-center justify-between text-xs gap-2">
                                        <span className="text-sky-600 font-medium truncate">
                                          支撑位
                                          {pattern.metadata?.supportLabel && (
                                            <span className="ml-1 font-normal text-gray-400">
                                              {pattern.metadata.supportLabel}
                                              {pattern.metadata?.supportDate
                                                ? ` ${pattern.metadata.supportDate.slice(5, 10)}`
                                                : ''}
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-mono text-gray-800 shrink-0">
                                          {typeof supportLevel === 'number'
                                            ? supportLevel.toFixed(2)
                                            : '—'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between text-xs gap-2">
                                        <span className="text-amber-600 font-medium truncate">
                                          阻挡位
                                          {pattern.metadata?.resistanceLabel && (
                                            <span className="ml-1 font-normal text-gray-400">
                                              {pattern.metadata.resistanceLabel}
                                              {pattern.metadata?.resistanceDate
                                                ? ` ${pattern.metadata.resistanceDate.slice(5, 10)}`
                                                : ''}
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-mono text-gray-800 shrink-0">
                                          {typeof resistanceLevel === 'number'
                                            ? resistanceLevel.toFixed(2)
                                            : '—'}
                                        </span>
                                      </div>
                                    </div>
                                  )}

                                  <div className="flex items-center justify-between mt-2">
                                    <span
                                      className={`px-2 py-0.5 text-xs font-medium rounded-full ${
                                        getSignalConfig(pattern.signal).className
                                      }`}
                                    >
                                      {getSignalConfig(pattern.signal).text}
                                    </span>
                                    <span className="text-xs text-gray-500">
                                      {(pattern.confidence * 100).toFixed(1)}%
                                    </span>
                                  </div>

                                  {pattern.description && (
                                    <p className="text-xs text-gray-600 mt-2 line-clamp-3">
                                      {pattern.description}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-sm text-red-600">{result.error}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* 20日迷你 K 线核验弹窗 */}
      <PatternMiniKLineModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}
