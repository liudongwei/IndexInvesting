export type KLineTimeframe = 'D' | 'W' | 'M';
export type SubchartKey = 'MACD' | 'ADX' | 'OBV' | 'RSI' | 'CMF';
export type ChartThemeMode = 'light' | 'dark';

export interface CandlePoint {
  date: string;
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  v: number | null;
}

export interface RawIndicatorsPayload {
  indexId: string;
  name: string;
  range: string;
  asOfDate: string | null;
  candles: CandlePoint[];
  overlays: {
    ma: Record<string, (number | null)[]>;
    boll: Record<string, (number | null)[]>;
  };
  subcharts: {
    volume: Record<string, (number | null)[]>;
    macd: Record<string, (number | null)[]>;
    adx: Record<string, (number | null)[]>;
    obv: Record<string, (number | null)[]>;
  };
  optional: Record<string, (number | null)[]>;
  state: { key: string; label: string; basis: string[]; date: string } | null;
  signals: { date: string; type: string; direction: string; basis: string }[];
  disclaimer: string;
  message?: string;
}

export interface CleanBar {
  date: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number | null;
  prevClose: number | null;
  change: number | null;
  changePercent: number | null;
  // 主图叠加
  ma20: number | null;
  ma60: number | null;
  ma120: number | null;
  ma250: number | null;
  bollMid: number | null;
  bollUpper: number | null;
  bollLower: number | null;
  // 成交量
  vma5: number | null;
  vma10: number | null;
  volumeRatio: number | null;
  // 副图指标
  dif: number | null;
  dea: number | null;
  macdHist: number | null;
  adx: number | null;
  pdi: number | null;
  mdi: number | null;
  obv: number | null;
  obvEma20: number | null;
  rsi: number | null;
  cmf: number | null;
}

export interface KLineMarkerInput {
  date: string;
  text: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  tooltip?: string;
}

export interface KLinePriceLineInput {
  price: number;
  color: string;
  title?: string;
  dashed?: boolean;
  axisLabelVisible?: boolean;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

function calcSMA(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null) {
      sum += v;
      valid++;
    }
    if (i >= period) {
      const old = values[i - period];
      if (old !== null) {
        sum -= old;
        valid--;
      }
    }
    if (i >= period - 1 && valid === period) {
      out[i] = r4(sum / period);
    }
  }
  return out;
}

function calcEMA(values: number[], period: number): number[] {
  const out: number[] = new Array(values.length).fill(0);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

function calcBoll(closes: number[], period = 20, mult = 2) {
  const mid = calcSMA(closes, period);
  const upper: (number | null)[] = new Array(closes.length).fill(null);
  const lower: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const m = mid[i];
    if (m === null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - m;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    upper[i] = r4(m + mult * std);
    lower[i] = r4(m - mult * std);
  }
  return { mid, upper, lower };
}

function calcRSI(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : r2(100 - 100 / (1 + avgGain / avgLoss));
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : r2(100 - 100 / (1 + avgGain / avgLoss));
  }
  return out;
}

function calcADX(bars: { h: number; l: number; c: number }[], period = 14) {
  const n = bars.length;
  const adx: (number | null)[] = new Array(n).fill(null);
  const pdi: (number | null)[] = new Array(n).fill(null);
  const mdi: (number | null)[] = new Array(n).fill(null);
  if (n <= period) return { adx, pdi, mdi };

  let smTr = 0;
  let smPlus = 0;
  let smMinus = 0;
  const dxList: number[] = [];

  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c),
    );
    const upMove = bars[i].h - bars[i - 1].h;
    const downMove = bars[i - 1].l - bars[i].l;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;

    if (i <= period) {
      smTr += tr;
      smPlus += plusDm;
      smMinus += minusDm;
      if (i === period && smTr > 0) {
        const p = (smPlus / smTr) * 100;
        const m = (smMinus / smTr) * 100;
        pdi[i] = r2(p);
        mdi[i] = r2(m);
        const dx = p + m > 0 ? (Math.abs(p - m) / (p + m)) * 100 : 0;
        dxList.push(dx);
      }
    } else {
      smTr = smTr - smTr / period + tr;
      smPlus = smPlus - smPlus / period + plusDm;
      smMinus = smMinus - smMinus / period + minusDm;
      if (smTr > 0) {
        const p = (smPlus / smTr) * 100;
        const m = (smMinus / smTr) * 100;
        pdi[i] = r2(p);
        mdi[i] = r2(m);
        const dx = p + m > 0 ? (Math.abs(p - m) / (p + m)) * 100 : 0;
        dxList.push(dx);
        if (dxList.length === period) {
          const avg = dxList.reduce((a, b) => a + b, 0) / period;
          adx[i] = r2(avg);
        } else if (dxList.length > period && adx[i - 1] !== null) {
          adx[i] = r2((adx[i - 1]! * (period - 1) + dx) / period);
        }
      }
    }
  }

  return { adx, pdi, mdi };
}

