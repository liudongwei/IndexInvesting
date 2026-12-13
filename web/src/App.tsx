import { useState, useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { RankingTable } from './components/RankingTable';
import { ShareCard } from './components/ShareCard';
import { EastmoneyImport } from './components/EastmoneyImport';
import { IndexDetail } from './components/IndexDetail';
import { IndexManagement } from './components/IndexManagement';
import { IndexHistory } from './components/IndexHistory';
import { MovingAverageManagement } from './components/MovingAverageManagement';
import { TrendAnalysisManagement } from './components/TrendAnalysisManagement';
import { CronConfig } from './components/CronConfig';
import { BatchOperations } from './components/BatchOperations';
import { IndexConfigManagement } from './components/IndexConfigManagement';
import { DynamicTrendMonitoring } from './components/DynamicTrendMonitoring';
import { KLinePatternManagement } from './components/KLinePatternManagement';
import { KLinePatternVerification } from './components/KLinePatternVerification';
import { SimulationDashboard } from './components/SimulationDashboard';
import { TradingInstrumentManagement } from './components/TradingInstrumentManagement';
import { SimulationAccountManagement } from './components/SimulationAccountManagement';
import { GridBacktest } from './components/GridBacktest';
import { MacroDashboard } from './components/MacroDashboard';
import TechnicalIndicators from './components/TechnicalIndicators';
import { AdminLogin } from './components/AdminLogin';
import { ChangePassword } from './components/ChangePassword';
import { NotificationConfig } from './components/NotificationConfig';
import { TradeSignalCenter } from './components/TradeSignalCenter';
import { getLatestRanking, getRankingByDate } from './services/api';
import type { TrendRankingItem } from './types/trend';
import { INDEX_TYPE, type IndexType } from './types/index-type';

// 导航栏组件
function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();

  const isIndexRanking = location.pathname === '/' || location.pathname === '/ranking';
  const isSectorRanking = location.pathname === '/sectors';
  const isEastmoney = location.pathname === '/eastmoney-import';
  const isDynamicTrend = location.pathname === '/dynamic-trend';
  const isKLinePatterns = location.pathname === '/kline-patterns';
  const isSimulation = location.pathname.startsWith('/simulation');
  const isMacro = location.pathname === '/macro';
  const isIndicators = location.pathname === '/indicators';
  const isAdmin = location.pathname.startsWith('/admin');

  return (
    <nav className="bg-gray-900 text-white">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex items-center justify-between h-12">
          <div className="flex items-center gap-6">
            <button
              onClick={() => navigate('/')}
              className={`text-sm font-medium transition-colors ${
                isIndexRanking ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              核心指数
            </button>
            <button
              onClick={() => navigate('/sectors')}
              className={`text-sm font-medium transition-colors ${
                isSectorRanking ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              行业指数
            </button>
            <button
              onClick={() => navigate('/dynamic-trend')}
              className={`text-sm font-medium transition-colors ${
                isDynamicTrend ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              动态趋势
            </button>
            <button
              onClick={() => navigate('/kline-patterns')}
              className={`text-sm font-medium transition-colors ${
                isKLinePatterns ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              K线形态
            </button>
            <button
              onClick={() => navigate('/eastmoney-import')}
              className={`text-sm font-medium transition-colors ${
                isEastmoney ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              东财数据导入
            </button>
            <button
              onClick={() => navigate('/simulation/dashboard')}
              className={`text-sm font-medium transition-colors ${
                isSimulation ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              模拟交易
            </button>
            <button
              onClick={() => navigate('/macro')}
              className={`text-sm font-medium transition-colors ${
                isMacro ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              宏观看板
            </button>
            <button
              onClick={() => navigate('/indicators')}
              className={`text-sm font-medium transition-colors ${
                isIndicators ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              技术指标
            </button>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/admin/indices')}
              className={`text-sm font-medium transition-colors flex items-center gap-1 ${
                isAdmin ? 'text-white' : 'text-gray-400 hover:text-white'
              }`}
              title="管理后台"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              管理
            </button>
          </div>
        </div>
      </div>
    </nav>
  );
}

// 趋势排名页面
function RankingPage({ type = INDEX_TYPE.INDICES }: { type?: IndexType }) {
  const [data, setData] = useState<TrendRankingItem[]>([]);
  const [tradeDate, setTradeDate] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [exporting, setExporting] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // 加载最新数据
  const loadLatestData = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await getLatestRanking(type);
      if (response.success) {
        setData(response.data);
        setTradeDate(response.tradeDate);
        setSelectedDate(response.tradeDate);
      } else {
        setError('获取数据失败');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络错误');
    } finally {
      setLoading(false);
    }
  };

  // 加载指定日期数据
  const loadDataByDate = async (date: string) => {
    if (!date) return;
    setLoading(true);
    setError(null);
    try {
      const response = await getRankingByDate(date, type);
      if (response.success) {
        setData(response.data);
        setTradeDate(response.tradeDate);
      } else {
        setError(response.message || '获取数据失败');
        setData([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络错误');
      setData([]);
    } finally {
      setLoading(false);
    }
  };

  // 初始加载
  useEffect(() => {
    loadLatestData();
  }, [type]);

  // 格式化日期显示
  const formatDisplayDate = (dateStr: string) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
  };

  // 处理指数点击
  const handleIndexClick = (item: TrendRankingItem) => {
    // 从 data 中找到对应的 indexId
    // 注意：TrendRankingItem 中没有 indexId，需要通过其他方式获取
    // 这里我们使用 code 作为路由参数，然后在详情页通过 API 获取数据
    navigate(`/index/${item.code}`);
  };

  // 导出为图片
  const handleExportImage = async () => {
    if (!cardRef.current || !tradeDate) return;

    setExporting(true);
    try {
      // 动态导入 html2canvas
      const html2canvas = (await import('html2canvas')).default;
      
      const canvas = await html2canvas(cardRef.current, {
        scale: 2, // 提高分辨率
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
      });

      // 转换为图片并下载
      const link = document.createElement('a');
      const dateStr = tradeDate.replace(/-/g, '.');
      const title = type === INDEX_TYPE.SECTORS ? '行业指数' : '核心指数';
      link.download = `${title}趋势排名_${dateStr}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (err) {
      console.error('导出图片失败:', err);
      alert('导出图片失败，请重试或手动安装 html2canvas 依赖');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      {/* 头部 */}
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                鱼盆趋势模型{type === INDEX_TYPE.SECTORS ? '行业指数' : '核心指数'}
              </h1>
              <p className="text-sm text-gray-500 mt-1">
                日期：{formatDisplayDate(tradeDate)}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                onClick={() => loadDataByDate(selectedDate)}
                disabled={loading}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                查询
              </button>
              <button
                onClick={loadLatestData}
                disabled={loading}
                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                最新
              </button>
              <button
                onClick={handleExportImage}
                disabled={exporting || loading || data.length === 0}
                className="px-4 py-2 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-lg text-sm font-medium hover:from-purple-700 hover:to-pink-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2 shadow-lg"
                title="导出为精美图片"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                {exporting ? '导出中...' : '导出图片'}
              </button>
            </div>
          </div>
          <p className="text-xs text-gray-400 mt-2">
            数据仅供市场历史风格趋势观察，不提供投资建议
          </p>
        </div>
      </header>

      {/* 主内容 */}
      <main className="max-w-7xl mx-auto px-4 py-6">
        {error && (
          <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
            {error}
          </div>
        )}

        <div className="bg-white rounded-lg shadow overflow-hidden">
          <RankingTable
            data={data}
            tradeDate={tradeDate}
            loading={loading}
            onIndexClick={handleIndexClick}
          />
        </div>

        {/* 数据说明 */}
        <div className="mt-6 text-xs text-gray-500 space-y-1">
          <p>
            本数据来自腾讯和东方财富，仅为历史回测与市场风格观察，不构成任何投资建议。市场有风险，投资需谨慎。
          </p>
        </div>
      </main>

      {/* 隐藏的分享卡片（用于导出图片） */}
      <div className="fixed left-0 top-0 -z-50 opacity-0 pointer-events-none">
        <ShareCard
          ref={cardRef}
          data={data}
          tradeDate={tradeDate}
          title={`鱼盆趋势模型${type === INDEX_TYPE.SECTORS ? '行业指数' : '核心指数'}`}
        />
      </div>
    </>
  );
}

// 东财数据导入页面包装器
function EastmoneyImportPage() {
  return (
    <main className="max-w-7xl mx-auto px-4 py-6">
      <EastmoneyImport />
    </main>
  );
}

// 管理后台布局
function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('adminMenuCollapsed') || '{}');
    } catch {
      return {};
    }
  });
  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('adminMenuCollapsed', JSON.stringify(next));
      } catch {
        /* localStorage 不可用时忽略 */
      }
      return next;
    });
  };

  // 两级菜单：分组 → 条目（结构常量；后续“菜单管理”需求可直接把此结构数据化）
  const menuGroups = [
    {
      key: 'data',
      label: '行情数据',
      items: [
        { path: '/admin/indices', label: '指数管理', icon: '📊' },
        { path: '/admin/history', label: '历史数据', icon: '📜' },
        { path: '/admin/index-config', label: '指数配置', icon: '⚙️' },
      ],
    },
    {
      key: 'analysis',
      label: '策略分析',
      items: [
        { path: '/admin/moving-averages', label: '均线管理', icon: '📈' },
        { path: '/admin/trend-analysis', label: '趋势分析', icon: '📉' },
        { path: '/admin/kline-patterns', label: 'K线形态', icon: '🕯️' },
        { path: '/admin/kline-pattern-verification', label: '形态验证', icon: '🔍' },
        { path: '/admin/trade-signals', label: '买卖信号中心', icon: '🎯' },
        { path: '/indicators', label: '技术指标', icon: '🧭' },
      ],
    },
    {
      key: 'trading',
      label: '交易工具',
      items: [
        { path: '/admin/trading-instruments', label: '交易标的', icon: '💼' },
        { path: '/admin/simulation-accounts', label: '交易账户', icon: '👛' },
        { path: '/admin/grid-backtest', label: '网格回测', icon: '📐' },
      ],
    },
    {
      key: 'system',
      label: '系统管理',
      items: [
        { path: '/admin/cron-configs', label: '定时任务', icon: '⏰' },
        { path: '/admin/batch-operations', label: '批量操作', icon: '🔧' },
        { path: '/admin/change-password', label: '修改密码', icon: '🔑' },
        { path: '/admin/notification-config', label: '通知配置', icon: '🔔' },
      ],
    },
  ];
  const menuItems = menuGroups.flatMap((g) => g.items);

  // 未登录 → 跳转登录页（服务端 JwtAuthGuard 是真正的安全兜底，此处仅为 UX 门禁）
  if (!localStorage.getItem('admin_token')) {
    return (
      <Navigate
        to={`/admin/login?from=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {/* 侧边栏 */}
      <aside className="w-48 bg-white shadow-sm border-r border-gray-200 flex flex-col">
        <div className="p-3 border-b border-gray-200">
          <h2 className="text-base font-semibold text-gray-900">管理后台</h2>
          <p className="text-xs text-gray-500 mt-1">系统配置与数据管理</p>
        </div>
        <nav className="p-2 flex-1 overflow-y-auto">
          {menuGroups.map((group) => {
            const isCollapsed = !!collapsedGroups[group.key];
            const hasActive = group.items.some((i) => location.pathname === i.path);
            return (
              <div key={group.key} className="mb-1.5">
                <button
                  onClick={() => toggleGroup(group.key)}
                  className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    hasActive ? 'text-blue-700 bg-blue-50' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
                  }`}
                  title={isCollapsed ? `展开${group.label}` : `收起${group.label}`}
                >
                  <span className="flex items-center gap-1.5">
                    <span>📁</span>
                    {group.label}
                    <span className="font-normal text-gray-300">{group.items.length}</span>
                  </span>
                  <span className="text-[10px]">{isCollapsed ? '▸' : '▾'}</span>
                </button>
                {!isCollapsed &&
                  group.items.map((item) => (
                    <button
                      key={item.path}
                      onClick={() => navigate(item.path)}
                      className={`w-full text-left pl-5 pr-3 py-1.5 rounded-lg text-sm font-medium transition-colors mb-0.5 ${
                        location.pathname === item.path
                          ? 'bg-blue-50 text-blue-700'
                          : 'text-gray-700 hover:bg-gray-100'
                      }`}
                    >
                      <span className="mr-2">{item.icon}</span>
                      {item.label}
                    </button>
                  ))}
              </div>
            );
          })}
        </nav>
      </aside>

      {/* 内容区域 */}
      <div className="flex-1 flex flex-col">
        {/* 顶部栏 */}
        <header className="bg-white shadow-sm border-b border-gray-200 px-4 py-2 flex items-center justify-between">
          <div className="text-sm text-gray-500">
            {menuItems.find(item => item.path === location.pathname)?.label || '管理后台'}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400">
              {(() => {
                try {
                  const u = JSON.parse(localStorage.getItem('admin_user') || 'null');
                  return u?.username ? `👤 ${u.username}` : '';
                } catch {
                  return '';
                }
              })()}
            </span>
            <button
              onClick={() => {
                localStorage.removeItem('admin_token');
                localStorage.removeItem('admin_user');
                navigate('/admin/login');
              }}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 transition-colors"
              title="退出登录"
            >
              退出
            </button>
            <button
              onClick={() => navigate('/')}
              className="flex items-center gap-1 px-3 py-1.5 bg-green-600 text-white rounded text-sm font-medium hover:bg-green-700 transition-colors"
              title="返回前端展示页面"
            >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
            </svg>
              前端
            </button>
          </div>
        </header>

        {/* 页面内容 */}
        <div className="flex-1">
          <Routes>
            <Route path="indices" element={<IndexManagement />} />
            <Route path="history" element={<IndexHistory />} />
            <Route path="moving-averages" element={<MovingAverageManagement />} />
            <Route path="trend-analysis" element={<TrendAnalysisManagement />} />
            <Route path="kline-patterns" element={<KLinePatternManagement />} />
            <Route path="kline-pattern-verification" element={<KLinePatternVerification />} />
            <Route path="trade-signals" element={<TradeSignalCenter />} />
            <Route path="trading-instruments" element={<TradingInstrumentManagement />} />
            <Route path="simulation-accounts" element={<SimulationAccountManagement />} />
            <Route path="grid-backtest" element={<GridBacktest />} />
            <Route path="index-config" element={<IndexConfigManagement />} />
            <Route path="cron-configs" element={<CronConfig />} />
            <Route path="batch-operations" element={<BatchOperations />} />
            <Route path="change-password" element={<ChangePassword />} />
            <Route path="notification-config" element={<NotificationConfig />} />
            <Route path="*" element={<Navigate to="/admin/indices" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}

// 主应用组件
function AppContent() {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen bg-gray-50">
      {!isAdmin && <Navbar />}
      <Routes>
        <Route path="/" element={<RankingPage type={INDEX_TYPE.INDICES} />} />
        <Route path="/ranking" element={<Navigate to="/" replace />} />
        <Route path="/sectors" element={<RankingPage type={INDEX_TYPE.SECTORS} />} />
        <Route path="/dynamic-trend" element={<DynamicTrendMonitoring />} />
        <Route path="/macro" element={<MacroDashboard />} />
        <Route path="/indicators" element={<TechnicalIndicators />} />
        <Route path="/kline-patterns" element={<KLinePatternManagement />} />
        <Route path="/eastmoney-import" element={<EastmoneyImportPage />} />
        <Route path="/simulation" element={<Navigate to="/simulation/dashboard" replace />} />
        <Route path="/simulation/dashboard" element={<SimulationDashboard />} />
        <Route path="/simulation/buy" element={<Navigate to="/simulation/dashboard?action=buy" replace />} />
        <Route path="/simulation/sell" element={<Navigate to="/simulation/dashboard?action=sell" replace />} />
        <Route path="/simulation/positions" element={<Navigate to="/simulation/dashboard?tab=positions" replace />} />
        <Route path="/simulation/trades" element={<Navigate to="/simulation/dashboard?tab=trades" replace />} />
        <Route path="/index/:indexId" element={<IndexDetail />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin/*" element={<AdminLayout />} />
      </Routes>
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  );
}

export default App;
