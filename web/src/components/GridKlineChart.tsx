import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineStyle,
  CrosshairMode,
  createSeriesMarkers,
  type IChartApi,
  type Time,
} from 'lightweight-charts';
import type { GridBar, GridTrade } from '../services/grid-api';

export type GridLinesMode = 'all' | 'bounds' | 'none';
export type GridChartTheme = 'light' | 'dark';

export interface GridFocusRequest {
  date: string;
  seq: number;
}

interface GridKlineChartProps {
  bars: GridBar[];
  levels: number[];
  basePrice?: number;
  trades: GridTrade[];
  focusRequest?: GridFocusRequest | null;
}

const THEME_STORAGE_KEY = 'kline_chart_theme';

function getPalette(theme: GridChartTheme) {
  if (theme === 'dark') {
    return {
      bg: '#0f172a',
      toolbarBg: '#131c31',
      border: '#1e293b',
      grid: 'rgba(148,163,184,0.10)',
      text: '#cbd5e1',
      up: '#ef4444', // A股红涨
      down: '#10b981', // A股绿跌
      buy: '#ef4444', // A股红买
      sell: '#10b981', // A股绿卖
      boundLine: 'rgba(251,146,60,0.95)',
      baseLine: 'rgba(250,204,21,0.85)',
      gridLine: 'rgba(56,189,248,0.28)',
    };
  }
  return {
    bg: '#ffffff',
    toolbarBg: '#f8fafc',
    border: '#e2e8f0',
    grid: '#f1f5f9',
    text: '#475569',
    up: '#dc2626',
    down: '#16a34a',
    buy: '#dc2626',
    sell: '#16a34a',
    boundLine: 'rgba(249,115,22,0.92)',
    baseLine: 'rgba(217,119,6,0.85)',
    gridLine: 'rgba(59,130,246,0.32)',
  };
}

const fmtPrice = (v: number | null | undefined, d = 3) =>
  v === null || v === undefined || !Number.isFinite(v) ? '--' : v.toFixed(d);

