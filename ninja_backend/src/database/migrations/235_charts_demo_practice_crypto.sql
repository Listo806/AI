BEGIN;
-- Simulation-only contract: 1 BTC per lot; fixed USDT/USD parity, not a market FX rate.
-- Disabled for normal/challenge execution; practice pilot requires explicit environment opt-in.
INSERT INTO charts_demo_instruments(symbol,specification,enabled) VALUES
('BTCUSDT','{"contractSize":1,"tickSize":0.001,"tickValue":0.001,"pricePrecision":3,"quoteCurrency":"USDT","baseCurrency":"BTC","approved":true,"commissionPerLotPerSide":0,"swapPolicy":"none","instrumentType":"crypto","marginModel":"notional-leverage","demoConversionPolicy":"fixed-usdt-usd-parity"}',false)
ON CONFLICT(symbol) DO NOTHING;
COMMIT;
