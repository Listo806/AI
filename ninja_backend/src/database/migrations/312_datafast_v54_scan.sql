BEGIN;
ALTER TABLE datafast_checkout_orders ADD COLUMN IF NOT EXISTS v54_scan boolean NOT NULL DEFAULT false;
DO $$ BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conrelid='datafast_checkout_orders'::regclass AND conname='datafast_v54_scan_isolated'
 ) THEN
  ALTER TABLE datafast_checkout_orders ADD CONSTRAINT datafast_v54_scan_isolated CHECK (
   NOT v54_scan OR (
    environment='sandbox' AND certification_phase=2 AND plan_key='solo'
    AND amount_cents=312 AND e2e_run_id IS NULL AND v53_case IS NULL
    AND quoted_team_id IS NULL AND quoted_plan_id IS NULL AND quoted_seat_limit IS NULL
    AND taboola_click_id IS NULL AND registration_consent IS FALSE AND subscription_id IS NULL
   )
  );
 END IF;
END $$;
COMMIT;
