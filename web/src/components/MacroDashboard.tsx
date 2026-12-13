import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

// 项目约定：VITE_API_BASE_URL 生产=/api，开发=http://localhost:3000/api
const API = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

interface MetricMeta {
  metric: string;
  label: string;
  group: 'fx' | 'asia' | 'cb';
  unit: string;
  decimals: number;
  defaultSource: string;
}

interface MetricLatest {
  metric: string;
  date: string;
  value: number;
  prevDate: string | null;
  prevValue: number | null;
  daysStale: number;
  source: string | null;
  minDate: string | null;
  hasData: boolean;
}

interface Overview {
  unifiedStart: string | null;
  metrics: MetricLatest[];
}

interface SeriesPoint {
  date: string;
  value: number;
}

const METRIC_COLOR: Record<string, string> = {
  us_10y_yield: '#dc2626',
  cn_30y_yield: '#2563eb',
  dxy: '#4f46e5',
  usdcnh: '#d97706',
  gold_usd: '#ca8a04',
  usd_jpy: '#0891b2',
  eurusd: '#7c3aed',
  nikkei225: '#db2777',
  sensex: '#059669',
  etf_511380: '#ea580c',
};

const FALLBACK_PALETTE = [
  '#2563eb',
  '#d97706',
  '#059669',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
  '#ea580c',
  '#64748b',
];

const RANGES: { key: string; label: string; days: number | null }[] = [
  { key: '1m', label: '1月', days: 31 },
  { key: '3m', label: '3月', days: 93 },
  { key: '6m', label: '6月', days: 186 },
  { key: '1y', label: '1年', days: 365 },
  { key: '3y', label: '3年', days: 1095 },
  { key: 'all', label: '全部', days: null },
];

const PRESETS: { label: string; keys: string[]; mode: 'norm' | 'dual' }[] = [
  { label: '美元·黄金·人民币', keys: ['dxy', 'gold_usd', 'usdcnh'], mode: 'norm' },
  { label: '美债 vs 中债', keys: ['us_10y_yield', 'cn_30y_yield'], mode: 'dual' },
  { label: '亚太权益·可转债', keys: ['nikkei225', 'sensex', 'etf_511380'], mode: 'norm' },
  { label: '黄金 vs 美债10Y', keys: ['gold_usd', 'us_10y_yield'], mode: 'dual' },
];

const RATE_METRICS = new Set(['us_10y_yield', 'cn_30y_yield']);
const EQUITY_CB_METRICS = new Set(['nikkei225', 'sensex', 'etf_511380']);

function getMetricColor(metric: string, idx = 0): string {
  return METRIC_COLOR[metric] || FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length];
}

function todayStr(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

function shiftDate(days: number): string {
  const d = new Date();
  d.setTime(d.getTime() + days * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(d);
}

function fmtValue(v: number | null | undefined, decimals: number, unit: string): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '--';
  return v.toFixed(decimals) + unit;
}

function fmtDelta(
  curr: number | null | undefined,
  prev: number | null | undefined,
  unit: string,
): string {
  if (
    curr === null ||
    curr === undefined ||
    prev === null ||
    prev === undefined ||
    Number.isNaN(curr) ||
    Number.isNaN(prev)
  ) {
    return '--';
  }
  const d = curr - prev;
  if (Math.abs(d) < 1e-9) return unit === '%' ? '0.0 bp' : '0.00%';
  const sign = d > 0 ? '+' : '';
  if (unit === '%') return `${sign}${(d * 100).toFixed(1)} bp`;
  if (Math.abs(prev) < 1e-9) return '--';
  return `${sign}${((d / prev) * 100).toFixed(2)}%`;
}

/** A股口径：正红、负绿、0中性灰 */
function deltaColorClass(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || Number.isNaN(delta) || Math.abs(delta) < 1e-9) {
    return 'text-gray-500';
  }
  return delta > 0 ? 'text-red-600' : 'text-green-600';
}

