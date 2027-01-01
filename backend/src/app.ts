import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { DbError, type Pool, type Query, type Row } from './db.ts';
import { otpStore, sign, verify } from './auth.ts';
import { pointsEarned, pointsToReverse, redemption, type Rules } from './loyalty/engine.ts';
import { sandboxProvider, type Provider } from './messaging.ts';

export interface Config { pool: Pool; secret: string; production: boolean; adminPhone?: string; provider?: Provider }
class Fail extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status; } }
const need = (ok: unknown, m: string, status = 400) => { if (!ok) throw new Fail(status, m); };
const text = (v: unknown, name: string, max = 100) => {
  need(typeof v === 'string' && v.trim() && v.length <= max, `${name} is required (max ${max} characters)`);
  return (v as string).trim();
};
const int = (v: unknown, name: string, min = 0, max = 1_000_000_000) => {
  need(Number.isInteger(v) && (v as number) >= min && (v as number) <= max, `${name} must be a whole number from ${min} to ${max}`);
  return v as number;
};
export function phone(v: unknown) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d;
  need(/^[6-9]\d{9}$/.test(ten), 'enter a valid 10-digit Indian mobile number');
  return '+91' + ten;
}
const uuid = (v: unknown) => { need(/^[0-9a-f-]{36}$/i.test(String(v)), 'invalid id'); return String(v); };

interface Ctx { body: any; query: URLSearchParams; params: string[]; claims: any; ip: string }
type Access = 'public' | 'staff' | 'customer' | 'admin';
interface Route { method: string; path: RegExp; access: Access; perm?: string; run: (c: Ctx) => Promise<unknown> }

