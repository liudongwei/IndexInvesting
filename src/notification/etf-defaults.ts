export interface EtfMapping {
  code: string;
  name: string;
}

/**
 * 指数 code -> 主流高流动性场内 ETF 预置映射
 * 仅作初始默认值，可在后台「买卖信号中心 → ETF 映射管理」中随时覆盖保存到 indices.metadata.etf
 */
export const DEFAULT_INDEX_ETF_MAP: Record<string, EtfMapping> = {
  // === 宽基指数 ===
  sh000300: { code: '510300', name: '沪深300ETF' },
  sh000510: { code: '512050', name: 'A500ETF' },
  sh000016: { code: '510050', name: '上证50ETF' },
  sh000905: { code: '510500', name: '中证500ETF' },
  sh000852: { code: '512100', name: '中证1000ETF' },
  '2.932000': { code: '563300', name: '中证2000ETF' },
  sh000688: { code: '588000', name: '科创50ETF' },
  sz399006: { code: '159915', name: '创业板ETF' },
  sh000001: { code: '510210', name: '上证指数ETF' },
  sz399001: { code: '159943', name: '深证成指ETF' },
  '0.899050': { code: '017519', name: '北证50指数(场外)' },

  // === 港股宽基 ===
  hkHSTECH: { code: '513180', name: '恒生科技指数ETF' },
  hkHSI: { code: '159920', name: '恒生ETF' },
  hkHSCEI: { code: '510900', name: 'H股ETF' },

  // === 海外 & 贵金属 ===
  '100.NDX100': { code: '513100', name: '纳指ETF' },
  'us.INX': { code: '513500', name: '标普500ETF' },
  '100.N225': { code: '513520', name: '日经ETF' },
  '100.KS11': { code: '513310', name: '中韩半导体ETF(参考)' },
  '122.XAU': { code: '518880', name: '黄金ETF' },
  '122.XAG': { code: '161226', name: '国投白银LOF' },

  // === 科技 / 制造行业 ===
  sh000685: { code: '588200', name: '科创芯片ETF' },
  '2.H30184': { code: '512480', name: '半导体ETF' },
  '2.931743': { code: '159516', name: '半导体设备ETF' },
  '2.930713': { code: '159819', name: '人工智能ETF' },
  '2.930851': { code: '516510', name: '云计算ETF' },
  '2.931079': { code: '515050', name: '5G通信ETF' },
  '2.931160': { code: '515880', name: '通信ETF' },
  '2.931582': { code: '560800', name: '数字经济ETF' },
  '2.H30590': { code: '562500', name: '机器人ETF' },
  '0.980022': { code: '159770', name: '机器人产业ETF' },
  '90.BK0963': { code: '563530', name: '卫星/商业航天ETF(参考)' },
  sz399967: { code: '512660', name: '军工ETF' },

  // === 医药 ===
  '0.987018': { code: '159570', name: '港股通创新药ETF' },
  '2.931152': { code: '159992', name: '创新药ETF' },
  sz399441: { code: '512290', name: '生物医药ETF' },

  // === 新能源 / 电力 / 周期 ===
  '2.931719': { code: '159755', name: '电池ETF' },
  sh000941: { code: '516160', name: '新能源ETF' },
  sz399808: { code: '516160', name: '新能源ETF' },
  '90.BK1031': { code: '515790', name: '光伏ETF' },
  '2.931994': { code: '159326', name: '电网设备ETF' },
  '90.BK0457': { code: '159326', name: '电网设备ETF' },
  '2.H30199': { code: '159611', name: '电力ETF' },
  '2.930598': { code: '516780', name: '稀土ETF' },
  sh000819: { code: '512400', name: '有色金属ETF' },
  sh000813: { code: '159870', name: '化工ETF' },
  sz399998: { code: '515220', name: '煤炭ETF' },

  // === 金融 / 消费 / 红利 / 地产 ===
  sh000922: { code: '515080', name: '中证红利ETF' },
  sh000932: { code: '159928', name: '消费ETF' },
  sz399975: { code: '512880', name: '证券ETF' },
  sz399986: { code: '512800', name: '银行ETF' },
  '2.931775': { code: '512200', name: '房地产ETF' },
};

export function resolveIndexEtf(
  code: string,
  metadata?: Record<string, any> | null,
): EtfMapping | null {
  const custom = metadata?.etf;
  if (custom && typeof custom.code === 'string' && custom.code.trim()) {
    return {
      code: custom.code.trim(),
      name: typeof custom.name === 'string' && custom.name.trim() ? custom.name.trim() : custom.code.trim(),
    };
  }
  return DEFAULT_INDEX_ETF_MAP[code] ?? null;
}
