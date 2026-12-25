/**
 * NOABOX 個室予約 API（Cloudflare Pages Functions + D1 + Resend）
 *
 * 必要な設定（Cloudflare の画面で登録）
 *   DB              D1 データベースのバインディング
 *   ADMIN_PASSWORD  店舗画面のパスワード（12文字以上・シークレット）
 *   RESEND_API_KEY  Resend の APIキー（シークレット）
 *   MAIL_FROM       送信元  例: NOABOX町田 <yoyaku@mail.noabox.jp>
 *   SHOP_MAIL       予約通知を受け取る店舗のアドレス
 *   SITE_URL        予約ページのURL  例: https://yoyaku.noabox.jp
 *   CALENDAR_TOKEN  Googleカレンダー連携の合言葉（使う場合だけ・シークレット）
 */

/* ---------- 共通 ---------- */
class Err extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const json = (d, status = 200, headers = {}) =>
  new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

const JST = 9 * 36e5, DAY = 864e5;
const isoOf = ms => new Date(ms).toISOString().slice(0, 10);
const today = () => isoOf(Date.now() + JST);
const addDays = (d, n) => isoOf(Date.parse(d + 'T00:00:00Z') + n * DAY);
const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
const startMs = (d, min) => Date.parse(d + 'T00:00:00Z') - JST + min * 6e4; // 日本時間の日付と分 → UTCミリ秒
const hm = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const jd = d => { const [, m, x] = d.split('-').map(Number); return `${m}月${x}日（${'日月火水木金土'[weekday(d)]}）`; };
const isDate = d => typeof d === 'string' && /^20\d\d-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && isoOf(Date.parse(d + 'T00:00:00Z')) === d;
const isInt = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
const line = (v, max) => text(v, max).replace(/\s+/g, ' ');
const digits = v => String(v ?? '').replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)).replace(/\D/g, '');
const isMail = v => v.length <= 120 && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(v);
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const random = (n, abc) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => abc[b % abc.length]).join('');
const newCode = () => random(8, '23456789ABCDEFGHJKLMNPQRSTUVWXYZ');

const SRC = { web: 'ネット', tel: '電話', shop: '店頭', block: '利用停止' };
const ST = { booked: '予約', visited: '来店済', cancelled: 'キャンセル', noshow: '無断キャンセル' };