function calcRangeStats(pts: SeriesPoint[]) {
  if (!pts.length) {
    return {
      hasPts: false,
      first: null as number | null,
      last: null as number | null,
      min: null as number | null,
      max: null as number | null,
      avg: null as number | null,
      rangeDelta: null as number | null,
      pctPos: 50,
    };
  }
  const vals = pts.map((p) => p.value);
  const first = vals[0];
  const last = vals[vals.length - 1];
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const pctPos = max > min ? ((last - min) / (max - min)) * 100 : 50;
  return {
    hasPts: true,
    first,
    last,
    min,
    max,
    avg,
    rangeDelta: last - first,
    pctPos,
  };
}

/**
 * 派生中美利差（美10Y − 中30Y，单位 bp）：
 * 对齐美/中不同节假日——按并集交易日排序，若单边当日休市则沿用前一日最新收益率（仅在两边均有起始值后输出）。
 */
function computeUsCnSpread(usPts: SeriesPoint[], cnPts: SeriesPoint[]): SeriesPoint[] {
  if (!usPts.length || !cnPts.length) return [];
  const usMap = new Map(usPts.map((p) => [p.date, p.value]));
  const cnMap = new Map(cnPts.map((p) => [p.date, p.value]));
  const allDates = [...new Set([...usMap.keys(), ...cnMap.keys()])].sort();

  const out: SeriesPoint[] = [];
  let lastUs: number | null = null;
  let lastCn: number | null = null;
  for (const d of allDates) {
    if (usMap.has(d)) lastUs = usMap.get(d)!;
    if (cnMap.has(d)) lastCn = cnMap.get(d)!;
    if (lastUs !== null && lastCn !== null) {
      out.push({
        date: d,
        value: Number(((lastUs - lastCn) * 100).toFixed(1)),
      });
    }
  }
  return out;
}

/** 单指标面积折线图（可选底部 DataZoom 缩放滑块） */
function MacroLineChart({
  points,
  decimals,
  unit,
  color,
  height = 128,
  enableZoom = false,
  label = '',
}: {
  points: SeriesPoint[];
  decimals: number;
  unit: string;
  color: string;
  height?: number;
  enableZoom?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const data = useMemo(() => points.map((p) => [p.date, p.value]), [points]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !data.length) return;
    const chart = echarts.init(el);

    const vals = data.map((d) => d[1] as number).filter((v) => !Number.isNaN(v));
    const dmin = Math.min(...vals);
    const dmax = Math.max(...vals);
    const span = dmax - dmin || Math.abs(dmax) * 0.04 || 1;
    const pad = span * 0.08;

    chart.setOption({
      animationDuration: 260,
      grid: {
        left: 54,
        right: 14,
        top: 12,
        bottom: enableZoom ? 48 : 22,
      },
      xAxis: {
        type: 'time',
        axisLabel: { fontSize: 10, color: '#6b7280', hideOverlap: true },
        axisLine: { lineStyle: { color: '#e5e7eb' } },
      },
      yAxis: {
        type: 'value',
        min: dmin - pad,
        max: dmax + pad,
        axisLabel: {
          fontSize: 10,
          color: '#6b7280',
          formatter: (v: number) => v.toFixed(decimals > 2 ? 2 : decimals) + unit,
        },
        splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(255,255,255,0.96)',
        borderColor: '#e5e7eb',
        borderWidth: 1,
        textStyle: { color: '#111827', fontSize: 12 },
        valueFormatter: (v: any) =>
          typeof v === 'number' ? v.toFixed(decimals) + unit : String(v),
        axisPointer: { type: 'line', lineStyle: { color: '#9ca3af', type: 'dashed' } },
      },
      dataZoom: enableZoom
        ? [
            { type: 'inside', throttle: 50 },
            {
              type: 'slider',
              height: 18,
              bottom: 6,
              borderColor: '#e5e7eb',
              fillerColor: 'rgba(37, 99, 235, 0.12)',
              handleSize: '80%',
            },
          ]
        : [],
      series: [
        {
          name: label || '数值',
          type: 'line',
          data,
          showSymbol: data.length <= 3,
          symbolSize: 5,
          smooth: false,
          lineStyle: { width: 1.8, color },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: `${color}30` },
              { offset: 1, color: `${color}03` },
            ]),
          },
          color,
        },
      ],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [data, decimals, unit, color, enableZoom, label]);

  if (!data.length) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center text-xs text-gray-400 bg-gray-50 rounded-lg"
      >
        暂无数据
      </div>
    );
  }
  return <div ref={ref} style={{ height, width: '100%' }} />;
}

