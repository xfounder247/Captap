-- OneTap core schema. Money is stored in paise (integer). Run as the database owner.
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='onetap_app') THEN CREATE ROLE onetap_app NOLOGIN; END IF;
END $$;

CREATE TABLE plans (
  code text PRIMARY KEY, name text NOT NULL,
  monthly_paise bigint CHECK (monthly_paise >= 0), entitlements jsonb NOT NULL DEFAULT '{}');
INSERT INTO plans(code,name,monthly_paise) VALUES
  ('starter','Starter',49900),('growth','Growth',99900),('pro','Pro',199900),('enterprise','Enterprise',NULL);

CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  verification text NOT NULL DEFAULT 'pending' CHECK (verification IN ('pending','verified','rejected')),
  suspended_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phone text NOT NULL UNIQUE,
  name text, password_hash text, is_super_admin boolean NOT NULL DEFAULT false);

-- Every tenant table carries business_id. Composite keys stop one business
-- from referencing another business's rows (plain foreign keys ignore RLS).
CREATE TABLE branches (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, PRIMARY KEY (business_id,id));
CREATE TABLE roles (
  code text PRIMARY KEY, permissions text[] NOT NULL);
INSERT INTO roles VALUES ('owner','{*}'),
  ('manager','{customer:write,txn:write,txn:refund,campaign:write}'),('cashier','{customer:write,txn:write}');
CREATE TABLE memberships (
  business_id uuid NOT NULL REFERENCES businesses, user_id uuid NOT NULL REFERENCES users,
  role text NOT NULL REFERENCES roles, branch_id uuid,
  PRIMARY KEY (business_id,user_id), FOREIGN KEY (business_id,branch_id) REFERENCES branches);
CREATE TABLE customers (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  phone text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'), name text, birthday date,
  tags text[] NOT NULL DEFAULT '{}', deleted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), UNIQUE (business_id,phone));
CREATE TABLE customer_consents (
  business_id uuid NOT NULL, id bigserial, customer_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms')), granted boolean NOT NULL,
  source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), FOREIGN KEY (business_id,customer_id) REFERENCES customers);

CREATE TABLE transactions (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL, customer_id uuid, amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','cancelled','refunded','part_refunded')),
  idempotency_key text NOT NULL, created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), UNIQUE (business_id,idempotency_key),
  FOREIGN KEY (business_id,branch_id) REFERENCES branches,
  FOREIGN KEY (business_id,customer_id) REFERENCES customers);
CREATE TABLE transaction_items (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), transaction_id uuid NOT NULL,
  name text NOT NULL, quantity int NOT NULL CHECK (quantity > 0), unit_paise bigint NOT NULL CHECK (unit_paise >= 0),
  PRIMARY KEY (business_id,id), FOREIGN KEY (business_id,transaction_id) REFERENCES transactions);
CREATE TABLE payments (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), transaction_id uuid NOT NULL,
  method text NOT NULL CHECK (method IN ('upi','cash','card','other')),
  status text NOT NULL CHECK (status IN ('pending','recorded_by_staff','provider_verified','failed','refunded')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0), provider_ref text,
  PRIMARY KEY (business_id,id), FOREIGN KEY (business_id,transaction_id) REFERENCES transactions);
CREATE TABLE payment_events (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), payment_id uuid NOT NULL,
  provider_event_id text NOT NULL, payload jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), UNIQUE (business_id,provider_event_id),
  FOREIGN KEY (business_id,payment_id) REFERENCES payments);

CREATE TABLE loyalty_rules (
  business_id uuid PRIMARY KEY REFERENCES businesses,
  earn_points int NOT NULL DEFAULT 10, per_paise bigint NOT NULL DEFAULT 10000 CHECK (per_paise > 0),
  redeem_points int NOT NULL DEFAULT 100 CHECK (redeem_points > 0), redeem_paise bigint NOT NULL DEFAULT 1000,
  min_redeem_points int NOT NULL DEFAULT 100, expiry_days int);
CREATE TABLE loyalty_accounts (
  business_id uuid NOT NULL, customer_id uuid NOT NULL, balance bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id,customer_id), FOREIGN KEY (business_id,customer_id) REFERENCES customers);
CREATE TABLE loyalty_ledger (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), customer_id uuid NOT NULL,
  transaction_id uuid, entry_type text NOT NULL CHECK (entry_type IN ('earn','redeem','expire','reverse')),
  points bigint NOT NULL, idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id), UNIQUE (business_id,idempotency_key),
  CHECK ((entry_type='earn' AND points>0 AND transaction_id IS NOT NULL)
      OR (entry_type IN ('redeem','expire') AND points<0)
      OR (entry_type='reverse' AND points<0 AND transaction_id IS NOT NULL)),
  FOREIGN KEY (business_id,customer_id) REFERENCES loyalty_accounts,
  FOREIGN KEY (business_id,transaction_id) REFERENCES transactions);
