import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  PriceScaleMode,
  LineStyle,
  CrosshairMode,
  createSeriesMarkers,
  type IChartApi,
  type Time,
} from 'lightweight-charts';
import {
  chgColorClass,
  fmtPrice,
  fmtVolume,
  type ChartThemeMode,
  type CleanBar,
  type KLineMarkerInput,
  type KLinePriceLineInput,
  type KLineTimeframe,
  type SubchartKey,
} from '../utils/kline-utils';

const SUBCHART_OPTIONS: { key: SubchartKey; label: string }[] = [
  { key: 'MACD', label: 'MACD' },
  { key: 'ADX', label: 'ADX' },
  { key: 'OBV', label: 'OBV' },
  { key: 'RSI', label: 'RSI' },
  { key: 'CMF', label: 'CMF' },
];

const VIEW_RANGES: { key: string; label: string; barsByTf: Record<KLineTimeframe, number> }[] = [
  { key: '3m', label: '3月', barsByTf: { D: 65, W: 14, M: 6 } },
  { key: '6m', label: '6月', barsByTf: { D: 130, W: 26, M: 12 } },
  { key: '1y', label: '1年', barsByTf: { D: 250, W: 52, M: 24 } },
  { key: '3y', label: '3年', barsByTf: { D: 750, W: 156, M: 48 } },
  { key: 'all', label: '全部', barsByTf: { D: 99999, W: 99999, M: 99999 } },
];

export interface FocusRequest {
  date: string;
  seq: number;
}

export interface BrokerageKLineChartProps {
  bars: CleanBar[];
  timeframe: KLineTimeframe;
  onTimeframeChange?: (tf: KLineTimeframe) => void;
  theme: ChartThemeMode;
  markers?: KLineMarkerInput[];
  priceLines?: KLinePriceLineInput[];
  focusRequest?: FocusRequest | null;
  enableTimeframeSwitch?: boolean;
  enableSubcharts?: boolean;
  defaultRangeKey?: '3m' | '6m' | '1y' | '3y' | 'all';
  priceDecimals?: number;
}

function getThemeColors(theme: ChartThemeMode) {
  if (theme === 'dark') {
    return {
      bg: '#0f172a',
      toolbarBg: '#131c31',
      border: '#1e293b',
      grid: 'rgba(148,163,184,0.10)',
      sep: '#1e293b',
      text: '#cbd5e1',
      up: '#ef4444', // A股红涨
      down: '#10b981', // A股绿跌
      volUp: 'rgba(239,68,68,0.52)',
      volDown: 'rgba(16,185,129,0.52)',
      volSurge: 'rgba(245,158,11,0.88)',
      ma20: '#38bdf8',
      ma60: '#f59e0b',
      ma120: '#c084fc',
      ma250: '#94a3b8',
      bollMid: '#22d3ee',
      bollBand: 'rgba(148,163,184,0.55)',
      dif: '#38bdf8',
      dea: '#f59e0b',
      adx: '#c084fc',
      obv: '#22d3ee',
      rsi: '#c084fc',
      cmf: '#38bdf8',
    };
  }
  return {
    bg: '#ffffff',
    toolbarBg: '#f8fafc',
    border: '#e2e8f0',
    grid: '#f1f5f9',
    sep: '#e2e8f0',
    text: '#475569',
    up: '#dc2626', // A股红涨
    down: '#16a34a', // A股绿跌
    volUp: 'rgba(220,38,38,0.48)',
    volDown: 'rgba(22,163,74,0.48)',
    volSurge: 'rgba(249,115,22,0.88)',
    ma20: '#2563eb',
    ma60: '#d97706',
    ma120: '#9333ea',
    ma250: '#64748b',
    bollMid: '#0891b2',
    bollBand: 'rgba(100,116,139,0.45)',
    dif: '#2563eb',
    dea: '#d97706',
    adx: '#7c3aed',
    obv: '#0891b2',
    rsi: '#7c3aed',
    cmf: '#2563eb',
  };
}

