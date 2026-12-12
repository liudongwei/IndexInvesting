import { useEffect, useMemo, useState } from 'react';
import {
  buySimulationStock,
  sellSimulationStock,
  getAccountPositions,
  getRealtimeQuote,
  fmtMoney,
  fmtSignedMoney,
  fmtSignedPercent,
  pnlTextClass,
  toNum,
  type PortfolioAccount,
  type SimulationPosition,
  type TradingInstrument,
  type RealtimeQuote,
} from '../services/simulation-api';

export interface OrderDrawerProps {
  open: boolean;
  initialSide: 'BUY' | 'SELL';
  initialAccountId: string;
  initialCode?: string;
  accounts: PortfolioAccount[];
  instruments: TradingInstrument[];
  /** 当前选中账户已加载的持仓（可加速初始渲染） */
  cachedPositions?: SimulationPosition[];
  cachedAccountId?: string;
  onClose: () => void;
  onSuccess: (info: { accountId: string; message: string }) => void;
}

export function SimulationOrderDrawer({
  open,
  initialSide,
  initialAccountId,
  initialCode = '',
  accounts,
  instruments,
  cachedPositions,
  cachedAccountId,
  onClose,
  onSuccess,
}: OrderDrawerProps) {
  const [side, setSide] = useState<'BUY' | 'SELL'>(initialSide);
  const [accountId, setAccountId] = useState<string>(initialAccountId);
  const [selectedCode, setSelectedCode] = useState<string>(initialCode);
  const [searchText, setSearchText] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(100);
  const [positions, setPositions] = useState<SimulationPosition[]>([]);
  const [loadingPositions, setLoadingPositions] = useState(false);

  const [quote, setQuote] = useState<RealtimeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 打开抽屉时重置为外部传入的上下文
  useEffect(() => {
    if (!open) return;
    setSide(initialSide);
    const activeAccounts = accounts.filter((a) => a.status === 'active');
    const targetAccountId =
      initialAccountId && accounts.some((a) => a.id === initialAccountId)
        ? initialAccountId
        : activeAccounts[0]?.id || accounts[0]?.id || '';
    setAccountId(targetAccountId);
    setSelectedCode(initialCode || '');
    setSearchText('');
    setQuantity(100);
    setErrorMsg(null);
    setQuoteError(null);
  }, [open, initialSide, initialAccountId, initialCode, accounts]);

  // 切换账户时加载该账户持仓（用于卖出选择与持仓参考）
  useEffect(() => {
    if (!open || !accountId) return;
    if (cachedAccountId === accountId && cachedPositions) {
      const active = cachedPositions.filter((p) => toNum(p.quantity) > 0);
      setPositions(active);
      return;
    }
    let cancelled = false;
    setLoadingPositions(true);
    getAccountPositions(accountId)
      .then((list) => {
        if (cancelled) return;
        setPositions(list.filter((p) => toNum(p.quantity) > 0));
      })
      .catch(() => {
        if (!cancelled) setPositions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPositions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, accountId, cachedAccountId, cachedPositions]);

  // 切换到卖出且尚未选中有效持仓时，自动选中第一只持仓
  useEffect(() => {
    if (!open || side !== 'SELL') return;
    const hasCurrent = positions.some((p) => p.instrument?.code === selectedCode);
    if (!hasCurrent && positions.length > 0) {
      setSelectedCode(positions[0].instrument?.code || '');
    } else if (!hasCurrent && positions.length === 0) {
      setSelectedCode('');
    }
  }, [open, side, positions, selectedCode]);

  const currentAccount = useMemo(
    () => accounts.find((a) => a.id === accountId) || null,
    [accounts, accountId],
  );

  const selectedPosition = useMemo(
    () => positions.find((p) => p.instrument?.code === selectedCode) || null,
    [positions, selectedCode],
  );

  const selectedInstrument = useMemo(() => {
    const fromCatalog = instruments.find((i) => i.code === selectedCode);
    if (fromCatalog) return fromCatalog;
    if (selectedPosition?.instrument) {
      return {
        id: selectedPosition.instrumentId,
        code: selectedPosition.instrument.code,
        name: selectedPosition.instrument.name,
        type: selectedPosition.instrument.type || 'ETF',
        exchange: '',
        tencentCode: selectedPosition.instrument.tencentCode,
        lotSize: selectedPosition.instrument.lotSize || 100,
        tradingRule: selectedPosition.instrument.tradingRule || 'T+1',
        status: 'active',
      } as TradingInstrument;
    }
    return null;
  }, [instruments, selectedCode, selectedPosition]);

  // 仅在切换标的时拉取一次实时行情（改数量时不再重复请求接口）
  const fetchQuoteForCode = async (tencentCode: string) => {
    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const q = await getRealtimeQuote(tencentCode);
      setQuote(q);
    } catch (err) {
      setQuote(null);
      setQuoteError(err instanceof Error ? err.message : '获取实时行情失败');
    } finally {
      setQuoteLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !selectedInstrument?.tencentCode) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    let cancelled = false;
    setQuoteLoading(true);
    setQuoteError(null);
    getRealtimeQuote(selectedInstrument.tencentCode)
      .then((q) => {
        if (!cancelled) setQuote(q);
      })
      .catch((err) => {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(err instanceof Error ? err.message : '获取实时行情失败');
        }
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedInstrument?.tencentCode]);

  // ESC 关闭抽屉
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const lotSize = selectedInstrument?.lotSize || 100;
  const price = quote?.price ?? toNum(selectedPosition?.currentPrice);
  const cash = toNum(currentAccount?.currentBalance);
  const commissionRate = toNum(currentAccount?.commissionRate) || 0.00006;
  const minCommission = toNum(currentAccount?.minCommission) || 0.2;

  // 最大可买 / 最大可卖
  const maxQty = useMemo(() => {
    if (side === 'BUY') {
      if (price <= 0 || cash <= 0) return 0;
      const rawMax = Math.floor(cash / (price * (1 + commissionRate)) / lotSize) * lotSize;
      // 校验最低手续费边界（小额全仓时防超额 0.2 元）
      if (rawMax > 0) {
        const amt = rawMax * price;
        const fee = Math.max(amt * commissionRate, minCommission);
        if (amt + fee > cash) {
          return Math.max(0, rawMax - lotSize);
        }
      }
      return Math.max(0, rawMax);
    } else {
      const avail = toNum(selectedPosition?.availableQuantity);
      return Math.floor(avail / lotSize) * lotSize;
    }
  }, [side, price, cash, commissionRate, minCommission, lotSize, selectedPosition]);

  // 实时本地估算
  const amount = price > 0 && quantity > 0 ? price * quantity : 0;
  const commission = amount > 0 ? Math.max(amount * commissionRate, minCommission) : 0;
  const totalOutlay = amount + commission;
  const netProceeds = Math.max(0, amount - commission);
  const estSellProfit =
    side === 'SELL' && selectedPosition && amount > 0
      ? (price - toNum(selectedPosition.avgCost)) * quantity - commission
      : 0;

  // 搜索过滤列表
  const filteredCandidates = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (side === 'BUY') {
      return instruments.filter(
        (i) => !q || i.code.toLowerCase().includes(q) || i.name.toLowerCase().includes(q),
      );
    }
    return positions.filter((p) => {
      const code = p.instrument?.code?.toLowerCase() || '';
      const name = p.instrument?.name?.toLowerCase() || '';
      return !q || code.includes(q) || name.includes(q);
    });
  }, [side, searchText, instruments, positions]);

  const applyRatio = (ratio: number) => {
    const target = Math.floor((maxQty * ratio) / lotSize) * lotSize;
    setQuantity(target);
    setErrorMsg(null);
  };

  const isAccountPaused = currentAccount?.status !== 'active';

  const validationError = useMemo(() => {
    if (!currentAccount) return '请选择账户';
    if (isAccountPaused) return '当前账户已暂停，暂不可下单';
    if (!selectedInstrument) return side === 'BUY' ? '请先选择买入标的' : '请先选择卖出持仓';
    if (price <= 0) return '暂无有效实时报价';
    if (quantity <= 0) return '请输入交易数量';
    if (quantity % lotSize !== 0) return `数量必须是 ${lotSize} 股的整数倍`;
    if (side === 'BUY' && totalOutlay > cash) return '账户可用现金不足';
    if (side === 'SELL' && quantity > toNum(selectedPosition?.availableQuantity)) {
      return `超出可用持仓（可用 ${toNum(selectedPosition?.availableQuantity)} 股）`;
    }
    return null;
  }, [
    currentAccount,
    isAccountPaused,
    selectedInstrument,
    side,
    price,
    quantity,
    lotSize,
    totalOutlay,
    cash,
    selectedPosition,
  ]);

  const handleSubmit = async () => {
    if (validationError || !currentAccount || !selectedInstrument) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (side === 'BUY') {
        await buySimulationStock({
          accountId: currentAccount.id,
          instrumentCode: selectedInstrument.code,
          quantity,
        });
        onSuccess({
          accountId: currentAccount.id,
          message: `买入成功：${selectedInstrument.name} ${quantity} 股（¥${fmtMoney(price, 3)}）`,
        });
      } else {
        await sellSimulationStock({
          accountId: currentAccount.id,
          instrumentCode: selectedInstrument.code,
          quantity,
        });
        onSuccess({
          accountId: currentAccount.id,
          message: `卖出成功：${selectedInstrument.name} ${quantity} 股（¥${fmtMoney(price, 3)}）`,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '下单失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex justify-end items-end sm:items-stretch"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-none shadow-2xl flex flex-col max-h-[92vh] sm:max-h-full">
        {/* 顶部买卖切换栏 */}
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <div className="inline-flex rounded-lg p-0.5 bg-gray-100">
            <button
              type="button"
              onClick={() => {
                setSide('BUY');
                setErrorMsg(null);
              }}
              className={`px-5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                side === 'BUY'
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              买入
            </button>
            <button
              type="button"
              onClick={() => {
                setSide('SELL');
                setErrorMsg(null);
              }}
              className={`px-5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                side === 'SELL'
                  ? 'bg-green-600 text-white shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              卖出
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            title="关闭"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* 主体表单 */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* 账户选择 */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-gray-500">交易账户</label>
            <select
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                setErrorMsg(null);
              }}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}（可用 ¥{fmtMoney(acc.currentBalance)}）
                  {acc.status === 'paused' ? ' [已暂停]' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* 标的搜索与快选 */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-gray-500">
              {side === 'BUY' ? '选择买入标的（支持代码或名称搜索）' : '选择卖出持仓'}
            </label>
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={side === 'BUY' ? '输入代码如 510330 或名称如 沪深300...' : '搜索持仓代码或名称...'}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="max-h-40 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-100 bg-gray-50/60">
              {side === 'SELL' && loadingPositions ? (
                <div className="p-4 text-center text-xs text-gray-400">加载持仓中...</div>
              ) : filteredCandidates.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-400">
                  {side === 'BUY' ? '未找到匹配标的' : '该账户暂无可卖持仓'}
                </div>
              ) : side === 'BUY' ? (
                (filteredCandidates as TradingInstrument[]).map((inst) => {
                  const isActive = inst.code === selectedCode;
                  return (
                    <button
                      key={inst.id}
                      type="button"
                      onClick={() => {
                        setSelectedCode(inst.code);
                        setErrorMsg(null);
                      }}
                      className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs transition-colors ${
                        isActive ? 'bg-blue-50 text-blue-900 font-semibold' : 'hover:bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-gray-900">{inst.name}</span>
                        <span className="font-mono text-gray-500 ml-1.5">{inst.code}</span>
                      </div>
                      <span className="shrink-0 px-1.5 py-0.5 rounded bg-white border border-gray-200 text-gray-500 text-[11px]">
                        {inst.tradingRule}
                      </span>
                    </button>
                  );
                })
              ) : (
                (filteredCandidates as SimulationPosition[]).map((pos) => {
                  const code = pos.instrument?.code || '';
                  const isActive = code === selectedCode;
                  const avail = toNum(pos.availableQuantity);
                  const totalQty = toNum(pos.quantity);
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => {
                        setSelectedCode(code);
                        setErrorMsg(null);
                      }}
                      className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs transition-colors ${
                        isActive ? 'bg-blue-50 text-blue-900 font-semibold' : 'hover:bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-gray-900">{pos.instrument?.name}</span>
                        <span className="font-mono text-gray-500 ml-1.5">{code}</span>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <span className={avail > 0 ? 'text-gray-700' : 'text-amber-600'}>
                          可用 {avail}/{totalQty}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 实时行情卡片 */}
          {selectedInstrument && (
            <div className="rounded-xl bg-gray-50 border border-gray-200 px-3.5 py-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-semibold text-gray-900 truncate">
                    {selectedInstrument.name}
                  </span>
                  <span className="text-xs font-mono text-gray-500">{selectedInstrument.code}</span>
                  <span className="px-1.5 py-0.5 rounded text-[11px] bg-white border border-gray-200 text-gray-500">
                    {selectedInstrument.tradingRule}
                  </span>
                </div>
                {side === 'SELL' && selectedPosition && (
                  <div className="text-xs text-gray-500 mt-1 tabular-nums">
                    成本 ¥{fmtMoney(selectedPosition.avgCost, 3)} · 浮盈{' '}
                    <span className={pnlTextClass(selectedPosition.floatProfit)}>
                      {fmtSignedMoney(selectedPosition.floatProfit)} (
                      {fmtSignedPercent(selectedPosition.floatProfitRate)})
                    </span>
                  </div>
                )}
              </div>

              <div className="text-right shrink-0">
                {quoteLoading ? (
                  <span className="text-xs text-gray-400">获取报价...</span>
                ) : quoteError ? (
                  <button
                    type="button"
                    onClick={() => fetchQuoteForCode(selectedInstrument.tencentCode)}
                    className="text-xs text-red-600 underline"
                  >
                    重试报价
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="tabular-nums">
                      <div className="text-base font-bold text-gray-900">
                        ¥{fmtMoney(price, 3)}
                      </div>
                      {quote?.changePercent !== undefined && (
                        <div className={`text-xs font-medium ${pnlTextClass(quote.changePercent)}`}>
                          {fmtSignedPercent(quote.changePercent)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => fetchQuoteForCode(selectedInstrument.tencentCode)}
                      className="p-1 text-gray-400 hover:text-blue-600"
                      title="刷新报价"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                        />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 委托数量 + 快捷仓位按钮 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label className="font-medium text-gray-500">
                {side === 'BUY' ? '买入数量' : '卖出数量'}（{lotSize} 股/手）
              </label>
              <span className="text-gray-500 tabular-nums">
                {side === 'BUY' ? '最大可买' : '最大可卖'}{' '}
                <strong className="text-gray-900">{maxQty.toLocaleString()}</strong> 股
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(0, q - lotSize))}
                className="w-10 h-10 rounded-lg border border-gray-300 bg-white text-lg font-semibold text-gray-700 hover:bg-gray-50"
              >
                −
              </button>
              <input
                type="number"
                min={0}
                step={lotSize}
                value={quantity}
                onChange={(e) => {
                  setQuantity(Math.max(0, parseInt(e.target.value, 10) || 0));
                  setErrorMsg(null);
                }}
                className="flex-1 h-10 px-3 rounded-lg border border-gray-300 text-center font-mono text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                onClick={() => setQuantity((q) => q + lotSize)}
                className="w-10 h-10 rounded-lg border border-gray-300 bg-white text-lg font-semibold text-gray-700 hover:bg-gray-50"
              >
                +
              </button>
            </div>

            {/* 券商快捷仓位 */}
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: '1/4仓', r: 0.25 },
                { label: '半仓', r: 0.5 },
                { label: '3/4仓', r: 0.75 },
                { label: side === 'BUY' ? '全仓' : '全卖', r: 1 },
              ].map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  disabled={maxQty <= 0}
                  onClick={() => applyRatio(btn.r)}
                  className="py-1.5 rounded-lg text-xs font-medium border border-gray-200 bg-gray-50 text-gray-700 hover:border-blue-500 hover:text-blue-600 hover:bg-blue-50/50 disabled:opacity-40 transition-colors"
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {side === 'SELL' &&
              selectedPosition &&
              toNum(selectedPosition.frozenQuantity) > 0 && (
                <p className="text-xs text-amber-600">
                  受 T+1 规则限制，今日新买入 {toNum(selectedPosition.frozenQuantity)} 股已冻结，下一交易日可卖。
                </p>
              )}
          </div>

          {/* 费用与盈亏实时试算 */}
          <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 space-y-2 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-gray-500">成交金额</span>
              <span className="font-medium text-gray-900">¥{fmtMoney(amount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">
                预计手续费（万{(commissionRate * 10000).toFixed(1)}，最低¥{fmtMoney(minCommission)}）
              </span>
              <span className="font-medium text-gray-900">¥{fmtMoney(commission)}</span>
            </div>
            <div className="pt-2 border-t border-gray-200 flex justify-between text-sm font-bold text-gray-900">
              <span>{side === 'BUY' ? '预计总支出' : '预计净到账'}</span>
              <span>¥{fmtMoney(side === 'BUY' ? totalOutlay : netProceeds)}</span>
            </div>
            {side === 'SELL' && selectedPosition && amount > 0 && (
              <div className="flex justify-between text-xs">
                <span className="text-gray-500">预计本笔盈亏（扣费）</span>
                <span className={`font-semibold ${pnlTextClass(estSellProfit)}`}>
                  {fmtSignedMoney(estSellProfit)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-xs text-gray-400">
              <span>当前账户可用现金</span>
              <span>¥{fmtMoney(cash)}</span>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* 底部提交栏 */}
        <div className="px-5 py-4 border-t border-gray-200 bg-gray-50/70">
          <button
            type="button"
            disabled={submitting || !!validationError}
            onClick={handleSubmit}
            className={`w-full py-2.5 rounded-xl text-sm font-semibold text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
              side === 'BUY'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-green-600 hover:bg-green-700'
            }`}
          >
            {submitting
              ? '提交成交中...'
              : validationError ||
                (side === 'BUY'
                  ? `确认买入 ${selectedInstrument?.name} ${quantity} 股`
                  : `确认卖出 ${selectedInstrument?.name} ${quantity} 股`)}
          </button>
        </div>
      </div>
    </div>
  );
}