CREATE UNIQUE INDEX one_earn_per_txn ON loyalty_ledger(business_id,transaction_id) WHERE entry_type='earn';

CREATE TABLE rewards (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, points_cost int NOT NULL CHECK (points_cost > 0), active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (business_id,id));
CREATE TABLE coupons (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL, customer_id uuid, expires_at timestamptz, redeemed_at timestamptz,
  PRIMARY KEY (business_id,id), UNIQUE (business_id,code),
  FOREIGN KEY (business_id,customer_id) REFERENCES customers);
CREATE TABLE campaigns (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL, kind text NOT NULL CHECK (kind IN ('transactional','marketing')),
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms')), template_ref text NOT NULL,
  PRIMARY KEY (business_id,id));
CREATE TABLE campaign_recipients (
  business_id uuid NOT NULL, campaign_id uuid NOT NULL, customer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued', PRIMARY KEY (business_id,campaign_id,customer_id),
  FOREIGN KEY (business_id,campaign_id) REFERENCES campaigns,
  FOREIGN KEY (business_id,customer_id) REFERENCES customers);
CREATE TABLE message_logs (
  business_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), customer_id uuid NOT NULL,
  campaign_id uuid, sandbox boolean NOT NULL, status text NOT NULL, provider_ref text,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (business_id,id),
  FOREIGN KEY (business_id,customer_id) REFERENCES customers,
  FOREIGN KEY (business_id,campaign_id) REFERENCES campaigns);
CREATE TABLE subscriptions (
  business_id uuid PRIMARY KEY REFERENCES businesses, plan_code text NOT NULL REFERENCES plans,
  status text NOT NULL CHECK (status IN ('trial','active','past_due','cancelled','expired')),
  period_end timestamptz NOT NULL);
CREATE TABLE audit_logs (
  business_id uuid NOT NULL REFERENCES businesses, id bigserial, user_id uuid REFERENCES users,
  action text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,id));
CREATE TABLE support_tickets (
  business_id uuid NOT NULL REFERENCES businesses, id uuid NOT NULL DEFAULT gen_random_uuid(),
  subject text NOT NULL, status text NOT NULL DEFAULT 'open', PRIMARY KEY (business_id,id));

-- Balance is changed only here, so the app cannot edit it directly.
CREATE FUNCTION apply_ledger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE new_balance bigint; net bigint;
BEGIN
  UPDATE loyalty_accounts SET balance = balance + NEW.points
   WHERE business_id=NEW.business_id AND customer_id=NEW.customer_id RETURNING balance INTO new_balance;
  IF NEW.entry_type IN ('redeem','expire') AND new_balance < 0 THEN
    RAISE EXCEPTION 'insufficient points'; END IF;
  IF NEW.transaction_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM transactions WHERE business_id=NEW.business_id
                   AND id=NEW.transaction_id AND customer_id=NEW.customer_id) THEN
      RAISE EXCEPTION 'transaction belongs to a different customer'; END IF;
  END IF;
  IF NEW.entry_type='reverse' THEN
    SELECT coalesce(sum(points),0) INTO net FROM loyalty_ledger
     WHERE business_id=NEW.business_id AND transaction_id=NEW.transaction_id AND entry_type IN ('earn','reverse');
    IF net + NEW.points < 0 THEN RAISE EXCEPTION 'reversal exceeds points earned'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_apply BEFORE INSERT ON loyalty_ledger FOR EACH ROW EXECUTE FUNCTION apply_ledger();
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON loyalty_ledger FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Row level security on every table that has business_id.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns
           WHERE table_schema='public' AND column_name='business_id' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant ON %I TO onetap_app
      USING (business_id = nullif(current_setting('app.business_id',true),'')::uuid)
      WITH CHECK (business_id = nullif(current_setting('app.business_id',true),'')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO onetap_app', t);
  END LOOP;
END $$;
ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON businesses TO onetap_app
  USING (id = nullif(current_setting('app.business_id',true),'')::uuid);
GRANT SELECT ON businesses, plans, roles TO onetap_app;
REVOKE UPDATE ON loyalty_ledger, audit_logs, customer_consents, payment_events FROM onetap_app;
REVOKE INSERT, UPDATE ON loyalty_accounts, subscriptions FROM onetap_app;
GRANT INSERT (business_id,customer_id) ON loyalty_accounts TO onetap_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO onetap_app;
COMMIT;
