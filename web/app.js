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
const ICONS = {
  Home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  Bill: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4',
  Customers: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  Bills: 'M4 6h16M4 12h16M4 18h10',
  Offers: 'M20 12v9H4v-9M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z',
  Settings: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  Cards: 'M2 5h20v14H2zM2 10h20M6 15h4',
  Privacy: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  Businesses: 'M3 21V8l9-5 9 5v13M9 21v-6h6v6',
  'Sign out': 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  rupee: 'M6 3h12M6 8h12M6 13h3a5 5 0 0 0 0-10M6 13l8.500 8',
  star: 'M12 2l3 6.300 6.900 1-5 4.800 1.200 6.900L12 17.800 5.900 21l1.200-6.900-5-4.800 6.900-1z',
  repeat: 'M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path'); path.setAttribute('d', ICONS[name] || ICONS.star); svg.append(path);
  return svg;
}
const rows = items => items.length ? h('ul', { className: 'rows' }, items.map(([title, sub, value, extra], i) => {
  const li = h('li', {}, h('span', { className: 'avatar' }, [...String(title)][0]?.toUpperCase() || '#'),
    h('span', { className: 'who' }, h('b', {}, title), h('small', {}, sub)), h('span', { className: 'value' }, value), extra);
  li.style.setProperty('--i', Math.min(i, 10)); return li;
})) : h('p', { className: 'empty' }, 'Nothing here yet.');