/** 跨组自由对比图（支持归一化 % 与 2 指标双 Y 轴原值 + DataZoom 区域缩放） */
function MacroCompareChart({
  metrics,
  seriesMap,
  mode,
  height = 310,
}: {
  metrics: MetricMeta[];
  seriesMap: Record<string, SeriesPoint[]>;
  mode: 'norm' | 'dual';
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const isDual = mode === 'dual' && metrics.length === 2;

  const seriesItems = useMemo(() => {
    return metrics.map((m, i) => {
      const pts = seriesMap[m.metric] || [];
      const base = pts.length ? pts[0].value : null;
      const color = getMetricColor(m.metric, i);
      const rawMap = new Map(pts.map((p) => [p.date, p.value]));
      const data = isDual
        ? pts.map((p) => [p.date, p.value])
        : base && Math.abs(base) > 1e-9
          ? pts.map((p) => [p.date, Number((((p.value / base) - 1) * 100).toFixed(3))])
          : [];
      return { meta: m, color, data, rawMap };
    });
  }, [metrics, seriesMap, isDual]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !seriesItems.some((s) => s.data.length)) return;
    const chart = echarts.init(el);

    const calcRange = (arr: number[]) => {
      if (!arr.length) return { min: 0, max: 1 };
      const mn = Math.min(...arr);
      const mx = Math.max(...arr);
      const span = mx - mn || Math.abs(mx) * 0.04 || 1;
      const pad = span * 0.08;
      return { min: mn - pad, max: mx + pad };
    };

    const yAxes: any[] = [];
    if (isDual) {
      const r0 = calcRange(seriesItems[0].data.map((d) => d[1] as number));
      const r1 = calcRange(seriesItems[1].data.map((d) => d[1] as number));
      const m0 = seriesItems[0].meta;
      const m1 = seriesItems[1].meta;
      yAxes.push(
        {
          type: 'value',
          min: r0.min,
          max: r0.max,
          position: 'left',
          axisLabel: {
            fontSize: 10,
            color: seriesItems[0].color,
            formatter: (v: number) => v.toFixed(m0.decimals > 2 ? 2 : m0.decimals) + m0.unit,
          },
          splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
        },
        {
          type: 'value',
          min: r1.min,
          max: r1.max,
          position: 'right',
          axisLabel: {
            fontSize: 10,
            color: seriesItems[1].color,
            formatter: (v: number) => v.toFixed(m1.decimals > 2 ? 2 : m1.decimals) + m1.unit,
          },
          splitLine: { show: false },
        },
      );
    } else {
      const allVals = seriesItems
        .flatMap((s) => s.data.map((d) => d[1] as number))
        .filter((v) => !Number.isNaN(v));
      const r = calcRange(allVals);
      yAxes.push({
        type: 'value',
        min: r.min,
        max: r.max,
        axisLabel: {
          fontSize: 10,
          color: '#6b7280',
          formatter: (v: number) =>
            `${v > 0 ? '+' : ''}${Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1)}%`,
        },
        splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
      });
    }

    chart.setOption({
      animationDuration: 260,
      grid: {
        left: 58,
        right: isDual ? 58 : 18,
        top: 32,
        bottom: 52,
      },
      legend: {
        top: 0,
        textStyle: { fontSize: 11, color: '#374151' },
        itemWidth: 14,
      },
      xAxis: {
        type: 'time',
        axisLabel: { fontSize: 10, color: '#6b7280', hideOverlap: true },
        axisLine: { lineStyle: { color: '#e5e7eb' } },
      },
      yAxis: yAxes,
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(255,255,255,0.96)',
        borderColor: '#e5e7eb',
        borderWidth: 1,
        textStyle: { color: '#111827', fontSize: 12 },
        formatter: (params: any) => {
          const list = Array.isArray(params) ? params : [params];
          if (!list.length) return '';
          const rawDate = list[0]?.value?.[0] ?? '';
          const dateStr =
            typeof rawDate === 'string'
              ? rawDate
              : new Date(rawDate).toISOString().slice(0, 10);
          const rows = list
            .map((p: any) => {
              const item = seriesItems[p.seriesIndex];
              const val = p.value?.[1];
              if (!item || typeof val !== 'number') return '';
              const rawVal = item.rawMap.get(dateStr);
              const valText = isDual
                ? fmtValue(val, item.meta.decimals, item.meta.unit)
                : `${val > 0 ? '+' : ''}${val.toFixed(2)}%${
                    rawVal !== undefined
                      ? ` <span style="color:#6b7280">(${fmtValue(rawVal, item.meta.decimals, item.meta.unit)})</span>`
                      : ''
                  }`;
              return `<div style="display:flex;justify-content:space-between;gap:14px;line-height:1.7">
                <span>${p.marker}${item.meta.label}</span>
                <span style="font-weight:600">${valText}</span>
              </div>`;
            })
            .join('');
          return `<div style="min-width:185px"><div style="font-weight:600;border-bottom:1px solid #f3f4f6;padding-bottom:3px;margin-bottom:4px">${dateStr}</div>${rows}</div>`;
        },
      },
      dataZoom: [
        { type: 'inside', throttle: 50 },
        {
          type: 'slider',
          height: 20,
          bottom: 6,
          borderColor: '#e5e7eb',
          fillerColor: 'rgba(37, 99, 235, 0.12)',
          handleSize: '80%',
        },
      ],
      series: seriesItems.map((s, idx) => ({
        name: s.meta.label,
        type: 'line' as const,
        yAxisIndex: isDual && idx === 1 ? 1 : 0,
        data: s.data,
        showSymbol: s.data.length <= 3,
        symbolSize: 4,
        smooth: false,
        lineStyle: { width: 1.9 },
        color: s.color,
        markLine:
          !isDual && idx === 0
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: '#9ca3af', type: 'dashed', width: 1 },
                label: { show: false },
                data: [{ yAxis: 0 }],
              }
            : undefined,
      })),
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [seriesItems, isDual]);

  if (!seriesItems.some((s) => s.data.length)) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center text-xs text-gray-400 bg-gray-50 rounded-xl"
      >
        所选指标在当前区间暂无数据
      </div>
    );
  }
  return <div ref={ref} style={{ height, width: '100%' }} />;
}

