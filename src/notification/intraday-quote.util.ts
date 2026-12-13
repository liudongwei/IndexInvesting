import { EtfMapping } from './etf-defaults';

export interface TencentQuoteRow {
  symbol: string;
  name: string;
  current: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  /** 仅 A 股/北交所/场内 ETF 提供真实实时量比；港股为 null */
  volumeRatio: number | null;
  /** YYYY-MM-DD（取自报价自身时间戳） */
  tradeDate: string;
  rawTimestamp: string;
}

export interface IntradayBarResult {
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** 按盘中已开盘时长/实时量比折算后的全天等效成交量 */
  projectedVolume: number;
  quoteSource: 'index_live' | 'etf_proxy';
  proxyEtfCode?: string;
}

/** 将指数 code 映射到腾讯直连实时代码（不可直连则返回 null，改走 ETF 代理） */
export function toTencentDirectSymbol(indexCode: string): string | null {
  if (!indexCode) return null;
  if (/^(sh|sz|hk|bj)/i.test(indexCode)) return indexCode.toLowerCase();
  if (indexCode === '0.899050') return 'bj899050';
  if (indexCode === '0.980022') return 'sz980022';
  return null;
}

/** 将 6 位场内 ETF 代码映射到腾讯实时代码（5/6 开头为 sh，1/0/3 开头为 sz） */
export function toTencentEtfSymbol(etf: EtfMapping | null): string | null {
  const code = etf?.code?.trim();
  if (!code || !/^\d{6}$/.test(code)) return null;
  if (code.startsWith('5') || code.startsWith('6')) return `sh${code}`;
  if (code.startsWith('1') || code.startsWith('0') || code.startsWith('3')) return `sz${code}`;
  return null;
}

/** 计算当前北京时间已开盘交易分钟数，用于盘中成交量折算全天等效量 */
export function getElapsedSessionMinutes(
  market: 'cn' | 'hk',
  now: Date = new Date(),
): { elapsed: number; total: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const mins = Number(parts.hour) * 60 + Number(parts.minute);

  if (market === 'hk') {
    // 港股 09:30-12:00 (150m) + 13:00-16:00 (180m) = 330m
    const total = 330;
    if (mins <= 9 * 60 + 30) return { elapsed: 15, total };
    if (mins <= 12 * 60) return { elapsed: Math.max(15, mins - (9 * 60 + 30)), total };
    if (mins < 13 * 60) return { elapsed: 150, total };
    if (mins <= 16 * 60) return { elapsed: 150 + (mins - 13 * 60), total };
    return { elapsed: total, total };
  }

  // A 股 09:30-11:30 (120m) + 13:00-15:00 (120m) = 240m
  const total = 240;
  if (mins <= 9 * 60 + 30) return { elapsed: 15, total };
  if (mins <= 11 * 60 + 30) return { elapsed: Math.max(15, mins - (9 * 60 + 30)), total };
  if (mins < 13 * 60) return { elapsed: 120, total };
  if (mins <= 15 * 60) return { elapsed: 120 + (mins - 13 * 60), total };
  return { elapsed: total, total };
}

/** 解析腾讯 qt.gtimg.cn 返回的 GBK 文本 */
export function parseTencentBatchQuotes(text: string): Map<string, TencentQuoteRow> {
  const map = new Map<string, TencentQuoteRow>();
  if (!text) return map;

  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/v_([^=]+)="([^"]+)"/);
    if (!m) continue;
    const symbol = m[1].trim();
    const f = m[2].split('~');
    if (f.length < 35) continue;

    const current = parseFloat(f[3]);
    const prevClose = parseFloat(f[4]);
    const open = parseFloat(f[5]);
    const volume = parseFloat(f[6]);
    const high = parseFloat(f[33]);
    const low = parseFloat(f[34]);
    const rawTs = (f[30] || '').trim();
    const digits = rawTs.replace(/\D/g, '');
    if (digits.length < 8) continue;

    const tradeDate = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    if (
      !Number.isFinite(current) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      current <= 0 ||
      open <= 0 ||
      high <= 0 ||
      low <= 0
    ) {
      continue;
    }

    // 仅 A 股/北交所/场内 ETF 的 f[49] 为真实量比；港股 f[49] 是 52 周低点，不能当量比
    let volumeRatio: number | null = null;
    if (/^(sh|sz|bj)/i.test(symbol) && f.length > 49) {
      const vr = parseFloat(f[49]);
      if (Number.isFinite(vr) && vr > 0 && vr < 50) {
        volumeRatio = vr;
      }
    }

    map.set(symbol.toLowerCase(), {
      symbol: symbol.toLowerCase(),
      name: f[1] || symbol,
      current,
      prevClose: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : open,
      open,
      high: Math.max(high, open, current),
      low: Math.min(low, open, current),
      volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
      volumeRatio,
      tradeDate,
      rawTimestamp: rawTs,
    });
  }

  return map;
}

