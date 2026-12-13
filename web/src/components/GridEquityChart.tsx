import { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  AxisPointerComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EquityPoint } from '../services/grid-api';

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  AxisPointerComponent,
  CanvasRenderer,
]);

export interface GridCompareCurve {
  label: string;
  initialCapital?: number;
  curve: { date: string; equity: number }[];
}

interface GridEquityChartProps {
  curve: EquityPoint[];
  initialCapital: number;
  compare?: GridCompareCurve | null;
  onClearCompare?: () => void;
}

type TopMetricMode = 'return' | 'equity';
type SubPaneMode = 'drawdown' | 'position';

function computeDrawdowns(values: number[]): number[] {
  let peak = 0;
  return values.map((v) => {
    if (v > peak) peak = v;
    if (peak <= 0) return 0;
    return Number((((v - peak) / peak) * 100).toFixed(2));
  });
}

const fmtMoney = (v: number) =>
  v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function GridEquityChart({
  curve,
  initialCapital,
  compare = null,
  onClearCompare,
}: GridEquityChartProps) {
  const [topMode, setTopMode] = useState<TopMetricMode>('return');
  const [subMode, setSubMode] = useState<SubPaneMode>('drawdown');
  const chartRef = useRef<HTMLDivElement>(null);

  const prepared = useMemo(() => {
    const baseCap = initialCapital || curve[0]?.equity || 1;
    const dates = curve.map((p) => p.date);
    const eqVals = curve.map((p) => p.equity);
    const bmVals = curve.map((p) => p.benchmark);
    const eqRet = eqVals.map((v) => Number((((v / baseCap) - 1) * 100).toFixed(2)));
    const bmRet = bmVals.map((v) => Number((((v / baseCap) - 1) * 100).toFixed(2)));
    const eqDd = computeDrawdowns(eqVals);
    const bmDd = computeDrawdowns(bmVals);
    const posPct = curve.map((p) =>
      p.equity > 0 ? Number(((p.positionValue / p.equity) * 100).toFixed(1)) : 0,
    );

    // 对齐对比曲线（按日期映射）
    let cmpAligned: (number | null)[] = [];
    if (compare?.curve?.length) {
      const cmpBase = compare.initialCapital || compare.curve[0]?.equity || baseCap;
      const cmpMap = new Map(compare.curve.map((c) => [c.date, c.equity]));
      cmpAligned = dates.map((d) => {
        const v = cmpMap.get(d);
        if (v === undefined) return null;
        return topMode === 'return'
          ? Number((((v / cmpBase) - 1) * 100).toFixed(2))
          : Number(v.toFixed(2));
      });
    }

    return { baseCap, dates, eqVals, bmVals, eqRet, bmRet, eqDd, bmDd, posPct, cmpAligned };
  }, [curve, initialCapital, compare, topMode]);

  useEffect(() => {
    const el = chartRef.current;
    if (!el || prepared.dates.length === 0) return;

    const chart = echarts.init(el);
    const isReturn = topMode === 'return';
    const isDrawdown = subMode === 'drawdown';

    const topSeries: any[] = [
      {
        name: '网格策略',
        type: 'line',
        xAxisIndex: 0,
        yAxisIndex: 0,
        data: isReturn ? prepared.eqRet : prepared.eqVals,
        showSymbol: false,
        lineStyle: { color: '#2563eb', width: 2.2 },
        itemStyle: { color: '#2563eb' },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(37,99,235,0.16)' },
            { offset: 1, color: 'rgba(37,99,235,0.01)' },
          ]),
        },
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#9ca3af', type: 'dashed', width: 1 },
          label: { show: false },
          data: [{ yAxis: isReturn ? 0 : prepared.baseCap }],
        },
      },
      {
        name: '买入持有基准',
        type: 'line',
        xAxisIndex: 0,
        yAxisIndex: 0,
        data: isReturn ? prepared.bmRet : prepared.bmVals,
        showSymbol: false,
        lineStyle: { color: '#d97706', width: 1.8, type: 'dashed' },
        itemStyle: { color: '#d97706' },
      },
    ];

    if (compare && prepared.cmpAligned.some((v) => v !== null)) {
      topSeries.push({
        name: compare.label,
        type: 'line',
        xAxisIndex: 0,
        yAxisIndex: 0,
        data: prepared.cmpAligned,
        showSymbol: false,
        connectNulls: true,
        lineStyle: { color: '#9333ea', width: 1.9 },
        itemStyle: { color: '#9333ea' },
      });
    }

    const bottomSeries: any[] = isDrawdown
      ? [
          {
            name: '网格回撤',
            type: 'line',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: prepared.eqDd,
            showSymbol: false,
            lineStyle: { color: '#16a34a', width: 1.5 },
            itemStyle: { color: '#16a34a' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(22,163,74,0.06)' },
                { offset: 1, color: 'rgba(22,163,74,0.28)' },
              ]),
            },
          },
          {
            name: '基准回撤',
            type: 'line',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: prepared.bmDd,
            showSymbol: false,
            lineStyle: { color: '#9ca3af', width: 1.2, type: 'dashed' },
            itemStyle: { color: '#9ca3af' },
          },
        ]
      : [
          {
            name: '网格仓位占比',
            type: 'line',
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: prepared.posPct,
            showSymbol: false,
            step: 'end',
            lineStyle: { color: '#0891b2', width: 1.6 },
            itemStyle: { color: '#0891b2' },
            areaStyle: {
              color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                { offset: 0, color: 'rgba(8,145,178,0.26)' },
                { offset: 1, color: 'rgba(8,145,178,0.03)' },
              ]),
            },
          },
        ];

    chart.setOption({
      animationDuration: 260,
      axisPointer: {
        link: [{ xAxisIndex: 'all' }],
      },
      legend: {
        top: 0,
        textStyle: { fontSize: 11, color: '#374151' },
        itemWidth: 14,
      },
      grid: [
        { left: 64, right: 20, top: 34, height: '50%' },
        { left: 64, right: 20, top: '65%', height: '21%' },
      ],
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: prepared.dates,
          axisLine: { lineStyle: { color: '#e5e7eb' } },
          axisTick: { show: false },
          axisLabel: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: prepared.dates,
          axisLine: { lineStyle: { color: '#e5e7eb' } },
          axisTick: { show: false },
          axisLabel: {
            fontSize: 10,
            color: '#6b7280',
            formatter: (v: string) => (v.length >= 10 ? v.slice(2) : v),
          },
        },
      ],
      yAxis: [
        {
          type: 'value',
          gridIndex: 0,
          scale: true,
          axisLabel: {
            fontSize: 10,
            color: '#6b7280',
            formatter: (v: number) =>
              isReturn ? `${v > 0 ? '+' : ''}${v.toFixed(1)}%` : `¥${Math.round(v).toLocaleString()}`,
          },
          splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
        },
        {
          type: 'value',
          gridIndex: 1,
          min: isDrawdown ? undefined : 0,
          max: isDrawdown ? 0 : 100,
          axisLabel: {
            fontSize: 10,
            color: '#6b7280',
            formatter: (v: number) => `${v.toFixed(0)}%`,
          },
          splitNumber: 3,
          splitLine: { lineStyle: { color: '#f3f4f6', type: 'dashed' } },
        },
      ],
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(255,255,255,0.96)',
        borderColor: '#e5e7eb',
        borderWidth: 1,
        textStyle: { color: '#111827', fontSize: 12 },
        formatter: (params: any) => {
          const list = Array.isArray(params) ? params : [params];
          const idx = list[0]?.dataIndex;
          if (idx === undefined || !curve[idx]) return '';
          const pt = curve[idx];
          const gRet = prepared.eqRet[idx];
          const bRet = prepared.bmRet[idx];
          const excess = gRet - bRet;
          const dd = prepared.eqDd[idx];
          const pos = prepared.posPct[idx];
          const col = (v: number) =>
            Math.abs(v) < 1e-6 ? '#6b7280' : v > 0 ? '#dc2626' : '#16a34a';

          return `
            <div style="min-width:210px;line-height:1.65">
              <div style="font-weight:600;border-bottom:1px solid #f3f4f6;padding-bottom:3px;margin-bottom:4px">${pt.date}</div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#2563eb">● 网格策略</span>
                <span style="font-weight:600">¥${fmtMoney(pt.equity)} (<span style="color:${col(gRet)}">${gRet > 0 ? '+' : ''}${gRet.toFixed(2)}%</span>)</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#d97706">● 买入持有</span>
                <span>¥${fmtMoney(pt.benchmark)} (<span style="color:${col(bRet)}">${bRet > 0 ? '+' : ''}${bRet.toFixed(2)}%</span>)</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">超额收益</span>
                <span style="font-weight:600;color:${col(excess)}">${excess > 0 ? '+' : ''}${excess.toFixed(2)}%</span>
              </div>
              <div style="border-top:1px solid #f3f4f6;margin-top:4px;padding-top:4px;display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">动态回撤</span>
                <span style="color:#16a34a;font-weight:600">${dd.toFixed(2)}%</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px">
                <span style="color:#6b7280">仓位 / 现金</span>
                <span>${pos.toFixed(1)}% · 现金 ¥${fmtMoney(pt.cash)}</span>
              </div>
            </div>
          `;
        },
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1], throttle: 50 },
        {
          type: 'slider',
          xAxisIndex: [0, 1],
          height: 20,
          bottom: 4,
          borderColor: '#e5e7eb',
          fillerColor: 'rgba(37, 99, 235, 0.12)',
        },
      ],
      series: [...topSeries, ...bottomSeries],
    });

    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [prepared, curve, topMode, subMode, compare]);

  return (
    <div className="space-y-3">
      {/* 顶部控制条：收益率/总资产 + 回撤/仓位副图切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-gray-100 p-0.5">
            <button
              type="button"
              onClick={() => setTopMode('return')}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                topMode === 'return'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              收益率 (%)
            </button>
            <button
              type="button"
              onClick={() => setTopMode('equity')}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                topMode === 'equity'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              总资产 (¥)
            </button>
          </div>

          <div className="inline-flex rounded-lg bg-gray-100 p-0.5">
            <button
              type="button"
              onClick={() => setSubMode('drawdown')}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                subMode === 'drawdown'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              副图：动态回撤
            </button>
            <button
              type="button"
              onClick={() => setSubMode('position')}
              className={`px-3 py-1 rounded-md font-medium transition-colors ${
                subMode === 'position'
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              副图：仓位占比
            </button>
          </div>
        </div>

        {compare && onClearCompare && (
          <div className="flex items-center gap-2 text-purple-700 bg-purple-50 border border-purple-200 px-2.5 py-1 rounded-lg">
            <span>已叠加对比：{compare.label}</span>
            <button type="button" onClick={onClearCompare} className="underline hover:text-purple-900">
              清除
            </button>
          </div>
        )}
      </div>

      <div ref={chartRef} className="w-full" style={{ height: 480 }} />
    </div>
  );
}
