-- 为模拟账户与模拟持仓补充 today_profit_date，用于严格区分“今日盈亏”与“上交易日盈亏”
ALTER TABLE simulation_accounts
  ADD COLUMN IF NOT EXISTS today_profit_date DATE;

ALTER TABLE simulation_positions
  ADD COLUMN IF NOT EXISTS today_profit_date DATE;

COMMENT ON COLUMN simulation_accounts.today_profit_date IS 'today_profit 所属的真实交易日期（YYYY-MM-DD，Asia/Shanghai）';
COMMENT ON COLUMN simulation_positions.today_profit_date IS 'today_profit 所属的真实交易日期（YYYY-MM-DD，Asia/Shanghai）';

-- 存量账户回填：优先取最新每日快照日期，无快照则取最近更新时间（按北京时间转日期）
UPDATE simulation_accounts a
SET today_profit_date = COALESCE(
  (
    SELECT MAX(s.snapshot_date)
    FROM simulation_daily_snapshots s
    WHERE s.account_id = a.id
  ),
  (a.updated_at AT TIME ZONE 'Asia/Shanghai')::date
)
WHERE a.today_profit_date IS NULL
  AND (a.today_profit IS NOT NULL AND a.today_profit <> 0);

-- 存量持仓回填：优先取所属账户的 today_profit_date，其次取 last_update_time
UPDATE simulation_positions p
SET today_profit_date = COALESCE(
  (SELECT a.today_profit_date FROM simulation_accounts a WHERE a.id = p.account_id),
  (p.last_update_time AT TIME ZONE 'Asia/Shanghai')::date
)
WHERE p.today_profit_date IS NULL
  AND p.quantity > 0;