export function createApp(cfg: Config) {
  const { pool } = cfg;
  const provider = cfg.provider ?? sandboxProvider;
  const otps = otpStore(cfg.secret);
  const hits = new Map<string, { n: number; reset: number }>();
  const routes: Route[] = [];
  const route = (method: string, path: string, access: Access, run: Route['run'], perm?: string) =>
    routes.push({ method, path: new RegExp(`^/api${path.replace(/:id/g, '([^/]+)')}$`), access, run, perm });
  const biz = <T>(c: Ctx, fn: (q: Query) => Promise<T>) => pool.tx(c.claims.bid, fn);
  const audit = (q: Query, c: Ctx, action: string, detail: object = {}) =>
    q('INSERT INTO audit_logs(business_id,user_id,action,detail) VALUES ($1,$2,$3,$4)',
      [c.claims.bid, c.claims.uid, action, JSON.stringify(detail)]);

  const consented = `coalesce((SELECT granted FROM customer_consents k WHERE k.business_id=c.business_id
    AND k.customer_id=c.id AND k.channel='whatsapp' ORDER BY k.id DESC LIMIT 1),false)`;
  const customerSql = `SELECT c.id, c.name, c.phone, c.birthday, array_to_string(c.tags,', ') AS tags,
    coalesce(a.balance,0) AS points, ${consented} AS marketing_consent,
    coalesce(s.visits,0) AS visits, coalesce(s.spent,0) AS spent_paise, s.last_visit
    FROM customers c
    LEFT JOIN loyalty_accounts a ON a.business_id=c.business_id AND a.customer_id=c.id
    LEFT JOIN LATERAL (SELECT count(*) AS visits, sum((amount_paise-discount_paise)*(amount_paise-refunded_paise)/amount_paise) AS spent, max(created_at) AS last_visit
      FROM transactions t WHERE t.business_id=c.business_id AND t.customer_id=c.id
      AND t.status IN ('completed','part_refunded')) s ON true
    WHERE c.deleted_at IS NULL`;
  const segments: Record<string, string> = {
    all: 'true', new: "c.created_at > now() - interval '30 days'", returning: 's.visits >= 2',
    inactive: "s.last_visit < now() - interval '60 days'", high: 's.spent >= 500000',
    birthday: 'extract(month FROM c.birthday) = extract(month FROM now()) AND extract(day FROM c.birthday) = extract(day FROM now())',
  };
  async function findCustomer(q: Query, id: string) {
    const [row] = await q(`${customerSql} AND c.id=$1`, [uuid(id)]);
    need(row, 'customer not found', 404);
    return row;
  }
  async function message(q: Query, bid: string, customer: Row, template: string, campaignId: string | null = null) {
    const r = await provider.send(customer.phone, 'whatsapp', template);
    await q('INSERT INTO message_logs(business_id,customer_id,campaign_id,sandbox,status,provider_ref) VALUES ($1,$2,$3,$4,$5,$6)',
      [bid, customer.id, campaignId, provider.sandbox, r.status, r.ref]);
    return r.status;
  }

  // ---------- sign in ----------
  route('POST', '/otp', 'public', async c => {
    const p = phone(c.body.phone);
    need(!(cfg.production && provider.sandbox), 'SMS sign-in is not configured yet', 503);
    const code = otps.issue(p);
    need(code, 'too many codes requested, try again later', 429);
    await provider.send(p, 'sms', 'otp', { code: code! });
    // Shown on screen only in sandbox mode; refused above in production.
    return provider.sandbox ? { sent: false, sandboxCode: code } : { sent: true };
  });
  route('POST', '/login', 'public', async c => {
    const p = phone(c.body.phone);
    need(otps.check(p, String(c.body.code)), 'wrong or expired code', 401);
    if (c.body.as === 'customer') return { token: sign({ role: 'customer', phone: p }, cfg.secret, 7 * 86400) };
    return pool.tx(null, async q => {
      let [u] = await q('SELECT id FROM users WHERE phone=$1', [p]);
      if (c.body.as === 'admin') {
        need(cfg.adminPhone && p === phone(cfg.adminPhone), 'not an administrator', 403);
        return { token: sign({ role: 'admin', phone: p }, cfg.secret, 3600) };
      }
      let [m] = u ? await q('SELECT business_id FROM memberships WHERE user_id=$1 LIMIT 1', [u.id]) : [];
      if (!m) {
        need(c.body.businessName, 'no business found for this number: enter a business name to register', 404);
        if (!u) [u] = await q('INSERT INTO users(phone) VALUES ($1) RETURNING id', [p]);
        const [b] = await q('INSERT INTO businesses(name) VALUES ($1) RETURNING id', [text(c.body.businessName, 'business name')]);
        await q("INSERT INTO branches(business_id,name) VALUES ($1,'Main')", [b.id]);
        await q("INSERT INTO memberships(business_id,user_id,role) VALUES ($1,$2,'owner')", [b.id, u.id]);
        await q('INSERT INTO loyalty_rules(business_id) VALUES ($1)', [b.id]);
        await q("INSERT INTO subscriptions VALUES ($1,'starter','trial',now() + interval '14 days')", [b.id]);
        m = { business_id: b.id };
      }
      return { token: sign({ role: 'staff', uid: u.id, bid: m.business_id }, cfg.secret, 12 * 3600) };
    });
  });

  // ---------- customers ----------
  route('GET', '/me', 'staff', async c => biz(c, async q => {
    const [business] = await q('SELECT name, verification FROM businesses');
    const [subscription] = await q('SELECT plan_code, status, period_end FROM subscriptions');
    return { business, subscription, role: c.claims.staffRole, sandboxMessaging: provider.sandbox };
  }));
  route('GET', '/customers', 'staff', async c => biz(c, async q => {
    const seg = segments[c.query.get('segment') ?? 'all'];
    need(seg, 'unknown segment');
    const search = (c.query.get('search') ?? '').slice(0, 50);
    return q(`${customerSql} AND ${seg} AND ($1='' OR c.phone LIKE '%'||$1||'%' OR c.name ILIKE '%'||$1||'%')
      ORDER BY c.created_at DESC LIMIT 200`, [search]);
  }));
  route('POST', '/customers', 'staff', async c => biz(c, async q => {
    const name = c.body.name ? text(c.body.name, 'name') : null;
    const [row] = await q('INSERT INTO customers(business_id,phone,name,birthday) VALUES ($1,$2,$3,$4) RETURNING id',
      [c.claims.bid, phone(c.body.phone), name, c.body.birthday || null]);
    await q('INSERT INTO loyalty_accounts(business_id,customer_id) VALUES ($1,$2)', [c.claims.bid, row.id]);
    await q("INSERT INTO customer_consents(business_id,customer_id,channel,granted,source) VALUES ($1,$2,'whatsapp',$3,'counter')",
      [c.claims.bid, row.id, c.body.marketingConsent === true]);
    return findCustomer(q, row.id);
  }), 'customer:write');
  route('GET', '/customers/:id', 'staff', async c => biz(c, async q => ({
    ...(await findCustomer(q, c.params[0])),
    transactions: await q('SELECT id, amount_paise, discount_paise, refunded_paise, status, created_at FROM transactions WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50', [c.params[0]]),
    ledger: await q('SELECT entry_type, points, created_at FROM loyalty_ledger WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50', [c.params[0]]),
  })));
  route('PUT', '/customers/:id', 'staff', async c => biz(c, async q => {
    const id = uuid(c.params[0]);
    await findCustomer(q, id);
    const tags = String(c.body.tags ?? '').split(',').map(t => t.trim().replace(/[^\p{L}\p{N} _-]/gu, '')).filter(Boolean).slice(0, 10);
    await q("UPDATE customers SET name=$2, birthday=$3, tags=string_to_array($4,',') WHERE id=$1",
      [id, c.body.name ? text(c.body.name, 'name') : null, c.body.birthday || null, tags.join(',')]);
    return findCustomer(q, id);
  }), 'customer:write');

  // ---------- billing ----------
  route('POST', '/transactions', 'staff', async c => biz(c, async q => {
    const b = c.body, bid = c.claims.bid;
    const key = text(b.idempotencyKey, 'idempotencyKey');
    const amount = int(b.amountPaise, 'amount', 100);
    need(['upi', 'cash', 'card', 'other'].includes(b.method), 'choose a payment method');
    const customer = await findCustomer(q, b.customerId);
    // Lock this customer's points so two bills cannot spend them together.
    await q('SELECT 1 FROM customers WHERE id=$1 FOR UPDATE', [customer.id]);
    const [old] = await q('SELECT id, amount_paise, customer_id FROM transactions WHERE idempotency_key=$1', [key]);
    if (old) {
      need(old.amount_paise === amount && old.customer_id === customer.id, 'this request id was used for a different bill', 409);
      return receipt(q, old.id);
    }
    const [rules] = await q(`SELECT earn_points AS "earnPoints", per_paise AS "perPaise", redeem_points AS "redeemPoints",
      redeem_paise AS "redeemPaise", min_redeem_points AS "minRedeemPoints" FROM loyalty_rules`) as unknown as Rules[];
    let discount = 0, redeem = 0, couponId: string | null = null;
    if (b.couponCode) {
      const [k] = await q(`SELECT id, discount_paise FROM coupons WHERE code=$1 AND redeemed_at IS NULL
        AND (expires_at IS NULL OR expires_at > now()) AND (customer_id IS NULL OR customer_id=$2) FOR UPDATE`,
        [String(b.couponCode).toUpperCase(), customer.id]);
      need(k, 'coupon is not valid');
      couponId = k.id; discount = Math.min(k.discount_paise, amount);
    }
    if (b.redeemPoints) {
      const [a] = await q('SELECT balance FROM loyalty_accounts WHERE customer_id=$1', [customer.id]);
      try {
        const r = redemption(int(b.redeemPoints, 'points'), a.balance, amount - discount, rules);
        redeem = r.points; discount += r.discountPaise;
      } catch (e) { throw new Fail(400, (e as Error).message); }
    }
    const [branch] = await q('SELECT id FROM branches ORDER BY (id::text = $1) DESC, name LIMIT 1', [String(b.branchId ?? '')]);
    const [t] = await q(`INSERT INTO transactions(business_id,branch_id,customer_id,amount_paise,discount_paise,status,idempotency_key,created_by)
      VALUES ($1,$2,$3,$4,$5,'completed',$6,$7) RETURNING id`, [bid, branch.id, customer.id, amount, discount, key, c.claims.uid]);
    const due = amount - discount;
    if (due > 0) await q("INSERT INTO payments(business_id,transaction_id,method,status,amount_paise) VALUES ($1,$2,$3,'recorded_by_staff',$4)", [bid, t.id, b.method, due]);
    if (couponId) await q('UPDATE coupons SET redeemed_at=now(), transaction_id=$2 WHERE id=$1', [couponId, t.id]);
    const add = (type: string, points: number) => q(`INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key)
      VALUES ($1,$2,$3,$4,$5,$6)`, [bid, customer.id, t.id, type, points, `${type}:${t.id}`]);
    if (redeem) await add('redeem', -redeem);
    const earned = pointsEarned(due, rules);
    if (earned) await add('earn', earned);
    await message(q, bid, customer, 'purchase_receipt');
    return receipt(q, t.id);
  }), 'txn:write');
  async function receipt(q: Query, id: string) {
    const [t] = await q(`SELECT t.id, t.amount_paise, t.discount_paise, t.refunded_paise, t.status, t.created_at, t.customer_id,
      c.name, c.phone, p.method, p.status AS payment_status,
      coalesce((SELECT sum(points) FROM loyalty_ledger l WHERE l.transaction_id=t.id AND entry_type='earn'),0) AS points_earned,
      coalesce((SELECT balance FROM loyalty_accounts a WHERE a.customer_id=t.customer_id),0) AS balance
      FROM transactions t JOIN customers c ON c.id=t.customer_id LEFT JOIN payments p ON p.transaction_id=t.id WHERE t.id=$1`, [id]);
    need(t, 'bill not found', 404);
    return t;
  }
  route('GET', '/transactions', 'staff', async c => biz(c, q => q(`SELECT t.id, t.amount_paise, t.discount_paise, t.refunded_paise, t.status, t.created_at, c.name, c.phone
    FROM transactions t JOIN customers c ON c.id=t.customer_id ORDER BY t.created_at DESC LIMIT 200`)));
  route('GET', '/transactions/:id', 'staff', async c => biz(c, q => receipt(q, uuid(c.params[0]))));
  route('POST', '/transactions/:id/refund', 'staff', async c => biz(c, async q => {
    const id = uuid(c.params[0]);
    const [t] = await q('SELECT * FROM transactions WHERE id=$1 FOR UPDATE', [id]);
    need(t, 'bill not found', 404);
    const left = t.amount_paise - t.refunded_paise;
    need(left > 0 && t.status !== 'cancelled', 'nothing left to refund', 409);
    // amountPaise is a share of the bill before discount; leave it out to refund everything.
    const now = c.body.amountPaise === undefined ? left : int(c.body.amountPaise, 'refund amount', 1, left);
    const [sum] = await q(`SELECT coalesce(sum(points) FILTER (WHERE entry_type='earn'),0) AS earned,
      coalesce(-sum(points) FILTER (WHERE entry_type='redeem'),0) AS redeemed FROM loyalty_ledger WHERE transaction_id=$1`, [id]);
    const add = async (type: string, points: number) => {
      if (points) await q(`INSERT INTO loyalty_ledger(business_id,customer_id,transaction_id,entry_type,points,idempotency_key)
        VALUES ($1,$2,$3,$4,$5,$6)`, [c.claims.bid, t.customer_id, id, type, points, `${type}:${id}:${t.refunded_paise + now}`]);
    };
    await add('reverse', -pointsToReverse(sum.earned, t.amount_paise, t.refunded_paise, now));
    await add('return', pointsToReverse(sum.redeemed, t.amount_paise, t.refunded_paise, now));
    const full = now === left;
    await q('UPDATE transactions SET refunded_paise=refunded_paise+$2, status=$3 WHERE id=$1', [id, now, full ? 'refunded' : 'part_refunded']);
    // The money itself is returned by staff; no payment provider is connected.
    if (full) await q("UPDATE payments SET status='refunded' WHERE transaction_id=$1", [id]);
    await audit(q, c, 'refund', { id, paise: now });
    return receipt(q, id);
  }), 'txn:refund');

  // ---------- loyalty setup ----------
  route('GET', '/rules', 'staff', async c => biz(c, async q => (await q('SELECT earn_points, per_paise, redeem_points, redeem_paise, min_redeem_points FROM loyalty_rules'))[0]));
  route('PUT', '/rules', 'staff', async c => biz(c, async q => {
    const b = c.body;
    await q('UPDATE loyalty_rules SET earn_points=$1, per_paise=$2, redeem_points=$3, redeem_paise=$4, min_redeem_points=$5',
      [int(b.earn_points, 'points', 0, 10000), int(b.per_paise, 'spend', 100), int(b.redeem_points, 'redeem points', 1), int(b.redeem_paise, 'reward', 1), int(b.min_redeem_points, 'minimum')]);
    await audit(q, c, 'rules.update', b);
    return { ok: true };
  }), 'owner');
  route('GET', '/coupons', 'staff', async c => biz(c, q => q('SELECT code, discount_paise, expires_at, redeemed_at FROM coupons ORDER BY code')));
  route('POST', '/coupons', 'staff', async c => biz(c, async q => {
    const code = text(c.body.code, 'code', 20).toUpperCase();
    need(/^[A-Z0-9]+$/.test(code), 'use letters and numbers only');
    await q('INSERT INTO coupons(business_id,code,discount_paise,expires_at) VALUES ($1,$2,$3,$4)',
      [c.claims.bid, code, int(c.body.discountPaise, 'discount', 100), c.body.expiresAt || null]);
    return { code };
  }), 'campaign:write');

  // ---------- team, branches, campaigns, analytics ----------
  route('GET', '/staff', 'staff', async c => pool.tx(null, q => q(
    'SELECT u.phone, m.role FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.business_id=$1', [c.claims.bid])), 'owner');
  route('POST', '/staff', 'staff', async c => {
    const p = phone(c.body.phone);
    need(['manager', 'cashier'].includes(c.body.role), 'role must be manager or cashier');
    await pool.tx(null, async q => {
      let [u] = await q('SELECT id FROM users WHERE phone=$1', [p]);
      if (!u) [u] = await q('INSERT INTO users(phone) VALUES ($1) RETURNING id', [p]);
      need(!(await q('SELECT 1 FROM memberships WHERE user_id=$1', [u.id])).length, 'this number already belongs to a business', 409);
      await q('INSERT INTO memberships(business_id,user_id,role) VALUES ($1,$2,$3)', [c.claims.bid, u.id, c.body.role]);
      await audit(q, c, 'staff.add', { role: c.body.role });
    });
    return { ok: true };
  }, 'owner');
  route('GET', '/branches', 'staff', async c => biz(c, q => q('SELECT id, name FROM branches ORDER BY name')));
  route('POST', '/branches', 'staff', async c => biz(c, async q => {
    await q('INSERT INTO branches(business_id,name) VALUES ($1,$2)', [c.claims.bid, text(c.body.name, 'name')]);
    return { ok: true };
  }), 'owner');
  route('POST', '/campaigns', 'staff', async c => biz(c, async q => {
    const name = text(c.body.name, 'name'), template = text(c.body.template, 'approved template name');
    const seg = segments[c.body.segment];
    need(seg, 'unknown segment');
    // Marketing goes only to customers whose latest choice is "yes".
    const people = await q(`${customerSql} AND ${seg} AND ${consented}`);
    const [k] = await q("INSERT INTO campaigns(business_id,name,kind,channel,template_ref) VALUES ($1,$2,'marketing','whatsapp',$3) RETURNING id", [c.claims.bid, name, template]);
    for (const p of people) {
      const status = await message(q, c.claims.bid, p, template, k.id);
      await q('INSERT INTO campaign_recipients VALUES ($1,$2,$3,$4)', [c.claims.bid, k.id, p.id, status]);
    }
    return { recipients: people.length, sandbox: provider.sandbox };
  }), 'campaign:write');
  route('GET', '/campaigns', 'staff', async c => biz(c, q => q(`SELECT name, template_ref,
    (SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=k.id) AS recipients FROM campaigns k ORDER BY name`)));
  route('GET', '/analytics', 'staff', async c => biz(c, async q => {
    const paid = "status IN ('completed','part_refunded')";
    const [totals] = await q(`SELECT (SELECT count(*) FROM customers WHERE deleted_at IS NULL) AS customers,
      (SELECT count(*) FROM customers WHERE deleted_at IS NULL AND created_at > now() - interval '30 days') AS new_customers,
      count(*) AS transactions, coalesce(sum((amount_paise-discount_paise)*(amount_paise-refunded_paise)/amount_paise),0) AS revenue_paise,
      coalesce(round(avg((amount_paise-discount_paise)*(amount_paise-refunded_paise)/amount_paise)),0) AS average_paise FROM transactions WHERE ${paid}`);
    const [repeat] = await q(`SELECT coalesce(round(100.0*count(*) FILTER (WHERE n>1)/nullif(count(*),0)),0) AS percent
      FROM (SELECT count(*) AS n FROM transactions WHERE ${paid} GROUP BY customer_id) x`);
    const [points] = await q(`SELECT coalesce(sum(points) FILTER (WHERE entry_type='earn'),0) AS issued,
      coalesce(-sum(points) FILTER (WHERE entry_type='redeem'),0) AS redeemed FROM loyalty_ledger`);
    const daily = await q(`SELECT to_char(created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AS day, count(*) AS bills,
      sum((amount_paise-discount_paise)*(amount_paise-refunded_paise)/amount_paise) AS revenue_paise FROM transactions
      WHERE ${paid} AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`);
    return { ...totals, repeat_percent: repeat.percent, points_issued: points.issued, points_redeemed: points.redeemed, daily };
  }));

  // ---------- customer app: every query is filtered by the signed-in phone ----------
  route('GET', '/my/cards', 'customer', async c => pool.tx(null, async q => {
    const cards = await q(`SELECT c.business_id, c.id, b.name AS business, c.name, coalesce(a.balance,0) AS points,
      r.redeem_points, r.redeem_paise, r.min_redeem_points,
      coalesce((SELECT granted FROM customer_consents k WHERE k.business_id=c.business_id AND k.customer_id=c.id ORDER BY k.id DESC LIMIT 1),false) AS marketing_consent
      FROM customers c JOIN businesses b ON b.id=c.business_id
      JOIN loyalty_rules r ON r.business_id=c.business_id
      LEFT JOIN loyalty_accounts a ON a.business_id=c.business_id AND a.customer_id=c.id
      WHERE c.phone=$1 AND c.deleted_at IS NULL`, [c.claims.phone]);
    for (const card of cards) {
      card.history = await q('SELECT amount_paise, discount_paise, status, created_at FROM transactions WHERE business_id=$1 AND customer_id=$2 ORDER BY created_at DESC LIMIT 20', [card.business_id, card.id]);
      card.coupons = await q('SELECT code, discount_paise FROM coupons WHERE business_id=$1 AND (customer_id IS NULL OR customer_id=$2) AND redeemed_at IS NULL AND (expires_at IS NULL OR expires_at > now())', [card.business_id, card.id]);
    }
    return cards;
  }));
  const mine = async (q: Query, c: Ctx) => {
    const [row] = await q('SELECT id, business_id FROM customers WHERE business_id=$1 AND phone=$2 AND deleted_at IS NULL', [uuid(c.params[0]), c.claims.phone]);
    need(row, 'membership not found', 404);
    return row;
  };
  route('POST', '/my/:id/consent', 'customer', async c => pool.tx(null, async q => {
    const m = await mine(q, c);
    await q("INSERT INTO customer_consents(business_id,customer_id,channel,granted,source) VALUES ($1,$2,'whatsapp',$3,'customer_app')", [m.business_id, m.id, c.body.granted === true]);
    return { ok: true };
  }));
  route('POST', '/my/:id/feedback', 'customer', async c => pool.tx(null, async q => {
    const m = await mine(q, c);
    await q('INSERT INTO feedback(business_id,customer_id,rating,comment) VALUES ($1,$2,$3,$4)',
      [m.business_id, m.id, int(c.body.rating, 'rating', 1, 5), String(c.body.comment ?? '').slice(0, 500)]);
    return { ok: true };
  }));
  // Removes personal details; bills stay for accounting records.
  route('DELETE', '/my/:id', 'customer', async c => pool.tx(null, async q => {
    const m = await mine(q, c);
    const fake = '+916' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
    await q("UPDATE customers SET phone=$3, name=NULL, birthday=NULL, tags='{}', deleted_at=now() WHERE business_id=$1 AND id=$2", [m.business_id, m.id, fake]);
    await q('DELETE FROM feedback WHERE business_id=$1 AND customer_id=$2', [m.business_id, m.id]);
    return { ok: true };
  }));

  // ---------- super admin ----------
  route('GET', '/admin/businesses', 'admin', async () => pool.tx(null, q => q(`SELECT b.id, b.name, b.verification,
    b.suspended_at, s.plan_code, s.status, (SELECT count(*) FROM customers c WHERE c.business_id=b.id) AS customers,
    (SELECT count(*) FROM transactions t WHERE t.business_id=b.id) AS bills
    FROM businesses b LEFT JOIN subscriptions s ON s.business_id=b.id ORDER BY b.created_at DESC`)));
  route('POST', '/admin/businesses/:id', 'admin', async c => pool.tx(null, async q => {
    const id = uuid(c.params[0]), action = c.body.action;
    const sql: Record<string, string> = {
      verify: "UPDATE businesses SET verification='verified' WHERE id=$1",
      suspend: 'UPDATE businesses SET suspended_at=now() WHERE id=$1',
      restore: 'UPDATE businesses SET suspended_at=NULL WHERE id=$1',
    };
    need(Object.hasOwn(sql, action), 'unknown action');
    await q(sql[action], [id]);
    await q('INSERT INTO audit_logs(business_id,action) VALUES ($1,$2)', [id, 'admin.' + action]);
    return { ok: true };
  }));

  // ---------- server ----------
  const files: Record<string, string> = { '/': 'index.html', '/customer': 'customer.html', '/admin': 'admin.html',
    '/app.js': 'app.js', '/style.css': 'style.css', '/manifest.json': 'manifest.json' };
  const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' };

  return http.createServer(async (req, res) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url!, 'http://x');
      if (!url.pathname.startsWith('/api/')) {
        const file = files[url.pathname];
        if (!file) return send(404, { error: 'not found' });
        res.writeHead(200, { 'content-type': types[file.split('.')[1]] + '; charset=utf-8', 'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'self'; frame-ancestors 'none'" });
        return res.end(await readFile(new URL(`../../web/${file}`, import.meta.url)));
      }
      const ip = req.socket.remoteAddress ?? '';
      const now = Date.now(), hit = hits.get(ip);
      if (!hit || hit.reset < now) hits.set(ip, { n: 1, reset: now + 60_000 });
      else need(++hit.n <= 300, 'too many requests', 429);

      const r = routes.find(x => x.method === req.method && x.path.test(url.pathname));
      need(r, 'not found', 404);
      let raw = '';
      for await (const chunk of req) { raw += chunk; need(raw.length < 20_000, 'request too large', 413); }
      let body: any = {};
      if (raw) try { body = JSON.parse(raw); } catch { throw new Fail(400, 'invalid JSON'); }
      need(body && typeof body === 'object', 'invalid JSON');

      let claims: any = null;
      if (r!.access !== 'public') {
        try { claims = verify(String(req.headers['x-token'] ?? ''), cfg.secret); } catch { claims = null; }
        need(claims && claims.role === r!.access, 'please sign in', 401);
      }
      if (r!.access === 'staff') {
        const [m] = await pool.tx(null, q => q(`SELECT m.role, b.suspended_at, array_to_string(r.permissions,',') AS perms
          FROM memberships m JOIN businesses b ON b.id=m.business_id JOIN roles r ON r.code=m.role
          WHERE m.business_id=$1 AND m.user_id=$2`, [claims.bid, claims.uid]));
        need(m && !m.suspended_at, 'account is not active', 403);
        const perms = m.perms.split(',');
        need(!r!.perm || perms.includes('*') || perms.includes(r!.perm), 'your role cannot do this', 403);
        claims.staffRole = m.role;
      }
      send(200, await r!.run({ body, claims, ip, query: url.searchParams, params: r!.path.exec(url.pathname)!.slice(1) }));
    } catch (e) {
      if (e instanceof Fail) return send(e.status, { error: e.message });
      if (e instanceof DbError && e.code === '23505') return send(409, { error: 'this already exists' });
      if (e instanceof DbError && ['22007', '22008', '23514'].includes(e.code)) return send(400, { error: 'invalid value' });
      console.error(e);
      send(500, { error: 'something went wrong' });
    }
  });
}
