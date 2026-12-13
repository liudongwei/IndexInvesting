import { useEffect, useMemo, useState } from 'react';

export interface MiniCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

export interface PatternPreviewTarget {
  indexName: string;
  indexCode?: string;
  tradeDate: string;
  trendState?: string;
  trendScore?: number;
  marketPosition?: string;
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
  recentCandles: MiniCandle[];
}

interface Props {
  target: PatternPreviewTarget | null;
  onClose: () => void;
}

// 与后端 patternType 保持 100% 严格一致
const THREE_BAR_TYPES = new Set([
  'morning_star',
  'doji_morning_star',
  'evening_star',
  'doji_evening_star',
  'three_white_soldiers',
  'three_black_crows',
  'upside_gap_two_crows',
]);

const TWO_BAR_TYPES = new Set([
  'bullish_engulfing',
  'bearish_engulfing',
  'dark_cloud_cover',
  'piercing_pattern',
  'bullish_harami',
  'bearish_harami',
  'harami_doji',
]);

function getHighlightCount(patternType?: string): number {
  if (!patternType) return 1;
  if (THREE_BAR_TYPES.has(patternType)) return 3;
  if (TWO_BAR_TYPES.has(patternType)) return 2;
  return 1;
}

function getTrendLabel(state?: string) {
  switch (state) {
    case 'uptrend':
      return { text: '上升趋势', cls: 'bg-red-100 text-red-800' };
    case 'downtrend':
      return { text: '下降趋势', cls: 'bg-green-100 text-green-800' };
    case 'sideways':
      return { text: '横盘趋势', cls: 'bg-gray-100 text-gray-700' };
    default:
      return { text: state || '未知', cls: 'bg-gray-100 text-gray-600' };
  }
}

function getSignalLabel(signal?: string) {
  switch (signal) {
    case 'buy':
      return { text: '看涨', cls: 'bg-red-100 text-red-800' };
    case 'sell':
      return { text: '看跌', cls: 'bg-green-100 text-green-800' };
    default:
      return { text: '中性', cls: 'bg-gray-100 text-gray-700' };
  }
}

function formatShortDate(d?: string): string {
  if (!d) return '';
  return d.length >= 10 ? d.slice(5, 10) : d;
}

