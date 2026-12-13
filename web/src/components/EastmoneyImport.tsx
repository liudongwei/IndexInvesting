import { useState, useEffect, useMemo } from 'react';
import {
  getEastmoneyIndices,
  importEastmoneyJson,
  type EastmoneyIndex,
} from '../services/api';

type LimitOption = 'auto' | 10 | 30 | 60 | 120;

const MARKET_GROUP_LABEL: Record<string, { text: string; cls: string }> = {
  asia: { text: '亚太', cls: 'bg-indigo-50 text-indigo-700' },
  cn_hk: { text: 'A股·港股', cls: 'bg-slate-100 text-slate-700' },
  us_metal: { text: '美股·贵金属', cls: 'bg-amber-50 text-amber-700' },
};

export function EastmoneyImport() {
  const [indices, setIndices] = useState<EastmoneyIndex[]>([]);
  const [loading, setLoading] = useState(false);
  const [limitMode, setLimitMode] = useState<LimitOption>('auto');
  const [onlyLagging, setOnlyLagging] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<EastmoneyIndex | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [result, setResult] = useState<{
    success: boolean;
    message: string;
    imported?: number;
    skipped?: number;
    total?: number;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [eastmoneyWindow, setEastmoneyWindow] = useState<Window | null>(null);

  const loadIndices = async (mode: LimitOption = limitMode) => {
    setLoading(true);
    try {
      const response = await getEastmoneyIndices(mode === 'auto' ? undefined : mode);
      if (response.success) {
        setIndices(response.data);
        setSelectedIndex((prev) =>
          prev ? response.data.find((i) => i.id === prev.id) ?? null : null,
        );
      }
    } catch (err) {
      console.error('加载指数列表失败:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadIndices(limitMode);
  }, [limitMode]);

  // 统计与筛选（落后天数越大的排在越前面）
  const { displayedIndices, laggingCount, freshCount } = useMemo(() => {
    const isLagging = (item: EastmoneyIndex) =>
      item.gapDays === null || item.gapDays === undefined || item.gapDays > 3;

    let lag = 0;
    let fresh = 0;
    for (const item of indices) {
      if (isLagging(item)) lag++;
      else fresh++;
    }

    const list = (onlyLagging ? indices.filter(isLagging) : [...indices]).sort((a, b) => {
      const ga = a.gapDays ?? 9999;
      const gb = b.gapDays ?? 9999;
      if (gb !== ga) return gb - ga;
      return a.code.localeCompare(b.code);
    });

    return { displayedIndices: list, laggingCount: lag, freshCount: fresh };
  }, [indices, onlyLagging]);

  // 打开东财网页（小窗口方式）
  const openEastmoneyPage = (url: string) => {
    if (eastmoneyWindow && !eastmoneyWindow.closed) {
      eastmoneyWindow.close();
    }

    const screenWidth = window.screen.width;
    const screenHeight = window.screen.height;
    const windowWidth = Math.floor(screenWidth / 2);
    const windowHeight = Math.floor(screenHeight / 4);
    const left = screenWidth - windowWidth - 50;
    const top = 50;

    const newWindow = window.open(
      url,
      '东财数据',
      `width=${windowWidth},height=${windowHeight},left=${left},top=${top},resizable=yes,scrollbars=yes,status=no`,
    );

    if (newWindow) {
      setEastmoneyWindow(newWindow);
    } else {
      alert('浏览器阻止了弹出窗口，请允许此网站的弹窗权限');
    }
  };

  // 提交 JSON 数据（支持单个 JSON 对象或 JSON 数组批量导入）
  const handleSubmit = async () => {
    if (!jsonText.trim()) {
      setResult({ success: false, message: '请输入JSON数据' });
      return;
    }

    setSubmitting(true);
    setResult(null);

    try {
      const parsed = JSON.parse(jsonText);

      if (Array.isArray(parsed)) {
        let ok = 0;
        let totalImported = 0;
        let totalSkipped = 0;
        let totalRows = 0;
        const errors: string[] = [];

        for (const item of parsed) {
          const resp = await importEastmoneyJson(item);
          if (resp.success) {
            ok++;
            totalImported += resp.imported || 0;
            totalSkipped += resp.skipped || 0;
            totalRows += resp.total || 0;
          } else {
            errors.push(resp.message);
          }
        }

        setResult({
          success: errors.length === 0,
          message:
            errors.length === 0
              ? `批量导入完成：成功 ${ok}/${parsed.length} 只指数`
              : `批量导入部分失败：成功 ${ok}/${parsed.length}，错误：${errors.slice(0, 2).join('；')}`,
          imported: totalImported,
          skipped: totalSkipped,
          total: totalRows,
        });
        if (ok > 0) {
          setJsonText('');
          loadIndices();
        }
        return;
      }

      const response = await importEastmoneyJson(parsed, selectedIndex?.id);
      setResult({
        success: response.success,
        message: response.message,
        imported: response.imported,
        skipped: response.skipped,
        total: response.total,
      });

      if (response.success) {
        setJsonText('');
        loadIndices();
      }
    } catch (err) {
      setResult({
        success: false,
        message: err instanceof Error ? err.message : '提交失败',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '未同步';
    if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr.slice(0, 10);
    const date = new Date(dateStr);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };

  const renderGapBadge = (gapDays?: number | null) => {
    if (gapDays === null || gapDays === undefined) {
      return (
        <span className="px-1.5 py-0.5 text-xs rounded bg-red-100 text-red-700 font-medium">
          未同步
        </span>
      );
    }
    if (gapDays <= 3) {
      return (
        <span className="px-1.5 py-0.5 text-xs rounded bg-emerald-100 text-emerald-700">
          最新
        </span>
      );
    }
    if (gapDays <= 10) {
      return (
        <span className="px-1.5 py-0.5 text-xs rounded bg-amber-100 text-amber-800 font-medium">
          落后 {gapDays} 天
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 text-xs rounded bg-red-100 text-red-700 font-medium">
        落后 {gapDays} 天
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-7xl mx-auto">
        {/* 标题与控制栏 */}
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">东财数据导入</h1>
            <p className="text-sm text-gray-500 mt-1">
              本机自动同步兜底页：支持按缺口动态计算拉取期数，避免漏同步超过 10 期导致历史断档
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-gray-200 text-sm">
              <span className="text-gray-600">链接期数：</span>
              <select
                value={String(limitMode)}
                onChange={(e) => {
                  const v = e.target.value;
                  setLimitMode(v === 'auto' ? 'auto' : (Number(v) as LimitOption));
                }}
                className="text-sm font-medium text-blue-700 bg-transparent focus:outline-none cursor-pointer"
              >
                <option value="auto">自动按缺口计算（推荐）</option>
                <option value="10">固定 10 期</option>
                <option value="30">固定 30 期</option>
                <option value="60">固定 60 期</option>
                <option value="120">固定 120 期</option>
              </select>
            </div>
            <button
              onClick={() => loadIndices()}
              disabled={loading}
              className="px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              {loading ? '刷新中...' : '刷新状态'}
            </button>
          </div>
        </div>

        {/* 统计概览条 */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="bg-white rounded-lg border border-gray-200 px-4 py-3 flex items-center justify-between">
            <span className="text-sm text-gray-500">东财源总指数</span>
            <span className="text-xl font-bold text-gray-900">{indices.length}</span>
          </div>
          <div className="bg-white rounded-lg border border-gray-200 px-4 py-3 flex items-center justify-between">
            <span className="text-sm text-gray-500">落后待补（&gt;3天）</span>
            <span
              className={`text-xl font-bold ${laggingCount > 0 ? 'text-red-600' : 'text-emerald-600'}`}
            >
              {laggingCount}
            </span>
          </div>
          <div className="bg-white rounded-lg border border-gray-200 px-4 py-3 flex items-center justify-between">
            <span className="text-sm text-gray-500">近期已同步</span>
            <span className="text-xl font-bold text-emerald-600">{freshCount}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* 左侧：指数列表 */}
          <div className="lg:col-span-7 bg-white rounded-lg shadow border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <h2 className="font-semibold text-gray-700">
                指数列表 ({displayedIndices.length})
              </h2>
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyLagging}
                  onChange={(e) => setOnlyLagging(e.target.checked)}
                  className="rounded border-gray-300 text-blue-600"
                />
                仅看落后待补
              </label>
            </div>
            <div className="max-h-[480px] overflow-y-auto">
              {loading ? (
                <div className="p-6 text-center text-gray-500 text-sm">加载中...</div>
              ) : displayedIndices.length === 0 ? (
                <div className="p-6 text-center text-gray-500 text-sm">
                  {onlyLagging ? '所有东财指数均已同步至最新交易日' : '暂无配置东财数据源的指数'}
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">名称</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">分组</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">最新交易日</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500">状态</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedIndices.map((index) => {
                      const groupInfo =
                        MARKET_GROUP_LABEL[index.marketGroup || 'cn_hk'] ||
                        MARKET_GROUP_LABEL.cn_hk;
                      const effectiveLmt =
                        limitMode === 'auto' ? index.suggestedLimit ?? 10 : limitMode;
                      return (
                        <tr
                          key={index.id}
                          className={`border-t border-gray-100 cursor-pointer hover:bg-gray-50 ${
                            selectedIndex?.id === index.id ? 'bg-blue-50' : ''
                          }`}
                          onClick={() => setSelectedIndex(index)}
                        >
                          <td className="px-3 py-2">
                            <div className="font-medium text-gray-900">{index.name}</div>
                            <div className="text-xs text-gray-400 font-mono">{index.code}</div>
                          </td>
                          <td className="px-3 py-2">
                            <span className={`px-1.5 py-0.5 text-xs rounded ${groupInfo.cls}`}>
                              {groupInfo.text}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-600 text-xs font-mono">
                            {formatDate(index.lastSyncDate)}
                          </td>
                          <td className="px-3 py-2">{renderGapBadge(index.gapDays)}</td>
                          <td className="px-3 py-2 text-center">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedIndex(index);
                                openEastmoneyPage(index.eastmoneyUrl);
                              }}
                              className="text-blue-600 hover:text-blue-800 text-xs font-medium underline"
                              title={`拉取最近 ${effectiveLmt} 期 K 线`}
                            >
                              打开东财 ({effectiveLmt}期)
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 右侧：数据导入 */}
          <div className="lg:col-span-5 bg-white rounded-lg shadow border border-gray-200 overflow-hidden">
            <div className="px-4 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
              <h2 className="font-semibold text-gray-700">手工 JSON 导入</h2>
              {selectedIndex && (
                <button
                  onClick={() => setSelectedIndex(null)}
                  className="text-xs text-gray-500 hover:text-gray-700"
                >
                  切回自动识别
                </button>
              )}
            </div>
            <div className="p-4 space-y-4">
              {selectedIndex ? (
                <div className="p-3 bg-blue-50 rounded-lg border border-blue-100">
                  <div className="text-sm font-medium text-blue-900">
                    当前选择：{selectedIndex.name} ({selectedIndex.code})
                  </div>
                  <div className="text-xs text-blue-700 mt-1">
                    东财代码：{selectedIndex.eastmoneyCode} · 建议拉取：
                    {selectedIndex.suggestedLimit ?? 10} 期
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-100 text-sm text-emerald-800">
                  <div className="font-medium mb-1">自动识别模式（支持单条或数组批量导入）</div>
                  <div className="text-xs text-emerald-700">
                    系统自动从 JSON 的 market.code 匹配对应指数；粘贴 JSON 数组可一次导入多只。
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  JSON 数据
                </label>
                <textarea
                  value={jsonText}
                  onChange={(e) => setJsonText(e.target.value)}
                  placeholder={`粘贴东财接口响应 JSON（单个对象 {...} 或数组 [{...}, {...}]）`}
                  className="w-full h-52 px-3 py-2 border border-gray-300 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                  disabled={submitting}
                />
              </div>

              <button
                onClick={handleSubmit}
                disabled={submitting || !jsonText.trim()}
                className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {submitting
                  ? '提交中...'
                  : !jsonText.trim()
                  ? '请粘贴 JSON 数据'
                  : selectedIndex
                  ? `导入到 ${selectedIndex.name}`
                  : '自动识别并导入'}
              </button>

              {result && (
                <div
                  className={`p-3 rounded-lg text-sm ${
                    result.success
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-red-50 text-red-800 border border-red-200'
                  }`}
                >
                  <div className="font-medium">
                    {result.success ? '导入成功' : '导入失败'}
                  </div>
                  <div className="mt-1 text-xs">{result.message}</div>
                  {result.success && result.total !== undefined && (
                    <div className="mt-2 text-xs font-mono">
                      总计：{result.total} 条 | 新增：{result.imported} 条 | 跳过：{result.skipped} 条
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 本机自动同步说明 */}
        <div className="mt-6 p-4 bg-white rounded-lg border border-gray-200 text-xs text-gray-600">
          <p className="font-semibold text-gray-800 mb-1.5">本机全自动慢速错峰同步（免手工复制粘贴）</p>
          <p className="leading-relaxed">
            本机已配置 Windows 计划任务按市场错峰运行{' '}
            <code className="px-1.5 py-0.5 bg-gray-100 rounded text-gray-800">
              scripts/sync-eastmoney-local.js
            </code>
            （14:45 亚太 / 15:25 A股与港股 / 06:30 美股与贵金属），自动按缺口计算拉取期数、单线程 12~20 秒随机拟人间隔、连续 2 次异常自动熔断。如需随时手动一键补齐，直接运行项目下的{' '}
            <code className="px-1.5 py-0.5 bg-gray-100 rounded text-gray-800">
              scripts/run-eastmoney-sync.bat
            </code>
            即可。
          </p>
        </div>
      </div>
    </div>
  );
}
