\set ON_ERROR_STOP on
\set QUIET on
-- two businesses, seeded as owner
INSERT INTO businesses(id,name) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','Cafe A'),('bbbbbbbb-0000-0000-0000-000000000000','Salon B');
INSERT INTO users(id,phone) VALUES ('11111111-0000-0000-0000-000000000000','+919000000001');
INSERT INTO branches(business_id,id,name) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000','Main'),
 ('bbbbbbbb-0000-0000-0000-000000000000','b1000000-0000-0000-0000-000000000000','Main');
INSERT INTO customers(business_id,id,phone) VALUES
 ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','+919811111111'),
 ('bbbbbbbb-0000-0000-0000-000000000000','bc000000-0000-0000-0000-000000000000','+919822222222');

-- expect_error passes only if the statement fails
CREATE FUNCTION expect_error(label text, q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RETURN 'PASS  '||label||'  ('||SQLERRM||')'; END;
  RAISE EXCEPTION 'FAIL  %', label;
END $$;
CREATE FUNCTION expect(label text, ok boolean) RETURNS text LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL  %', label; END IF; RETURN 'PASS  '||label; END $$;

SET ROLE onetap_app;
SELECT expect('no business selected shows nothing', (SELECT count(*)=0 FROM customers));
SET app.business_id='aaaaaaaa-0000-0000-0000-000000000000';
SELECT expect('A sees only its own customer', (SELECT count(*)=1 AND min(phone)='+919811111111' FROM customers));
SELECT expect_error('A cannot insert into B', $$INSERT INTO customers(business_id,phone) VALUES ('bbbbbbbb-0000-0000-0000-000000000000','+919833333333')$$);
SELECT expect_error('A cannot bill B''s customer', $$INSERT INTO transactions(business_id,branch_id,customer_id,amount_paise,idempotency_key,created_by) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000','bc000000-0000-0000-0000-000000000000',100,'x','11111111-0000-0000-0000-000000000000')$$);

INSERT INTO transactions(business_id,id,branch_id,customer_id,amount_paise,status,idempotency_key,created_by)
 VALUES ('aaaaaaaa-0000-0000-0000-000000000000','a7000000-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000',100000,'completed','bill-1','11111111-0000-0000-0000-000000000000');
SELECT expect_error('same bill cannot be saved twice', $$INSERT INTO transactions(business_id,branch_id,amount_paise,idempotency_key,created_by) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','a1000000-0000-0000-0000-000000000000',100000,'bill-1','11111111-0000-0000-0000-000000000000')$$);
INSERT INTO loyalty_accounts(business_id,customer_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000');
INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key)
 VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','a7000000-0000-0000-0000-000000000000','earn',100,'earn-1');
SELECT expect('balance updated to 100', (SELECT balance=100 FROM loyalty_accounts));
SELECT expect_error('no second reward for one bill', $$INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','a7000000-0000-0000-0000-000000000000','earn',100,'earn-2')$$);
SELECT expect_error('cannot overspend points', $$INSERT INTO loyalty_ledger(business_id,customer_id,entry_type,points,idempotency_key) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','redeem',-200,'r-1')$$);
SELECT expect_error('cannot reverse more than earned', $$INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','a7000000-0000-0000-0000-000000000000','reverse',-101,'v-1')$$);
SELECT expect_error('app cannot edit balance', $$UPDATE loyalty_accounts SET balance=999999$$);
SELECT expect_error('app cannot edit ledger', $$UPDATE loyalty_ledger SET points=999$$);
RESET ROLE;
SELECT expect_error('even the owner cannot delete ledger rows', $$DELETE FROM loyalty_ledger$$);
SELECT expect('balance still 100', (SELECT balance=100 FROM loyalty_accounts));
SET ROLE onetap_app;
SELECT expect_error('reversal cannot create points', $$INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key) VALUES ('aaaaaaaa-0000-0000-0000-000000000000','ac000000-0000-0000-0000-000000000000','a7000000-0000-0000-0000-000000000000','reverse',500,'v-2')$$);