function calcCMF(bars: { h: number; l: number; c: number; v: number | null }[], period = 20): (number | null)[] {
  const n = bars.length;
  const out: (number | null)[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let mfvSum = 0;
    let volSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const b = bars[j];
      const vol = b.v ?? 0;
      const hl = b.h - b.l;
      const mfm = hl > 0 ? (b.c - b.l - (b.h - b.c)) / hl : 0;
      mfvSum += mfm * vol;
      volSum += vol;
    }
    if (volSum > 0) {
      out[i] = r4(mfvSum / volSum);
    }
  }
  return out;
}

/** ISO 周键（以该周周一 YYYY-MM-DD 为桶标识） */
function getWeekBucketKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay() || 7; // 1=Mon..7=Sun
  dt.setUTCDate(dt.getUTCDate() - day + 1);
  return dt.toISOString().slice(0, 10);
}

/**
 * 将后端 /api/indicators/:indexId 返回的日线数据组装为指定周期的完整 CleanBar 序列：
 * - 日K（'D'）：100% 精准沿用后端预计算落库口径（MA20/60/120/250、BOLL、MACD、ADX、OBV、RSI、CMF）；
 * - 周K（'W'）/ 月K（'M'）：按自然周/月聚合 OHLCV，并即时重算对应周期技术指标。
 */
