import { Component, ErrorInfo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BrokerageKLineChart, type FocusRequest } from './BrokerageKLineChart';
import {
  buildCleanBars,
  chgColorClass,
  fmtPrice,
  type ChartThemeMode,
  type KLineMarkerInput,
  type KLineTimeframe,
  type RawIndicatorsPayload,
} from '../utils/kline-utils';

// 项目约定：VITE_API_BASE_URL 生产=/api，开发=http://localhost:3000/api
const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';
const LAST_INDEX_KEY = 'indicators_last_index_id';
const THEME_STORAGE_KEY = 'kline_chart_theme';

interface Instrument {
  id: string;
  name: string;
  code?: string;
  officialCode?: string;
}

const SIGNAL_TYPE_LABEL: Record<string, string> = {
  macdGoldenCross: 'MACD金叉',
  macdDeathCross: 'MACD死叉',
  macdTopDivergence: 'MACD顶背离',
  macdBottomDivergence: 'MACD底背离',
  obvTopDivergence: 'OBV顶背离',
  obvBottomDivergence: 'OBV底背离',
  bollBandSqueeze: '带宽收缩',
  volumeSurge: '放量',
  volumeShrink: '缩量',
};

const SIGNAL_SHORT_MARKER: Record<string, string> = {
  macdGoldenCross: '金叉',
  macdDeathCross: '死叉',
  macdTopDivergence: '顶背',
  macdBottomDivergence: '底背',
  obvTopDivergence: 'OBV顶',
  obvBottomDivergence: 'OBV底',
  bollBandSqueeze: '收缩',
  volumeSurge: '放量',
  volumeShrink: '缩量',
};

// A股语义统一：多头暖红系、空头冷绿系、预警橙色、观望/震荡中性灰
const STATE_BADGE_CLASS: Record<string, string> = {
  trendHealthy: 'bg-red-50 text-red-700 border-red-200',
  trendStart: 'bg-rose-50 text-rose-700 border-rose-200',
  bullPullback: 'bg-amber-50 text-amber-700 border-amber-200',
  bottomZone: 'bg-sky-50 text-sky-700 border-sky-200',
  topWarning: 'bg-orange-50 text-orange-700 border-orange-200',
  rangebound: 'bg-gray-100 text-gray-700 border-gray-200',
  bearRebound: 'bg-teal-50 text-teal-700 border-teal-200',
  bearWeak: 'bg-green-50 text-green-700 border-green-200',
  breakdownConfirmed: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  wait: 'bg-slate-100 text-slate-700 border-slate-200',
};