// A membership card that tilts with your finger and flips when tapped.
function memberCard({ business, name, phone, id, points, redeemPoints, redeemPaise, minPoints }) {
  const need = Math.max(redeemPoints, Math.ceil(minPoints / redeemPoints) * redeemPoints);
  const value = points >= need ? Math.floor(points / redeemPoints) * redeemPaise : 0;
  const bar = h('i'); bar.style.setProperty('--w', Math.max(0, Math.min(100, points / need * 100)) + '%');
  const inner = h('span', { className: 'inner' },
    h('span', { className: 'face front' },
      h('span', { className: 'line' }, h('b', {}, business), icon('star')),
      h('span', { className: 'points' }, h('strong', {}, String(points)), ' points'),
      h('span', { className: 'progress' }, bar),
      h('small', {}, value ? `You can redeem ${rs(value)} off` : `${need - points} more points to get ${rs(need / redeemPoints * redeemPaise)} off`),
      h('span', { className: 'line' }, h('span', {}, name || 'Member'), h('small', {}, phone ? '•••••• ' + phone.slice(-4) : ''))),
    h('span', { className: 'face back' },
      h('b', {}, 'Member ID'), h('span', { className: 'code' }, id.slice(0, 8).toUpperCase()),
      h('small', {}, `${redeemPoints} points = ${rs(redeemPaise)}`), h('small', {}, 'Tap to turn back')));
  const el = h('button', { type: 'button', className: 'member', ariaLabel: `${business} card, ${points} points. Tap to flip.` }, inner);
  el.onclick = () => el.classList.toggle('flipped');
  el.onpointermove = e => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--ry', ((e.clientX - r.left) / r.width - 0.5) * 14 + 'deg');
    el.style.setProperty('--rx', (0.5 - (e.clientY - r.top) / r.height) * 14 + 'deg');
  };
  el.onpointerleave = el.onpointercancel = () => { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); };
  return el;
}
const stat = (name, label, value) => h('section', { className: 'stat' }, h('span', { className: 'badge' }, icon(name)), h('small', {}, label), h('strong', {}, String(value)));
function chart(daily) {
  const byDay = Object.fromEntries(daily.map(d => [d.day, d.revenue_paise]));
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() - (13 - i) * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  const max = Math.max(1, ...days.map(d => byDay[d] || 0));
  return h('div', { className: 'chart' }, days.map(d => {
    const bar = h('i'); bar.style.setProperty('--h', (byDay[d] || 0) / max * 100 + '%');
    return h('span', { title: `${d}: ${rs(byDay[d] || 0)}` }, bar, h('small', {}, d.slice(8)));
  }));
}
const card = (title, ...kids) => h('section', { className: 'card' }, title && h('h2', {}, title), ...kids);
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
  document.querySelector('#out')?.remove();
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
  async Home() {
    const a = await api('GET', '/analytics'), me = await api('GET', '/me');
    const go = btn('New bill', () => show('Bill')); go.className = 'cta';
    return [h('section', { className: 'hero' }, h('small', {}, me.business.name), h('span', {}, 'Total revenue'), h('strong', {}, rs(a.revenue_paise)), go),
      h('div', { className: 'grid' }, stat('Customers', 'Customers', a.customers), stat('star', 'New in 30 days', a.new_customers),
        stat('Bill', 'Bills', a.transactions), stat('rupee', 'Average bill', rs(a.average_paise)),
        stat('repeat', 'Repeat customers', a.repeat_percent + '%'), stat('Offers', 'Points given / used', a.points_issued + ' / ' + a.points_redeemed)),
      card('Revenue, last 14 days', chart(a.daily))];
  },
  async Bill() {
    const box = h('div');
    const find = form([['phone', 'Customer mobile number', 'tel']], 'Find customer', async ({ phone }) => {
      const digits = phone.replace(/\D/g, '').slice(-10);
      const [found] = await api('GET', '/customers?search=' + digits);
      if (found && digits.length === 10) return box.replaceChildren(await checkout(found));
      box.replaceChildren(card('New customer', form([['name', 'Name'], ['birthday', 'Birthday (optional)', 'date'], ['marketingConsent', 'Customer agrees to WhatsApp offers', 'checkbox']], 'Add customer',
        async v => box.replaceChildren(await checkout(await api('POST', '/customers', { ...v, phone: digits }))))));
    });
    const number = find.querySelector('input');
    number.maxLength = 14; number.placeholder = '10 digit number';
    number.oninput = () => { if (number.value.replace(/\D/g, '').length === 10) find.requestSubmit(); };
    async function checkout(c) {
      const me = await api('GET', '/me'), r = await api('GET', '/rules');
      const pass = memberCard({ business: me.business.name, name: c.name, phone: c.phone, id: c.id, points: c.points, redeemPoints: r.redeem_points, redeemPaise: r.redeem_paise, minPoints: r.min_redeem_points });
      // One id per bill: pressing Save again after a network error cannot charge twice.
      let id = crypto.randomUUID?.() || Date.now() + '-' + Math.random();
      return h('div', {}, pass, card(`Bill for ${c.name || c.phone}`, form([['amount', 'Bill amount (₹)', 'number'], ['method', 'Payment', '', ['upi', 'cash', 'card', 'other']], ['redeemPoints', 'Points to redeem (optional)', 'number'], ['couponCode', 'Coupon (optional)']], 'Payment received, save bill', async v => {
        const r = await api('POST', '/transactions', { customerId: c.id, idempotencyKey: id, amountPaise: Math.round(Number(v.amount) * 100), method: v.method, redeemPoints: Number(v.redeemPoints) || 0, couponCode: v.couponCode });
        box.replaceChildren(card('Receipt', h('div', { className: 'tick' }, '✓'), h('p', { className: 'big' }, rs(r.amount_paise - r.discount_paise)),
          h('p', {}, `Discount ${rs(r.discount_paise)} · Earned ${r.points_earned} points · Balance ${r.balance}`),
          btn('Print', () => print()), btn('Next bill', () => show('Bill'), true)));
      })));
    }
    return [card('New bill', find), box];
  },
  async Customers() {
    const out = h('div');
    const load = async (segment = 'all') => {
      const list = await api('GET', '/customers?segment=' + segment);
      const csv = () => {
        const safe = x => '"' + String(x ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
        const text = [['name', 'phone', 'points', 'visits'], ...list.filter(r => r.marketing_consent).map(r => [r.name, r.phone, r.points, r.visits])].map(r => r.map(safe).join(',')).join('\n');
        h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: 'customers.csv' }).click();
      };
      out.replaceChildren(card(`${list.length} customers`, rows(list.map(r => [r.name || r.phone, `${r.phone} · ${r.visits} visits · ${rs(r.spent_paise)}`, r.points + ' pts'])), btn('Export opted-in (CSV)', csv, true)));
    };
    await load();
    return [card('', form([['segment', 'Show', '', ['all', 'new', 'returning', 'inactive', 'high', 'birthday']]], 'Filter', v => load(v.segment))), out];
  },
  async Bills() {
    const list = await api('GET', '/transactions');
    return card('Recent bills', rows(list.map(r => [r.name || r.phone, `${day(r.created_at)} · ${r.status}`, rs(r.amount_paise - r.discount_paise),
      r.status !== 'refunded' && btn('Refund', async () => { if (confirm('Refund this bill in full? Return the money to the customer yourself.')) { await api('POST', `/transactions/${r.id}/refund`, {}); show('Bills'); } }, true)])));
  },
  async Offers() {
    const coupons = await api('GET', '/coupons'), campaigns = await api('GET', '/campaigns'), me = await api('GET', '/me');
    return [card('Coupons', rows(coupons.map(c => [c.code, c.redeemed_at ? 'used' : 'available', rs(c.discount_paise)])),
      form([['code', 'Code'], ['rupees', 'Discount (₹)', 'number']], 'Create single-use coupon', async v => { await api('POST', '/coupons', { code: v.code, discountPaise: Math.round(v.rupees * 100) }); show('Offers'); })),
      card('WhatsApp campaign', me.sandboxMessaging && h('p', { className: 'mute' }, 'Test mode: messages are logged, not sent.'),
        form([['name', 'Campaign name'], ['template', 'Approved template name'], ['segment', 'Send to (opted-in only)', '', ['all', 'new', 'returning', 'inactive', 'high', 'birthday']]], 'Run campaign', async v => {
          const r = await api('POST', '/campaigns', v); say(`${r.recipients} opted-in customers${r.sandbox ? ' (test mode, not sent)' : ''}`);
        }), rows(campaigns.map(c => [c.name, c.template_ref, c.recipients + ' people'])))];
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
        card('Staff', rows(staff.map(s => [s.role, s.phone, ''])), form([['phone', 'Mobile', 'tel'], ['role', 'Role', '', ['cashier', 'manager']]], 'Add staff', async v => { await api('POST', '/staff', v); show('Settings'); })),
        card('Branches', rows(branches.map(b => [b.name, 'Branch', ''])), form([['name', 'Branch name']], 'Add branch', async v => { await api('POST', '/branches', v); show('Settings'); })));
    }
    return parts;
  },
};
const customer = {
  async Cards() {
    const cards = await api('GET', '/my/cards');
    if (!cards.length) return card('No memberships yet', h('p', {}, 'Give this mobile number at a participating shop.'));
    return cards.map(c => h('div', {}, memberCard({ business: c.business, name: c.name, id: c.id, points: c.points, redeemPoints: c.redeem_points, redeemPaise: c.redeem_paise, minPoints: c.min_redeem_points }),
      card('Your coupons', rows(c.coupons.map(k => [k.code, 'Show this at the counter', rs(k.discount_paise) + ' off']))),
      card('Recent visits', rows(c.history.map(t => [day(t.created_at), t.status, rs(t.amount_paise - t.discount_paise)]))),
      card('Offers and feedback', h('p', {}, c.marketing_consent ? 'You get WhatsApp offers from this shop.' : 'WhatsApp offers are off.'),
        btn(c.marketing_consent ? 'Stop offers' : 'Allow offers', async () => { await api('POST', `/my/${c.business_id}/consent`, { granted: !c.marketing_consent }); show('Cards'); }, true),
        form([['rating', 'Rate your visit', '', ['5', '4', '3', '2', '1']], ['comment', 'Comment']], 'Send feedback', async v => { await api('POST', `/my/${c.business_id}/feedback`, { rating: +v.rating, comment: v.comment }); say('Thank you'); }),
        btn('Delete my details', async () => { if (confirm('Delete your details and give up your points at this shop?')) { await api('DELETE', `/my/${c.business_id}`); show('Cards'); } }, true))));
  },
  async Privacy() {
    return card('Your privacy', h('p', {}, 'Each shop you visit keeps your mobile number, name, birthday (if given), bills and points. You can stop offers or delete your personal details from your card. Bill amounts are kept for the shop’s accounts.'));
  },
};
const admin = {
  async Businesses() {
    const list = await api('GET', '/admin/businesses');
    const act = (id, action) => btn(action, async () => { await api('POST', '/admin/businesses/' + id, { action }); show('Businesses'); }, true);
    return card(`${list.length} businesses`, rows(list.map(b => [b.name, `${b.suspended_at ? 'suspended' : b.verification} · ${b.plan_code} · ${b.customers} customers · ${b.bills} bills`, '',
      h('span', {}, b.verification !== 'verified' && act(b.id, 'verify'), act(b.id, b.suspended_at ? 'restore' : 'suspend'))])));
  },
};
const screens = { merchant, customer, admin }[page];
async function show(name) {
  nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === name));
  view.replaceChildren(h('div', { className: 'loading' }));
  try { view.replaceChildren(...[await screens[name]()].flat()); scrollTo(0, 0); }
  catch (e) { view.replaceChildren(); say(e.message); }
}
function start() {
  if (!token) return loginScreen();
  const names = Object.keys(screens);
  const tab = (n, run) => { const b = btn(n, run, true); b.prepend(icon(n)); return b; };
  nav.replaceChildren(...names.map(n => tab(n, () => show(n))));
  document.querySelector('#out')?.remove();
  const out = btn('Sign out', () => { setToken(''); out.remove(); start(); }, true); out.id = 'out'; document.querySelector('header').append(out);
  show(names[0]);
}
start();