/** 根据日期字符串从 bars 中匹配对应 bar（周/月K 自动匹配该周/月所属柱） */
function findNearestBarIndex(bars: CleanBar[], targetDate: string): number {
  if (bars.length === 0) return -1;
  const exact = bars.findIndex((b) => b.date === targetDate);
  if (exact >= 0) return exact;
  // 找到第一个 >= targetDate 的 K 线（周/月聚合后的收盘日期通常 >= 该周内某天）
  const ge = bars.findIndex((b) => b.date >= targetDate);
  return ge >= 0 ? ge : bars.length - 1;
}

export function BrokerageKLineChart({
  bars,
  timeframe,
  onTimeframeChange,
  theme,
  markers = [],
  priceLines = [],
  focusRequest = null,
  enableTimeframeSwitch = true,
  enableSubcharts = true,
  defaultRangeKey = '6m',
  priceDecimals = 2,
}: BrokerageKLineChartProps) {
  const isDark = theme === 'dark';
  const colors = useMemo(() => getThemeColors(theme), [theme]);

  const [activeRange, setActiveRange] = useState<string>(defaultRangeKey);
  const [showMA, setShowMA] = useState(true);
  const [showLongMA, setShowLongMA] = useState(false);
  const [showBoll, setShowBoll] = useState(false);
  const [showSignals, setShowSignals] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [logScale, setLogScale] = useState(false);

  const [sub1, setSub1] = useState<SubchartKey>('MACD');
  const [sub2, setSub2] = useState<SubchartKey | null>(null);

  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [focusedDate, setFocusedDate] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const barMap = useMemo(() => {
    const m = new Map<string, CleanBar>();
    for (const b of bars) m.set(b.date, b);
    return m;
  }, [bars]);

  const hasVolumeData = useMemo(() => bars.some((b) => b.v !== null && b.v > 0), [bars]);

  const chartHeight = useMemo(() => {
    if (!enableSubcharts) return 440;
    const extraPanes = (showVolume && hasVolumeData ? 1 : 0) + 1 + (sub2 ? 1 : 0);
    if (extraPanes >= 3) return 660;
    if (extraPanes === 2) return 540;
    return 480;
  }, [enableSubcharts, showVolume, hasVolumeData, sub2]);

  // 平滑定位视野（不销毁图表）
  const applyVisibleRange = (rangeKey: string, barCount = bars.length) => {
    const chart = chartRef.current;
    if (!chart || barCount === 0) return;
    if (rangeKey === 'all') {
      chart.timeScale().fitContent();
      return;
    }
    const opt = VIEW_RANGES.find((r) => r.key === rangeKey);
    const want = opt ? opt.barsByTf[timeframe] : 130;
    if (want >= barCount) {
      chart.timeScale().fitContent();
    } else {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, barCount - want),
        to: barCount + 2,
      });
    }
  };

  // 点击视野按钮：长周期（3年/全部）自动建议对数，短周期切回线性
  const handleSelectRange = (key: string) => {
    setActiveRange(key);
    if (key === 'all' || key === '3y') {
      setLogScale(true);
    } else {
      setLogScale(false);
    }
    applyVisibleRange(key);
  };

  // 展开第二对比副图（自动避开与副图 1 重复）
  const handleToggleSub2 = () => {
    if (sub2) {
      setSub2(null);
      return;
    }
    const next = SUBCHART_OPTIONS.find((o) => o.key !== sub1)?.key ?? 'ADX';
    setSub2(next);
  };

  // 构建 Lightweight Charts v5 多 Pane 图表
  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;
    el.innerHTML = '';

    const chart = createChart(el, {
      autoSize: true,
      height: chartHeight,
      layout: {
        background: { color: colors.bg },
        textColor: colors.text,
        panes: {
          separatorColor: colors.sep,
          separatorHoverColor: isDark ? '#334155' : '#cbd5e1',
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: colors.border,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor: colors.border,
        rightOffset: 3,
        barSpacing: 8,
        minBarSpacing: 2,
      },
    });
    chartRef.current = chart;

    // ---- Pane 0：主图 K线 ----
    const candle = chart.addSeries(
      CandlestickSeries,
      {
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
      },
      0,
    );
    candle.setData(
      bars.map((b) => ({
        time: b.date as Time,
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
      })),
    );

    // 主图均线
    if (showMA) {
      const addMA = (key: 'ma20' | 'ma60' | 'ma120' | 'ma250', color: string, lw: 1 | 2) => {
        const pts = bars
          .filter((b) => b[key] !== null)
          .map((b) => ({ time: b.date as Time, value: b[key]! }));
        if (pts.length === 0) return;
        const s = chart.addSeries(
          LineSeries,
          {
            color,
            lineWidth: lw,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerRadius: 3,
          },
          0,
        );
        s.setData(pts);
      };
      addMA('ma20', colors.ma20, 2); // 鱼盆核心线 MA20 略突出
      addMA('ma60', colors.ma60, 1);
      if (showLongMA) {
        addMA('ma120', colors.ma120, 1);
        addMA('ma250', colors.ma250, 1);
      }
    }

    // 主图布林带
    if (showBoll) {
      const addBoll = (key: 'bollMid' | 'bollUpper' | 'bollLower', color: string, dashed: boolean) => {
        const pts = bars
          .filter((b) => b[key] !== null)
          .map((b) => ({ time: b.date as Time, value: b[key]! }));
        if (pts.length === 0) return;
        const s = chart.addSeries(
          LineSeries,
          {
            color,
            lineWidth: 1,
            lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
          },
          0,
        );
        s.setData(pts);
      };
      addBoll('bollMid', colors.bollMid, false);
      addBoll('bollUpper', colors.bollBand, true);
      addBoll('bollLower', colors.bollBand, true);
    }

    // 外部价格线（如网格上下界/网格线）
    for (const pl of priceLines) {
      candle.createPriceLine({
        price: pl.price,
        color: pl.color,
        lineWidth: 1,
        lineStyle: pl.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: pl.axisLabelVisible ?? false,
        title: pl.title || '',
      });
    }

    // 主图信号打点（严格按时间升序，周/月K 自动归并到所属周期柱）
    if (showSignals && markers.length > 0) {
      const mapped: { time: Time; position: 'belowBar' | 'aboveBar'; color: string; shape: 'arrowUp' | 'arrowDown' | 'circle'; text: string }[] = [];
      const seen = new Set<string>();
      for (const mk of markers) {
        const idx = findNearestBarIndex(bars, mk.date);
        if (idx < 0) continue;
        const barDate = bars[idx].date;
        const dedupKey = `${barDate}_${mk.direction}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const isBull = mk.direction === 'bullish';
        const isBear = mk.direction === 'bearish';
        mapped.push({
          time: barDate as Time,
          position: isBear ? 'aboveBar' : 'belowBar',
          color: isBull ? colors.up : isBear ? colors.down : '#64748b',
          shape: isBull ? 'arrowUp' : isBear ? 'arrowDown' : 'circle',
          text: mk.text,
        });
      }
      mapped.sort((a, b) => String(a.time).localeCompare(String(b.time)));
      if (mapped.length > 0) {
        createSeriesMarkers(candle, mapped);
      }
    }

    // ---- 副图组装 helper ----
    let nextPane = 1;
    const stretches: number[] = [3.2];

    if (enableSubcharts && showVolume && hasVolumeData) {
      const paneIdx = nextPane++;
      stretches.push(0.9);
      const volSeries = chart.addSeries(
        HistogramSeries,
        {
          priceFormat: { type: 'volume' },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        paneIdx,
      );
      volSeries.setData(
        bars
          .filter((b) => b.v !== null)
          .map((b) => {
            const isUp = b.c >= b.o;
            const isSurge = b.volumeRatio !== null && b.volumeRatio >= 1.5;
            return {
              time: b.date as Time,
              value: b.v!,
              color: isSurge ? colors.volSurge : isUp ? colors.volUp : colors.volDown,
            };
          }),
      );
      const addVma = (key: 'vma5' | 'vma10', color: string) => {
        const pts = bars
          .filter((b) => b[key] !== null)
          .map((b) => ({ time: b.date as Time, value: b[key]! }));
        if (pts.length === 0) return;
        const s = chart.addSeries(
          LineSeries,
          { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        s.setData(pts);
      };
      addVma('vma5', colors.ma20);
      addVma('vma10', colors.ma60);
    }

    const mountSubchart = (kind: SubchartKey, paneIdx: number) => {
      if (kind === 'MACD') {
        const hist = chart.addSeries(
          HistogramSeries,
          { priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        hist.setData(
          bars
            .filter((b) => b.macdHist !== null)
            .map((b) => ({
              time: b.date as Time,
              value: b.macdHist!,
              color: b.macdHist! >= 0 ? colors.volUp : colors.volDown,
            })),
        );
        const dif = chart.addSeries(
          LineSeries,
          { color: colors.dif, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        dif.setData(bars.filter((b) => b.dif !== null).map((b) => ({ time: b.date as Time, value: b.dif! })));
        const dea = chart.addSeries(
          LineSeries,
          { color: colors.dea, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        dea.setData(bars.filter((b) => b.dea !== null).map((b) => ({ time: b.date as Time, value: b.dea! })));
      } else if (kind === 'ADX') {
        const adx = chart.addSeries(
          LineSeries,
          { color: colors.adx, lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        adx.setData(bars.filter((b) => b.adx !== null).map((b) => ({ time: b.date as Time, value: b.adx! })));
        adx.createPriceLine({
          price: 20,
          color: 'rgba(100,116,139,0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '20',
        });
        adx.createPriceLine({
          price: 25,
          color: 'rgba(249,115,22,0.65)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '25',
        });
        const pdi = chart.addSeries(
          LineSeries,
          { color: colors.up, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        pdi.setData(bars.filter((b) => b.pdi !== null).map((b) => ({ time: b.date as Time, value: b.pdi! })));
        const mdi = chart.addSeries(
          LineSeries,
          { color: colors.down, lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        mdi.setData(bars.filter((b) => b.mdi !== null).map((b) => ({ time: b.date as Time, value: b.mdi! })));
      } else if (kind === 'OBV') {
        const obv = chart.addSeries(
          LineSeries,
          { color: colors.obv, lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        obv.setData(bars.filter((b) => b.obv !== null).map((b) => ({ time: b.date as Time, value: b.obv! })));
        const ema = chart.addSeries(
          LineSeries,
          {
            color: colors.ma60,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
          },
          paneIdx,
        );
        ema.setData(
          bars.filter((b) => b.obvEma20 !== null).map((b) => ({ time: b.date as Time, value: b.obvEma20! })),
        );
      } else if (kind === 'RSI') {
        const rsi = chart.addSeries(
          LineSeries,
          { color: colors.rsi, lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        rsi.setData(bars.filter((b) => b.rsi !== null).map((b) => ({ time: b.date as Time, value: b.rsi! })));
        rsi.createPriceLine({
          price: 70,
          color: 'rgba(220,38,38,0.45)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '70',
        });
        rsi.createPriceLine({
          price: 30,
          color: 'rgba(22,163,74,0.45)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '30',
        });
      } else if (kind === 'CMF') {
        const cmf = chart.addSeries(
          HistogramSeries,
          { priceLineVisible: false, lastValueVisible: false },
          paneIdx,
        );
        cmf.setData(
          bars
            .filter((b) => b.cmf !== null)
            .map((b) => ({
              time: b.date as Time,
              value: b.cmf!,
              color: b.cmf! >= 0 ? colors.volUp : colors.volDown,
            })),
        );
        cmf.createPriceLine({
          price: 0,
          color: 'rgba(100,116,139,0.5)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: '',
        });
      }
    };

    if (enableSubcharts) {
      const p1 = nextPane++;
      stretches.push(1.2);
      mountSubchart(sub1, p1);
      if (sub2) {
        const p2 = nextPane++;
        stretches.push(1.15);
        mountSubchart(sub2, p2);
      }
    }

    // 分配各层高度比例
    const panes = chart.panes();
    panes.forEach((p, idx) => {
      if (stretches[idx] !== undefined) {
        p.setStretchFactor(stretches[idx]);
      }
    });

    // 仅对主图启用对数坐标
    try {
      chart.priceScale('right', 0).applyOptions({
        mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      });
    } catch {
      /* ignore */
    }

    // 十字查价联动顶部 OHLC 与副图读数
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHoverDate(null);
        return;
      }
      const d = typeof param.time === 'string' ? param.time : null;
      setHoverDate(d);
    });

    // 初始化默认视野
    applyVisibleRange(activeRange, bars.length);

    return () => {
      chart.remove();
      chartRef.current = null;
    };
    // activeRange 变化时走平滑 setVisibleLogicalRange，不触发整图重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bars,
    theme,
    showMA,
    showLongMA,
    showBoll,
    showSignals,
    showVolume,
    hasVolumeData,
    logScale,
    sub1,
    sub2,
    enableSubcharts,
    markers,
    priceLines,
    chartHeight,
    priceDecimals,
  ]);

  // 响应外部「定位到某信号日期」指令
  useEffect(() => {
    if (!focusRequest || !chartRef.current || bars.length === 0) return;
    const idx = findNearestBarIndex(bars, focusRequest.date);
    if (idx < 0) return;
    const half = timeframe === 'D' ? 32 : 16;
    chartRef.current.timeScale().setVisibleLogicalRange({
      from: Math.max(0, idx - half),
      to: Math.min(bars.length + 2, idx + half),
    });
    setFocusedDate(bars[idx].date);
  }, [focusRequest, bars, timeframe]);

  // 当前用于顶部读数的 Bar（优先光标悬停 → 信号定位 → 最新一根）
  const activeBar = useMemo(() => {
    if (hoverDate && barMap.has(hoverDate)) return barMap.get(hoverDate)!;
    if (focusedDate && barMap.has(focusedDate)) return barMap.get(focusedDate)!;
    return bars.length > 0 ? bars[bars.length - 1] : null;
  }, [hoverDate, focusedDate, barMap, bars]);

  const renderSubReadout = (kind: SubchartKey, bar: CleanBar | null) => {
    if (!bar) return null;
    if (kind === 'MACD') {
      return (
        <span className="inline-flex items-center gap-2.5">
          <span style={{ color: colors.dif }}>DIF {fmtPrice(bar.dif, 2)}</span>
          <span style={{ color: colors.dea }}>DEA {fmtPrice(bar.dea, 2)}</span>
          <span className={`font-semibold ${chgColorClass(bar.macdHist, isDark)}`}>
            柱 {fmtPrice(bar.macdHist, 2)}
          </span>
        </span>
      );
    }
    if (kind === 'ADX') {
      return (
        <span className="inline-flex items-center gap-2.5">
          <span style={{ color: colors.adx }} className="font-semibold">
            ADX {fmtPrice(bar.adx, 1)}
          </span>
          <span className={isDark ? 'text-red-400' : 'text-red-600'}>
            +DI {fmtPrice(bar.pdi, 1)}
          </span>
          <span className={isDark ? 'text-emerald-400' : 'text-green-600'}>
            -DI {fmtPrice(bar.mdi, 1)}
          </span>
        </span>
      );
    }
    if (kind === 'OBV') {
      return (
        <span className="inline-flex items-center gap-2.5">
          <span style={{ color: colors.obv }} className="font-semibold">
            OBV {fmtVolume(bar.obv)}
          </span>
          <span style={{ color: colors.ma60 }}>EMA20 {fmtVolume(bar.obvEma20)}</span>
        </span>
      );
    }
    if (kind === 'RSI') {
      return (
        <span style={{ color: colors.rsi }} className="font-semibold">
          RSI(14) {fmtPrice(bar.rsi, 1)}
        </span>
      );
    }
    return (
      <span className={`font-semibold ${chgColorClass(bar.cmf, isDark)}`}>
        CMF(20) {fmtPrice(bar.cmf, 3)}
      </span>
    );
  };

  const toggleChipClass = (active: boolean) =>
    `px-2 py-1 rounded-md border text-xs font-medium transition-colors ${
      active
        ? isDark
          ? 'bg-blue-500/20 border-blue-400 text-blue-300'
          : 'bg-blue-50 border-blue-500 text-blue-700'
        : isDark
          ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
          : 'border-gray-200 text-gray-600 hover:bg-gray-100'
    }`;

  return (
    <div
      className="rounded-2xl border overflow-hidden shadow-sm transition-colors"
      style={{
        backgroundColor: colors.bg,
        borderColor: colors.border,
        color: isDark ? '#e2e8f0' : '#0f172a',
      }}
    >
      {/* 顶部工具栏：周期 + 视野区间 + 主图叠加开关 */}
      <div
        className="px-3 sm:px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
        style={{ backgroundColor: colors.toolbarBg, borderColor: colors.border }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* 日K / 周K / 月K */}
          {enableTimeframeSwitch && onTimeframeChange && (
            <div
              className="inline-flex rounded-lg p-0.5 border"
              style={{ borderColor: colors.border }}
            >
              {(
                [
                  { k: 'D', l: '日K' },
                  { k: 'W', l: '周K' },
                  { k: 'M', l: '月K' },
                ] as { k: KLineTimeframe; l: string }[]
              ).map((tf) => (
                <button
                  key={tf.k}
                  type="button"
                  onClick={() => {
                    setFocusedDate(null);
                    onTimeframeChange(tf.k);
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    timeframe === tf.k
                      ? 'bg-blue-600 text-white'
                      : isDark
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-gray-600 hover:bg-gray-200/70'
                  }`}
                >
                  {tf.l}
                </button>
              ))}
            </div>
          )}

          {/* 视野缩放区间 */}
          <div className="inline-flex items-center gap-0.5">
            {VIEW_RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => handleSelectRange(r.key)}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  activeRange === r.key
                    ? isDark
                      ? 'bg-slate-700 text-white'
                      : 'bg-gray-900 text-white'
                    : isDark
                      ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                      : 'text-gray-600 hover:bg-gray-200/70'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* 右侧叠加与辅助开关 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => setShowMA((v) => !v)} className={toggleChipClass(showMA)}>
            MA20/60
          </button>
          {showMA && (
            <button
              type="button"
              onClick={() => setShowLongMA((v) => !v)}
              className={toggleChipClass(showLongMA)}
            >
              MA120/250
            </button>
          )}
          <button type="button" onClick={() => setShowBoll((v) => !v)} className={toggleChipClass(showBoll)}>
            BOLL
          </button>
          {markers.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSignals((v) => !v)}
              className={toggleChipClass(showSignals)}
            >
              信号打点
            </button>
          )}
          {enableSubcharts && hasVolumeData && (
            <button
              type="button"
              onClick={() => setShowVolume((v) => !v)}
              className={toggleChipClass(showVolume)}
            >
              成交量
            </button>
          )}
          <button
            type="button"
            onClick={() => setLogScale((v) => !v)}
            className={toggleChipClass(logScale)}
          >
            对数
          </button>
          <button
            type="button"
            onClick={() => {
              setFocusedDate(null);
              applyVisibleRange(activeRange);
            }}
            className={`px-2 py-1 rounded-md border text-xs transition-colors ${
              isDark
                ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                : 'border-gray-200 text-gray-600 hover:bg-gray-100'
            }`}
            title="恢复当前视野"
          >
            重置
          </button>
        </div>
      </div>

      {/* 券商实时 OHLC + MA/BOLL 读数栏（随十字光标联动） */}
      {activeBar && (
        <div
          className="px-3 sm:px-4 py-2 border-b text-xs flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums"
          style={{ borderColor: colors.border }}
        >
          <span className="font-semibold">
            {activeBar.date}
            {focusedDate === activeBar.date && !hoverDate ? (
              <span className="ml-1 text-blue-500 font-normal">(已定位)</span>
            ) : null}
          </span>
          <span>
            开 <strong className={chgColorClass(activeBar.change, isDark)}>{fmtPrice(activeBar.o, priceDecimals)}</strong>
          </span>
          <span>
            高 <strong className={chgColorClass(activeBar.change, isDark)}>{fmtPrice(activeBar.h, priceDecimals)}</strong>
          </span>
          <span>
            低 <strong className={chgColorClass(activeBar.change, isDark)}>{fmtPrice(activeBar.l, priceDecimals)}</strong>
          </span>
          <span>
            收 <strong className={chgColorClass(activeBar.change, isDark)}>{fmtPrice(activeBar.c, priceDecimals)}</strong>
          </span>
          {activeBar.changePercent !== null && (
            <span className={`font-semibold ${chgColorClass(activeBar.changePercent, isDark)}`}>
              {activeBar.changePercent > 0 ? '+' : ''}
              {activeBar.changePercent.toFixed(2)}%
            </span>
          )}
          {activeBar.v !== null && (
            <span className={isDark ? 'text-slate-400' : 'text-gray-500'}>
              量 {fmtVolume(activeBar.v)}
              {activeBar.volumeRatio !== null ? ` (量比 ${activeBar.volumeRatio.toFixed(2)})` : ''}
            </span>
          )}
          {showMA && (
            <>
              <span className="opacity-30">|</span>
              <span style={{ color: colors.ma20 }} className="font-semibold">
                MA20 {fmtPrice(activeBar.ma20, priceDecimals)}
              </span>
              <span style={{ color: colors.ma60 }}>
                MA60 {fmtPrice(activeBar.ma60, priceDecimals)}
              </span>
              {showLongMA && (
                <>
                  <span style={{ color: colors.ma120 }}>
                    MA120 {fmtPrice(activeBar.ma120, priceDecimals)}
                  </span>
                  <span style={{ color: colors.ma250 }}>
                    MA250 {fmtPrice(activeBar.ma250, priceDecimals)}
                  </span>
                </>
              )}
            </>
          )}
          {showBoll && (
            <span style={{ color: colors.bollMid }}>
              BOLL({fmtPrice(activeBar.bollUpper, 1)} / {fmtPrice(activeBar.bollMid, 1)} /{' '}
              {fmtPrice(activeBar.bollLower, 1)})
            </span>
          )}
        </div>
      )}

      {/* K线多 Pane 画布 */}
      {bars.length === 0 ? (
        <div
          className="flex items-center justify-center text-sm opacity-60"
          style={{ height: 360 }}
        >
          暂无 K 线数据
        </div>
      ) : (
        <div ref={containerRef} className="w-full" style={{ height: chartHeight }} />
      )}

      {/* 底部副图一键切换条 + 展开第二对比副图 + 副图实时读数 */}
      {enableSubcharts && bars.length > 0 && (
        <div
          className="px-3 sm:px-4 py-2.5 border-t space-y-2 text-xs"
          style={{ backgroundColor: colors.toolbarBg, borderColor: colors.border }}
        >
          {/* 副图 1 行 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="opacity-65">副图1：</span>
              {SUBCHART_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setSub1(opt.key);
                    if (sub2 === opt.key) {
                      setSub2(SUBCHART_OPTIONS.find((o) => o.key !== opt.key)?.key ?? null);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                    sub1 === opt.key
                      ? 'bg-blue-600 text-white'
                      : isDark
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-gray-600 hover:bg-gray-200/70'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleToggleSub2}
                className={`ml-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                  sub2
                    ? isDark
                      ? 'border-amber-500/60 text-amber-400 bg-amber-500/10'
                      : 'border-amber-400 text-amber-700 bg-amber-50'
                    : isDark
                      ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-100'
                }`}
              >
                {sub2 ? '− 收起副图2' : '+ 对比副图'}
              </button>
            </div>
            <div className="tabular-nums">{renderSubReadout(sub1, activeBar)}</div>
          </div>

          {/* 副图 2 行（按需展开） */}
          {sub2 && (
            <div
              className="pt-2 border-t flex flex-wrap items-center justify-between gap-2"
              style={{ borderColor: colors.border }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="opacity-65">副图2：</span>
                {SUBCHART_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={opt.key === sub1}
                    onClick={() => setSub2(opt.key)}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors disabled:opacity-35 ${
                      sub2 === opt.key
                        ? 'bg-blue-600 text-white'
                        : isDark
                          ? 'text-slate-300 hover:bg-slate-800'
                          : 'text-gray-600 hover:bg-gray-200/70'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="tabular-nums">{renderSubReadout(sub2, activeBar)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