/** 局部 ErrorBoundary：异常降级提示条，不白屏 */
class IndicatorsErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[indicators] 页面异常:', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-6 m-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
          <div className="font-semibold mb-2">技术指标页渲染出错：{this.state.error.message}</div>
          <button
            className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-sm"
            onClick={() => this.setState({ error: null })}
          >
            重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function Main() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [timeframe, setTimeframe] = useState<KLineTimeframe>('D');
  const [chartTheme, setChartTheme] = useState<ChartThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  // 可搜索指数下拉
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<RawIndicatorsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [signalFilter, setSignalFilter] = useState<'all' | 'bullish' | 'bearish'>('all');

  // 点击外部关闭搜索下拉
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  // 加载指数列表并解析初始选中项（URL ?index= > localStorage > 第一个指数）
  useEffect(() => {
    fetch(`${API_BASE}/indices`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((list) => {
        const arr: Instrument[] = Array.isArray(list) ? list : list.data ?? [];
        setInstruments(arr);
        if (arr.length === 0) return;

        const fromUrl = searchParams.get('index')?.trim();
        let matched: Instrument | undefined;
        if (fromUrl) {
          matched = arr.find(
            (i) => i.id === fromUrl || i.code === fromUrl || i.officialCode === fromUrl,
          );
        }
        if (!matched) {
          try {
            const saved = localStorage.getItem(LAST_INDEX_KEY);
            if (saved) matched = arr.find((i) => i.id === saved);
          } catch {
            /* ignore */
          }
        }
        const initial = matched || arr[0];
        setSelectedId(initial.id);
      })
      .catch((e) => setError(`加载指数列表失败：${e.message}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 一次拉取全量（range=all），后续切换 3月/6月/1年/全部 与 日/周/月K 全部前端零闪屏瞬切
  const loadData = useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setFocusRequest(null);
    try {
      const r = await fetch(`${API_BASE}/indicators/${encodeURIComponent(id)}?range=all`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const json: RawIndicatorsPayload = await r.json();
      setData(json);
    } catch (e: any) {
      setError(`加载指标失败：${e.message}`);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    loadData(selectedId);
  }, [selectedId, loadData]);

  const handleSelectInstrument = (inst: Instrument) => {
    setSelectedId(inst.id);
    setPickerOpen(false);
    setPickerSearch('');
    try {
      localStorage.setItem(LAST_INDEX_KEY, inst.id);
    } catch {
      /* ignore */
    }
    const next = new URLSearchParams(searchParams);
    next.set('index', inst.id);
    setSearchParams(next, { replace: true });
  };

  const handleStepInstrument = (delta: number) => {
    if (instruments.length <= 1 || !selectedId) return;
    const idx = instruments.findIndex((i) => i.id === selectedId);
    if (idx < 0) return;
    const nextIdx = (idx + delta + instruments.length) % instruments.length;
    handleSelectInstrument(instruments[nextIdx]);
  };

  const handleThemeChange = (next: ChartThemeMode) => {
    setChartTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const currentInstrument = useMemo(
    () => instruments.find((i) => i.id === selectedId) || null,
    [instruments, selectedId],
  );

  const filteredInstruments = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return instruments;
    return instruments.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        (i.code && i.code.toLowerCase().includes(q)) ||
        (i.officialCode && i.officialCode.toLowerCase().includes(q)),
    );
  }, [instruments, pickerSearch]);

  // 组装指定周期的 CleanBar
  const bars = useMemo(() => buildCleanBars(data, timeframe), [data, timeframe]);

  // 日线最新一根（用于顶部现价快照，不受周/月K 切换影响）
  const latestDailyBar = useMemo(() => {
    const daily = buildCleanBars(data, 'D');
    return daily.length > 0 ? daily[daily.length - 1] : null;
  }, [data]);

  // K线信号打点（过滤中性的噪声信号或全部展示，默认展示全部核心信号）
  const chartMarkers: KLineMarkerInput[] = useMemo(() => {
    if (!data?.signals?.length) return [];
    return data.signals.map((s) => ({
      date: s.date,
      text: SIGNAL_SHORT_MARKER[s.type] ?? s.type,
      direction:
        s.direction === 'bullish'
          ? 'bullish'
          : s.direction === 'bearish'
            ? 'bearish'
            : 'neutral',
      tooltip: s.basis,
    }));
  }, [data]);

  // 辅助指标最新值（直接常驻展示在右侧状态卡下方）
  const latestOptional = useMemo(() => {
    if (!data) return null;
    const last = (arr?: (number | null)[]) => {
      const a = arr ?? [];
      for (let i = a.length - 1; i >= 0; i--) {
        if (a[i] !== null && a[i] !== undefined) return a[i] as number;
      }
      return null;
    };
    return {
      rsi: last(data.optional?.rsi),
      cmf: last(data.optional?.cmf),
      bias20: last(data.optional?.bias20),
      bias60: last(data.optional?.bias60),
      atr14: last(data.optional?.atr14),
      hv20: last(data.optional?.hv20),
    };
  }, [data]);

  const filteredSignals = useMemo(() => {
    const list = data?.signals ?? [];
    if (signalFilter === 'all') return list;
    return list.filter((s) => s.direction === signalFilter);
  }, [data, signalFilter]);

  return (
    <div className="min-h-screen bg-gray-50 pb-10">
      <div className="max-w-7xl mx-auto px-3 sm:px-4 py-4 space-y-3">
        {/* 顶部指数选择 + 实时快照 + 主题切换栏 */}
        <div className="bg-white border border-gray-200 rounded-2xl px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {/* 可搜索指数选择器 + 前后快切 */}
            <div className="flex items-center gap-1" ref={pickerRef}>
              <button
                type="button"
                onClick={() => handleStepInstrument(-1)}
                disabled={instruments.length <= 1}
                className="w-8 h-9 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 flex items-center justify-center"
                title="上一个指数"
              >
                ‹
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPickerOpen((o) => !o)}
                  className="h-9 px-3 rounded-lg border border-gray-300 bg-white hover:border-blue-500 flex items-center gap-2 text-sm font-bold text-gray-900 min-w-[180px] justify-between transition-colors"
                >
                  <span className="truncate">
                    {currentInstrument
                      ? `${currentInstrument.name}${currentInstrument.officialCode || currentInstrument.code ? ` (${currentInstrument.officialCode || currentInstrument.code})` : ''}`
                      : '选择指数…'}
                  </span>
                  <svg className="w-4 h-4 text-gray-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {pickerOpen && (
                  <div className="absolute left-0 mt-1.5 w-72 bg-white border border-gray-200 rounded-xl shadow-xl z-40 overflow-hidden">
                    <div className="p-2 border-b border-gray-100">
                      <input
                        type="text"
                        autoFocus
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder="搜索指数名称或代码..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-gray-50">
                      {filteredInstruments.length === 0 ? (
                        <div className="p-3 text-center text-xs text-gray-400">未找到匹配指数</div>
                      ) : (
                        filteredInstruments.map((inst) => (
                          <button
                            key={inst.id}
                            type="button"
                            onClick={() => handleSelectInstrument(inst)}
                            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between transition-colors ${
                              inst.id === selectedId
                                ? 'bg-blue-50 text-blue-700 font-semibold'
                                : 'text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            <span className="truncate">{inst.name}</span>
                            <span className="font-mono text-gray-400 ml-2 shrink-0">
                              {inst.officialCode || inst.code || ''}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleStepInstrument(1)}
                disabled={instruments.length <= 1}
                className="w-8 h-9 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 flex items-center justify-center"
                title="下一个指数"
              >
                ›
              </button>
            </div>

            {/* 最新收盘价与涨跌幅（A股红涨绿跌） */}
            {latestDailyBar && (
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className={`text-xl font-bold ${chgColorClass(latestDailyBar.change)}`}>
                  {fmtPrice(latestDailyBar.c)}
                </span>
                {latestDailyBar.change !== null && latestDailyBar.changePercent !== null && (
                  <span className={`text-xs font-semibold ${chgColorClass(latestDailyBar.change)}`}>
                    {latestDailyBar.change > 0 ? '+' : ''}
                    {latestDailyBar.change.toFixed(2)} ({latestDailyBar.changePercent > 0 ? '+' : ''}
                    {latestDailyBar.changePercent.toFixed(2)}%)
                  </span>
                )}
              </div>
            )}

            {/* 10态状态徽章 */}
            {data?.state && (
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                  STATE_BADGE_CLASS[data.state.key] ?? 'bg-gray-100 text-gray-700 border-gray-200'
                }`}
              >
                {data.state.label}
              </span>
            )}

            {data?.asOfDate && (
              <span className="text-xs text-gray-400 tabular-nums">截至 {data.asOfDate}</span>
            )}
            {loading && <span className="text-xs text-blue-600">加载中…</span>}
          </div>

          {/* 右侧：日间白底 / 专业暗黑 皮肤切换 */}
          <div className="flex items-center gap-2 text-xs">
            <span className="hidden xl:inline text-gray-400">滚轮缩放 · 拖拽平移</span>
            <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50">
              <button
                type="button"
                onClick={() => handleThemeChange('light')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  chartTheme === 'light'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                日间白底
              </button>
              <button
                type="button"
                onClick={() => handleThemeChange('dark')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  chartTheme === 'dark'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                专业暗黑
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              className="px-3 py-1 bg-red-600 text-white rounded-lg text-xs"
              onClick={() => loadData(selectedId)}
            >
              重试
            </button>
          </div>
        )}

        {data && !data.state && data.message && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm">
            {data.message}
          </div>
        )}

        {/* 主体两栏布局：左 9 列券商 K 线工作区 + 右 3 列状态机与可点击定位信号栏 */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          {/* 左：券商级 K 线主容器 */}
          <div className="lg:col-span-9 min-w-0">
            <BrokerageKLineChart
              bars={bars}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              theme={chartTheme}
              markers={chartMarkers}
              focusRequest={focusRequest}
              defaultRangeKey="6m"
            />
          </div>

          {/* 右：10态状态依据 + 辅助指标 + 近期信号定位栏 */}
          <div className="lg:col-span-3 space-y-3 min-w-0">
            {/* 10态状态机卡 */}
            <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-gray-500">10态趋势状态机</h2>
                {data?.state?.date && (
                  <span className="text-xs text-gray-400 tabular-nums">{data.state.date}</span>
                )}
              </div>

              {data?.state ? (
                <>
                  <div>
                    <span
                      className={`inline-flex px-2.5 py-1 rounded-lg text-sm font-bold border ${
                        STATE_BADGE_CLASS[data.state.key] ?? 'bg-gray-100 text-gray-700 border-gray-200'
                      }`}
                    >
                      {data.state.label}
                    </span>
                  </div>
                  <ul className="text-xs text-gray-600 space-y-1.5 leading-relaxed">
                    {(data.state.basis ?? []).map((b, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="text-gray-400 shrink-0">•</span>
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="text-xs text-gray-400">暂无状态评估数据</div>
              )}

              {/* 辅助指标 6 宫格（常驻清晰展示，无需跳转滚动） */}
              {latestOptional && (
                <div className="pt-3 border-t border-gray-100 grid grid-cols-2 gap-2 text-xs tabular-nums">
                  {[
                    {
                      label: 'BIAS20',
                      val:
                        latestOptional.bias20 === null
                          ? '—'
                          : `${latestOptional.bias20 > 0 ? '+' : ''}${latestOptional.bias20.toFixed(2)}%`,
                      cls: chgColorClass(latestOptional.bias20),
                    },
                    {
                      label: 'BIAS60',
                      val:
                        latestOptional.bias60 === null
                          ? '—'
                          : `${latestOptional.bias60 > 0 ? '+' : ''}${latestOptional.bias60.toFixed(2)}%`,
                      cls: chgColorClass(latestOptional.bias60),
                    },
                    {
                      label: 'RSI(14)',
                      val: latestOptional.rsi === null ? '—' : latestOptional.rsi.toFixed(1),
                      cls: 'text-gray-900',
                    },
                    {
                      label: 'CMF(20)',
                      val: latestOptional.cmf === null ? '—' : latestOptional.cmf.toFixed(3),
                      cls: chgColorClass(latestOptional.cmf),
                    },
                    {
                      label: 'ATR(14)',
                      val: latestOptional.atr14 === null ? '—' : latestOptional.atr14.toFixed(2),
                      cls: 'text-gray-900',
                    },
                    {
                      label: 'HV(20)年化',
                      val:
                        latestOptional.hv20 === null
                          ? '—'
                          : `${(latestOptional.hv20 * 100).toFixed(1)}%`,
                      cls: 'text-gray-900',
                    },
                  ].map((item) => (
                    <div key={item.label} className="p-2 rounded-lg bg-gray-50 border border-gray-100">
                      <div className="text-[11px] text-gray-400">{item.label}</div>
                      <div className={`font-semibold mt-0.5 ${item.cls}`}>{item.val}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 近期信号列表（点击直接定位 K 线） */}
            <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 border-b border-gray-100 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-gray-700">
                  近期信号 ({filteredSignals.length})
                </span>
                <div className="inline-flex items-center gap-1 text-[11px]">
                  {(
                    [
                      { k: 'all', l: '全部' },
                      { k: 'bullish', l: '看多' },
                      { k: 'bearish', l: '看空' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setSignalFilter(f.k)}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        signalFilter === f.k
                          ? 'bg-gray-900 text-white'
                          : 'text-gray-500 hover:bg-gray-100'
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[420px] overflow-y-auto divide-y divide-gray-100">
                {filteredSignals.length === 0 ? (
                  <div className="p-5 text-center text-xs text-gray-400">暂无匹配信号</div>
                ) : (
                  filteredSignals.map((s, idx) => {
                    const isBull = s.direction === 'bullish';
                    const isBear = s.direction === 'bearish';
                    return (
                      <button
                        key={`${s.date}-${s.type}-${idx}`}
                        type="button"
                        onClick={() => setFocusRequest({ date: s.date, seq: Date.now() })}
                        className="w-full px-4 py-2.5 text-left hover:bg-blue-50/50 transition-colors group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-semibold shrink-0 ${
                                isBull
                                  ? 'bg-red-50 text-red-600'
                                  : isBear
                                    ? 'bg-green-50 text-green-700'
                                    : 'bg-gray-100 text-gray-600'
                              }`}
                            >
                              {SIGNAL_TYPE_LABEL[s.type] ?? s.type}
                            </span>
                            <span className="text-xs text-gray-400 tabular-nums">{s.date}</span>
                          </div>
                          <span className="text-[11px] text-blue-600 opacity-70 group-hover:opacity-100 shrink-0">
                            定位
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 mt-1 line-clamp-2 leading-relaxed">
                          {s.basis}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="text-xs text-gray-400">
          ⓘ {data?.disclaimer ?? '仅供参考，不构成投资建议'}
        </div>
      </div>
    </div>
  );
}

export default function TechnicalIndicators() {
  return (
    <IndicatorsErrorBoundary>
      <Main />
    </IndicatorsErrorBoundary>
  );
}