export function GridKlineChart({
  bars,
  levels,
  basePrice,
  trades,
  focusRequest = null,
}: GridKlineChartProps) {
  const [theme, setTheme] = useState<GridChartTheme>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  // 格数超过 25 时默认只展示上下界+基准，避免满屏斑马线；用户可随时切换全网格
  const [gridLinesMode, setGridLinesMode] = useState<GridLinesMode>(() =>
    levels.length > 25 ? 'bounds' : 'all',
  );
  const [showMarkers, setShowMarkers] = useState(true);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const isDark = theme === 'dark';
  const colors = useMemo(() => getPalette(theme), [theme]);

  // 动态推导价格小数位（ETF 一般 3~4 位，指数一般 2 位）
  const priceDecimals = useMemo(() => {
    const sample = bars[bars.length - 1]?.close ?? basePrice ?? 1;
    return sample < 20 ? 3 : 2;
  }, [bars, basePrice]);

  // 当回测结果切换时，按新格数智能重置网格线模式
  useEffect(() => {
    setGridLinesMode(levels.length > 25 ? 'bounds' : 'all');
    setFocusedDate(null);
  }, [levels]);

  const barMap = useMemo(() => {
    const m = new Map<string, { bar: GridBar; prevClose: number | null }>();
    for (let i = 0; i < bars.length; i++) {
      m.set(bars[i].date, { bar: bars[i], prevClose: i > 0 ? bars[i - 1].close : null });
    }
    return m;
  }, [bars]);

  const tradesByDate = useMemo(() => {
    const m = new Map<string, GridTrade[]>();
    for (const t of trades) {
      const list = m.get(t.date);
      if (list) list.push(t);
      else m.set(t.date, [t]);
    }
    return m;
  }, [trades]);

  const handleThemeChange = (next: GridChartTheme) => {
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;
    el.innerHTML = '';

    const chart = createChart(el, {
      height: 460,
      autoSize: true,
      layout: { background: { color: colors.bg }, textColor: colors.text },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border, rightOffset: 4, barSpacing: 8, minBarSpacing: 2 },
    });
    chartRef.current = chart;

    const candle = chart.addSeries(CandlestickSeries, {
      upColor: colors.up,
      downColor: colors.down,
      borderUpColor: colors.up,
      borderDownColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
      priceFormat: {
        type: 'price',
        precision: priceDecimals,
        minMove: Math.pow(10, -priceDecimals),
      },
    });
    candle.setData(
      bars.map((b) => ({
        time: b.date as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      })),
    );

    // 网格线绘制（全部 / 仅上下界+基准 / 隐藏）
    if (gridLinesMode !== 'none' && levels.length > 0) {
      const lastIdx = levels.length - 1;
      if (gridLinesMode === 'all') {
        const step = Math.max(1, Math.ceil(levels.length / 80));
        levels.forEach((p, i) => {
          if (i % step !== 0 && i !== lastIdx) return;
          const boundary = i === 0 || i === lastIdx;
          candle.createPriceLine({
            price: p,
            color: boundary ? colors.boundLine : colors.gridLine,
            lineWidth: boundary ? 2 : 1,
            lineStyle: boundary ? LineStyle.Solid : LineStyle.Dashed,
            axisLabelVisible: boundary,
            title: i === 0 ? '下界' : i === lastIdx ? '上界' : '',
          });
        });
      } else {
        // 仅画上下界
        candle.createPriceLine({
          price: levels[0],
          color: colors.boundLine,
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: '下界',
        });
        if (lastIdx > 0) {
          candle.createPriceLine({
            price: levels[lastIdx],
            color: colors.boundLine,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: '上界',
          });
        }
      }

      // 基准价线
      if (basePrice && Number.isFinite(basePrice) && basePrice > 0) {
        candle.createPriceLine({
          price: basePrice,
          color: colors.baseLine,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: '基准',
        });
      }
    }

    // 买卖成交标记（红买绿卖；同日同方向自动合并为 买N / 卖N 防止箭头堆叠遮挡）
    if (showMarkers && trades.length > 0) {
      const cap = 2000;
      const shown = trades.length > cap ? trades.slice(-cap) : trades;
      const grouped = new Map<string, { date: string; side: 'buy' | 'sell'; count: number }>();
      for (const t of shown) {
        const key = `${t.date}_${t.side}`;
        const cur = grouped.get(key);
        if (cur) cur.count++;
        else grouped.set(key, { date: t.date, side: t.side, count: 1 });
      }
      const markers = [...grouped.values()]
        .sort((a, b) => a.date.localeCompare(b.date) || (a.side === 'buy' ? -1 : 1))
        .map((g) => ({
          time: g.date as Time,
          position: (g.side === 'buy' ? 'belowBar' : 'aboveBar') as 'belowBar' | 'aboveBar',
          color: g.side === 'buy' ? colors.buy : colors.sell,
          shape: (g.side === 'buy' ? 'arrowUp' : 'arrowDown') as 'arrowUp' | 'arrowDown',
          text: g.count > 1 ? `${g.side === 'buy' ? '买' : '卖'}${g.count}` : g.side === 'buy' ? '买' : '卖',
        }));
      createSeriesMarkers(candle, markers);
    }

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHoverDate(null);
        return;
      }
      setHoverDate(typeof param.time === 'string' ? param.time : null);
    });

    chart.timeScale().fitContent();

    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, [bars, levels, basePrice, trades, theme, gridLinesMode, showMarkers, colors, priceDecimals]);

  // 响应从「成交明细」点击定位到某天 K 线
  useEffect(() => {
    if (!focusRequest || !chartRef.current || bars.length === 0) return;
    const idx = bars.findIndex((b) => b.date === focusRequest.date);
    if (idx < 0) return;
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - 25),
      to: Math.min(bars.length + 3, idx + 25),
    });
    setFocusedDate(focusRequest.date);
  }, [focusRequest, bars]);

  const activeEntry = useMemo(() => {
    if (hoverDate && barMap.has(hoverDate)) return barMap.get(hoverDate)!;
    if (focusedDate && barMap.has(focusedDate)) return barMap.get(focusedDate)!;
    const last = bars[bars.length - 1];
    return last ? barMap.get(last.date) || null : null;
  }, [hoverDate, focusedDate, barMap, bars]);

  const activeTrades = activeEntry ? tradesByDate.get(activeEntry.bar.date) || [] : [];
  const activeBuys = activeTrades.filter((t) => t.side === 'buy');
  const activeSells = activeTrades.filter((t) => t.side === 'sell');

  const chg =
    activeEntry && activeEntry.prevClose !== null
      ? activeEntry.bar.close - activeEntry.prevClose
      : null;
  const chgPct =
    chg !== null && activeEntry?.prevClose
      ? (chg / activeEntry.prevClose) * 100
      : null;
  const chgCls =
    chg === null || Math.abs(chg) < 1e-9
      ? isDark
        ? 'text-slate-400'
        : 'text-gray-500'
      : chg > 0
        ? isDark
          ? 'text-red-400'
          : 'text-red-600'
        : isDark
          ? 'text-emerald-400'
          : 'text-green-600';

  return (
    <div
      className="rounded-xl border overflow-hidden transition-colors"
      style={{
        backgroundColor: colors.bg,
        borderColor: colors.border,
        color: isDark ? '#e2e8f0' : '#0f172a',
      }}
    >
      {/* 顶部工具条 */}
      <div
        className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ backgroundColor: colors.toolbarBg, borderColor: colors.border }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="inline-flex rounded-lg p-0.5 border"
            style={{ borderColor: colors.border }}
          >
            {(
              [
                { k: 'all', l: `全网格(${Math.max(0, levels.length - 1)}格)` },
                { k: 'bounds', l: '仅上下界' },
                { k: 'none', l: '隐藏网格' },
              ] as { k: GridLinesMode; l: string }[]
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setGridLinesMode(opt.k)}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  gridLinesMode === opt.k
                    ? 'bg-blue-600 text-white'
                    : isDark
                      ? 'text-slate-300 hover:bg-slate-800'
                      : 'text-gray-600 hover:bg-gray-200/70'
                }`}
              >
                {opt.l}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowMarkers((v) => !v)}
            className={`px-2.5 py-1 rounded-lg border font-medium transition-colors ${
              showMarkers
                ? isDark
                  ? 'bg-blue-500/20 border-blue-400 text-blue-300'
                  : 'bg-blue-50 border-blue-500 text-blue-700'
                : isDark
                  ? 'border-slate-700 text-slate-400'
                  : 'border-gray-200 text-gray-500'
            }`}
          >
            买卖标记 ({trades.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setFocusedDate(null);
              chartRef.current?.timeScale().fitContent();
            }}
            className={`px-2 py-1 rounded-lg border transition-colors ${
              isDark
                ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                : 'border-gray-200 text-gray-600 hover:bg-gray-100'
            }`}
          >
            重置视野
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="inline-flex rounded-lg p-0.5 border"
            style={{ borderColor: colors.border }}
          >
            <button
              type="button"
              onClick={() => handleThemeChange('light')}
              className={`px-2 py-0.5 rounded font-medium ${
                !isDark ? 'bg-gray-900 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              白底
            </button>
            <button
              type="button"
              onClick={() => handleThemeChange('dark')}
              className={`px-2 py-0.5 rounded font-medium ${
                isDark ? 'bg-blue-600 text-white' : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              暗黑
            </button>
          </div>
        </div>
      </div>

      {/* 随十字光标实时联动的 OHLC + 当日触网成交读数栏 */}
      {activeEntry && (
        <div
          className="px-3 py-2 border-b text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums"
          style={{ borderColor: colors.border }}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">
              {activeEntry.bar.date}
              {focusedDate === activeEntry.bar.date && !hoverDate ? (
                <span className="ml-1 text-blue-500 font-normal">(已定位)</span>
              ) : null}
            </span>
            <span>
              开 <strong className={chgCls}>{fmtPrice(activeEntry.bar.open, priceDecimals)}</strong>
            </span>
            <span>
              高 <strong className={chgCls}>{fmtPrice(activeEntry.bar.high, priceDecimals)}</strong>
            </span>
            <span>
              低 <strong className={chgCls}>{fmtPrice(activeEntry.bar.low, priceDecimals)}</strong>
            </span>
            <span>
              收 <strong className={chgCls}>{fmtPrice(activeEntry.bar.close, priceDecimals)}</strong>
            </span>
            {chgPct !== null && (
              <span className={`font-semibold ${chgCls}`}>
                {chgPct > 0 ? '+' : ''}
                {chgPct.toFixed(2)}%
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeBuys.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-red-500/15 text-red-600 font-medium">
                ▲ 买入 {activeBuys.length} 笔（{activeBuys.reduce((s, t) => s + t.quantity, 0)}份 @
                {fmtPrice(activeBuys[0].price, priceDecimals)}）
              </span>
            )}
            {activeSells.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-green-600 font-medium">
                ▼ 卖出 {activeSells.length} 笔（{activeSells.reduce((s, t) => s + t.quantity, 0)}份 @
                {fmtPrice(activeSells[0].price, priceDecimals)}）
              </span>
            )}
            {activeTrades.length === 0 && (
              <span className="opacity-50">当日无触网成交</span>
            )}
          </div>
        </div>
      )}

      {/* K线画布 */}
      <div ref={containerRef} className="w-full" style={{ height: 460 }} />

      {/* 图例底栏 */}
      <div
        className="px-3 py-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs opacity-75"
        style={{ backgroundColor: colors.toolbarBg, borderColor: colors.border }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span>🟧 上下界</span>
          <span>🟡 基准价</span>
          <span>🟦 网格线</span>
          <span className={isDark ? 'text-red-400' : 'text-red-600'}>▲ 买入（红）</span>
          <span className={isDark ? 'text-emerald-400' : 'text-green-600'}>▼ 卖出（绿）</span>
        </div>
        {trades.length > 2000 && (
          <span>仅标记最近 2000 笔，完整明细见「成交明细」</span>
        )}
      </div>
    </div>
  );
}