export function MacroDashboard() {
  const [metas, setMetas] = useState<MetricMeta[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [seriesMap, setSeriesMap] = useState<Record<string, SeriesPoint[]>>({});
  const [rangeKey, setRangeKey] = useState('all');
  const [selectedKeys, setSelectedKeys] = useState<string[]>(['dxy', 'gold_usd', 'usdcnh']);
  const [compareMode, setCompareMode] = useState<'norm' | 'dual'>('norm');
  const [modalMetric, setModalMetric] = useState<MetricMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mRes, oRes] = await Promise.all([
          fetch(`${API}/macro/metrics`),
          fetch(`${API}/macro/overview`),
        ]);
        if (!mRes.ok || !oRes.ok) throw new Error(`API ${mRes.status}/${oRes.status}`);
        const metrics: MetricMeta[] = await mRes.json();
        const ov: Overview = await oRes.json();
        if (cancelled) return;
        setMetas(metrics);
        setOverview(ov);

        // 校验默认对比选中的指标存在
        const validSet = new Set(metrics.map((m) => m.metric));
        setSelectedKeys((prev) => {
          const kept = prev.filter((k) => validSet.has(k));
          return kept.length ? kept : metrics.slice(0, 3).map((m) => m.metric);
        });

        // 从库内统一起点到今天全量拉取，前端按区间瞬时切片
        const from = ov.unifiedStart || shiftDate(-1095);
        const sRes = await fetch(
          `${API}/macro/series?metrics=${metrics.map((m) => m.metric).join(',')}&from=${from}&to=${todayStr()}`,
        );
        if (!sRes.ok) throw new Error(`series API ${sRes.status}`);
        const sData: { series: Record<string, SeriesPoint[]> } = await sRes.json();
        if (!cancelled) setSeriesMap(sData.series || {});
      } catch (e: any) {
        if (!cancelled) setError(String(e?.message || e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ESC 关闭放大弹窗
  useEffect(() => {
    if (!modalMetric) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalMetric(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modalMetric]);

  const rangeDays = RANGES.find((r) => r.key === rangeKey)?.days ?? null;
  const fromCutoff = rangeDays === null ? '0000-01-01' : shiftDate(-rangeDays);

  const slicedMap = useMemo(() => {
    const out: Record<string, SeriesPoint[]> = {};
    for (const [k, pts] of Object.entries(seriesMap)) {
      out[k] = pts.filter((p) => p.date >= fromCutoff);
    }
    return out;
  }, [seriesMap, fromCutoff]);

  const latestByMetric = useMemo(() => {
    const m: Record<string, MetricLatest> = {};
    for (const x of overview?.metrics || []) m[x.metric] = x;
    return m;
  }, [overview]);

  // 科学重组 3 大主题区（无需改后端接口）
  const rateMetas = useMemo(() => metas.filter((m) => RATE_METRICS.has(m.metric)), [metas]);
  const fxGoldMetas = useMemo(
    () => metas.filter((m) => !RATE_METRICS.has(m.metric) && !EQUITY_CB_METRICS.has(m.metric)),
    [metas],
  );
  const equityCbMetas = useMemo(
    () => metas.filter((m) => EQUITY_CB_METRICS.has(m.metric)),
    [metas],
  );

  const selectedMetas = useMemo(
    () =>
      selectedKeys
        .map((k) => metas.find((m) => m.metric === k))
        .filter((m): m is MetricMeta => !!m),
    [selectedKeys, metas],
  );

  // 实时派生中美利差（美10Y - 中30Y，单位 bp）
  const spreadPoints = useMemo(
    () => computeUsCnSpread(slicedMap['us_10y_yield'] || [], slicedMap['cn_30y_yield'] || []),
    [slicedMap],
  );
  const spreadStats = useMemo(() => calcRangeStats(spreadPoints), [spreadPoints]);
  const spreadPrev =
    spreadPoints.length >= 2 ? spreadPoints[spreadPoints.length - 2].value : null;
  const spreadDayDelta =
    spreadStats.last !== null && spreadPrev !== null ? spreadStats.last - spreadPrev : null;

  const toggleCompareKey = (key: string) => {
    setSelectedKeys((prev) => {
      let next: string[];
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        next = prev.filter((k) => k !== key);
      } else {
        next = prev.length >= 5 ? [...prev.slice(1), key] : [...prev, key];
      }
      if (next.length !== 2 && compareMode === 'dual') {
        setCompareMode('norm');
      }
      return next;
    });
  };

  const applyPreset = (preset: { keys: string[]; mode: 'norm' | 'dual' }) => {
    const valid = preset.keys.filter((k) => metas.some((m) => m.metric === k));
    if (!valid.length) return;
    setSelectedKeys(valid);
    setCompareMode(valid.length === 2 ? preset.mode : 'norm');
  };

  const renderMetricCard = (meta: MetricMeta, idx: number) => {
    const latest = latestByMetric[meta.metric];
    const pts = slicedMap[meta.metric] || [];
    const stats = calcRangeStats(pts);
    const color = getMetricColor(meta.metric, idx);
    const dayDelta =
      latest?.hasData && latest.prevValue !== null ? latest.value - latest.prevValue : null;
    const isCompared = selectedKeys.includes(meta.metric);
    const pctLabel =
      stats.pctPos >= 75 ? '区间高位' : stats.pctPos <= 25 ? '区间低位' : '区间中位';

    return (
      <div
        key={meta.metric}
        className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm hover:border-blue-300 transition-colors flex flex-col justify-between space-y-2.5"
      >
        {/* 顶行：标题 + 最新值与日变动 */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
              <span className="text-sm font-semibold text-gray-900 truncate">{meta.label}</span>
            </div>
            <div className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
              {latest?.hasData ? `截至 ${latest.date}` : '暂无数据'}
              {latest?.daysStale && latest.daysStale > 0 ? ` · 滞后${latest.daysStale}天` : ''}
            </div>
          </div>

          <div className="text-right tabular-nums shrink-0">
            <div className="text-lg font-bold text-gray-900">
              {fmtValue(latest?.value, meta.decimals, meta.unit)}
            </div>
            <div
              className={`text-xs font-semibold ${deltaColorClass(dayDelta)}`}
              title={latest?.prevDate ? `较 ${latest.prevDate}` : ''}
            >
              日 {fmtDelta(latest?.value, latest?.prevValue, meta.unit)}
            </div>
          </div>
        </div>

        {/* 区间涨跌 + 历史分位条 */}
        {stats.hasPts && (
          <div className="space-y-1 text-xs tabular-nums">
            <div className="flex items-center justify-between text-gray-500">
              <span>
                区间{' '}
                <strong className={deltaColorClass(stats.rangeDelta)}>
                  {fmtDelta(stats.last, stats.first, meta.unit)}
                </strong>
              </span>
              <span>
                {pctLabel} ({stats.pctPos.toFixed(0)}%)
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(4, Math.min(100, stats.pctPos))}%`,
                  backgroundColor: color,
                }}
              />
            </div>
          </div>
        )}

        {/* 折线小图 */}
        <MacroLineChart
          points={pts}
          decimals={meta.decimals}
          unit={meta.unit}
          color={color}
          height={126}
          label={meta.label}
        />

        {/* 底部范围与操作 */}
        <div className="pt-1 border-t border-gray-100 flex items-center justify-between text-xs text-gray-400 tabular-nums">
          <span>
            {stats.hasPts
              ? `低 ${fmtValue(stats.min, meta.decimals, meta.unit)} · 高 ${fmtValue(stats.max, meta.decimals, meta.unit)}`
              : '—'}
          </span>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => toggleCompareKey(meta.metric)}
              className={`font-medium transition-colors ${
                isCompared ? 'text-blue-600' : 'text-gray-500 hover:text-blue-600'
              }`}
            >
              {isCompared ? '✓ 对比中' : '+ 对比'}
            </button>
            <button
              type="button"
              onClick={() => setModalMetric(meta)}
              className="text-blue-600 hover:text-blue-700 font-medium"
            >
              放大 ↗
            </button>
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          宏观看板加载失败：{error}
        </div>
      </div>
    );
  }

  const canDual = selectedMetas.length === 2;

  return (
    <div className="min-h-screen bg-gray-50 pb-12">
      <div className="max-w-7xl mx-auto px-4 py-5 space-y-6">
        {/* 头部 + 全局区间控制 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900">宏观看板</h1>
            <p className="text-xs text-gray-500 mt-1">
              {overview?.unifiedStart
                ? `数据自 ${overview.unifiedStart} 起（各指标统一历史起点）`
                : '暂无数据'}
              {' · '}
              每日 22:10（北京时间）自动更新
            </p>
          </div>
          <div className="inline-flex rounded-xl bg-white border border-gray-200 p-1 shadow-sm">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRangeKey(r.key)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  rangeKey === r.key
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* 数据新鲜度提示：仅提示“无数据”或明显滞后（>3天） */}
        {(() => {
          const noData = (overview?.metrics || []).filter((m) => !m.hasData);
          const stuck = (overview?.metrics || []).filter((m) => m.hasData && m.daysStale > 3);
          if (!noData.length && !stuck.length) return null;
          const label = (m: MetricLatest) =>
            `${metas.find((x) => x.metric === m.metric)?.label || m.metric}${
              m.hasData ? `（截至 ${m.date}，滞后${m.daysStale}天）` : '（暂无数据）'
            }`;
          return (
            <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1">
              {stuck.length > 0 && (
                <div>
                  以下指标数据明显滞后（服务端该源每日自动重试，恢复后自动补齐历史）：
                  {stuck.map((m) => (
                    <span key={m.metric} className="mx-1.5 font-semibold">
                      {label(m)}
                    </span>
                  ))}
                </div>
              )}
              {noData.length > 0 && (
                <div>
                  以下指标暂无数据（等待数据源恢复，每日 22:10 自动重试）：
                  {noData.map((m) => (
                    <span key={m.metric} className="mx-1.5 font-semibold">
                      {label(m)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* 1. 一屏速览条（点击直接加入/移出下方自由对比台） */}
        <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-gray-800">
              核心指标一屏速览（点击任意卡片切换加入下方对比，最多 5 项）
            </span>
            <span className="text-gray-400">红涨绿跌 · 含日变动与当前区间变动</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {metas.map((m, idx) => {
              const latest = latestByMetric[m.metric];
              const pts = slicedMap[m.metric] || [];
              const stats = calcRangeStats(pts);
              const dayDelta =
                latest?.hasData && latest.prevValue !== null
                  ? latest.value - latest.prevValue
                  : null;
              const selected = selectedKeys.includes(m.metric);
              const color = getMetricColor(m.metric, idx);

              return (
                <button
                  key={m.metric}
                  type="button"
                  onClick={() => toggleCompareKey(m.metric)}
                  className={`text-left p-2.5 rounded-xl border transition-all ${
                    selected
                      ? 'border-blue-500 bg-blue-50/50 shadow-sm'
                      : 'border-gray-200 bg-gray-50/50 hover:border-gray-300 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-xs">
                    <span className="font-medium text-gray-800 truncate">{m.label}</span>
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                  </div>
                  <div className="text-sm font-bold text-gray-900 tabular-nums mt-1">
                    {fmtValue(latest?.value, m.decimals, m.unit)}
                  </div>
                  <div className="flex items-center justify-between text-[11px] tabular-nums mt-0.5">
                    <span className={`font-semibold ${deltaColorClass(dayDelta)}`}>
                      日 {fmtDelta(latest?.value, latest?.prevValue, m.unit)}
                    </span>
                    <span className="text-gray-400">
                      区 {fmtDelta(stats.last, stats.first, m.unit)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 跨组自由对比台 */}
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-gray-900">跨指标自由对比台</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                支持跨组叠加与底部拖动缩放；选中 2 项时可切换「双Y轴原值」直接对比利率与价格
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="px-2.5 py-1 rounded-lg border border-gray-200 bg-gray-50 text-gray-700 hover:border-blue-400 hover:text-blue-600 transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-gray-50">
                <button
                  type="button"
                  onClick={() => setCompareMode('norm')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    compareMode === 'norm' || !canDual
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  归一化 %
                </button>
                <button
                  type="button"
                  disabled={!canDual}
                  onClick={() => setCompareMode('dual')}
                  title="选中 2 个指标时可切换双 Y 轴查看原值"
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors disabled:opacity-40 ${
                    compareMode === 'dual' && canDual
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  双Y轴原值
                </button>
              </div>
            </div>
          </div>

          {/* 已选标签 */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {selectedMetas.map((m, idx) => (
              <span
                key={m.metric}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gray-50 border border-gray-200 text-gray-700"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: getMetricColor(m.metric, idx) }}
                />
                <span className="font-medium">{m.label}</span>
                {selectedMetas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => toggleCompareKey(m.metric)}
                    className="text-gray-400 hover:text-red-600 ml-0.5"
                    title="移出对比"
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>

          <MacroCompareChart
            metrics={selectedMetas}
            seriesMap={slicedMap}
            mode={canDual ? compareMode : 'norm'}
          />
        </div>

        {/* 3. 专区一：利率与中美利差（独立成区，避免利率百分比归一化失真） */}
        {rateMetas.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-gray-900">利率与中美利差</h2>
              <span className="text-xs text-gray-400">
                原始收益率（%）展示 + 实时派生中美利差（美10Y − 中30Y）
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 左 5 列：美债10Y + 中债30Y */}
              <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
                {rateMetas.map((m, idx) => renderMetricCard(m, idx))}
              </div>

              {/* 右 7 列：派生中美利差大卡 */}
              <div className="lg:col-span-7 bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-gray-900">
                          中美利差（美10Y − 中30Y）
                        </h3>
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                          自动派生
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        观察跨境套利空间与人民币汇率压力的核心锚（跨节假日自动沿用前值对齐）
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-2xl font-bold text-gray-900">
                        {spreadStats.last !== null ? `${spreadStats.last.toFixed(1)} bp` : '--'}
                      </div>
                      <div className={`text-xs font-semibold ${deltaColorClass(spreadDayDelta)}`}>
                        {spreadDayDelta !== null
                          ? `日 ${spreadDayDelta > 0 ? '+' : ''}${spreadDayDelta.toFixed(1)} bp`
                          : '--'}
                      </div>
                    </div>
                  </div>

                  {spreadStats.hasPts && (
                    <div className="grid grid-cols-3 gap-2.5 text-xs tabular-nums">
                      <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-100">
                        <div className="text-gray-400">区间最低</div>
                        <div className="font-bold text-gray-900 mt-0.5">
                          {spreadStats.min?.toFixed(1)} bp
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-100">
                        <div className="text-gray-400">区间均值</div>
                        <div className="font-bold text-gray-900 mt-0.5">
                          {spreadStats.avg?.toFixed(1)} bp
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-gray-50 border border-gray-100">
                        <div className="text-gray-400">区间最高 / 分位</div>
                        <div className="font-bold text-gray-900 mt-0.5">
                          {spreadStats.max?.toFixed(1)} bp ({spreadStats.pctPos.toFixed(0)}%)
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-4">
                  <MacroLineChart
                    points={spreadPoints}
                    decimals={1}
                    unit=" bp"
                    color="#d97706"
                    height={310}
                    enableZoom
                    label="中美利差"
                  />
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 4. 专区二：汇率与黄金 */}
        {fxGoldMetas.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-gray-900">汇率与黄金</h2>
              <span className="text-xs text-gray-400">美元信用体系、主要汇价与避险资产</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {fxGoldMetas.map((m, idx) => renderMetricCard(m, idx + 2))}
            </div>
          </section>
        )}

        {/* 5. 专区三：亚太市场与可转债（3列排满） */}
        {equityCbMetas.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-bold text-gray-900">亚太市场与可转债</h2>
              <span className="text-xs text-gray-400">外围权益风险偏好与股债平衡参照</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {equityCbMetas.map((m, idx) => renderMetricCard(m, idx + 7))}
            </div>
          </section>
        )}

        {/* 页脚：来源说明 */}
        <div className="text-[11px] text-gray-400 border-t border-gray-200 pt-4 leading-relaxed">
          日度来源：新浪外汇/黄金/美元指数（usdcnh、usd_jpy、eurusd、gold_usd、dxy）、腾讯行情（nikkei225）、
          中债（cn_30y_yield）、美国财政部（us_10y_yield）、新浪K线（etf_511380）、
          东财（sensex 及部分历史K线；该源在服务器偶发不可达，恢复后每日自动补齐历史）。
          usd_jpy/eurusd 历史为欧洲央行参考汇率（frankfurter），东财恢复后以行情K线覆盖。
          统一历史起点由 scripts/backfill-macro.js 计算并保存。
        </div>
      </div>

      {/* 单指标放大细看弹窗（含 DataZoom 拖动缩放 + 区间极值统计） */}
      {modalMetric && (() => {
        const pts = slicedMap[modalMetric.metric] || [];
        const latest = latestByMetric[modalMetric.metric];
        const stats = calcRangeStats(pts);
        const dayDelta =
          latest?.hasData && latest.prevValue !== null ? latest.value - latest.prevValue : null;
        const color = getMetricColor(modalMetric.metric);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalMetric(null);
            }}
          >
            <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
                  <h3 className="text-base font-bold text-gray-900">{modalMetric.label}</h3>
                  <span className="text-base font-bold text-gray-900 tabular-nums">
                    {fmtValue(latest?.value, modalMetric.decimals, modalMetric.unit)}
                  </span>
                  <span className={`text-xs font-semibold tabular-nums ${deltaColorClass(dayDelta)}`}>
                    日 {fmtDelta(latest?.value, latest?.prevValue, modalMetric.unit)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalMetric(null)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-800 hover:bg-gray-100"
                >
                  ✕
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-gray-400">当前区间变动</div>
                    <div className={`font-bold text-sm mt-0.5 ${deltaColorClass(stats.rangeDelta)}`}>
                      {fmtDelta(stats.last, stats.first, modalMetric.unit)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-gray-400">区间最高</div>
                    <div className="font-bold text-sm text-gray-900 mt-0.5">
                      {fmtValue(stats.max, modalMetric.decimals, modalMetric.unit)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-gray-400">区间最低</div>
                    <div className="font-bold text-sm text-gray-900 mt-0.5">
                      {fmtValue(stats.min, modalMetric.decimals, modalMetric.unit)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-gray-400">所选区间分位</div>
                    <div className="font-bold text-sm text-gray-900 mt-0.5">
                      {stats.hasPts ? `${stats.pctPos.toFixed(1)}%` : '--'}
                    </div>
                  </div>
                </div>

                <MacroLineChart
                  points={pts}
                  decimals={modalMetric.decimals}
                  unit={modalMetric.unit}
                  color={color}
                  height={340}
                  enableZoom
                  label={modalMetric.label}
                />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
