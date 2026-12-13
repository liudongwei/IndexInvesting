#!/usr/bin/env node
/**
 * 本机拟人慢速错峰东财数据同步脚本（防封 IP 设计）
 *
 * 设计原则：
 * 1. 按市场错峰分批（asia 14:45 / cn_hk 15:25 / us_metal 06:30），避免单次集中请求；
 * 2. 先查线上每只指数真实最新交易日，已是最新交易日直接跳过（0 请求）；
 * 3. 动态按实际缺口天数拉取 lmt（10~120 期），关机几天再跑也绝不漏数据；
 * 4. 单线程顺序执行 + 12~20 秒随机拟人间隔，完全模拟手工操作节奏；
 * 5. 连续 2 次异常立即熔断退出，绝不死循环重试触发风控；
 * 6. 复用线上 POST /api/indices/import-eastmoney-json（X-Api-Key 鉴权，自动去重与收盘时间校验）。
 *
 * 用法：
 *   node scripts/sync-eastmoney-local.js                      # 同步全部落后指数（默认 12~20s 随机间隔）
 *   node scripts/sync-eastmoney-local.js --group=asia         # 仅跑亚太 3 只
 *   node scripts/sync-eastmoney-local.js --group=cn_hk        # 仅跑 A 股/港股 20 只
 *   node scripts/sync-eastmoney-local.js --group=us_metal     # 仅跑美股/贵金属 3 只
 *   node scripts/sync-eastmoney-local.js --dry-run            # 仅预览待同步清单，不请求东财
 *   node scripts/sync-eastmoney-local.js --code=2.932000      # 仅同步单只指数
 */
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const LOG_DIR = path.join(ROOT_DIR, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'eastmoney-local-sync.log');

// 读取本地 .env（绝不打印敏感 Key）
function loadEnvFile() {
  const env = {};
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return env;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

const fileEnv = loadEnvFile();
const API_BASE = (process.env.SYNC_API_BASE || fileEnv.SYNC_API_BASE || 'https://index.72bian.top/api').replace(/\/$/, '');
const IMPORT_API_KEY = process.env.IMPORT_API_KEY || fileEnv.IMPORT_API_KEY || '';

const args = process.argv.slice(2);
const getArg = (prefix, fallback = '') => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};
const groupFilter = getArg('--group=', 'all'); // all | asia | cn_hk | us_metal
const codeFilter = getArg('--code=', '');
const lmtOverride = Number(getArg('--lmt=', '0')) || 0;
const minDelayMs = Math.max(3000, Number(getArg('--min-delay=', '12000')) || 12000);
const maxDelayMs = Math.max(minDelayMs, Number(getArg('--max-delay=', '20000')) || 20000);
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');