/* ---------- データベース ---------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, cap INTEGER NOT NULL, spec TEXT NOT NULL, online INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS menus (room TEXT NOT NULL, h INTEGER NOT NULL, price INTEGER NOT NULL, PRIMARY KEY (room, h))`,
  `CREATE TABLE IF NOT EXISTS hours (wd INTEGER PRIMARY KEY, open INTEGER NOT NULL, close INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS closed (date TEXT PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, req TEXT UNIQUE, room TEXT NOT NULL, date TEXT NOT NULL, s INTEGER NOT NULL, h INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '', tel TEXT NOT NULL DEFAULT '', mail TEXT NOT NULL DEFAULT '', num INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', memo TEXT NOT NULL DEFAULT '', src TEXT NOT NULL, st TEXT NOT NULL DEFAULT 'booked', price INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, mail_err TEXT NOT NULL DEFAULT '', reminder TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS bookings_date ON bookings (date, room)`,
  `CREATE INDEX IF NOT EXISTS bookings_tel ON bookings (tel)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, pw TEXT NOT NULL, exp INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, t INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS hits_k ON hits (k, t)`,
  `INSERT OR IGNORE INTO rooms VALUES ('r3','3人用個室',3,'RTX 4080',1,1),('r5','5人用個室',5,'RTX 4090',1,2)`,
  `INSERT OR IGNORE INTO menus VALUES ('r3',3,6000),('r3',6,11000),('r5',3,10000),('r5',6,19000)`,
  `INSERT OR IGNORE INTO hours VALUES (0,600,1380),(1,600,1320),(2,600,1320),(3,600,1320),(4,600,1320),(5,600,1380),(6,600,1380)`,
  `INSERT OR IGNORE INTO settings VALUES ('lead','5'),('days','30')`,
];
const setup = db => db.batch(SCHEMA.map(q => db.prepare(q)));

async function config(db) {
  const [rooms, menus, hours, closed, sets] = await db.batch([
    db.prepare('SELECT id,name,cap,spec,online FROM rooms ORDER BY sort'),
    db.prepare('SELECT room,h,price FROM menus ORDER BY h'),
    db.prepare('SELECT wd,open,close FROM hours ORDER BY wd'),
    db.prepare('SELECT date FROM closed WHERE date>=? ORDER BY date').bind(addDays(today(), -1)),
    db.prepare('SELECT k,v FROM settings'),
  ]);
  const s = Object.fromEntries(sets.results.map(r => [r.k, r.v]));
  return { rooms: rooms.results, menus: menus.results, hours: hours.results.map(r => [r.open, r.close]), closed: closed.results.map(r => r.date), lead: +s.lead, days: +s.days, today: today() };
}

/* 営業時間・休業日・締切の判定。空きの判定は登録と同時にSQL側で行う */
function checkSlot(c, b, staff) {
  const room = c.rooms.find(r => r.id === b.room);
  if (!room) throw new Err('部屋を選んでください。');
  if (!isDate(b.date) || !isInt(b.s, 0, 1439)) throw new Err('日時を選んでください。');
  const [o, cl] = c.hours[weekday(b.date)];
  if (b.s < o || b.s + b.h * 60 > cl) throw new Err(`営業時間（${hm(o)}〜${hm(cl)}）の中で選んでください。`);
  if (staff) return room;
  if (!room.online) throw new Err('この部屋は現在、ネット予約を受け付けていません。');
  if (b.s % 30) throw new Err('開始時刻を選び直してください。');
  if (c.closed.includes(b.date)) throw new Err('休業日のため予約できません。');
  if (b.date >= addDays(c.today, c.days)) throw new Err(`予約できるのは${c.days}日先までです。`);
  if (startMs(b.date, b.s) - Date.now() < c.lead * 36e5) throw new Err('この時間の受付は終了しました。');
  return room;
}
const FREE = `NOT EXISTS (SELECT 1 FROM bookings x WHERE x.room=? AND x.date=? AND x.st<>'cancelled' AND x.id<>? AND x.s<? AND x.s+x.h*60>?)`;
const freeArgs = b => [b.room, b.date, b.id, b.s + b.h * 60, b.s];
const TAKEN = 'ほかの予約と重なっています。別の時間を選んでください。';
const getB = (db, id) => db.prepare('SELECT * FROM bookings WHERE id=?').bind(id).first();

/* 空き確認と登録を1つの文で行うため、同時に申し込まれても片方しか入らない */
async function insert(db, b) {
  const t = Date.now();
  const r = await db.prepare(`INSERT INTO bookings (id,req,room,date,s,h,name,tel,mail,num,note,memo,src,st,price,created,updated)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ?='cancelled' OR ${FREE}`)
    .bind(b.id, b.req, b.room, b.date, b.s, b.h, b.name, b.tel, b.mail, b.num, b.note, b.memo, b.src, b.st, b.price, t, t, b.st, ...freeArgs(b)).run();
  return r.meta.changes === 1;
}

/* 回数制限（同じ回線からの連続アクセスを抑える） */
async function limit(ctx, kind, max, minutes) {
  const db = ctx.env.DB, now = Date.now(), k = kind + ':' + await sha('noabox|' + (ctx.request.headers.get('cf-connecting-ip') || 'local'));
  const [, , n] = await db.batch([
    db.prepare('DELETE FROM hits WHERE t<?').bind(now - 36e5),
    db.prepare('INSERT INTO hits VALUES (?,?)').bind(k, now),
    db.prepare('SELECT COUNT(*) n FROM hits WHERE k=? AND t>?').bind(k, now - minutes * 6e4),
  ]);
  if (n.results[0].n > max) throw new Err('操作の回数が多すぎます。しばらく待ってからお試しください。', 429);
}

