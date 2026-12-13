/**
 * K线数据接口（OHLC）
 */
export interface Candle {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

/**
 * K 线形态识别结果
 */
export interface PatternResult {
  patternType: string;      // 形态类型标识
  patternName: string;      // 形态名称
  confidence: number;       // 置信度 (0-1)
  signal: 'buy' | 'sell' | 'neutral'; // 信号类型
  description?: string;     // 形态描述
  metadata?: {              // 元数据（可选）
    supportLevel?: number;  // 支撑位
    supportSource?: string; // 支撑位来源 (pattern / swing_60d / swing_120d / swing_250d / range_250d / breakdown_low)
    supportLabel?: string;  // 支撑位来源中文标签
    supportDate?: string;   // 波段支撑位发生日期
    resistanceLevel?: number; // 阻挡位
    resistanceSource?: string; // 阻挡位来源 (pattern / swing_60d / swing_120d / swing_250d / range_250d / breakout_high)
    resistanceLabel?: string;  // 阻挡位来源中文标签
    resistanceDate?: string;   // 波段阻挡位发生日期
    [key: string]: any;     // 其他元数据字段
  };
}

/**
 * 趋势分析结果
 */
export interface TrendAnalysis {
  trendState: 'uptrend' | 'downtrend' | 'sideways' | 'unknown';
  description?: string;
  /** 趋势强度评分 -1(强下降) ~ +1(强上升) */
  score?: number;
  /** 置信度 0~1 */
  confidence?: number;
  /** 趋势因子详情 */
  components?: {
    efficiency: number;  // Kaufman效率系数
    slope: number;       // 回归斜率
    r2: number;          // R²线性度
    maSpread: number;    // 均线排列(ATR归一)
    structure: number;   // 摆动结构
  };
}

/**
 * 完整的K线形态分析结果
 */
export interface KLineAnalysisResult {
  tradeDate: Date;
  trendState: 'uptrend' | 'downtrend' | 'sideways' | 'unknown';
  /** 趋势强度评分 -1~+1 */
  trendScore?: number;
  /** 趋势置信度 0~1 */
  trendConfidence?: number;
  /** 市场阶段位置（当天蜡烛在阶段性K线中的位置） */
  marketPosition?: 'top' | 'bottom' | 'up' | 'down' | 'flat' | 'unknown';
  /** 阶段位置描述（中文，写入 metadata / 页面展示） */
  positionDescription?: string;
  /** 当前收盘价在近期通道中的分位 0~1 */
  channelPosition?: number | null;
  patterns: PatternResult[]; // 可能同时检测到多个形态
  primaryPattern?: PatternResult; // 主要形态（置信度最高的）
  /** 本次计算是否前插了今日盘中实时K线（未收盘） */
  isIntraday?: boolean;
  /** 面向页面的说明：实际用于计算的交易日 / 盘中 / 非交易日回退 */
  infoMessage?: string;
  /** 近期K线（时间正序，供验证页微型K线图肉眼核验） */
  recentCandles?: {
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number | null;
  }[];
}
