#!/usr/bin/env node
/**
 * K线形态历史数据重跑脚本（kline_patterns 静态收盘数据 isRealtime = false）
 *
 * 直接复用编译产物 dist/kline-patterns/patterns/*.js，与线上 KLinePatternService 完全同口径：
 * - 前序趋势排除当日反转K线（candles.slice(1, 101)）
 * - 120日通道 + MA200 阶段位置降权
 * - 方案 A 支撑/阻挡位（形态结构位 + 分层回溯 60日 → 120日 → 250日 有效波段位）
 * - 十字孕线自动去重独立十字星
 * - 当日重算后无达标形态时自动清理残留旧静态记录，杜绝脏数据滞留
 *
 * 用法（项目根目录，先 npm run build）：
 *   node scripts/backfill-kline-patterns.js                             # 干跑：按库内现有历史范围试算统计，不写库
 *   node scripts/backfill-kline-patterns.js --apply                     # 实际落库（覆写+清理旧残留）
 *   node scripts/backfill-kline-patterns.js --from=2026-06-24 --to=2026-12-11 --apply
 *   node scripts/backfill-kline-patterns.js --index=sh000300 --apply    # 只重跑单个指数
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const env = {};
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }
}

const conf = {
  host: process.env.DB_HOST || env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || env.DB_PORT || '5432', 10),
  user: process.env.DB_USERNAME || env.DB_USERNAME || env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || env.DB_PASSWORD || 'jack@123',
  database: process.env.DB_DATABASE || env.DB_DATABASE || env.DB_NAME || 'index_investing',
};

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const fromArg = (args.find((a) => a.startsWith('--from=')) || '').replace('--from=', '');
const toArg = (args.find((a) => a.startsWith('--to=')) || '').replace('--to=', '');
const indexArg = (args.find((a) => a.startsWith('--index=')) || '').replace('--index=', '');

const distDir = path.join(__dirname, '..', 'dist', 'kline-patterns', 'patterns');
const requiredFiles = [
  'trend-detector.service.js',
  'single-candle.pattern.js',
  'two-candle.pattern.js',
  'three-candle.pattern.js',
  'harami.pattern.js',
  'market-position.classifier.js',
  'support-resistance.util.js',
];
for (const f of requiredFiles) {
  if (!fs.existsSync(path.join(distDir, f))) {
    console.error(`未找到 ${path.join(distDir, f)} —— 请先在项目根目录执行 npm run build`);
    process.exit(1);
  }
}

const { TrendDetectorService } = require(path.join(distDir, 'trend-detector.service.js'));
const { SingleCandlePatterns } = require(path.join(distDir, 'single-candle.pattern.js'));
const { TwoCandlePatterns } = require(path.join(distDir, 'two-candle.pattern.js'));
const { ThreeCandlePatterns } = require(path.join(distDir, 'three-candle.pattern.js'));
const { HaramiPatterns } = require(path.join(distDir, 'harami.pattern.js'));
const { MarketPositionClassifier } = require(path.join(distDir, 'market-position.classifier.js'));
const { enrichPatternWithKeyLevels } = require(path.join(distDir, 'support-resistance.util.js'));

const trendDetector = new TrendDetectorService();
// 静默 NestJS Logger debug 输出，避免批量重跑刷屏
if (trendDetector.logger) {
  trendDetector.logger.debug = () => {};
}
const singlePatterns = new SingleCandlePatterns();
const twoPatterns = new TwoCandlePatterns();
const threePatterns = new ThreeCandlePatterns();
const haramiPatterns = new HaramiPatterns();
const marketPositionClassifier = new MarketPositionClassifier();

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function fmtDate(d) {
  if (typeof d === 'string') return d.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toLocalDate(v) {
  if (v instanceof Date) {
    const d = new Date(v);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  const [y, m, d] = String(v).slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function resolvePatternByTrend(pattern, trendState) {
  if (!pattern.metadata?.needsTrendContext) return pattern;
  if (trendState !== 'uptrend' && trendState !== 'downtrend') return null;
  const isUptrend = trendState === 'uptrend';
  return {
    ...pattern,
    patternName: isUptrend ? pattern.metadata.bearishName : pattern.metadata.bullishName,
    description: isUptrend ? pattern.metadata.bearishDescription : pattern.metadata.bullishDescription,
    signal: isUptrend ? 'sell' : 'buy',
  };
}

function applyPositionWeighting(pattern, position) {
  const factor = marketPositionClassifier.confidenceFactor(pattern.signal, position.position);
  if (factor >= 1 || pattern.signal === 'neutral') {
    return {
      ...pattern,
      metadata: {
        ...pattern.metadata,
        marketPosition: position.position,
        positionDescription: position.description,
      },
    };
  }
  const newConfidence = Math.round(pattern.confidence * factor * 10000) / 10000;
  return {
    ...pattern,
    confidence: newConfidence,
    description: pattern.description
      ? `${pattern.description}；所处${position.description}`
      : `所处${position.description}`,
    metadata: {
      ...pattern.metadata,
      marketPosition: position.position,
      positionDescription: position.description,
      positionFactor: factor,
    },
  };
}

function analyzeWindowDesc(candlesDesc) {
  if (!candlesDesc || candlesDesc.length < 3) return null;

  const trendCandles = candlesDesc.slice(0, 100);
  const priorTrendCandles = candlesDesc.length > 66 ? candlesDesc.slice(1, 101) : trendCandles;
  const trendAnalysis = trendDetector.analyzeTrend(priorTrendCandles);
  const position = marketPositionClassifier.classify(candlesDesc);

  let singles = singlePatterns
    .detect(trendCandles)
    .map((p) => resolvePatternByTrend(p, trendAnalysis.trendState))
    .filter((p) => p !== null);

  const doubles = twoPatterns.detect(trendCandles);
  const triples = threePatterns.detect(trendCandles);
  const haramis = haramiPatterns.detect(trendCandles);

  if (haramis.some((p) => p.patternType === 'harami_doji')) {
    singles = singles.filter((p) => p.patternType !== 'doji');
  }

  const allRaw = [...singles, ...doubles, ...triples, ...haramis];
  const enriched = allRaw.map((p) => enrichPatternWithKeyLevels(p, candlesDesc));
  const reweighted = enriched.map((p) => applyPositionWeighting(p, position));
  reweighted.sort((a, b) => b.confidence - a.confidence);

  const primaryPattern = reweighted.length > 0 ? reweighted[0] : null;
  const validTrendState =
    trendAnalysis.trendState === 'uptrend' ||
    trendAnalysis.trendState === 'downtrend' ||
    trendAnalysis.trendState === 'sideways'
      ? trendAnalysis.trendState
      : 'sideways';

  return {
    trendState: validTrendState,
    marketPosition: position.position ?? 'unknown',
    positionDescription: position.description,
    channelPosition: position.channelPosition ?? null,
    patterns: reweighted,
    primaryPattern,
  };
}

async function main() {
  const client = new Client(conf);
  await client.connect();
  const startedAt = Date.now();

  try {
    // 1. 确定日期区间（默认覆盖 kline_patterns 现有全部静态历史）
    let fromDate = fromArg;
    let toDate = toArg;
    if (!fromDate || !toDate) {
      const rangeRes = await client.query(`
        SELECT MIN("tradeDate")::text AS min_d, MAX("tradeDate")::text AS max_d
        FROM kline_patterns WHERE "isRealtime" = false
      `);
      const row = rangeRes.rows[0] || {};
      if (!fromDate) fromDate = row.min_d || '2026-01-01';
      if (!toDate) toDate = row.max_d || fmtDate(new Date());
    }

    // 2. 获取参与 K 线形态计算的指数列表
    const idxParams = [];
    let idxSql = `
      SELECT id, name, code, "officialCode"
      FROM indices
      WHERE "isActive" = true AND (metadata->>'participateInKlinePattern')::boolean = true
    `;
    if (indexArg) {
      idxParams.push(indexArg);
      idxSql += ` AND (code = $1 OR "officialCode" = $1 OR id::text = $1)`;
    }
    idxSql += ` ORDER BY code ASC`;
    const indices = (await client.query(idxSql, idxParams)).rows;

    log(`模式=${apply ? 'APPLY(写入数据库)' : 'DRY-RUN(仅试算统计)'} | 日期=${fromDate} ~ ${toDate} | 指数数=${indices.length}`);

    let totalEvaluated = 0;
    let totalWithPattern = 0;
    let inserted = 0;
    let updated = 0;
    let deleted = 0;
    let unchangedEmpty = 0;
    const sourceStats = {
      pattern: 0,
      swing_60d: 0,
      swing_120d: 0,
      swing_250d: 0,
      range_250d: 0,
      breakout_high: 0,
      breakdown_low: 0,
    };

    for (const idx of indices) {
      // 一次性拉取该指数到 toDate 为止的全部历史 K 线（时间正序）
      const histRes = await client.query(
        `
        SELECT "tradeDate", "openPrice", "highPrice", "lowPrice", "closePrice", volume
        FROM index_histories
        WHERE "indexId" = $1 AND "tradeDate" <= $2::date
        ORDER BY "tradeDate" ASC
        `,
        [idx.id, toDate],
      );
      const asc = histRes.rows.map((h) => ({
        dateStr: fmtDate(h.tradeDate),
        date: toLocalDate(h.tradeDate),
        open: Number(h.openPrice),
        high: Number(h.highPrice),
        low: Number(h.lowPrice),
        close: Number(h.closePrice),
        volume: h.volume !== null && h.volume !== undefined ? Number(h.volume) : null,
      }));

      // 拉取该指数在 [fromDate, toDate] 内现有的静态形态记录，便于对比新增/更新/清理
      const existRes = await client.query(
        `
        SELECT id, "tradeDate"::text AS trade_date, "patternType"
        FROM kline_patterns
        WHERE "indexId" = $1 AND "isRealtime" = false
          AND "tradeDate" >= $2::date AND "tradeDate" <= $3::date
        `,
        [idx.id, fromDate, toDate],
      );
      const existingByDate = new Map();
      for (const r of existRes.rows) {
        existingByDate.set(String(r.trade_date).slice(0, 10), r);
      }

      let idxIns = 0;
      let idxUpd = 0;
      let idxDel = 0;
      const visitedDates = new Set();

      for (let i = 0; i < asc.length; i++) {
        const dStr = asc[i].dateStr;
        if (dStr < fromDate || dStr > toDate) continue;
        visitedDates.add(dStr);
        totalEvaluated++;

        // 构造最多 400 根时间倒序窗口 [i .. max(0, i-399)]
        const start = Math.max(0, i - 399);
        const windowDesc = [];
        for (let j = i; j >= start; j--) {
          windowDesc.push(asc[j]);
        }

        const res = analyzeWindowDesc(windowDesc);
        const existing = existingByDate.get(dStr);

        if (res && res.primaryPattern) {
          totalWithPattern++;
          const p = res.primaryPattern;
          const pm = p.metadata || {};
          if (pm.supportSource && sourceStats[pm.supportSource] !== undefined) {
            sourceStats[pm.supportSource]++;
          }
          if (pm.resistanceSource && sourceStats[pm.resistanceSource] !== undefined) {
            sourceStats[pm.resistanceSource]++;
          }

          const candleData = res.patterns.map((item) => ({
            type: item.patternType,
            name: item.patternName,
            confidence: item.confidence,
            signal: item.signal,
          }));
          const metadata = {
            allPatterns: res.patterns,
            trendDescription: res.trendState,
            marketPosition: res.marketPosition,
            positionDescription: res.positionDescription,
            channelPosition: res.channelPosition,
            supportLevel: pm.supportLevel ?? null,
            supportSource: pm.supportSource ?? null,
            supportLabel: pm.supportLabel ?? null,
            supportDate: pm.supportDate ?? null,
            resistanceLevel: pm.resistanceLevel ?? null,
            resistanceSource: pm.resistanceSource ?? null,
            resistanceLabel: pm.resistanceLabel ?? null,
            resistanceDate: pm.resistanceDate ?? null,
          };

          if (existing) {
            idxUpd++;
            updated++;
            if (apply) {
              await client.query(
                `
                UPDATE kline_patterns
                SET "trendState" = $1,
                    "marketPosition" = $2,
                    "patternType" = $3,
                    "patternName" = $4,
                    confidence = $5,
                    signal = $6,
                    "candleData" = $7::jsonb,
                    metadata = $8::jsonb,
                    "updatedAt" = NOW()
                WHERE id = $9
                `,
                [
                  res.trendState,
                  res.marketPosition,
                  p.patternType,
                  p.patternName,
                  p.confidence,
                  p.signal,
                  JSON.stringify(candleData),
                  JSON.stringify(metadata),
                  existing.id,
                ],
              );
            }
          } else {
            idxIns++;
            inserted++;
            if (apply) {
              await client.query(
                `
                INSERT INTO kline_patterns
                  ("indexId", "tradeDate", "trendState", "marketPosition", "patternType", "patternName", confidence, signal, "candleData", metadata, "isRealtime")
                VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, false)
                ON CONFLICT ("indexId", "tradeDate", "isRealtime") DO UPDATE SET
                  "trendState" = EXCLUDED."trendState",
                  "marketPosition" = EXCLUDED."marketPosition",
                  "patternType" = EXCLUDED."patternType",
                  "patternName" = EXCLUDED."patternName",
                  confidence = EXCLUDED.confidence,
                  signal = EXCLUDED.signal,
                  "candleData" = EXCLUDED."candleData",
                  metadata = EXCLUDED.metadata,
                  "updatedAt" = NOW()
                `,
                [
                  idx.id,
                  dStr,
                  res.trendState,
                  res.marketPosition,
                  p.patternType,
                  p.patternName,
                  p.confidence,
                  p.signal,
                  JSON.stringify(candleData),
                  JSON.stringify(metadata),
                ],
              );
            }
          }
        } else if (existing) {
          idxDel++;
          deleted++;
          if (apply) {
            await client.query(`DELETE FROM kline_patterns WHERE id = $1`, [existing.id]);
          }
        } else {
          unchangedEmpty++;
        }
      }

      // 清理 [fromDate, toDate] 内存在于旧库但当日实际无行情的孤儿静态记录
      for (const [dStr, existing] of existingByDate.entries()) {
        if (!visitedDates.has(dStr)) {
          idxDel++;
          deleted++;
          if (apply) {
            await client.query(`DELETE FROM kline_patterns WHERE id = $1`, [existing.id]);
          }
        }
      }

      log(`  [${idx.code}] ${idx.name}: 覆写=${idxUpd}, 新增=${idxIns}, 清理旧残留=${idxDel}`);
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    log('----------------------------------------');
    log(
      `完成（${elapsedSec}s）| 评估交易日=${totalEvaluated} | 检出形态=${totalWithPattern} | 覆写=${updated} | 新增=${inserted} | 清理旧残留=${deleted} | 无形态跳过=${unchangedEmpty}`,
    );
    log(`支撑/阻挡来源分布: ${JSON.stringify(sourceStats)}`);
    if (!apply) {
      log('提示：当前为 DRY-RUN 未写库，追加 --apply 参数即可正式落库。');
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('回填执行失败:', err);
  process.exit(1);
});