/* ---------- メール ---------- */
async function resend(env, path, body) {
  const r = await fetch((env.RESEND_BASE || 'https://api.resend.com') + path, { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('Resend ' + r.status);
  return r.json();
}
const mailReady = env => !!(env.RESEND_API_KEY && env.MAIL_FROM);
const send = (env, to, subject, body, at) => resend(env, '/emails', { from: env.MAIL_FROM, to: [to], subject, text: body, ...(env.SHOP_MAIL && to !== env.SHOP_MAIL ? { reply_to: env.SHOP_MAIL } : {}), ...(at ? { scheduled_at: new Date(at).toISOString() } : {}) });
const detail = (b, room) => `予約番号：${b.id}
部屋：${room.name}
日時：${jd(b.date)} ${hm(b.s)}〜${hm(b.s + b.h * 60)}（${b.h}時間）
人数：${b.num}人
料金：${b.price.toLocaleString('ja-JP')}円（店頭払い）`;
const FOOT = env => `

変更・キャンセルは、予約番号と電話番号で手続きできます。
${env.SITE_URL || ''}

eスポーツステーションNOABOX町田
神奈川県相模原市南区上鶴間本町3-6-16`;
const HEAD = { created: ['ご予約を受け付けました', 'ご予約ありがとうございます。\n下記の内容で受け付けました。'], changed: ['ご予約の内容を変更しました', 'ご予約の内容を変更しました。\n変更後の内容は下記のとおりです。'], cancelled: ['ご予約をキャンセルしました', '下記のご予約をキャンセルしました。'] };

/* お客様・店舗への通知と、前日18時のリマインド予約。失敗しても予約は残し、店舗画面に印を出す */
async function notify(env, db, b, kind, { customer = true, shop = true } = {}) {
  const errs = [];
  if (!mailReady(env)) errs.push('メール未設定');
  else {
    const room = await db.prepare('SELECT name FROM rooms WHERE id=?').bind(b.room).first();
    const [title, lead] = HEAD[kind];
    if (customer && b.mail) await send(env, b.mail, `【NOABOX町田】${title}`, `${b.name} 様\n\n${lead}\n\n${detail(b, room)}${kind === 'cancelled' ? '\n\neスポーツステーションNOABOX町田' : FOOT(env)}`).catch(e => { console.error('mail customer', e.message); errs.push('お客様宛メールの送信に失敗'); });
    if (shop && env.SHOP_MAIL) await send(env, env.SHOP_MAIL, `【予約${{ created: '受付', changed: '変更', cancelled: 'キャンセル' }[kind]}】${jd(b.date)} ${hm(b.s)} ${room.name}`, `${detail(b, room)}\n名前：${b.name}\n電話：${b.tel}\nメール：${b.mail}\n要望：${b.note || 'なし'}`).catch(e => { console.error('mail shop', e.message); errs.push('店舗宛メールの送信に失敗'); });
    await remind(env, db, b, room).catch(e => { console.error('mail reminder', e.message); errs.push('リマインドの設定に失敗'); });
  }
  await db.prepare('UPDATE bookings SET mail_err=? WHERE id=?').bind(b.mail || kind === 'created' ? errs.join('、') : '', b.id).run();
}
async function remind(env, db, b, room) {
  const old = (await db.prepare('SELECT reminder FROM bookings WHERE id=?').bind(b.id).first())?.reminder;
  if (old) {
    await db.prepare(`UPDATE bookings SET reminder='' WHERE id=?`).bind(b.id).run();
    await resend(env, `/emails/${old}/cancel`).catch(e => { if (!/ 4\d\d$/.test(e.message)) throw e; }); // 送信済みなら取り消し不要
  }
  const at = startMs(addDays(b.date, -1), 18 * 60);
  if (b.st !== 'booked' || !b.mail || at < Date.now() + 10 * 6e4 || at > Date.now() + 29.9 * DAY) return;
  const r = await send(env, b.mail, '【NOABOX町田】明日のご予約のお知らせ', `${b.name} 様\n\n明日のご予約をお知らせします。\nご来店をお待ちしております。\n\n${detail(b, room)}${FOOT(env)}`, at);
  await db.prepare('UPDATE bookings SET reminder=? WHERE id=?').bind(r.id || '', b.id).run();
}

/* ---------- お客様用 ---------- */
const pub = b => ({ id: b.id, room: b.room, date: b.date, s: b.s, h: b.h, num: b.num, price: b.price, st: b.st, open: b.st === 'booked' && startMs(b.date, b.s) > Date.now() });
async function own(ctx, d) {
  await limit(ctx, 'look', 20, 15);
  const b = await getB(ctx.env.DB, line(d.id, 20).toUpperCase());
  if (!b || b.src === 'block' || !digits(d.tel) || digits(d.tel) !== b.tel) throw new Err('一致する予約がありません。予約番号と電話番号を確認してください。', 404);
  return b;
}
const mustOpen = b => { if (!pub(b).open) throw new Err('この予約は変更・キャンセルできません。お電話でお問い合わせください。', 409); };

const PUBLIC = {
  'GET config': async ({ env }) => config(env.DB),
  'GET busy': async ({ env }, _, q) => {
    const t = today(), r = await env.DB.prepare(`SELECT id,date,s,h FROM bookings WHERE room=? AND date>=? AND date<=? AND st<>'cancelled'`).bind(q.get('room') || '', t, addDays(t, 366)).all();
    return { busy: r.results.map(b => [b.date, b.s, b.h]) }; // 個人情報は返さない
  },
  'POST book': async (ctx, d) => {
    const db = ctx.env.DB;
    if (d.website) throw new Err('送信できませんでした。'); // 自動投稿よけの隠し項目
    const b = { id: newCode(), req: line(d.req, 60), room: line(d.room, 20), date: d.date, s: d.s, h: d.h, name: line(d.name, 60), tel: digits(d.tel), mail: line(d.mail, 121), num: d.num, note: text(d.note, 500), memo: '', src: 'web', st: 'booked' };
    if (!/^[\w-]{16,60}$/.test(b.req)) throw new Err('画面を読み込み直してください。');
    const same = await db.prepare('SELECT * FROM bookings WHERE req=?').bind(b.req).first();
    if (same) return { booking: pub(same) }; // 通信の再送で二重に登録しない
    await limit(ctx, 'book', 10, 60);
    if (!b.name) throw new Err('お名前を入力してください。');
    if (!/^0\d{9,10}$/.test(b.tel)) throw new Err('電話番号を10〜11桁で入力してください。');
    if (!isMail(b.mail)) throw new Err('メールアドレスを確認してください。');
    if (d.agree !== true) throw new Err('個人情報の取り扱いへの同意が必要です。');
    const c = await config(db), menu = c.menus.find(m => m.room === b.room && m.h === b.h);
    if (!menu) throw new Err('利用時間を選んでください。');
    const room = checkSlot(c, b);
    if (!isInt(b.num, 1, room.cap)) throw new Err('人数を選んでください。');
    b.price = menu.price;
    const n = await db.prepare(`SELECT COUNT(*) n FROM bookings WHERE tel=? AND st='booked' AND date>=?`).bind(b.tel, c.today).first();
    if (n.n >= 5) throw new Err('ネットで同時に取れる予約は5件までです。追加はお電話でご相談ください。');
    if (!await insert(db, b)) throw new Err(TAKEN, 409);
    ctx.waitUntil(notify(ctx.env, db, b, 'created'));
    return { booking: pub(b), mail: mailReady(ctx.env) };
  },
  /* Googleカレンダー連携。合言葉を持つ相手にだけ返す。電話番号とメールは渡さない */
  'GET calendar': async ctx => {
    const { env } = ctx, key = env.CALENDAR_TOKEN || '';
    if (key.length < 32) throw new Err('カレンダー連携は未設定です。', 503);
    if (await sha('c|' + (ctx.request.headers.get('authorization') || '')) !== await sha('c|Bearer ' + key)) { await limit(ctx, 'cal', 20, 15); throw new Err('合言葉が違います。', 401); }
    const t = today(), end = addDays(t, 366);
    const r = await env.DB.prepare(`SELECT b.id,b.date,b.s,b.h,b.name,b.num,b.note,b.memo,b.src,b.st,b.room,r.name rn FROM bookings b JOIN rooms r ON r.id=b.room WHERE b.date>=? AND b.date<? AND b.st<>'cancelled' ORDER BY b.date,b.s,b.room`).bind(t, end).all();
    return { from: startMs(t, 0), to: startMs(end, 0), list: r.results.map(b => ({ id: b.id, room: b.room, start: startMs(b.date, b.s), end: startMs(b.date, b.s + b.h * 60), block: b.src === 'block',
      title: b.src === 'block' ? `【利用停止】${b.rn}` : `${b.st === 'booked' ? '' : `【${ST[b.st]}】`}${b.rn} ${b.name}様`,
      text: b.src === 'block' ? b.memo : `予約番号：${b.id}\n利用時間：${b.h}時間\n人数：${b.num}人\n受付：${SRC[b.src]}${b.note ? `\n要望：${b.note}` : ''}${b.memo ? `\n店舗メモ：${b.memo}` : ''}` })) };
  },
  'POST lookup': async (ctx, d) => ({ booking: pub(await own(ctx, d)) }),
  'POST change': async (ctx, d) => {
    const db = ctx.env.DB, b = await own(ctx, d); mustOpen(b);
    const n = { ...b, date: d.date, s: d.s }; checkSlot(await config(db), n);
    const r = await db.prepare(`UPDATE bookings SET date=?,s=?,updated=? WHERE id=? AND st='booked' AND date=? AND s=? AND ${FREE}`).bind(n.date, n.s, Date.now(), b.id, b.date, b.s, ...freeArgs(n)).run();
    if (!r.meta.changes) throw new Err(TAKEN, 409);
    ctx.waitUntil(notify(ctx.env, db, n, 'changed'));
    return { booking: pub(n), mail: mailReady(ctx.env) };
  },
  'POST cancel': async (ctx, d) => {
    const db = ctx.env.DB, b = await own(ctx, d); mustOpen(b);
    const r = await db.prepare(`UPDATE bookings SET st='cancelled',updated=? WHERE id=? AND st='booked'`).bind(Date.now(), b.id).run();
    if (!r.meta.changes) throw new Err('この予約はすでに変更されています。', 409);
    b.st = 'cancelled'; ctx.waitUntil(notify(ctx.env, db, b, 'cancelled'));
    return { booking: pub(b) };
  },
};

/* ---------- 店舗用 ---------- */
const HOURS12 = 12 * 36e5;
const pwOf = env => { const p = env.ADMIN_PASSWORD; if (!p || p.length < 12) throw new Err('店舗用パスワードが未設定です。Cloudflareで ADMIN_PASSWORD（12文字以上）を登録してください。', 503); return p; };
const cookie = (v, age) => ({ 'set-cookie': `__Host-noabox=${v}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict` });
const token = req => (req.headers.get('cookie') || '').match(/(?:^|; )__Host-noabox=([\w-]{40,64})/)?.[1];
async function staff(ctx) {
  const t = token(ctx.request), pw = pwOf(ctx.env);
  if (t) {
    const s = await ctx.env.DB.prepare('SELECT pw FROM sessions WHERE id=? AND exp>?').bind(await sha(t), Date.now()).first();
    if (s && s.pw === await sha(t + '|' + pw)) return; // パスワードを変えると全員ログアウトになる
  }
  throw new Err('ログインしてください。', 401);
}
const month = m => { if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m || '')) throw new Err('月を選んでください。'); return m; };
const COLS = 'id,room,date,s,h,name,tel,mail,num,note,memo,src,st,price,mail_err';

