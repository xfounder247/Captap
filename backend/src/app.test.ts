import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createPool } from './db.ts';
import { createApp } from './app.ts';

const pool = createPool(process.env.DATABASE_URL!);
const server = createApp({ pool, secret: 'test-secret-test-secret-test-secret', production: false, adminPhone: '9000000000' });
let base = '';
before(async () => { await new Promise<void>(r => server.listen(0, r)); base = `http://127.0.0.1:${(server.address() as any).port}/api`; });
after(() => { server.close(); server.closeAllConnections(); pool.close(); });

async function call(method: string, path: string, token?: string, body?: object) {
  const res = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: token ? { 'x-token': token } : {} });
  return { status: res.status, data: await res.json() as any };
}
async function login(phone: string, extra: object = {}) {
  const otp = await call('POST', '/otp', undefined, { phone });
  return (await call('POST', '/login', undefined, { phone, code: otp.data.sandboxCode, ...extra })).data.token as string;
}
let a = '', b = '', cust = '', bill = '';
const sale = (key: string, extra: object = {}) => call('POST', '/transactions', a,
  { customerId: cust, amountPaise: 100_000, method: 'upi', idempotencyKey: key, ...extra });

test('wrong code is refused', async () => {
  await call('POST', '/otp', undefined, { phone: '9111111111' });
  assert.equal((await call('POST', '/login', undefined, { phone: '9111111111', code: 'x' })).status, 401);
});
test('two businesses register', async () => {
  a = await login('9111111111', { businessName: 'Cafe A' });
  b = await login('9222222222', { businessName: 'Salon B' });
  assert.ok(a && b);
});
test('add customer; other business cannot see it', async () => {
  const r = await call('POST', '/customers', a, { phone: '9811111111', name: "Asha O'Neil", marketingConsent: false });
  assert.equal(r.status, 200); cust = r.data.id;
  assert.equal((await call('GET', `/customers/${cust}`, b)).status, 404);
  assert.deepEqual((await call('GET', '/customers', b)).data, []);
});
test('bill earns points once, even when sent twice at the same time', async () => {
  const [x, y] = await Promise.all([sale('k1'), sale('k1')]);
  const again = await sale('k1');
  bill = again.data.id;
  assert.equal(again.data.points_earned, 100);
  assert.equal(again.data.balance, 100);
  for (const r of [x, y]) assert.equal(r.data.id, bill);
});
test('redeem, then refund restores the points', async () => {
  const r = await sale('k2', { redeemPoints: 100 });
  assert.equal(r.data.discount_paise, 1000);
  assert.equal(r.data.balance, 99);
  const back = await call('POST', `/transactions/${r.data.id}/refund`, a, {});
  assert.equal(back.data.status, 'refunded');
  assert.equal(back.data.balance, 100);
  assert.equal((await call('POST', `/transactions/${r.data.id}/refund`, a, {})).status, 409);
});
test('part refunds take back the right points', async () => {
  const one = await call('POST', `/transactions/${bill}/refund`, a, { amountPaise: 50_000 });
  assert.equal(one.data.balance, 50);
  assert.equal((await call('POST', `/transactions/${bill}/refund`, b, {})).status, 404);
});
test('coupon works once', async () => {
  await call('POST', '/coupons', a, { code: 'diwali', discountPaise: 5000 });
  assert.equal((await sale('k3', { couponCode: 'DIWALI' })).data.discount_paise, 5000);
  assert.equal((await sale('k4', { couponCode: 'DIWALI' })).status, 400);
});
test('marketing needs consent; customer can give and withdraw it', async () => {
  const send = () => call('POST', '/campaigns', a, { name: 'Offer', template: 'offer_v1', segment: 'all' });
  assert.equal((await send()).data.recipients, 0);
  const me = await login('9811111111', { as: 'customer' });
  const cards = (await call('GET', '/my/cards', me)).data;
  assert.equal(cards.length, 1);
  await call('POST', `/my/${cards[0].business_id}/consent`, me, { granted: true });
  assert.equal((await send()).data.recipients, 1);
  await call('POST', `/my/${cards[0].business_id}/consent`, me, { granted: false });
  assert.equal((await send()).data.recipients, 0);
  assert.equal((await call('GET', '/customers', me)).status, 401);
  assert.equal((await call('POST', `/my/${cards[0].business_id}/feedback`, me, { rating: 5 })).status, 200);
  assert.equal((await call('DELETE', `/my/${cards[0].business_id}`, me)).status, 200);
  assert.deepEqual((await call('GET', '/my/cards', me)).data, []);
});
test('cashier cannot refund or change rules', async () => {
  assert.equal((await call('POST', '/staff', a, { phone: '9333333333', role: 'cashier' })).status, 200);
  const cashier = await login('9333333333');
  assert.equal((await call('POST', `/transactions/${bill}/refund`, cashier, {})).status, 403);
  assert.equal((await call('PUT', '/rules', cashier, {})).status, 403);
});
test('analytics come from real rows', async () => {
  const d = (await call('GET', '/analytics', a)).data;
  assert.equal(d.transactions, 2);
  assert.equal(d.revenue_paise, 50_000 + 95_000);
  assert.equal((await call('GET', '/analytics', b)).data.revenue_paise, 0);
});
test('admin can suspend a business', async () => {
  assert.equal((await call('GET', '/admin/businesses', a)).status, 401);
  const admin = await login('9000000000', { as: 'admin' });
  const list = (await call('GET', '/admin/businesses', admin)).data;
  const salon = list.find((x: any) => x.name === 'Salon B');
  await call('POST', `/admin/businesses/${salon.id}`, admin, { action: 'suspend' });
  assert.equal((await call('GET', '/me', b)).status, 403);
});
