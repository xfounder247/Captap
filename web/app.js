const page = document.body.dataset.page;
const view = document.querySelector('#view'), nav = document.querySelector('nav');
const key = 'onetap-' + page;
let token = ''; try { token = localStorage.getItem(key) || ''; } catch {}

// h() builds elements with textContent, so stored names can never run as code.
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
const rs = p => '₹' + ((p || 0) / 100).toLocaleString('en-IN');
const day = d => d ? new Date(d.replace(' ', 'T').replace(/\+00$/, 'Z')).toLocaleDateString('en-IN') : '—';
const card = (title, ...kids) => h('section', { className: 'card' }, title && h('h2', {}, title), ...kids);
const table = (heads, rows) => rows.length
  ? h('div', { className: 'scroll' }, h('table', {}, h('tr', {}, heads.map(x => h('th', {}, x))), rows.map(r => h('tr', {}, r.map(x => h('td', {}, x))))))
  : h('p', { className: 'mute' }, 'Nothing here yet.');
function say(text) {
  document.querySelector('#msg')?.remove();
  const el = h('div', { id: 'msg', className: 'card', role: 'status' }, text);
  document.body.append(el); setTimeout(() => el.remove(), 5000);
}
const btn = (label, run, alt) => {
  const b = h('button', { type: 'button', className: alt ? 'alt' : '' }, label);
  b.onclick = async () => { b.disabled = true; try { await run(); } catch (e) { say(e.message); } b.disabled = false; };
  return b;
};
function form(fields, label, submit) {
  const inputs = {};
  const f = h('form', {}, fields.map(([name, text, type = 'text', options]) => {
    const input = options ? h('select', {}, options.map(o => h('option', { value: o }, o))) : h('input', { type });
    inputs[name] = input;
    return h('label', {}, text, ' ', input);
  }), h('button', {}, label));
  f.onsubmit = async e => {
    e.preventDefault();
    const button = f.querySelector('button'); button.disabled = true;
    const values = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.type === 'checkbox' ? i.checked : i.value.trim()]));
    try { await submit(values, inputs); } catch (err) { say(err.message); }
    button.disabled = false;
  };
  return f;
}
async function api(method, path, body) {
  const res = await fetch('/api' + path, { method, body: body && JSON.stringify(body), headers: token ? { 'x-token': token } : {} })
    .catch(() => { throw new Error('No connection. Check the internet and try again.'); });
  const data = await res.json();
  if (res.status === 401 && token) { setToken(''); start(); }
  if (!res.ok) throw new Error(data.error);
  return data;
}
function setToken(t) { token = t; try { localStorage.setItem(key, t); } catch {} }

function loginScreen() {
  nav.replaceChildren();
  const fields = [['phone', 'Mobile number', 'tel']];
  view.replaceChildren(card('Sign in', form(fields, 'Send code', async ({ phone }) => {
    const r = await api('POST', '/otp', { phone });
    const note = r.sandboxCode ? `Test mode, no SMS sent. Your code is ${r.sandboxCode}` : 'Code sent by SMS.';
    const step2 = [['code', 'Code', 'text'], ...(page === 'merchant' ? [['businessName', 'Business name (first time only)']] : [])];
    view.replaceChildren(card('Enter code', h('p', {}, note), form(step2, 'Sign in', async v => {
      const out = await api('POST', '/login', { phone, ...v, ...(page === 'merchant' ? {} : { as: page }) });
      setToken(out.token); start();
    })));
  })));
}

