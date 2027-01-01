/** Small PostgreSQL client (no packages needed). Replace with the `pg` package before hosting: it has no TLS. */
import net from 'node:net';
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

export type Row = Record<string, any>;
export class DbError extends Error {
  code: string; constraint?: string;
  constructor(f: Record<string, string>) { super(f.M); this.code = f.C; this.constraint = f.n; }
}
const cstr = (s: string) => Buffer.from(s + '\0');
const i16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const msg = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), i32(body.length + 4), body]);
};
const decode = (oid: number, s: string) =>
  [20, 21, 23, 1700].includes(oid) ? Number(s) : oid === 16 ? s === 't' : oid === 3802 ? JSON.parse(s) : s;

export class Client {
  private sock!: net.Socket;
  private buf = Buffer.alloc(0);
  private wake: (() => void) | null = null;
  dead: Error | null = null;

  static async connect(url: string): Promise<Client> {
    const u = new URL(url);
    const c = new Client();
    const host = u.searchParams.get('host') ?? u.hostname;
    const port = Number(u.port || 5432);
    c.sock = host.startsWith('/') ? net.connect(`${host}/.s.PGSQL.${port}`) : net.connect(port, host);
    c.sock.on('data', d => { c.buf = Buffer.concat([c.buf, d]); c.wake?.(); });
    const fail = (e?: Error) => { c.dead = e ?? new Error('database connection closed'); c.wake?.(); };
    c.sock.on('error', fail); c.sock.on('close', () => fail());
    await c.login(decodeURIComponent(u.username || 'postgres'), decodeURIComponent(u.password), u.pathname.slice(1) || 'postgres');
    return c;
  }
  private async read(): Promise<{ type: string; body: Buffer }> {
    for (;;) {
      if (this.buf.length >= 5 && this.buf.length >= 1 + this.buf.readInt32BE(1)) {
        const end = 1 + this.buf.readInt32BE(1);
        const out = { type: String.fromCharCode(this.buf[0]), body: this.buf.subarray(5, end) };
        this.buf = this.buf.subarray(end);
        return out;
      }
      if (this.dead) throw this.dead;
      await new Promise<void>(r => { this.wake = r; });
    }
  }
  private fields(body: Buffer) {
    return Object.fromEntries(body.toString().split('\0').filter(Boolean).map(s => [s[0], s.slice(1)]));
  }
  private async login(user: string, password: string, database: string) {
    const params = Buffer.concat([i32(196608), cstr('user'), cstr(user), cstr('database'), cstr(database), cstr('')]);
    this.sock.write(Buffer.concat([i32(params.length + 4), params]));
    const nonce = randomBytes(18).toString('base64');
    const first = `n=,r=${nonce}`;
    let serverSignature = '';
    for (;;) {
      const { type, body } = await this.read();
      if (type === 'E') throw new DbError(this.fields(body));
      if (type === 'Z') return;
      if (type !== 'R') continue;
      const kind = body.readInt32BE(0);
      if (kind === 3) this.sock.write(msg('p', cstr(password)));
      else if (kind === 5) {
        const md5 = (d: string | Buffer) => createHash('md5').update(d).digest('hex');
        this.sock.write(msg('p', cstr('md5' + md5(Buffer.concat([Buffer.from(md5(password + user)), body.subarray(4, 8)])))));
      } else if (kind === 10) {
        const data = Buffer.from('n,,' + first);
        this.sock.write(msg('p', cstr('SCRAM-SHA-256'), i32(data.length), data));
      } else if (kind === 11) {
        const server = body.subarray(4).toString();
        const a = Object.fromEntries(server.split(',').map(p => [p[0], p.slice(2)]));
        if (!a.r.startsWith(nonce)) throw new Error('bad server nonce');
        const salted = pbkdf2Sync(password, Buffer.from(a.s, 'base64'), Number(a.i), 32, 'sha256');
        const hmac = (k: Buffer, d: string) => createHmac('sha256', k).update(d).digest();
        const clientKey = hmac(salted, 'Client Key');
        const stored = createHash('sha256').update(clientKey).digest();
        const final = `c=biws,r=${a.r}`;
        const auth = `${first},${server},${final}`;
        const sig = hmac(stored, auth);
        const proof = Buffer.from(clientKey.map((b, i) => b ^ sig[i])).toString('base64');
        serverSignature = hmac(hmac(salted, 'Server Key'), auth).toString('base64');
        this.sock.write(msg('p', Buffer.from(`${final},p=${proof}`)));
      } else if (kind === 12 && body.subarray(4).toString() !== `v=${serverSignature}`) {
        throw new Error('database server failed verification');
      }
    }
  }
  private async collect(): Promise<Row[]> {
    let cols: { name: string; oid: number }[] = [];
    const rows: Row[] = [];
    let error: DbError | null = null;
    for (;;) {
      const { type, body } = await this.read();
      if (type === 'T') {
        cols = [];
        let o = 2;
        for (let n = body.readInt16BE(0); n > 0; n--) {
          const end = body.indexOf(0, o);
          cols.push({ name: body.toString('utf8', o, end), oid: body.readInt32BE(end + 7) });
          o = end + 19;
        }
      } else if (type === 'D') {
        const row: Row = {};
        let o = 2;
        for (const col of cols) {
          const len = body.readInt32BE(o); o += 4;
          row[col.name] = len < 0 ? null : decode(col.oid, body.toString('utf8', o, o + len));
          if (len > 0) o += len;
        }
        rows.push(row);
      } else if (type === 'E') error = new DbError(this.fields(body));
      else if (type === 'Z') { if (error) throw error; return rows; }
    }
  }
  /** Parameterised query: values are never concatenated into the SQL. */
  query(sql: string, params: unknown[] = []): Promise<Row[]> {
    const values = params.map(p => {
      if (p === null || p === undefined) return i32(-1);
      const b = Buffer.from(String(p));
      return Buffer.concat([i32(b.length), b]);
    });
    this.sock.write(Buffer.concat([
      msg('P', cstr(''), cstr(sql), i16(0)),
      msg('B', cstr(''), cstr(''), i16(0), i16(params.length), ...values, i16(0)),
      msg('D', Buffer.from('P'), cstr('')),
      msg('E', cstr(''), i32(0)),
      msg('S'),
    ]));
    return this.collect();
  }
  /** Runs a whole SQL script (used for migrations only). */
  script(sql: string) { this.sock.write(msg('Q', cstr(sql))); return this.collect(); }
  close() { this.sock.end(msg('X')); }
}

export type Query = Client['query'];
export function createPool(url: string, size = 5) {
  const idle: Client[] = [], waiting: (() => void)[] = [];
  let open = 0;
  async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    while (!idle.length && open >= size) await new Promise<void>(r => waiting.push(r));
    let c = idle.pop();
    if (!c || c.dead) {
      if (!c) open++;
      try { c = await Client.connect(url); } catch (e) { open--; waiting.shift()?.(); throw e; }
    }
    try { return await fn(c); }
    finally { if (c.dead) open--; else idle.push(c); waiting.shift()?.(); }
  }
  /** One transaction. With a business id, row level security limits it to that business. */
  function tx<T>(businessId: string | null, fn: (q: Query) => Promise<T>): Promise<T> {
    return withClient(async c => {
      await c.query('BEGIN');
      try {
        if (businessId) {
          await c.query('SET LOCAL ROLE onetap_app');
          await c.query("SELECT set_config('app.business_id',$1,true)", [businessId]);
        }
        const out = await fn(c.query.bind(c));
        await c.query('COMMIT');
        return out;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    });
  }
  return { tx, withClient, close: () => { idle.splice(0).forEach(c => c.close()); open = 0; } };
}
export type Pool = ReturnType<typeof createPool>;