export function PatternMiniKLineModal({ target, onClose }: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const candles = target?.recentCandles ?? [];

  const levelInfo = useMemo(() => {
    const primary = target?.primaryPattern;
    const primaryObj =
      target?.allPatterns?.find((p) => p.patternType === primary?.patternType) ??
      target?.allPatterns?.[0];
    const meta = primaryObj?.metadata;

    const supportLevel =
      typeof primary?.supportLevel === 'number'
        ? primary.supportLevel
        : typeof meta?.supportLevel === 'number'
        ? meta.supportLevel
        : undefined;
    const resistanceLevel =
      typeof primary?.resistanceLevel === 'number'
        ? primary.resistanceLevel
        : typeof meta?.resistanceLevel === 'number'
        ? meta.resistanceLevel
        : undefined;

    return {
      supportLevel,
      supportLabel: primary?.supportLabel ?? meta?.supportLabel,
      supportDate: primary?.supportDate ?? meta?.supportDate,
      supportSource: primary?.supportSource ?? meta?.supportSource,
      resistanceLevel,
      resistanceLabel: primary?.resistanceLabel ?? meta?.resistanceLabel,
      resistanceDate: primary?.resistanceDate ?? meta?.resistanceDate,
      resistanceSource: primary?.resistanceSource ?? meta?.resistanceSource,
    };
  }, [target]);

  if (!target) return null;

  const activeIdx = hoverIdx !== null && hoverIdx < candles.length ? hoverIdx : candles.length - 1;
  const activeCandle = candles[activeIdx];
  const prevCandle = activeIdx > 0 ? candles[activeIdx - 1] : null;
  const highlightCount = getHighlightCount(target.primaryPattern?.patternType);
  const highlightStart = Math.max(0, candles.length - highlightCount);

  // SVG 坐标系尺寸（右轴加宽至 88px 以容纳精确两位小数标签）
  const svgW = 780;
  const svgH = 310;
  const padL = 16;
  const padR = 88;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const candleMin = candles.length > 0 ? Math.min(...candles.map((c) => c.low)) : 0;
  const candleMax = candles.length > 0 ? Math.max(...candles.map((c) => c.high)) : 100;
  const candleSpan = Math.max(candleMax - candleMin, candleMax * 0.01, 1e-4);

  // 远期波段位保护：仅当支撑/阻挡在 20 日区间外扩 65% 以内时纳入图内绘制；过远则以边缘提示条展示，避免压扁 K 线
  const { supportLevel, resistanceLevel } = levelInfo;
  const supportInView =
    typeof supportLevel === 'number' &&
    Number.isFinite(supportLevel) &&
    supportLevel >= candleMin - candleSpan * 0.65 &&
    supportLevel <= candleMax + candleSpan * 0.65;
  const resistanceInView =
    typeof resistanceLevel === 'number' &&
    Number.isFinite(resistanceLevel) &&
    resistanceLevel >= candleMin - candleSpan * 0.65 &&
    resistanceLevel <= candleMax + candleSpan * 0.65;

  const priceCandidates: number[] = [candleMin, candleMax];
  if (supportInView && supportLevel !== undefined) priceCandidates.push(supportLevel);
  if (resistanceInView && resistanceLevel !== undefined) priceCandidates.push(resistanceLevel);

  const rawMin = Math.min(...priceCandidates);
  const rawMax = Math.max(...priceCandidates);
  const span = Math.max(rawMax - rawMin, rawMax * 0.01, 1e-4);
  const minP = rawMin - span * 0.08;
  const maxP = rawMax + span * 0.08;

  const yOf = (price: number) => padT + ((maxP - price) / (maxP - minP)) * plotH;
  const stepX = candles.length > 0 ? plotW / candles.length : plotW;
  const candleW = Math.max(6, Math.min(22, stepX * 0.62));
  const xCenter = (idx: number) => padL + (idx + 0.5) * stepX;

  // 右侧「支 / 阻」标签防重叠计算
  let supBadgeY = supportInView && supportLevel !== undefined ? yOf(supportLevel) : null;
  let resBadgeY = resistanceInView && resistanceLevel !== undefined ? yOf(resistanceLevel) : null;
  const minBadgeGap = 20;
  if (supBadgeY !== null && resBadgeY !== null && Math.abs(supBadgeY - resBadgeY) < minBadgeGap) {
    const mid = (supBadgeY + resBadgeY) / 2;
    const resAbove = resBadgeY <= supBadgeY;
    resBadgeY = resAbove ? mid - minBadgeGap / 2 : mid + minBadgeGap / 2;
    supBadgeY = resAbove ? mid + minBadgeGap / 2 : mid - minBadgeGap / 2;
  }
  const clampBadgeY = (y: number) => Math.max(padT + 10, Math.min(padT + plotH - 10, y));
  if (supBadgeY !== null) supBadgeY = clampBadgeY(supBadgeY);
  if (resBadgeY !== null) resBadgeY = clampBadgeY(resBadgeY);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const price = maxP - t * (maxP - minP);
    return { y: padT + t * plotH, price };
  });

  // 选中 K 线的几何拆解
  const metrics = (() => {
    if (!activeCandle) return null;
    const range = Math.max(activeCandle.high - activeCandle.low, 0);
    const body = Math.abs(activeCandle.close - activeCandle.open);
    const upper = activeCandle.high - Math.max(activeCandle.open, activeCandle.close);
    const lower = Math.min(activeCandle.open, activeCandle.close) - activeCandle.low;
    const chgPct =
      prevCandle && prevCandle.close > 0
        ? ((activeCandle.close - prevCandle.close) / prevCandle.close) * 100
        : null;
    return {
      range,
      bodyPct: range > 0 ? (body / range) * 100 : 0,
      upperPct: range > 0 ? (upper / range) * 100 : 0,
      lowerPct: range > 0 ? (lower / range) * 100 : 0,
      chgPct,
    };
  })();

  const trendInfo = getTrendLabel(target.trendState);
  const signalInfo = target.primaryPattern ? getSignalLabel(target.primaryPattern.signal) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-xl bg-white shadow-2xl border border-gray-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-start justify-between px-5 py-4 border-b border-gray-200 bg-gray-50">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold text-gray-900">
                {target.indexName}
                {target.indexCode && (
                  <span className="ml-1.5 text-sm font-normal text-gray-500">
                    ({target.indexCode})
                  </span>
                )}
              </h3>
              <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${trendInfo.cls}`}>
                {trendInfo.text}
                {typeof target.trendScore === 'number' ? ` (${target.trendScore.toFixed(2)})` : ''}
              </span>
              {target.primaryPattern ? (
                <>
                  <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-blue-100 text-blue-800">
                    {target.primaryPattern.patternName} ·{' '}
                    {(target.primaryPattern.confidence * 100).toFixed(1)}%
                  </span>
                  {signalInfo && (
                    <span
                      className={`px-2 py-0.5 text-xs font-medium rounded-full ${signalInfo.cls}`}
                    >
                      {signalInfo.text}
                    </span>
                  )}
                </>
              ) : (
                <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-gray-100 text-gray-600">
                  无主要形态
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-1">
              核验交易日：{target.tradeDate} · 展示截至该日最近 {candles.length} 根日 K 线（淡黄底色标注形态构成 K 线）
            </p>
          </div>
          <button
            onClick={onClose}
            className="px-2.5 py-1 text-sm text-gray-500 hover:text-gray-800 hover:bg-gray-200 rounded-md transition-colors"
            title="关闭 (Esc)"
          >
            ✕
          </button>
        </div>

        {/* 关键位摘要条（清晰标示形态位 / 远期波段位 / 突破新高新低） */}
        {(supportLevel !== undefined ||
          resistanceLevel !== undefined ||
          levelInfo.supportSource === 'breakdown_low' ||
          levelInfo.resistanceSource === 'breakout_high') && (
          <div className="px-5 py-2 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="font-semibold text-sky-700">支撑位</span>
              {supportLevel !== undefined ? (
                <>
                  <span className="font-mono font-semibold text-gray-900">
                    {supportLevel.toFixed(2)}
                  </span>
                  <span className="text-gray-500">
                    ({levelInfo.supportLabel || '支撑'}
                    {levelInfo.supportDate ? ` · ${formatShortDate(levelInfo.supportDate)}` : ''}
                    {!supportInView ? ' · 图外远期' : ''})
                  </span>
                </>
              ) : (
                <span className="text-gray-500">
                  — ({levelInfo.supportLabel || '无近期前低'})
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="font-semibold text-amber-700">阻挡位</span>
              {resistanceLevel !== undefined ? (
                <>
                  <span className="font-mono font-semibold text-gray-900">
                    {resistanceLevel.toFixed(2)}
                  </span>
                  <span className="text-gray-500">
                    ({levelInfo.resistanceLabel || '阻挡'}
                    {levelInfo.resistanceDate
                      ? ` · ${formatShortDate(levelInfo.resistanceDate)}`
                      : ''}
                    {!resistanceInView ? ' · 图外远期' : ''})
                  </span>
                </>
              ) : (
                <span className="text-gray-500">
                  — ({levelInfo.resistanceLabel || '无近期前高'})
                </span>
              )}
            </span>
          </div>
        )}

        {/* 悬浮 K 线实时读数条 */}
        {activeCandle && metrics && (
          <div className="px-5 py-2 bg-white border-b border-gray-100 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
            <span className="font-semibold text-gray-800">{activeCandle.date}</span>
            <span className="text-gray-600">
              开 <strong className="text-gray-900">{activeCandle.open.toFixed(2)}</strong>
            </span>
            <span className="text-gray-600">
              高 <strong className="text-red-600">{activeCandle.high.toFixed(2)}</strong>
            </span>
            <span className="text-gray-600">
              低 <strong className="text-green-600">{activeCandle.low.toFixed(2)}</strong>
            </span>
            <span className="text-gray-600">
              收{' '}
              <strong
                className={
                  activeCandle.close >= activeCandle.open ? 'text-red-600' : 'text-green-600'
                }
              >
                {activeCandle.close.toFixed(2)}
              </strong>
            </span>
            {metrics.chgPct !== null && (
              <span
                className={
                  metrics.chgPct > 0
                    ? 'text-red-600 font-medium'
                    : metrics.chgPct < 0
                    ? 'text-green-600 font-medium'
                    : 'text-gray-500 font-medium'
                }
              >
                {metrics.chgPct > 0 ? '+' : ''}
                {metrics.chgPct.toFixed(2)}%
              </span>
            )}
            <span className="text-gray-400">|</span>
            <span className="text-gray-600">实体 {metrics.bodyPct.toFixed(0)}%</span>
            <span className="text-gray-600">上影 {metrics.upperPct.toFixed(0)}%</span>
            <span className="text-gray-600">下影 {metrics.lowerPct.toFixed(0)}%</span>
          </div>
        )}

        {/* SVG 蜡烛图 */}
        <div className="px-4 py-3 bg-white">
          {candles.length === 0 ? (
            <div className="py-12 text-center text-sm text-gray-500">暂无 K 线数据</div>
          ) : (
            <>
              {/* 远期图外阻挡提示芯片（防止压扁 20 日 K 线） */}
              {resistanceLevel !== undefined && !resistanceInView && (
                <div className="mb-1.5 flex justify-end">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-amber-50 text-amber-800 border border-amber-200">
                    ↑ 远期阻挡 {resistanceLevel.toFixed(2)}（{levelInfo.resistanceLabel}
                    {levelInfo.resistanceDate
                      ? ` · ${formatShortDate(levelInfo.resistanceDate)}`
                      : ''}
                    ）
                  </span>
                </div>
              )}

              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-auto select-none"
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* 形态区间淡黄高亮背景 */}
                <rect
                  x={padL + highlightStart * stepX}
                  y={padT}
                  width={(candles.length - highlightStart) * stepX}
                  height={plotH}
                  fill="#fef3c7"
                  opacity={0.55}
                  rx={4}
                />

                {/* 网格线与右侧价格刻度 */}
                {yTicks.map((tick, i) => (
                  <g key={i}>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={tick.y}
                      y2={tick.y}
                      stroke="#e5e7eb"
                      strokeDasharray="3 3"
                    />
                    <text x={svgW - padR + 6} y={tick.y + 4} fontSize={11} fill="#6b7280">
                      {tick.price.toFixed(2)}
                    </text>
                  </g>
                ))}

                {/* 支撑位虚线与防重叠右侧标签 */}
                {supportInView && supportLevel !== undefined && supBadgeY !== null && (
                  <g>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={yOf(supportLevel)}
                      y2={yOf(supportLevel)}
                      stroke="#0284c7"
                      strokeWidth={1.3}
                      strokeDasharray="5 4"
                    />
                    <rect
                      x={svgW - padR + 2}
                      y={supBadgeY - 9}
                      width={82}
                      height={18}
                      rx={3}
                      fill="#0284c7"
                    />
                    <text
                      x={svgW - padR + 6}
                      y={supBadgeY + 4}
                      fontSize={10}
                      fill="#ffffff"
                      fontWeight="600"
                    >
                      支 {supportLevel.toFixed(2)}
                    </text>
                  </g>
                )}

                {/* 阻挡位虚线与防重叠右侧标签 */}
                {resistanceInView && resistanceLevel !== undefined && resBadgeY !== null && (
                  <g>
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={yOf(resistanceLevel)}
                      y2={yOf(resistanceLevel)}
                      stroke="#d97706"
                      strokeWidth={1.3}
                      strokeDasharray="5 4"
                    />
                    <rect
                      x={svgW - padR + 2}
                      y={resBadgeY - 9}
                      width={82}
                      height={18}
                      rx={3}
                      fill="#d97706"
                    />
                    <text
                      x={svgW - padR + 6}
                      y={resBadgeY + 4}
                      fontSize={10}
                      fill="#ffffff"
                      fontWeight="600"
                    >
                      阻 {resistanceLevel.toFixed(2)}
                    </text>
                  </g>
                )}

                {/* 悬停竖直准星 */}
                {activeIdx >= 0 && (
                  <line
                    x1={xCenter(activeIdx)}
                    x2={xCenter(activeIdx)}
                    y1={padT}
                    y2={padT + plotH}
                    stroke="#94a3b8"
                    strokeDasharray="2 2"
                  />
                )}

                {/* 蜡烛图实体与影线（A股红涨绿跌） */}
                {candles.map((c, idx) => {
                  const cx = xCenter(idx);
                  const isUp = c.close > c.open;
                  const isFlat = Math.abs(c.close - c.open) < 1e-6;
                  const color = isFlat ? '#4b5563' : isUp ? '#dc2626' : '#16a34a';
                  const yHigh = yOf(c.high);
                  const yLow = yOf(c.low);
                  const yTop = yOf(Math.max(c.open, c.close));
                  const yBot = yOf(Math.min(c.open, c.close));
                  const bodyH = Math.max(yBot - yTop, isFlat ? 1.8 : 2);
                  const isPatternBar = idx >= highlightStart;

                  return (
                    <g
                      key={c.date + idx}
                      className="cursor-crosshair"
                      onMouseEnter={() => setHoverIdx(idx)}
                    >
                      <rect
                        x={padL + idx * stepX}
                        y={padT}
                        width={stepX}
                        height={plotH}
                        fill="transparent"
                      />
                      <line
                        x1={cx}
                        x2={cx}
                        y1={yHigh}
                        y2={yLow}
                        stroke={color}
                        strokeWidth={isPatternBar ? 1.8 : 1.3}
                      />
                      <rect
                        x={cx - candleW / 2}
                        y={yTop}
                        width={candleW}
                        height={bodyH}
                        fill={color}
                        stroke={isPatternBar ? '#1f2937' : color}
                        strokeWidth={isPatternBar ? 0.6 : 0}
                        rx={1}
                      />
                      {(idx === 0 ||
                        idx === candles.length - 1 ||
                        (candles.length > 6 && idx % 4 === 0 && idx < candles.length - 2)) && (
                        <text
                          x={cx}
                          y={svgH - 10}
                          textAnchor="middle"
                          fontSize={10}
                          fill={idx === candles.length - 1 ? '#111827' : '#6b7280'}
                          fontWeight={idx === candles.length - 1 ? '600' : '400'}
                        >
                          {c.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* 远期图外支撑提示芯片 */}
              {supportLevel !== undefined && !supportInView && (
                <div className="mt-1.5 flex justify-end">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-sky-50 text-sky-800 border border-sky-200">
                    ↓ 远期支撑 {supportLevel.toFixed(2)}（{levelInfo.supportLabel}
                    {levelInfo.supportDate ? ` · ${formatShortDate(levelInfo.supportDate)}` : ''}）
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* 底部形态摘要 */}
        <div className="px-5 py-3 bg-gray-50 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-600" /> 阳线（涨）
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-green-600" /> 阴线（跌）
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-200 border border-amber-400" />{' '}
              形态构成 K 线（近 {highlightCount} 根）
            </span>
            {target.positionDescription && (
              <span className="text-gray-500">· {target.positionDescription}</span>
            )}
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1 bg-white border border-gray-300 rounded-md text-gray-700 hover:bg-gray-100"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