const ADMIN = {
  'GET me': async ({ env }) => ({ ...await config(env.DB), ready: { mail: !!env.RESEND_API_KEY, from: !!env.MAIL_FROM, shop: !!env.SHOP_MAIL, url: !!env.SITE_URL } }),
  'GET day': async ({ env }, _, q) => { const d = q.get('date'); if (!isDate(d)) throw new Err('日付を選んでください。'); return { list: (await env.DB.prepare(`SELECT ${COLS} FROM bookings WHERE date=? ORDER BY s,room`).bind(d).all()).results }; },
  'GET month': async ({ env }, _, q) => ({ list: (await env.DB.prepare(`SELECT ${COLS} FROM bookings WHERE date LIKE ? AND src<>'block' ORDER BY date,s`).bind(month(q.get('m')) + '-%').all()).results }),
  'GET alerts': async ({ env }) => ({ list: (await env.DB.prepare(`SELECT id,date,s,name,mail_err FROM bookings WHERE mail_err<>'' AND st IN ('booked','cancelled') AND date>=? ORDER BY date,s LIMIT 20`).bind(today()).all()).results }),
  'GET customers': async ({ env }, _, q) => {
    const k = line(q.get('q'), 40).replace(/[\s\-%_]/g, ''), t = digits(k);
    const r = await env.DB.prepare(`SELECT tel,name,MAX(date) latest,SUM(st='visited') n,SUM(CASE WHEN st='visited' THEN price ELSE 0 END) y,SUM(st='noshow') ns FROM bookings WHERE src<>'block' AND name<>'' AND (REPLACE(REPLACE(name,' ',''),'　','') LIKE ? OR (?<>'' AND tel LIKE ?)) GROUP BY CASE WHEN tel='' THEN id ELSE tel END ORDER BY y DESC,latest DESC LIMIT 200`).bind(`%${k}%`, t, `%${t}%`).all();
    return { list: r.results };
  },
  'POST save': async (ctx, d) => {
    const db = ctx.env.DB, old = d.id ? await getB(db, line(d.id, 20)) : null;
    if (d.id && !old) throw new Err('予約が見つかりません。', 404);
    const block = d.src === 'block';
    const b = { id: old?.id || newCode(), req: null, room: line(d.room, 20), date: d.date, s: d.s, h: d.h, name: line(d.name, 60), tel: digits(d.tel), mail: line(d.mail, 121), num: d.num, note: old?.note || '', memo: text(d.memo, 500), src: d.src, st: d.st, price: block ? 0 : d.price };
    if (!SRC[b.src] || !ST[b.st]) throw new Err('受付方法と状態を選んでください。');
    if (!isInt(b.h, 1, 24)) throw new Err('利用時間を選んでください。');
    if (!block && !b.name) throw new Err('名前を入力してください。');
    if (b.tel && !/^0\d{9,10}$/.test(b.tel)) throw new Err('電話番号を10〜11桁で入力してください。');
    if (b.mail && !isMail(b.mail)) throw new Err('メールアドレスを確認してください。');
    if (!isInt(b.price, 0, 9999999)) throw new Err('料金を0以上の整数で入力してください。');
    if (!isInt(b.num, 0, 99)) throw new Err('人数を確認してください。');
    const moved = !old || ['room', 'date', 's', 'h'].some(k => old[k] !== b[k]);
    if (moved && b.st !== 'cancelled') checkSlot(await config(db), b, true);
    if (!old) { if (!await insert(db, b)) throw new Err(TAKEN, 409); }
    else {
      const r = await db.prepare(`UPDATE bookings SET room=?,date=?,s=?,h=?,name=?,tel=?,mail=?,num=?,memo=?,src=?,st=?,price=?,updated=? WHERE id=? AND updated=? AND (?='cancelled' OR ${FREE})`)
        .bind(b.room, b.date, b.s, b.h, b.name, b.tel, b.mail, b.num, b.memo, b.src, b.st, b.price, Math.max(Date.now(), old.updated + 1), b.id, old.updated, b.st, ...freeArgs(b)).run();
      if (!r.meta.changes) throw new Err('保存できません。ほかの予約と重なっているか、別の端末で変更されました。', 409);
    }
    if (!block) {
      const kind = !old ? 'created' : b.st === 'cancelled' && old.st !== 'cancelled' ? 'cancelled' : 'changed';
      if (d.notify === true && b.mail && ['booked', 'cancelled'].includes(b.st)) ctx.waitUntil(notify(ctx.env, db, b, kind, { shop: false }));
      else if (mailReady(ctx.env)) ctx.waitUntil((async () => remind(ctx.env, db, b, await db.prepare('SELECT name FROM rooms WHERE id=?').bind(b.room).first()))().catch(e => console.error('mail reminder', e.message)));
    }
    return { id: b.id };
  },
  'POST visited': async ({ env }, d) => { const r = await env.DB.prepare(`UPDATE bookings SET st='visited',updated=? WHERE id=? AND st='booked' AND src<>'block'`).bind(Date.now(), line(d.id, 20)).run(); if (!r.meta.changes) throw new Err('この予約はすでに変更されています。', 409); return { ok: true }; },
  'POST resend': async ({ env }, d) => {
    const b = await getB(env.DB, line(d.id, 20)); if (!b) throw new Err('予約が見つかりません。', 404);
    if (!mailReady(env)) throw new Err('メールの設定がまだ終わっていません。');
    if (!b.mail || !['booked', 'cancelled'].includes(b.st)) throw new Err('この予約には送れません。');
    await notify(env, env.DB, b, b.st === 'cancelled' ? 'cancelled' : 'created', { shop: false });
    if ((await getB(env.DB, b.id)).mail_err) throw new Err('送信できませんでした。Resendの設定を確認してください。', 502);
    return { ok: true };
  },
  'POST dismiss': async ({ env }, d) => { await env.DB.prepare(`UPDATE bookings SET mail_err='' WHERE id=?`).bind(line(d.id, 20)).run(); return { ok: true }; },
  'POST testmail': async ({ env }) => {
    if (!mailReady(env) || !env.SHOP_MAIL) throw new Err('RESEND_API_KEY、MAIL_FROM、SHOP_MAIL を登録し、再デプロイしてください。');
    await send(env, env.SHOP_MAIL, '【NOABOX予約】テストメール', '予約システムからのテストメールです。\nこのメールが届けば、送信の設定は完了です。').catch(e => { console.error('mail test', e.message); throw new Err('送信できませんでした。Resendのドメイン認証とAPIキーを確認してください。', 502); });
    return { ok: true };
  },
  'POST settings': async ({ env }, d) => {
    const db = env.DB, c = await config(db), q = [];
    if (d.price) { if (!c.menus.some(m => m.room === d.price.room && m.h === d.price.h) || !isInt(d.price.v, 0, 9999999)) throw new Err('料金を0以上の整数で入力してください。'); q.push(db.prepare('UPDATE menus SET price=? WHERE room=? AND h=?').bind(d.price.v, d.price.room, d.price.h)); }
    if (d.online) { if (!c.rooms.some(r => r.id === d.online.room)) throw new Err('部屋を選んでください。'); q.push(db.prepare('UPDATE rooms SET online=? WHERE id=?').bind(d.online.v ? 1 : 0, d.online.room)); }
    if (d.hours) { const { wd, open, close } = d.hours; if (!isInt(wd, 0, 6) || !isInt(open, 0, 1440) || !isInt(close, 0, 1440) || close <= open) throw new Err('閉店は開店より後の時刻にしてください。'); q.push(db.prepare('UPDATE hours SET open=?,close=? WHERE wd=?').bind(open, close, wd)); }
    if ('lead' in d) { if (!isInt(d.lead, 0, 72)) throw new Err('受付締切は0〜72時間で入力してください。'); q.push(db.prepare(`UPDATE settings SET v=? WHERE k='lead'`).bind(String(d.lead))); }
    if ('days' in d) { if (!isInt(d.days, 1, 180)) throw new Err('受付期間は1〜180日で入力してください。'); q.push(db.prepare(`UPDATE settings SET v=? WHERE k='days'`).bind(String(d.days))); }
    let hit = 0;
    if (d.close) { if (!isDate(d.close)) throw new Err('日付を選んでください。'); q.push(db.prepare('INSERT OR IGNORE INTO closed VALUES (?)').bind(d.close)); hit = (await db.prepare(`SELECT COUNT(*) n FROM bookings WHERE date=? AND st='booked' AND src<>'block'`).bind(d.close).first()).n; }
    if (d.reopen) q.push(db.prepare('DELETE FROM closed WHERE date=?').bind(line(d.reopen, 10)));
    if (!q.length) throw new Err('変更する内容がありません。');
    await db.batch(q); return { ...await config(db), hit };
  },
  /* 古い予約の個人情報だけを消す（日時・料金は集計用に残る） */
  'POST forget': async ({ env }, d) => {
    if (!isInt(d.years, 1, 5)) throw new Err('期間を選んでください。');
    const r = await env.DB.prepare(`UPDATE bookings SET name='',tel='',mail='',note='',memo='',mail_err='' WHERE date<? AND src<>'block' AND name<>''`).bind(addDays(today(), -365 * d.years)).run();
    return { n: r.meta.changes };
  },
  'GET csv': async ({ env }, _, q) => {
    const m = q.get('m'), r = await (m ? env.DB.prepare('SELECT * FROM bookings WHERE date LIKE ? ORDER BY date,s').bind(month(m) + '-%') : env.DB.prepare('SELECT * FROM bookings ORDER BY date,s')).all();
    const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
    const rows = [['予約番号', '日付', '開始', '終了', '利用時間', '部屋', '名前', '電話番号', 'メール', '人数', '料金', '受付', '状態', '要望', 'メモ', '受付日時'], ...r.results.map(b => [b.id, b.date, hm(b.s), hm(b.s + b.h * 60), b.h, b.room === 'r3' ? '3人用個室' : '5人用個室', b.name, b.tel, b.mail, b.num, b.price, SRC[b.src], ST[b.st], b.note, b.memo, new Date(b.created + JST).toISOString().slice(0, 16).replace('T', ' ')])];
    return new Response('\ufeff' + rows.map(x => x.map(cell).join(',')).join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="noabox-${m || 'all'}-${today()}.csv"` } });
  },
};

async function login(ctx, d) {
  const pw = pwOf(ctx.env), db = ctx.env.DB;
  await limit(ctx, 'login', 10, 15);
  if (await sha('p|' + String(d.password ?? '')) !== await sha('p|' + pw)) throw new Err('パスワードが違います。', 401);
  const t = random(48, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_');
  await db.batch([db.prepare('DELETE FROM sessions WHERE exp<?').bind(Date.now()), db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await sha(t), await sha(t + '|' + pw), Date.now() + HOURS12)]);
  return json({ ok: true }, 200, cookie(t, HOURS12 / 1000));
}

/* ---------- 振り分け ---------- */
async function route(ctx) {
  const { request: req, env } = ctx, url = new URL(req.url), parts = ctx.params.path || [], m = req.method;
  let d = {};
  if (m === 'POST') {
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Err('送信形式が正しくありません。', 415);
    const o = req.headers.get('origin'); if (o && o !== url.origin) throw new Err('送信元が正しくありません。', 403);
    const raw = await req.text(); if (raw.length > 10000) throw new Err('入力が長すぎます。', 413);
    try { d = JSON.parse(raw); } catch { } if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Err('送信内容を読み取れませんでした。');
  } else if (m !== 'GET') throw new Err('対応していない操作です。', 405);

  let f;
  if (parts[0] === 'admin' && parts.length === 2) {
    if (m === 'POST' && parts[1] === 'login') return login(ctx, d);
    if (m === 'POST' && parts[1] === 'logout') { const t = token(req); if (t) await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(await sha(t)).run(); return json({ ok: true }, 200, cookie('', 0)); }
    await staff(ctx); f = Object.hasOwn(ADMIN, `${m} ${parts[1]}`) && ADMIN[`${m} ${parts[1]}`];
  } else if (parts.length === 1) f = Object.hasOwn(PUBLIC, `${m} ${parts[0]}`) && PUBLIC[`${m} ${parts[0]}`];
  if (!f) throw new Err('見つかりません。', 404);
  const r = await f(ctx, d, url.searchParams);
  return r instanceof Response ? r : json(r);
}

export async function onRequest(ctx) {
  try {
    if (!ctx.env.DB) throw new Err('準備中です。データベース（DB）が接続されていません。', 503);
    const again = ctx.request.clone();
    try { return await route(ctx); }
    catch (e) { // 初回だけ表を作ってやり直す
      if (!/no such table/i.test(e.message || '')) throw e;
      await setup(ctx.env.DB);
      return await route({ request: again, env: ctx.env, params: ctx.params, waitUntil: p => ctx.waitUntil(p) });
    }
  } catch (e) {
    if (e instanceof Err) return json({ error: e.message }, e.status);
    console.error(e.stack || e.message);
    return json({ error: 'エラーが発生しました。時間をおいてお試しいただくか、お電話でご連絡ください。' }, 500);
  }
}