function nowCstParts() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const y = Number(parts.year);
  const m = Number(parts.month);
  const d = Number(parts.day);
  const hour = Number(parts.hour);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return {
    y,
    m,
    d,
    hour,
    dow,
    stamp: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

function shiftDateYmd(y, m, d, deltaDays) {
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * 估算该市场分组“截至此刻应当已收盘的最近交易日”（YYYY-MM-DD）
 * 用于避免对已是最新交易日的指数发出冗余请求
 */
function expectedLatestTradeDate(group) {
  const { y, m, d, hour, dow } = nowCstParts();

  if (group === 'us_metal') {
    // 美股/国际贵金属于北京时间次日凌晨 05:00~06:00 收盘
    if (dow === 0) return shiftDateYmd(y, m, d, -2); // 周日 -> 周五
    if (dow === 1) return shiftDateYmd(y, m, d, -3); // 周一 -> 上周五
    if (hour >= 6) return shiftDateYmd(y, m, d, -1); // 周二~周六 06:00 后 -> 昨日美东交易日
    return dow === 2 ? shiftDateYmd(y, m, d, -4) : shiftDateYmd(y, m, d, -2);
  }

  // asia (14:30收盘) / cn_hk (15:00收盘)
  const closeHour = group === 'asia' ? 14 : 15;
  if (dow === 6) return shiftDateYmd(y, m, d, -1); // 周六 -> 周五
  if (dow === 0) return shiftDateYmd(y, m, d, -2); // 周日 -> 周五
  if (hour >= closeHour) return shiftDateYmd(y, m, d, 0); // 当日已收盘 -> 今天
  return dow === 1 ? shiftDateYmd(y, m, d, -3) : shiftDateYmd(y, m, d, -1);
}

function log(msg) {
  const line = `[${nowCstParts().stamp}] ${msg}`;
  console.log(line);
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {
    // 忽略日志写盘异常
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomBetween = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
    }
    if (text.trim().startsWith('<')) {
      throw new Error('返回 HTML 页面（可能触发风控拦截）');
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  if (!dryRun && !IMPORT_API_KEY) {
    log('错误：未找到 IMPORT_API_KEY，请在项目根目录 .env 中配置后再运行。');
    process.exit(1);
  }

  const listUrl = `${API_BASE}/indices/eastmoney-indices${lmtOverride > 0 ? `?lmt=${lmtOverride}` : ''}`;
  log(`=== 启动本机东财慢速同步 | group=${groupFilter} | delay=${minDelayMs / 1000}~${maxDelayMs / 1000}s | dryRun=${dryRun} ===`);

  const listResp = await fetchJsonWithTimeout(listUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!listResp.success || !Array.isArray(listResp.data)) {
    throw new Error(`拉取东财指数清单失败: ${listResp.message || '未知错误'}`);
  }

  let targets = listResp.data;
  if (groupFilter !== 'all') {
    targets = targets.filter((i) => (i.marketGroup || 'cn_hk') === groupFilter);
  }
  if (codeFilter) {
    targets = targets.filter((i) => i.code === codeFilter || i.officialCode === codeFilter || i.eastmoneyCode === codeFilter);
  }

  // 过滤已同步到最新交易日的指数（避免发出无意义的东财请求）
  const todo = [];
  let skippedFresh = 0;
  for (const idx of targets) {
    const grp = idx.marketGroup || 'cn_hk';
    const expected = expectedLatestTradeDate(grp);
    const lastDate = idx.lastSyncDate ? String(idx.lastSyncDate).slice(0, 10) : null;
    if (!force && lastDate && lastDate >= expected) {
      skippedFresh++;
      continue;
    }
    todo.push({ ...idx, expected });
  }

  log(`清单共 ${targets.length} 只 | 已是最新跳过=${skippedFresh} | 本轮待同步=${todo.length}`);

  if (todo.length === 0) {
    log('全部指数均已最新，无需请求东财，安全退出。');
    return;
  }

  // 缺口越大的优先同步
  todo.sort((a, b) => (b.gapDays ?? 999) - (a.gapDays ?? 999));

  if (dryRun) {
    for (const item of todo) {
      log(
        `  [DRY-RUN] ${item.name} (${item.eastmoneyCode}) | group=${item.marketGroup} | last=${item.lastSyncDate || '无'} | expected=${item.expected} | lmt=${lmtOverride || item.suggestedLimit || 15}`,
      );
    }
    return;
  }

  let okCount = 0;
  let failCount = 0;
  let totalImported = 0;
  let consecutiveFailures = 0;
  const MAX_CONSECUTIVE_FAILURES = 2;

  for (let i = 0; i < todo.length; i++) {
    const item = todo[i];
    if (i > 0) {
      const waitMs = randomBetween(minDelayMs, maxDelayMs);
      log(`  拟人间隔等待 ${(waitMs / 1000).toFixed(1)}s...`);
      await sleep(waitMs);
    }

    const lmt = lmtOverride > 0 ? lmtOverride : item.suggestedLimit || 20;
    const emUrl = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(item.eastmoneyCode)}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=1&end=20500101&lmt=${lmt}`;

    try {
      const emJson = await fetchJsonWithTimeout(
        emUrl,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
            Referer: 'https://quote.eastmoney.com/',
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
        },
        20000,
      );

      if (!emJson || !emJson.data || !Array.isArray(emJson.data.klines)) {
        throw new Error(`东财响应无 klines 字段 (rc=${emJson?.rc})`);
      }

      const importResp = await fetchJsonWithTimeout(
        `${API_BASE}/indices/import-eastmoney-json`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Api-Key': IMPORT_API_KEY,
          },
          body: JSON.stringify({ data: emJson, indexId: item.id }),
        },
        25000,
      );

      if (!importResp.success) {
        throw new Error(`服务端导入返回失败: ${importResp.message}`);
      }

      consecutiveFailures = 0;
      okCount++;
      totalImported += Number(importResp.imported || 0);
      log(
        `  [${i + 1}/${todo.length}] ✓ ${item.name} (${item.eastmoneyCode}) | lmt=${lmt} | 新增=${importResp.imported}/${importResp.total} | ${importResp.dateRange ? `${importResp.dateRange.start}~${importResp.dateRange.end}` : importResp.message}`,
      );
    } catch (err) {
      failCount++;
      consecutiveFailures++;
      log(`  [${i + 1}/${todo.length}] ✗ ${item.name} (${item.eastmoneyCode}) 失败: ${err.message}`);

      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        log(
          `⚠️ 触发熔断保护：连续 ${consecutiveFailures} 次失败，立即中止本轮同步以保护本机 IP，不再继续请求！`,
        );
        break;
      }
    }
  }

  log(
    `=== 本轮结束 | 成功=${okCount} | 跳过(最新)=${skippedFresh} | 失败=${failCount} | 累计新增K线=${totalImported} 条 ===`,
  );

  if (failCount > 0 && okCount === 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  log(`脚本异常退出: ${err.message}`);
  process.exit(1);
});
