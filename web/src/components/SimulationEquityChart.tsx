import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import {
  getAccountSnapshots,
  fmtMoney,
  fmtSignedMoney,
  fmtSignedPercent,
  pnlTextClass,
  type SnapshotPoint,
} from '../services/simulation-api';

echarts.use([LineChart, GridComponent, TooltipComponent, MarkLineComponent, CanvasRenderer]);

type RangeKey = '1m' | '3m' | '6m' | '1y' | 'all';
type MetricMode = 'rate' | 'assets';

const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: '1m', label: '近1月' },
  { key: '3m', label: '近3月' },
  { key: '6m', label: '近6月' },
  { key: '1y', label: '近1年' },
  { key: 'all', label: '全部' },
];

interface SimulationEquityChartProps {
  accountId: string;
  refreshKey?: number;
}

export function SimulationEquityChart({
  accountId,
  refreshKey = 0,
}: SimulationEquityChartProps) {
  const [range, setRange] = useState<RangeKey>('all');
  const [metric, setMetric] = useState<MetricMode>('rate');
  const [points, setPoints] = useState<SnapshotPoint[]>([]);
  const [initialCapital, setInitialCapital] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const chartRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    getAccountSnapshots(accountId, range)
      .then((res) => {
        if (cancelled) return;
        setPoints(res.points || []);
        setInitialCapital(res.initialCapital || 0);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '加载收益曲线失败');
        setPoints([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accountId, range, refreshKey]);

  useEffect(() => {
    const el = chartRef.current;
    if (!el || loading || points.length === 0) return;

    if (!instanceRef.current) {
      instanceRef.current = echarts.init(el);
    }
    const chart = instanceRef.current;

    const latest = points[points.length - 1];
    const isUp = metric === 'rate' ? latest.profitRate >= 0 : latest.totalAssets >= initialCapital;
    const lineColor =
      metric === 'rate' && Math.abs(latest.profitRate) < 1e-9
        ? '#6b7280'
        : isUp
          ? '#dc2626'
          : '#16a34a';
    const areaStart =
      metric === 'rate' && Math.abs(latest.profitRate) < 1e-9
        ? 'rgba(107, 114, 128, 0.16)'
        : isUp
          ? 'rgba(220, 38, 38, 0.18)'
          : 'rgba(22, 163, 74, 0.18)';
    const areaEnd =
      metric === 'rate' && Math.abs(latest.profitRate) < 1e-9
        ? 'rgba(107, 114, 128, 0.01)'
        : isUp
          ? 'rgba(220, 38, 38, 0.01)'
          : 'rgba(22, 163, 74, 0.01)';

    const dates = points.map((p) => p.date);
    const values = points.map((p) =>
      metric === 'rate' ? Number(p.profitRate.toFixed(2)) : Number(p.totalAssets.toFixed(2)),
    );
    const baseline = metric === 'rate' ? 0 : initialCapital;

    chart.setOption({
      animationDuration: 300,
      grid: { top: 24, right: 20, bottom: 28, left: 60 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(255, 255, 255, 0.96)',
        borderColor: '#e5e7eb',
        borderWidth: 1,
        textStyle: { color: '#111827', fontSize: 12 },
        formatter: (params: any) => {
          const idx = Array.isArray(params) ? params[0]?.dataIndex : params?.dataIndex;
          const pt = points[idx];
          if (!pt) return '';
          const rateColor =
            Math.abs(pt.profitRate) < 1e-9 ? '#6b7280' : pt.profitRate > 0 ? '#dc2626' : '#16a34a';
          const dayColor =
            Math.abs(pt.todayProfit) < 1e-9 ? '#6b7280' : pt.todayProfit > 0 ? '#dc2626' : '#16a34a';
          return `
            <div style="min-width:170px;line-height:1.6">
              <div style="font-weight:600;margin-bottom:4px;border-bottom:1px solid #f3f4f6;padding-bottom:3px">
                ${pt.date}${pt.isLive ? ' <span style="color:#2563eb;font-size:11px">(实时)</span>' : ''}
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">总资产</span>
                <span style="font-weight:600">¥${fmtMoney(pt.totalAssets)}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">累计盈亏</span>
                <span style="font-weight:600;color:${rateColor}">${fmtSignedMoney(pt.totalProfit)} (${fmtSignedPercent(pt.profitRate)})</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">当日盈亏</span>
                <span style="font-weight:500;color:${dayColor}">${fmtSignedMoney(pt.todayProfit)}</span>
              </div>
            </div>
          `;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        boundaryGap: points.length === 1,
        axisLine: { lineStyle: { color: '#e5e7eb' } },
        axisTick: { show: false },
        axisLabel: {
          color: '#6b7280',
          fontSize: 11,
          formatter: (v: string) => (v.length >= 10 ? v.slice(5) : v),
        },
      },
      yAxis: {
        type: 'value',
        scale: true,
        splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
        axisLabel: {
          color: '#6b7280',
          fontSize: 11,
          formatter: (val: number) =>
            metric === 'rate' ? `${val.toFixed(1)}%` : `¥${Math.round(val).toLocaleString()}`,
        },
      },
      series: [
        {
          type: 'line',
          data: values,
          smooth: 0.2,
          showSymbol: points.length <= 20,
          symbolSize: 6,
          lineStyle: { color: lineColor, width: 2.2 },
          itemStyle: { color: lineColor },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: areaStart },
              { offset: 1, color: areaEnd },
            ]),
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#9ca3af', type: 'dashed', width: 1 },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: metric === 'rate' ? '0%' : `本金 ¥${fmtMoney(baseline, 0)}`,
              color: '#9ca3af',
              fontSize: 11,
            },
            data: [{ yAxis: baseline }],
          },
        },
      ],
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
    };
  }, [points, metric, loading, initialCapital]);

  useEffect(() => {
    return () => {
      if (instanceRef.current) {
        instanceRef.current.dispose();
        instanceRef.current = null;
      }
    };
  }, []);

  const latest = points.length > 0 ? points[points.length - 1] : null;

  return (
    <div className="p-4 sm:p-5 space-y-4">
      {/* 控制栏：指标切换 + 时间区间 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs">
          <button
            onClick={() => setMetric('rate')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
              metric === 'rate'
                ? 'bg-white text-gray-900 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            累计收益率 (%)
          </button>
          <button
            onClick={() => setMetric('assets')}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
              metric === 'assets'
                ? 'bg-white text-gray-900 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            总资产 (¥)
          </button>
        </div>

        <div className="flex items-center gap-1 text-xs">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              onClick={() => setRange(opt.key)}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                range === opt.key
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 摘要条 */}
      {latest && !loading && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-gray-500">
          <span>
            数据点数：<strong className="text-gray-800">{points.length}</strong> 个交易日
          </span>
          <span>
            最新日期：<strong className="text-gray-800">{latest.date}</strong>
            {latest.isLive ? ' (实时)' : ''}
          </span>
          <span>
            最新累计收益：
            <strong className={pnlTextClass(latest.profitRate)}>
              {fmtSignedPercent(latest.profitRate)}
            </strong>
          </span>
        </div>
      )}

      {/* 图表容器 */}
      {loading ? (
        <div className="h-64 flex items-center justify-center">
          <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : error ? (
        <div className="h-48 flex items-center justify-center text-sm text-red-600 bg-red-50 rounded-xl border border-red-100">
          {error}
        </div>
      ) : points.length === 0 ? (
        <div className="h-48 flex items-center justify-center text-sm text-gray-500 bg-gray-50 rounded-xl">
          暂无每日资产快照，首个交易日收盘结算后将自动生成曲线
        </div>
      ) : (
        <div ref={chartRef} className="w-full h-64 sm:h-72" />
      )}
    </div>
  );
}
