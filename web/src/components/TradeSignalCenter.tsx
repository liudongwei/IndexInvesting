import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getTradeSignalPreview,
  notifyTradeSignalsNow,
  getTradeSignalEtfMappings,
  updateTradeSignalEtfMapping,
  type TradeSignalScanResult,
  type TradeSignalItem,
  type EtfMappingRow,
  type SignalSession,
} from '../services/api';

type ActiveTab = 'signals' | 'guide' | 'etf';

const CATEGORY_BADGE: Record<string, { text: string; cls: string }> = {
  broad: { text: '宽基', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  sector: { text: '行业', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  overseas: { text: '海外/贵金属', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
};

const MOOD_STYLE: Record<string, string> = {
  warm: 'bg-red-50 border-red-200 text-red-900',
  neutral: 'bg-slate-50 border-slate-200 text-slate-800',
  tight: 'bg-emerald-50 border-emerald-200 text-emerald-900',
};

export function TradeSignalCenter() {
  const [tab, setTab] = useState<ActiveTab>('signals');

  // === Tab 1: 信号筛选与飞书预览 ===
  const [date, setDate] = useState<string>('');
  const [session, setSession] = useState<SignalSession>('all');
  const [loading, setLoading] = useState<boolean>(false);
  const [pushing, setPushing] = useState<boolean>(false);
  const [showMarkdown, setShowMarkdown] = useState<boolean>(false);
  const [scanData, setScanData] = useState<TradeSignalScanResult | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // === Tab 3: ETF 映射 ===
  const [etfRows, setEtfRows] = useState<EtfMappingRow[]>([]);
  const [etfLoading, setEtfLoading] = useState<boolean>(false);
  const [etfSearch, setEtfSearch] = useState<string>('');
  const [etfCat, setEtfCat] = useState<'all' | 'broad' | 'sector' | 'overseas'>('all');
  const [drafts, setDrafts] = useState<Record<string, { code: string; name: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadSignals = async (targetDate = date, targetSession = session) => {
    setLoading(true);
    setToast(null);
    try {
      const resp = await getTradeSignalPreview({
        date: targetDate || undefined,
        session: targetSession,
      });
      setScanData(resp.data);
      if (!targetDate && resp.data.tradeDate) {
        setDate(resp.data.tradeDate);
      }
    } catch (e: any) {
      setToast({ type: 'err', text: e?.message || '加载买卖信号失败' });
    } finally {
      setLoading(false);
    }
  };

  const loadEtfMappings = async () => {
    setEtfLoading(true);
    try {
      const resp = await getTradeSignalEtfMappings();
      setEtfRows(resp.data);
      const nextDrafts: Record<string, { code: string; name: string }> = {};
      for (const r of resp.data) {
        nextDrafts[r.indexId] = {
          code: r.etf?.code || '',
          name: r.etf?.name || '',
        };
      }
      setDrafts(nextDrafts);
    } catch (e: any) {
      setToast({ type: 'err', text: e?.message || '加载 ETF 映射失败' });
    } finally {
      setEtfLoading(false);
    }
  };

  useEffect(() => {
    loadSignals('', 'all');
  }, []);

  useEffect(() => {
    if (tab === 'etf' && etfRows.length === 0) {
      loadEtfMappings();
    }
  }, [tab]);

  const handlePushFeishu = async () => {
    setPushing(true);
    setToast(null);
    try {
      const resp = await notifyTradeSignalsNow({
        date: date || undefined,
        session,
      });
      setToast({ type: 'ok', text: resp.message });
      if (resp.data) setScanData(resp.data);
    } catch (e: any) {
      setToast({ type: 'err', text: e?.message || '推送飞书失败' });
    } finally {
      setPushing(false);
    }
  };

  const handleSaveEtf = async (indexId: string) => {
    const draft = drafts[indexId];
    if (!draft) return;
    setSavingId(indexId);
    setToast(null);
    try {
      const resp = await updateTradeSignalEtfMapping(indexId, {
        etfCode: draft.code,
        etfName: draft.name,
      });
      setEtfRows((prev) =>
        prev.map((r) =>
          r.indexId === indexId
            ? { ...r, etf: resp.data.etf, isCustomEtf: !!draft.code.trim() }
            : r,
        ),
      );
      setToast({ type: 'ok', text: 'ETF 映射已保存' });
    } catch (e: any) {
      setToast({ type: 'err', text: e?.message || '保存失败' });
    } finally {
      setSavingId(null);
    }
  };

  const filteredEtfRows = useMemo(() => {
    const q = etfSearch.trim().toLowerCase();
    return etfRows.filter((r) => {
      if (etfCat !== 'all' && r.category !== etfCat) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        (r.etf?.code || '').toLowerCase().includes(q) ||
        (r.etf?.name || '').toLowerCase().includes(q)
      );
    });
  }, [etfRows, etfSearch, etfCat]);

  const renderSignalCard = (item: TradeSignalItem) => {
    const isBuy = item.action === 'buy';
    const cat = CATEGORY_BADGE[item.category] || CATEGORY_BADGE.broad;
    return (
      <div
        key={`${item.indexId}-${item.action}`}
        className={`rounded-xl border p-4 bg-white shadow-sm ${
          item.tier === 'S'
            ? isBuy
              ? 'border-red-300 ring-1 ring-red-100'
              : 'border-green-300 ring-1 ring-green-100'
            : 'border-gray-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 text-xs font-bold rounded ${
                  item.tier === 'S'
                    ? isBuy
                      ? 'bg-red-600 text-white'
                      : 'bg-green-600 text-white'
                    : isBuy
                    ? 'bg-red-100 text-red-800'
                    : 'bg-green-100 text-green-800'
                }`}
              >
                {item.tier}级{item.upgradedFromA ? '·升级' : ''}
              </span>
              <span className="text-base font-semibold text-gray-900">{item.indexName}</span>
              <span className="text-xs font-mono text-gray-400">{item.indexCode}</span>
              <span className={`px-1.5 py-0.5 text-[11px] rounded border ${cat.cls}`}>
                {cat.text}
              </span>
              {item.quoteSource === 'index_live' && (
                <span className="px-1.5 py-0.5 text-[11px] rounded bg-amber-100 text-amber-800 font-medium">
                  ⚡ 盘中直连
                </span>
              )}
              {item.quoteSource === 'etf_proxy' && (
                <span className="px-1.5 py-0.5 text-[11px] rounded bg-orange-100 text-orange-800 font-medium">
                  ⚡ 盘中·ETF代理{item.proxyEtfCode ? `(${item.proxyEtfCode})` : ''}
                </span>
              )}
            </div>

            {item.etf && (
              <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-blue-50 border border-blue-100 text-xs text-blue-800">
                <span className="font-medium">对应 ETF：</span>
                <span className="font-mono font-semibold">{item.etf.code}</span>
                <span>{item.etf.name}</span>
              </div>
            )}
          </div>

          <div className="text-right">
            {item.closePrice !== null && (
              <div className="text-sm font-mono font-semibold text-gray-900">
                收 {item.closePrice.toFixed(2)}
              </div>
            )}
            <div className="text-[11px] text-gray-400">{item.tradeDate}</div>
          </div>
        </div>

        {/* 组合标签与状态 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`px-2 py-0.5 rounded-full font-medium ${
              isBuy ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'
            }`}
          >
            {item.comboTag}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
            {item.stateLabel}
          </span>
          {item.matchedPattern && (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
              🕯️ {item.matchedPattern.patternName} ({(item.matchedPattern.confidence * 100).toFixed(0)}%)
            </span>
          )}
        </div>

        {/* 触发依据 */}
        <ul className="mt-2.5 space-y-1 text-xs text-gray-600 list-disc list-inside">
          {item.reasons.map((r, idx) => (
            <li key={idx}>{r}</li>
          ))}
        </ul>

        {/* 关键位与空间比 */}
        <div className="mt-3 pt-2.5 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <span className="text-sky-600 font-medium">支 </span>
              <span className="font-mono font-semibold text-gray-800">
                {typeof item.supportLevel === 'number' ? item.supportLevel.toFixed(2) : '—'}
              </span>
              {item.supportLabel && (
                <span className="ml-1 text-gray-400">
                  ({item.supportLabel}
                  {item.supportDate ? ` ${item.supportDate.slice(5, 10)}` : ''})
                </span>
              )}
              {typeof item.downsidePct === 'number' && (
                <span className="ml-1 text-green-600">-{item.downsidePct.toFixed(1)}%</span>
              )}
            </span>

            <span>
              <span className="text-amber-600 font-medium">阻 </span>
              <span className="font-mono font-semibold text-gray-800">
                {typeof item.resistanceLevel === 'number' ? item.resistanceLevel.toFixed(2) : '—'}
              </span>
              {item.resistanceLabel && (
                <span className="ml-1 text-gray-400">
                  ({item.resistanceLabel}
                  {item.resistanceDate ? ` ${item.resistanceDate.slice(5, 10)}` : ''})
                </span>
              )}
              {typeof item.upsidePct === 'number' && (
                <span className="ml-1 text-red-600">+{item.upsidePct.toFixed(1)}%</span>
              )}
            </span>

            {isBuy &&
              typeof item.riskRewardRatio === 'number' &&
              item.riskRewardRatio > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                  盈亏空间比 {item.riskRewardRatio.toFixed(1)}:1
                </span>
              )}
          </div>

          <Link
            to="/indicators"
            className="text-blue-600 hover:text-blue-800 font-medium shrink-0"
          >
            查看K线指标 →
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">ETF 买卖信号中心</h1>
            <p className="text-sm text-gray-500 mt-1">
              融合 10 态技术指标状态机 + 蜡烛图形态 + 方案 A 支撑/阻挡位 + 宏观天气温度计，每日定时推送飞书群
            </p>
          </div>
          <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg text-sm">
            {[
              { id: 'signals' as ActiveTab, label: '信号筛选与推送' },
              { id: 'guide' as ActiveTab, label: '指标融合速查手册' },
              { id: 'etf' as ActiveTab, label: 'ETF 映射管理' },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                  tab === t.id
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-6">
        {toast && (
          <div
            className={`mb-4 px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
              toast.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{toast.text}</span>
            <button onClick={() => setToast(null)} className="text-xs opacity-70 hover:opacity-100">
              ✕
            </button>
          </div>
        )}

        {/* ==================== TAB 1: 信号筛选与飞书预览 ==================== */}
        {tab === 'signals' && (
          <div className="space-y-5">
            {/* 筛选与推送控制条 */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <label className="block text-xs text-gray-500 mb-1">筛选日期</label>
                  <input
                    type="date"
                    value={date}
                    disabled={session === 'intraday'}
                    onChange={(e) => {
                      setDate(e.target.value);
                      loadSignals(e.target.value, session);
                    }}
                    className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm disabled:bg-gray-100 disabled:text-gray-400"
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1">扫描模式 / 时段</label>
                  <select
                    value={session}
                    onChange={(e) => {
                      const next = e.target.value as SignalSession;
                      setSession(next);
                      loadSignals(next === 'intraday' ? '' : date, next);
                    }}
                    className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
                  >
                    <option value="intraday">⚡ 盘中实时推演（纯内存·每30分钟自动推）</option>
                    <option value="all">收盘全市场（52 只）</option>
                    <option value="post_close">盘后 17:00（A股宽基 + 港股 + 行业）</option>
                    <option value="pre_market">盘前 08:45（海外指数 + 贵金属）</option>
                  </select>
                </div>
                <div className="pt-4">
                  <button
                    onClick={() => loadSignals(date, session)}
                    disabled={loading}
                    className="px-3.5 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-sm font-medium disabled:opacity-50"
                  >
                    {loading ? '扫描中...' : '重新扫描'}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-4">
                <button
                  onClick={() => setShowMarkdown((v) => !v)}
                  className="px-3.5 py-1.5 bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 rounded-lg text-sm font-medium"
                >
                  {showMarkdown ? '隐藏飞书原文' : '预览飞书卡片文案'}
                </button>
                <button
                  onClick={handlePushFeishu}
                  disabled={pushing || loading}
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium disabled:opacity-50"
                >
                  {pushing ? '推送中...' : '一键推送到飞书'}
                </button>
              </div>
            </div>

            {/* 盘中实时横幅提示 */}
            {scanData?.intradayMeta && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <div>
                  ⚡ <strong>盘中实时推演模式</strong>（北京时间 {scanData.intradayMeta.timeCst} · 指数直连{' '}
                  {scanData.intradayMeta.liveDirectCount} 只 + ETF 实时代理{' '}
                  {scanData.intradayMeta.liveProxyCount} 只）：纯内存合并今日实时 K 线重算指标与形态，绝不污染历史数据库。
                </div>
                <span className="font-medium">
                  {scanData.intradayMeta.isLiveToday ? '当日盘中实况' : '休市/非交易日（展示最新报价试算）'}
                </span>
              </div>
            )}

            {/* 宏观天气温度计 */}
            {scanData && (
              <div
                className={`rounded-xl border px-5 py-3.5 ${
                  MOOD_STYLE[scanData.macroWeather.mood] || MOOD_STYLE.neutral
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold">
                    🌡️ 宏观天气：{scanData.macroWeather.headline}
                  </div>
                  <span className="text-xs opacity-75">
                    扫描 {scanData.scannedCount} 只 · 3日去重过滤 {scanData.suppressedCount} 条 · 数据截至{' '}
                    {scanData.tradeDate}
                  </span>
                </div>
                {scanData.macroWeather.highlights.length > 0 && (
                  <div className="mt-1.5 text-xs opacity-85">
                    {scanData.macroWeather.highlights.join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* 飞书卡片原文预览 */}
            {showMarkdown && scanData && (
              <div className="bg-slate-900 text-slate-100 rounded-xl p-4 text-xs font-mono whitespace-pre-wrap leading-relaxed">
                <div className="text-amber-300 font-bold mb-2">{scanData.feishuPreview.title}</div>
                {scanData.feishuPreview.markdown}
              </div>
            )}

            {/* 买卖信号列表 */}
            {loading && !scanData ? (
              <div className="py-16 text-center text-gray-500 text-sm">正在扫描全市场信号...</div>
            ) : scanData ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* 买入区（A股红涨） */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-red-700 flex items-center gap-2">
                      <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600" />
                      买入关注（{scanData.buys.length}）
                    </h2>
                    <span className="text-xs text-gray-500">
                      S级 {scanData.buys.filter((b) => b.tier === 'S').length} · A级{' '}
                      {scanData.buys.filter((b) => b.tier === 'A').length}
                    </span>
                  </div>
                  {scanData.buys.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
                      当日无新增 S/A 级买入信号（空头弱势与 3 日重复信号已自动过滤）
                    </div>
                  ) : (
                    scanData.buys.map(renderSignalCard)
                  )}
                </section>

                {/* 卖出/风控区（A股绿跌） */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-green-700 flex items-center gap-2">
                      <span className="inline-block w-2.5 h-2.5 rounded-full bg-green-600" />
                      卖出 / 风控警示（{scanData.sells.length}）
                    </h2>
                    <span className="text-xs text-gray-500">
                      S级 {scanData.sells.filter((s) => s.tier === 'S').length} · A级{' '}
                      {scanData.sells.filter((s) => s.tier === 'A').length}
                    </span>
                  </div>
                  {scanData.sells.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
                      当日无新增 S/A 级卖出或破位预警
                    </div>
                  ) : (
                    scanData.sells.map(renderSignalCard)
                  )}
                </section>
              </div>
            ) : null}
          </div>
        )}

        {/* ==================== TAB 2: 指标融合速查手册 ==================== */}
        {tab === 'guide' && (
          <div className="space-y-6">
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <h2 className="text-lg font-bold text-gray-900 mb-2">
                ETF 投资「四层融合滤网」决策框架
              </h2>
              <p className="text-sm text-gray-600 mb-4">
                不要把十几个技术指标平铺在一起看，按「方向 → 状态 → 蜡烛图扳机 → 宏观天气」四层拆解，每个指标各司其职：
              </p>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">第 1 层 · 定大方向</div>
                  <div className="text-blue-700 font-medium mb-1">MA20 / MA60 / ADX</div>
                  <p className="text-gray-600 leading-relaxed">
                    MA60 决定中期多空，ADX≥25 确认进入单边趋势而非鸡肋震荡。空头弱势区一律屏蔽买点，防接飞刀。
                  </p>
                </div>
                <div className="p-4 rounded-lg bg-blue-50 border border-blue-200">
                  <div className="font-bold text-blue-900 mb-1">第 2 层 · 判位置动能</div>
                  <div className="text-blue-700 font-medium mb-1">MACD / RSI / BOLL / CMF / OBV / 量比</div>
                  <p className="text-gray-600 leading-relaxed">
                    由系统 10 态状态机自动合成：识别多头缩量回踩、放量趋势启动、底部超跌、顶底背离与放量破位。
                  </p>
                </div>
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="font-bold text-amber-900 mb-1">第 3 层 · 扣买卖扳机</div>
                  <div className="text-amber-700 font-medium mb-1">蜡烛图形态 + 方案 A 关键位</div>
                  <p className="text-gray-600 leading-relaxed">
                    确认当日多空博弈已发生拐头（如锤子线、看涨吞没、启明星、乌云盖顶），并直接给出止损支撑位与前高阻挡位。
                  </p>
                </div>
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="font-bold text-emerald-900 mb-1">第 4 层 · 宏观天气条</div>
                  <div className="text-emerald-700 font-medium mb-1">离岸汇率 / 美债10Y / 黄金 / 转债ETF</div>
                  <p className="text-gray-600 leading-relaxed">
                    只做仓位温度计，不做一票否决：外部流动性偏紧时提示控仓分批，偏暖时按正常仓位执行。
                  </p>
                </div>
              </div>
            </div>

            {/* 买卖经典组合对照表 */}
            <div className="bg-white rounded-xl border border-gray-200 p-6">
              <h3 className="text-base font-bold text-gray-900 mb-4">
                核心买卖组合速查（谁配谁 = 什么信号）
              </h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">方向 / 等级</th>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">组合名称</th>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">技术指标条件</th>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">叠加蜡烛图形态</th>
                      <th className="px-3 py-2.5 text-left font-semibold text-gray-600">ETF 实战用法</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-bold">买 · S级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">多头回踩+形态共振</td>
                      <td className="px-3 py-2.5 text-gray-600">⑦ 多头回调（MA60上行+DIF&gt;0+回踩MA20+缩量+无背离）</td>
                      <td className="px-3 py-2.5 text-gray-600">锤子线 / 看涨吞没 / 刺透 / 启明星 / 看涨孕线</td>
                      <td className="px-3 py-2.5 text-gray-700">顺势低吸胜率最高，以形态支撑位作防守参考</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-bold">买 · S级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">趋势启动+放量共振</td>
                      <td className="px-3 py-2.5 text-gray-600">③ 趋势启动（ADX上穿25+近5日MACD金叉+站上MA20+量比≥1.5）</td>
                      <td className="px-3 py-2.5 text-gray-600">大阳线 / 看涨捉腰带 / 看涨吞没 / 三个白兵</td>
                      <td className="px-3 py-2.5 text-gray-700">抓行业 ETF 右侧主升启动，留意上方前高阻挡空间比</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-bold">买 · S级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">底部超跌/背离+企稳</td>
                      <td className="px-3 py-2.5 text-gray-600">⑤ 底部区域（RSI≤10%分位，或破BOLL下轨且CMF转正）或 MACD/OBV 底背离</td>
                      <td className="px-3 py-2.5 text-gray-600">锤子线 / 启明星 / 十字启明星 / 看涨十字孕线</td>
                      <td className="px-3 py-2.5 text-gray-700">适合宽基 ETF 左侧分批抄底；行业 ETF 须轻仓分批</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold">买 · A级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">首次切入观察态</td>
                      <td className="px-3 py-2.5 text-gray-600">首次进入 ③ 趋势启动 / ⑤ 底部区 / ⑦ 多头回调，或当日新出底背离</td>
                      <td className="px-3 py-2.5 text-gray-600">暂无需形态共振（放入自选盯盘，若次日出阳线升级为 S 级）</td>
                      <td className="px-3 py-2.5 text-gray-700">提前预警不漏机会；同方向 3 日内去重不刷屏</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-green-600 text-white font-bold">卖 · S级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">顶部背离+见顶形态</td>
                      <td className="px-3 py-2.5 text-gray-600">② 顶部预警（价格创新高，MACD 或 OBV 顶背离）</td>
                      <td className="px-3 py-2.5 text-gray-600">射击之星 / 黄昏之星 / 乌云盖顶 / 看跌吞没 / 上吊线</td>
                      <td className="px-3 py-2.5 text-gray-700">行业 ETF 加速拉升末端分批止盈落袋</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-green-600 text-white font-bold">卖 · S级</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">放量破位+阴线确认</td>
                      <td className="px-3 py-2.5 text-gray-600">⑨ 破位确认（收盘&lt;MA60且非上行+MACD死叉DIF&lt;0+量比≥1.5）</td>
                      <td className="px-3 py-2.5 text-gray-600">大阴线 / 看跌捉腰带 / 三只乌鸦 / 看跌吞没</td>
                      <td className="px-3 py-2.5 text-gray-700">硬风控减仓/离场信号，跌破趋势线不硬扛</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2.5"><span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 font-bold">屏蔽</span></td>
                      <td className="px-3 py-2.5 font-medium text-gray-900">空头弱势防接飞刀</td>
                      <td className="px-3 py-2.5 text-gray-600">⑥ 空头弱势 / ⑧ 空头反弹（MA60 下行 + DIF &lt; 0）</td>
                      <td className="px-3 py-2.5 text-gray-600">即使出现单日阳线也屏蔽买入信号</td>
                      <td className="px-3 py-2.5 text-gray-700">宁可错过反弹也不接下跌飞刀</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* 推送与去重规则 */}
            <div className="bg-white rounded-xl border border-gray-200 p-6 text-xs text-gray-600 space-y-2">
              <h3 className="text-sm font-bold text-gray-900">定时推送与防骚扰机制</h3>
              <p>• <strong>盘中实时推送（交易日每 30 分钟：09:45 / 10:15 / 10:45 / 11:15 / 13:15 / 13:45 / 14:15 / 14:45 尾盘）</strong>：纯内存抓取腾讯实时指数与 ETF 代理行情，实时推演技术指标与蜡烛图；<strong>仅新触发或 A→S 升级才推送飞书</strong>，无新增静默不打扰。</p>
              <p>• <strong>盘后终态确认（工作日 17:00）</strong>：扫描 A 股宽基、港股及行业指数收盘终态，确认最终形态与关键位（无信号发 1 行报平安）。</p>
              <p>• <strong>盘前提醒（周二至周六 08:45）</strong>：扫描隔夜美股、亚太及黄金/白银信号，结合最新宏观天气提前提醒。</p>
              <p>• <strong>3 交易日冷却去重</strong>：同一只指数在近 3 个交易日内已触发同方向信号时自动过滤；但若从 <strong>A 级升级为 S 级共振</strong>，会放行并标注「升级」。</p>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: ETF 映射管理 ==================== */}
        {tab === 'etf' && (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="p-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={etfSearch}
                  onChange={(e) => setEtfSearch(e.target.value)}
                  placeholder="搜索指数名、代码或 ETF 代码..."
                  className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm w-64"
                />
                <select
                  value={etfCat}
                  onChange={(e) => setEtfCat(e.target.value as any)}
                  className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  <option value="all">全部分组 ({etfRows.length})</option>
                  <option value="broad">宽基</option>
                  <option value="sector">行业</option>
                  <option value="overseas">海外 / 贵金属</option>
                </select>
              </div>
              <button
                onClick={loadEtfMappings}
                disabled={etfLoading}
                className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 rounded-lg text-sm text-gray-700"
              >
                刷新列表
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-sm divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500">指数</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500">分组</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500">K线形态</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500">代表性 ETF 代码</th>
                    <th className="px-4 py-2.5 text-left text-xs font-medium text-gray-500">ETF 名称</th>
                    <th className="px-4 py-2.5 text-right text-xs font-medium text-gray-500">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {etfLoading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                        加载中...
                      </td>
                    </tr>
                  ) : (
                    filteredEtfRows.map((row) => {
                      const cat = CATEGORY_BADGE[row.category] || CATEGORY_BADGE.broad;
                      const draft = drafts[row.indexId] || { code: '', name: '' };
                      return (
                        <tr key={row.indexId} className="hover:bg-gray-50">
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-gray-900">{row.name}</div>
                            <div className="text-xs font-mono text-gray-400">{row.code}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className={`px-1.5 py-0.5 text-xs rounded border ${cat.cls}`}>
                              {cat.text}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 text-xs rounded-full ${
                                row.participateInKlinePattern
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-gray-100 text-gray-500'
                              }`}
                            >
                              {row.participateInKlinePattern ? '已开启' : '未开启'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="text"
                              value={draft.code}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [row.indexId]: { ...draft, code: e.target.value },
                                }))
                              }
                              placeholder="如 510300"
                              className="w-28 px-2 py-1 border border-gray-300 rounded text-xs font-mono"
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="text"
                              value={draft.name}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [row.indexId]: { ...draft, name: e.target.value },
                                }))
                              }
                              placeholder="如 沪深300ETF"
                              className="w-44 px-2 py-1 border border-gray-300 rounded text-xs"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              onClick={() => handleSaveEtf(row.indexId)}
                              disabled={savingId === row.indexId}
                              className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-medium disabled:opacity-50"
                            >
                              {savingId === row.indexId ? '保存中...' : '保存'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