const merchant = {
  async Bill() {
    const box = h('div');
    const find = form([['phone', 'Customer mobile number', 'tel']], 'Find customer', async ({ phone }) => {
      const digits = phone.replace(/\D/g, '').slice(-10);
      const [found] = await api('GET', '/customers?search=' + digits);
      if (found && digits.length === 10) return box.replaceChildren(checkout(found));
      box.replaceChildren(card('New customer', form([['name', 'Name'], ['birthday', 'Birthday (optional)', 'date'], ['marketingConsent', 'Customer agrees to WhatsApp offers', 'checkbox']], 'Add customer',
        async v => box.replaceChildren(checkout(await api('POST', '/customers', { ...v, phone: digits }))))));
    });
    function checkout(c) {
      // One id per bill: pressing Save again after a network error cannot charge twice.
      let id = crypto.randomUUID?.() || Date.now() + '-' + Math.random();
      return card(`${c.name || c.phone} · ${c.points} points`, form([['amount', 'Bill amount (₹)', 'number'], ['method', 'Payment', '', ['upi', 'cash', 'card', 'other']], ['redeemPoints', 'Points to redeem (optional)', 'number'], ['couponCode', 'Coupon (optional)']], 'Payment received, save bill', async v => {
        const r = await api('POST', '/transactions', { customerId: c.id, idempotencyKey: id, amountPaise: Math.round(Number(v.amount) * 100), method: v.method, redeemPoints: Number(v.redeemPoints) || 0, couponCode: v.couponCode });
        box.replaceChildren(card('Receipt', h('p', { className: 'big' }, rs(r.amount_paise - r.discount_paise)),
          h('p', {}, `Discount ${rs(r.discount_paise)} · Earned ${r.points_earned} points · Balance ${r.balance}`),
          btn('Print', () => print()), btn('Next bill', () => show('Bill'), true)));
      }));
    }
    return [card('New bill', find), box];
  },
  async Customers() {
    const out = h('div');
    const load = async (segment = 'all') => {
      const rows = await api('GET', '/customers?segment=' + segment);
      const csv = () => {
        const safe = x => '"' + String(x ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
        const text = [['name', 'phone', 'points', 'visits'], ...rows.filter(r => r.marketing_consent).map(r => [r.name, r.phone, r.points, r.visits])].map(r => r.map(safe).join(',')).join('\n');
        h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: 'customers.csv' }).click();
      };
      out.replaceChildren(card(`${rows.length} customers`, table(['Name', 'Mobile', 'Points', 'Visits', 'Spent', 'Last visit', 'Offers'],
        rows.map(r => [r.name || '—', r.phone, r.points, r.visits, rs(r.spent_paise), day(r.last_visit), r.marketing_consent ? 'yes' : 'no'])), btn('Export opted-in (CSV)', csv, true)));
    };
    await load();
    return [card('', form([['segment', 'Show', '', ['all', 'new', 'returning', 'inactive', 'high', 'birthday']]], 'Filter', v => load(v.segment))), out];
  },
  async Bills() {
    const rows = await api('GET', '/transactions');
    return card('Recent bills', table(['Date', 'Customer', 'Amount', 'Status', ''], rows.map(r => [day(r.created_at), r.name || r.phone, rs(r.amount_paise - r.discount_paise), r.status,
      r.status !== 'refunded' && btn('Refund', async () => { if (confirm('Refund this bill in full? Return the money to the customer yourself.')) { await api('POST', `/transactions/${r.id}/refund`, {}); show('Bills'); } }, true)])));
  },
  async Offers() {
    const coupons = await api('GET', '/coupons'), campaigns = await api('GET', '/campaigns'), me = await api('GET', '/me');
    return [card('Coupons', table(['Code', 'Discount', 'Used'], coupons.map(c => [c.code, rs(c.discount_paise), c.redeemed_at ? 'yes' : 'no'])),
      form([['code', 'Code'], ['rupees', 'Discount (₹)', 'number']], 'Create single-use coupon', async v => { await api('POST', '/coupons', { code: v.code, discountPaise: Math.round(v.rupees * 100) }); show('Offers'); })),
      card('WhatsApp campaign', me.sandboxMessaging && h('p', { className: 'mute' }, 'Test mode: messages are logged, not sent.'),
        form([['name', 'Campaign name'], ['template', 'Approved template name'], ['segment', 'Send to (opted-in only)', '', ['all', 'new', 'returning', 'inactive', 'high', 'birthday']]], 'Run campaign', async v => {
          const r = await api('POST', '/campaigns', v); say(`${r.recipients} opted-in customers${r.sandbox ? ' (test mode, not sent)' : ''}`);
        }), table(['Campaign', 'Template', 'People'], campaigns.map(c => [c.name, c.template_ref, c.recipients])))];
  },
  async Reports() {
    const a = await api('GET', '/analytics');
    const stats = [['Customers', a.customers], ['New (30 days)', a.new_customers], ['Bills', a.transactions], ['Revenue', rs(a.revenue_paise)], ['Average bill', rs(a.average_paise)], ['Repeat customers', a.repeat_percent + '%'], ['Points issued', a.points_issued], ['Points redeemed', a.points_redeemed]];
    return [h('div', { className: 'grid' }, stats.map(([k, v]) => card('', h('div', { className: 'mute' }, k), h('div', { className: 'big' }, String(v))))),
      card('Last 30 days', table(['Day', 'Bills', 'Revenue'], a.daily.map(d => [d.day, d.bills, rs(d.revenue_paise)])))];
  },
  async Settings() {
    const me = await api('GET', '/me'), r = await api('GET', '/rules');
    const parts = [card(me.business.name, h('p', {}, `Plan: ${me.subscription.plan_code} (${me.subscription.status}) · Role: ${me.role}`))];
    if (me.role === 'owner') {
      const rule = form([['earn', 'Points earned', 'number'], ['per', 'for every ₹', 'number'], ['pts', 'Redeem this many points', 'number'], ['worth', 'for ₹', 'number'], ['min', 'Minimum points to redeem', 'number']], 'Save rules', async v => {
        await api('PUT', '/rules', { earn_points: +v.earn, per_paise: Math.round(v.per * 100), redeem_points: +v.pts, redeem_paise: Math.round(v.worth * 100), min_redeem_points: +v.min }); say('Saved');
      });
      [r.earn_points, r.per_paise / 100, r.redeem_points, r.redeem_paise / 100, r.min_redeem_points].forEach((v, i) => rule.querySelectorAll('input')[i].value = v);
      const staff = await api('GET', '/staff'), branches = await api('GET', '/branches');
      parts.push(card('Loyalty rules', rule),
        card('Staff', table(['Mobile', 'Role'], staff.map(s => [s.phone, s.role])), form([['phone', 'Mobile', 'tel'], ['role', 'Role', '', ['cashier', 'manager']]], 'Add staff', async v => { await api('POST', '/staff', v); show('Settings'); })),
        card('Branches', table(['Name'], branches.map(b => [b.name])), form([['name', 'Branch name']], 'Add branch', async v => { await api('POST', '/branches', v); show('Settings'); })));
    }
    return parts;
  },
};
const customer = {
  async Cards() {
    const cards = await api('GET', '/my/cards');
    if (!cards.length) return card('No memberships yet', h('p', {}, 'Give this mobile number at a participating shop.'));
    return cards.map(c => card(c.business, h('p', { className: 'big' }, c.points + ' points'),
      h('p', { className: 'mute' }, `${c.name || 'Member'} · ID ${c.id.slice(0, 8)}`),
      table(['Coupon', 'Discount'], c.coupons.map(k => [k.code, rs(k.discount_paise)])),
      table(['Date', 'Paid', 'Status'], c.history.map(t => [day(t.created_at), rs(t.amount_paise - t.discount_paise), t.status])),
      h('p', {}, c.marketing_consent ? 'You get WhatsApp offers from this shop.' : 'WhatsApp offers are off.'),
      btn(c.marketing_consent ? 'Stop offers' : 'Allow offers', async () => { await api('POST', `/my/${c.business_id}/consent`, { granted: !c.marketing_consent }); show('Cards'); }, true),
      form([['rating', 'Rate your visit', '', ['5', '4', '3', '2', '1']], ['comment', 'Comment']], 'Send feedback', async v => { await api('POST', `/my/${c.business_id}/feedback`, { rating: +v.rating, comment: v.comment }); say('Thank you'); }),
      btn('Delete my details', async () => { if (confirm('Delete your details and give up your points at this shop?')) { await api('DELETE', `/my/${c.business_id}`); show('Cards'); } }, true)));
  },
  async Privacy() {
    return card('Your privacy', h('p', {}, 'Each shop you visit keeps your mobile number, name, birthday (if given), bills and points. You can stop offers or delete your personal details from your card. Bill amounts are kept for the shop’s accounts.'));
  },
};
const admin = {
  async Businesses() {
    const rows = await api('GET', '/admin/businesses');
    const act = (id, action) => btn(action, async () => { await api('POST', '/admin/businesses/' + id, { action }); show('Businesses'); }, true);
    return card(`${rows.length} businesses`, table(['Name', 'Status', 'Plan', 'Customers', 'Bills', ''], rows.map(b => [b.name, b.suspended_at ? 'suspended' : b.verification, `${b.plan_code} (${b.status})`, b.customers, b.bills,
      h('div', {}, b.verification !== 'verified' && act(b.id, 'verify'), act(b.id, b.suspended_at ? 'restore' : 'suspend'))])));
  },
};
const screens = { merchant, customer, admin }[page];
async function show(name) {
  try { view.replaceChildren(...[await screens[name]()].flat()); }
  catch (e) { say(e.message); }
}
function start() {
  if (!token) return loginScreen();
  const names = Object.keys(screens);
  nav.replaceChildren(...names.map(n => btn(n, () => show(n), true)), btn('Sign out', () => { setToken(''); start(); }, true));
  show(names[0]);
}
start();