export function buildCleanBars(
  payload: RawIndicatorsPayload | null,
  timeframe: KLineTimeframe,
): CleanBar[] {
  if (!payload || !payload.candles?.length) return [];

  const at = (arr: (number | null)[] | undefined, i: number): number | null => {
    const v = arr?.[i];
    return v !== null && v !== undefined && Number.isFinite(v) ? v : null;
  };

  if (timeframe === 'D') {
    const out: CleanBar[] = [];
    for (let i = 0; i < payload.candles.length; i++) {
      const c = payload.candles[i];
      if (c.o === null || c.h === null || c.l === null || c.c === null) continue;
      const prevClose = out.length > 0 ? out[out.length - 1].c : null;
      const change = prevClose !== null ? r4(c.c - prevClose) : null;
      const changePercent = prevClose && prevClose > 0 ? r2(((c.c - prevClose) / prevClose) * 100) : null;

      out.push({
        date: c.date,
        o: c.o,
        h: c.h,
        l: c.l,
        c: c.c,
        v: c.v,
        prevClose,
        change,
        changePercent,
        ma20: at(payload.overlays?.ma?.ma20, i),
        ma60: at(payload.overlays?.ma?.ma60, i),
        ma120: at(payload.overlays?.ma?.ma120, i),
        ma250: at(payload.overlays?.ma?.ma250, i),
        bollMid: at(payload.overlays?.boll?.mid, i),
        bollUpper: at(payload.overlays?.boll?.upper, i),
        bollLower: at(payload.overlays?.boll?.lower, i),
        vma5: at(payload.subcharts?.volume?.vma5, i),
        vma10: at(payload.subcharts?.volume?.vma10, i),
        volumeRatio: at(payload.subcharts?.volume?.volumeRatio, i),
        dif: at(payload.subcharts?.macd?.dif, i),
        dea: at(payload.subcharts?.macd?.dea, i),
        macdHist: at(payload.subcharts?.macd?.hist, i),
        adx: at(payload.subcharts?.adx?.adx, i),
        pdi: at(payload.subcharts?.adx?.pdi, i),
        mdi: at(payload.subcharts?.adx?.mdi, i),
        obv: at(payload.subcharts?.obv?.obv, i),
        obvEma20: at(payload.subcharts?.obv?.obvEma20, i),
        rsi: at(payload.optional?.rsi, i),
        cmf: at(payload.optional?.cmf, i),
      });
    }
    return out;
  }

  // 周K / 月K 聚合
  const buckets = new Map<string, { date: string; o: number; h: number; l: number; c: number; v: number | null }>();
  for (const pt of payload.candles) {
    if (pt.o === null || pt.h === null || pt.l === null || pt.c === null) continue;
    const key = timeframe === 'M' ? pt.date.slice(0, 7) : getWeekBucketKey(pt.date);
    const cur = buckets.get(key);
    if (!cur) {
      buckets.set(key, { date: pt.date, o: pt.o, h: pt.h, l: pt.l, c: pt.c, v: pt.v });
    } else {
      cur.date = pt.date;
      cur.h = Math.max(cur.h, pt.h);
      cur.l = Math.min(cur.l, pt.l);
      cur.c = pt.c;
      if (pt.v !== null) cur.v = (cur.v ?? 0) + pt.v;
    }
  }

  const agg = [...buckets.values()];
  if (agg.length === 0) return [];

  const closes = agg.map((b) => b.c);
  const vols = agg.map((b) => b.v);
  const ma20 = calcSMA(closes, 20);
  const ma60 = calcSMA(closes, 60);
  const ma120 = calcSMA(closes, 120);
  const ma250 = calcSMA(closes, 250);
  const boll = calcBoll(closes, 20, 2);
  const vma5 = calcSMA(vols, 5);
  const vma10 = calcSMA(vols, 10);

  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const dif = ema12.map((v, i) => r4(v - ema26[i]));
  const dea = calcEMA(dif, 9).map((v) => r4(v));
  const macdHist = dif.map((v, i) => r4((v - dea[i]) * 2));

  const { adx, pdi, mdi } = calcADX(agg, 14);
  const rsi = calcRSI(closes, 14);
  const cmf = calcCMF(agg, 20);

  const obv: number[] = [0];
  for (let i = 1; i < agg.length; i++) {
    const vol = agg[i].v ?? 0;
    const dir = agg[i].c > agg[i - 1].c ? 1 : agg[i].c < agg[i - 1].c ? -1 : 0;
    obv.push(r2(obv[i - 1] + dir * vol));
  }
  const obvEma20 = calcEMA(obv, 20).map((v) => r2(v));

  return agg.map((b, i) => {
    const prevClose = i > 0 ? agg[i - 1].c : null;
    const change = prevClose !== null ? r4(b.c - prevClose) : null;
    const changePercent = prevClose && prevClose > 0 ? r2(((b.c - prevClose) / prevClose) * 100) : null;
    const vr = b.v !== null && vma5[i] && vma5[i]! > 0 ? r2(b.v / vma5[i]!) : null;
    return {
      date: b.date,
      o: b.o,
      h: b.h,
      l: b.l,
      c: b.c,
      v: b.v,
      prevClose,
      change,
      changePercent,
      ma20: ma20[i],
      ma60: ma60[i],
      ma120: ma120[i],
      ma250: ma250[i],
      bollMid: boll.mid[i],
      bollUpper: boll.upper[i],
      bollLower: boll.lower[i],
      vma5: vma5[i],
      vma10: vma10[i],
      volumeRatio: vr,
      dif: dif[i],
      dea: dea[i],
      macdHist: macdHist[i],
      adx: adx[i],
      pdi: pdi[i],
      mdi: mdi[i],
      obv: obv[i],
      obvEma20: obvEma20[i],
      rsi: rsi[i],
      cmf: cmf[i],
    };
  });
}

export function fmtVolume(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  const abs = Math.abs(v);
  if (abs >= 1e8) return `${(v / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
  return v.toFixed(0);
}

export function fmtPrice(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return v.toFixed(digits);
}

/** A股配色：正红、负绿、0中性灰 */
export function chgColorClass(v: number | null | undefined, isDark = false): string {
  if (v === null || v === undefined || !Number.isFinite(v) || Math.abs(v) < 1e-9) {
    return isDark ? 'text-slate-400' : 'text-gray-500';
  }
  if (v > 0) return isDark ? 'text-red-400' : 'text-red-600';
  return isDark ? 'text-emerald-400' : 'text-green-600';
}
