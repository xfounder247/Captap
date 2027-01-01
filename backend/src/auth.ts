import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function sign(payload: object, secret: string, ttlSeconds: number) {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export function verify(token: string, secret: string): any {
  const [h, p, s] = String(token).split('.');
  const want = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const got = Buffer.from(s ?? '', 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const data = JSON.parse(Buffer.from(p, 'base64url').toString());
  return data.exp > Date.now() / 1000 ? data : null;
}
/** One-time codes, kept in memory: fine for one server; move to Redis when running several. */
export function otpStore(secret: string) {
  const codes = new Map<string, { hash: string; exp: number; tries: number }>();
  const sent = new Map<string, number[]>();
  const hash = (v: string) => createHmac('sha256', secret).update(v).digest('hex');
  return {
    issue(phone: string): string | null {
      const now = Date.now();
      const recent = (sent.get(phone) ?? []).filter(t => now - t < 15 * 60_000);
      if (recent.length >= 5) return null;
      sent.set(phone, [...recent, now]);
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      codes.set(phone, { hash: hash(phone + code), exp: now + 5 * 60_000, tries: 0 });
      return code;
    },
    check(phone: string, code: string) {
      const c = codes.get(phone);
      if (!c || c.exp < Date.now() || ++c.tries > 5) return false;
      if (c.hash !== hash(phone + code)) return false;
      codes.delete(phone);
      return true;
    },
  };
}