/** 批量拉取腾讯实时行情（分片每批最多 40 个代码，单次 HTTP 毫秒级返回） */
export async function fetchTencentBatchQuotes(
  symbols: string[],
  timeoutMs = 10000,
): Promise<Map<string, TencentQuoteRow>> {
  const unique = [...new Set(symbols.map((s) => s.trim().toLowerCase()).filter(Boolean))];
  const result = new Map<string, TencentQuoteRow>();
  if (unique.length === 0) return result;

  const chunkSize = 40;
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`https://qt.gtimg.cn/q=${chunk.join(',')}`, {
        signal: ctrl.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Referer: 'https://gu.qq.com/',
        },
      });
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const text = new TextDecoder('gbk').decode(buf);
      const parsed = parseTencentBatchQuotes(text);
      for (const [k, v] of parsed.entries()) {
        result.set(k, v);
      }
    } catch {
      // 单片失败不影响其他片
    } finally {
      clearTimeout(timer);
    }
  }

  return result;
}

/**
 * 根据直连指数实时报价或代表性 ETF 代理报价，构造指数标度的盘中 OHLCV K 线
 */
export function buildIntradayBar(params: {
  directQuote?: TencentQuoteRow | null;
  etfQuote?: TencentQuoteRow | null;
  etfCode?: string;
  prevIndexClose: number;
  avgLast5IndexVol: number;
  isHkMarket: boolean;
  now?: Date;
}): IntradayBarResult | null {
  const { directQuote, etfQuote, etfCode, prevIndexClose, avgLast5IndexVol, isHkMarket, now } = params;
  const session = getElapsedSessionMinutes(isHkMarket ? 'hk' : 'cn', now);
  const scaleFactor = Math.min(8, session.total / Math.max(15, session.elapsed));

  if (directQuote) {
    // 若 A 股直连自带实时量比且前 5 日均量有效，优先用精确量比还原等效全日量，否则按开盘时长线性折算
    let projectedVolume = directQuote.volume * scaleFactor;
    if (directQuote.volumeRatio !== null && avgLast5IndexVol > 0) {
      projectedVolume = avgLast5IndexVol * directQuote.volumeRatio;
    } else if (projectedVolume <= 0 && avgLast5IndexVol > 0) {
      projectedVolume = avgLast5IndexVol;
    }

    return {
      tradeDate: directQuote.tradeDate,
      open: directQuote.open,
      high: directQuote.high,
      low: directQuote.low,
      close: directQuote.current,
      projectedVolume: Number(projectedVolume.toFixed(2)),
      quoteSource: 'index_live',
    };
  }

  if (etfQuote && prevIndexClose > 0 && etfQuote.prevClose > 0) {
    const o = prevIndexClose * (etfQuote.open / etfQuote.prevClose);
    const c = prevIndexClose * (etfQuote.current / etfQuote.prevClose);
    const h = Math.max(o, c, prevIndexClose * (etfQuote.high / etfQuote.prevClose));
    const l = Math.min(o, c, prevIndexClose * (etfQuote.low / etfQuote.prevClose));
    const vr = etfQuote.volumeRatio ?? 1;
    const projectedVolume = avgLast5IndexVol > 0 ? avgLast5IndexVol * vr : etfQuote.volume * scaleFactor;

    return {
      tradeDate: etfQuote.tradeDate,
      open: Number(o.toFixed(2)),
      high: Number(h.toFixed(2)),
      low: Number(l.toFixed(2)),
      close: Number(c.toFixed(2)),
      projectedVolume: Number(projectedVolume.toFixed(2)),
      quoteSource: 'etf_proxy',
      proxyEtfCode: etfCode,
    };
  }

  return null;
}
