BEGIN;
ALTER TABLE transactions ADD COLUMN refunded_paise bigint NOT NULL DEFAULT 0,
  ADD COLUMN discount_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE coupons ADD COLUMN discount_paise bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  ADD COLUMN transaction_id uuid,
  ADD FOREIGN KEY (business_id,transaction_id) REFERENCES transactions;
CREATE TABLE feedback (
  business_id uuid NOT NULL, id bigserial, customer_id uuid NOT NULL,
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5), comment text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), FOREIGN KEY (business_id,customer_id) REFERENCES customers);
ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON feedback TO onetap_app
  USING (business_id = nullif(current_setting('app.business_id',true),'')::uuid)
  WITH CHECK (business_id = nullif(current_setting('app.business_id',true),'')::uuid);
GRANT SELECT ON feedback TO onetap_app;

-- 'return' gives redeemed points back when a bill is cancelled or refunded.
ALTER TABLE loyalty_ledger DROP CONSTRAINT loyalty_ledger_entry_type_check, DROP CONSTRAINT loyalty_ledger_check;
ALTER TABLE loyalty_ledger ADD CHECK (entry_type IN ('earn','redeem','expire','reverse','return')),
  ADD CHECK ((entry_type='earn' AND points>0 AND transaction_id IS NOT NULL)
    OR (entry_type IN ('redeem','expire') AND points<0)
    OR (entry_type='reverse' AND points<0 AND transaction_id IS NOT NULL)
    OR (entry_type='return' AND points>0 AND transaction_id IS NOT NULL));
CREATE FUNCTION check_return() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.entry_type='return' AND (SELECT coalesce(sum(points),0) FROM loyalty_ledger
      WHERE business_id=NEW.business_id AND transaction_id=NEW.transaction_id
      AND entry_type IN ('redeem','return')) > 0 THEN
    RAISE EXCEPTION 'return exceeds points redeemed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_return AFTER INSERT ON loyalty_ledger FOR EACH ROW EXECUTE FUNCTION check_return();
DO $$ BEGIN EXECUTE format('GRANT onetap_app TO %I', current_user); EXCEPTION WHEN OTHERS THEN NULL; END $$;
COMMIT;
