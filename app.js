import { $, esc, WD, today, add, wd, startMs, hm, yen, jd, when, btn, toast, api } from '/lib.js';
let C, busy = [];
/* 部屋の写真。差し替えるときは public/img の同じ名前のファイルを置き換える */
const PHOTO = { r3: ['room3', 'モニターとゲーミングPCが3席並ぶ3人用個室'], r5: ['room5', 'モニターとゲーミングPCが5席並ぶ5人用個室'] };
const photo = (id, sizes, alt = true) => PHOTO[id] ? `<img src="/img/${PHOTO[id][0]}.webp" srcset="/img/${PHOTO[id][0]}-600.webp 600w, /img/${PHOTO[id][0]}.webp 1200w" sizes="${sizes}" width="1200" height="800" alt="${alt ? PHOTO[id][1] : ''}">` : '';
const U = { room: '', h: 3, date: today(), s: null, f: {}, look: {}, found: null, lerr: '', move: null, done: null, err: '', ask: false, wait: false };
const newReq = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
let req = newReq();
const room = i => C.rooms.find(r => r.id === i), price = (r, h) => C.menus.find(m => m.room === r && m.h === h)?.price;

function why(date, s, h, list = busy) {
  const [o, c] = C.hours[wd(date)];
  if (C.closed.includes(date) || s < o || s + h * 60 > c) return '休業';
  const mv = U.move; // 変更中は、自分の予約枠を空きとして扱う
  if (list.some(([d, bs, bh]) => d === date && bs < s + h * 60 && s < bs + bh * 60 && !(mv && mv.date === d && mv.s === bs && mv.h === bh))) return '予約あり';
  return startMs(date, s) - Date.now() < C.lead * 36e5 ? '受付終了' : '';
}
/* 部屋ごとの「次の空き」。写真の上に出し、押すとその日時へ進む */
let next = [];
async function findNext() {
  next = (await Promise.all(C.rooms.filter(r => r.online).map(async r => {
    const h = C.menus.find(m => m.room === r.id).h, list = (await api('busy?room=' + encodeURIComponent(r.id))).busy;
    for (let i = 0; i < C.days; i++) { const d = add(today(), i), [o, c] = C.hours[wd(d)]; for (let s = Math.ceil(o / 30) * 30; s + h * 60 <= c; s += 30) if (!why(d, s, h, list)) return { r, h, d, s }; }
  }))).filter(Boolean);
  $('next').innerHTML = next.map((n, i) => `<button type="button" class="${n.r.id}" data-a="jump" data-v="${i}"><i aria-hidden="true"></i><span>${esc(n.r.name)}<b>${n.d === today() ? '今日' : n.d === add(today(), 1) ? '明日' : jd(n.d)} ${hm(n.s)}から空き</b></span></button>`).join('');
}
function steps() {
  const at = U.done ? 4 : U.s !== null ? 3 : 2, n = $('steps'); n.hidden = !!U.move || !C.rooms.some(r => r.online); n.style.setProperty('--p', (at - 1) / 3);
  n.querySelectorAll('li').forEach((li, i) => { li.className = i + 1 < at || at === 4 ? 'ok' : i + 1 === at ? 'cur' : ''; if (i + 1 === at) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
}
async function load() { busy = (await api('busy?room=' + encodeURIComponent(U.room))).busy; }

function view() {
  if (U.done) { const b = U.done; return `<section class="sum done ${b.room}"><div class="pic">${photo(b.room, '(max-width:1080px) 100vw, 1000px', false)}<svg viewBox="0 0 100 100" aria-hidden="true"><path pathLength="100" d="M50 6 L88 28 L88 72 L50 94 L12 72 L12 28 Z"/><path class="tick" pathLength="100" d="M31 51 L45 65 L70 37"/></svg></div><h2>${b.moved ? '日時を変更しました' : '予約が完了しました'}</h2><p>予約番号 <strong>${esc(b.id)}</strong></p><p>${esc(room(b.room).name)}・${b.h}時間<br>${when(b)}<br>${yen(b.price)}（店頭払い）</p><p class="sub">変更やキャンセルには、予約番号と電話番号が必要です。${b.mail ? '<span class="nb">確認メールもお送りします。</span>' : '<span class="nb">この画面を保存してください。</span>'}</p><div class="row">${btn('restart', '続けて予約する', '', 'go')}${btn('see', 'この予約を変更・キャンセルする')}</div></section>`; }
  const r = room(U.room), mv = U.move, days = Array.from({ length: C.days }, (_, i) => add(today(), i));
  let sl = '';
  if (C.closed.includes(U.date)) sl = '<p>この日は休業日です。別の日を選んでください。</p>';
  else if (r) {
    const [o, c] = C.hours[wd(U.date)]; let n = 0;
    for (let s = Math.ceil(o / 30) * 30; s + U.h * 60 <= c; s += 30) { const w = why(U.date, s, U.h); if (w === '受付終了') continue; if (!w) n++; sl += `<button type="button" class="slot" data-a="slot" data-v="${s}" ${w ? 'disabled' : ''} aria-pressed="${U.s === s}">${hm(s)}<small>${w || '空き'}</small></button>`; }
    sl = (n ? '' : '<p>この日の空きはありません。別の日か利用時間を選んでください。</p>') + `<div class="slots ${U.fx ? 'fx' : ''}">${sl}</div>`;
  }
  const noRoom = !C.rooms.some(x => x.online);
  return `${mv ? `<section class="sum"><h2>日時の変更</h2><p>今の予約：${esc(r.name)}・${mv.h}時間 <span class="nb">${when(mv)}</span></p><div>${btn('stopmove', '変更をやめる')}</div></section>` : noRoom ? '<section class="sum"><p>現在、ネット予約の受付を止めています。お電話でお問い合わせください。</p></section>' : `
  <section><h2>部屋を選ぶ</h2><div class="rooms">${C.rooms.map(x => `<button type="button" class="room ${x.id}" data-a="room" data-v="${x.id}" aria-pressed="${x.id === U.room}" ${x.online ? '' : 'disabled'}>${photo(x.id, '(max-width:700px) 50vw, 520px')}<span class="cap"><b>${esc(x.name)}</b><small class="spec">${x.online ? `${esc(x.spec)}搭載PC <span class="nb">${x.cap}台</span>` : 'ネット受付を停止中'}</small><small class="from">${yen(Math.min(...C.menus.filter(m => m.room === x.id).map(m => m.price)))}〜</small><small>${x.cap}人なら <span class="nb">1人 約${yen(Math.round(Math.min(...C.menus.filter(m => m.room === x.id).map(m => m.price)) / x.cap))}〜</span></small></span></button>`).join('')}</div></section>
  <section class="${r.id}"><h2>利用時間</h2><div class="opts">${C.menus.filter(m => m.room === r.id).map(m => `<button type="button" class="opt" data-a="len" data-v="${m.h}" aria-pressed="${m.h === U.h}">${m.h}時間<b>${yen(m.price)}</b></button>`).join('')}</div></section>`}
  ${mv || !noRoom ? `<section class="${r.id}"><h2>${jd(U.date)}</h2><div class="days" id="days">${days.map(d => `<button type="button" class="day" data-a="date" data-v="${d}" aria-pressed="${d === U.date}" aria-label="${jd(d)}"><small>${+d.slice(5, 7)}月</small><b>${+d.slice(8)}</b><small>${C.closed.includes(d) ? '休業' : WD[wd(d)]}</small></button>`).join('')}</div>${sl}<p class="sub">ネット受付は、開始時刻の${C.lead}時間前までです。</p></section>` : ''}
  ${U.err ? `<p class="err" role="alert">${esc(U.err)}</p>` : ''}
  ${U.s !== null ? `<section id="fsec"><div class="sum"><strong>${esc(r.name)}・${U.h}時間</strong><p>${when({ date: U.date, s: U.s, h: U.h })}</p><p>${yen(mv ? mv.price : price(r.id, U.h))}（店頭払い）</p></div>
  ${mv ? `<div>${btn('domove', 'この日時に変更する', U.wait ? 'disabled' : '', 'go')}</div>` : `<form id="bf" style="display:grid;gap:16px" novalidate><h2>予約する人の情報</h2><div class="two">
  <label>お名前<input id="f-name" data-f="name" autocomplete="name" maxlength="60" value="${esc(U.f.name)}"></label>
  <label>電話番号<input id="f-tel" data-f="tel" type="tel" autocomplete="tel" maxlength="20" value="${esc(U.f.tel)}"></label>
  <label>メールアドレス<input id="f-mail" data-f="mail" type="email" autocomplete="email" maxlength="120" value="${esc(U.f.mail)}"></label>
  <label>人数<select id="f-num" data-f="num">${Array.from({ length: r.cap }, (_, i) => `<option value="${i + 1}" ${+(U.f.num || r.cap) === i + 1 ? 'selected' : ''}>${i + 1}人</option>`).join('')}</select></label></div>
  <label>ご要望（任意）<textarea id="f-note" data-f="note" rows="2" maxlength="500">${esc(U.f.note)}</textarea></label>
  <div class="hp" aria-hidden="true"><label>入力しないでください<input id="f-web" data-f="website" tabindex="-1" autocomplete="off"></label></div>
  <label class="check"><input id="f-agree" type="checkbox" ${U.f.agree ? 'checked' : ''}><span><a href="/privacy" target="_blank" rel="noopener">個人情報の取り扱い</a>に同意する</span></label>
  <p class="err" id="ferr" role="alert"></p><div><button class="go" id="fgo">予約を確定する</button></div></form>`}</section>` : ''}
  ${mv ? '' : `<section style="border-top:1px solid var(--line);padding-top:28px"><h2>予約の確認・変更・キャンセル</h2><form id="lf" class="two" style="align-items:end"><label>予約番号<input id="l-id" data-l="id" autocomplete="off" autocapitalize="characters" value="${esc(U.look.id)}"></label><label>電話番号<input id="l-tel" data-l="tel" type="tel" autocomplete="tel" value="${esc(U.look.tel)}"></label><div><button>予約を探す</button></div></form>${found()}</section>`}`;
}
const STL = { booked: '予約中', visited: '来店済', cancelled: 'キャンセル済み', noshow: '終了' };
function found() {
  if (U.lerr) return `<p class="err" role="alert">${esc(U.lerr)}</p>`; const b = U.found; if (!b) return '';
  return `<div class="sum"><strong>${esc(room(b.room).name)}・${b.h}時間</strong><p>${when(b)}</p><p>状態：${STL[b.st]}</p>${b.open ? `<div class="row" style="margin-top:10px">${btn('move', '日時を変更する')}${U.ask ? btn('cancel', 'キャンセルを確定する', '', 'go') + btn('noask', 'やめる') : btn('ask', 'キャンセルする')}</div>` : '<p class="sub">この予約はネットでは変更できません。</p>'}</div>`;
}
function render(to) { const x = $('days')?.scrollLeft || 0; $('app').innerHTML = view(); U.fx = false; steps(); if ($('days')) $('days').scrollLeft = x; if (to) $(to)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
const clear = (m = '') => { U.s = null; U.err = m; };

const A = {
  jump: async v => { const n = next[v]; Object.assign(U, { done: null, move: null, room: n.r.id, h: n.h, date: n.d }); clear(); delete U.f.num; await load(); if (!why(n.d, n.s, n.h)) U.s = n.s; else U.err = 'この時間はちょうど埋まりました。別の時間を選んでください。'; findNext().catch(() => { }); return 'fsec'; },
  room: async v => { U.fx = true; U.room = v; clear(); delete U.f.num; if (!price(v, U.h)) U.h = C.menus.find(m => m.room === v).h; await load(); },
  len: v => { U.fx = true; U.h = +v; clear(); }, date: v => { U.fx = true; U.date = v; clear(); }, slot: v => { U.s = +v; U.err = ''; return 'fsec'; },
  restart: async () => { U.done = null; clear(); await load(); return 'top'; },
  see: async () => { U.done = null; U.lerr = ''; U.ask = false; clear(); await load(); return 'lf'; },
  move: async () => { const b = U.found; Object.assign(U, { move: b, room: b.room, h: b.h, date: b.date < today() ? today() : b.date }); clear(); await load(); return 'top'; },
  stopmove: async () => { U.move = null; await home(); return 'top'; },
  domove: async () => {
    if (U.wait) return; U.wait = true; render();
    try { const r = await api('change', { ...U.look, date: U.date, s: U.s }); Object.assign(U, { done: { ...r.booking, moved: true, mail: r.mail }, found: r.booking, move: null }); clear(); return 'top'; }
    catch (e) { clear(e.message); await load().catch(() => { }); } finally { U.wait = false; }
  },
  ask: () => { U.ask = true; }, noask: () => { U.ask = false; },
  cancel: async () => { if (U.wait) return; U.wait = true; try { U.found = (await api('cancel', U.look)).booking; toast('キャンセルしました'); await load().catch(() => { }); } catch (e) { U.lerr = e.message; } finally { U.wait = false; U.ask = false; } },
};
async function home() { if (!room(U.room)?.online) U.room = (C.rooms.find(r => r.online && r.id === 'r5') || C.rooms.find(r => r.online) || C.rooms[0]).id; clear(); await load(); }
const go = r => { render(r === 'top' ? '' : r); if (r === 'top') scrollTo(0, 0); };
document.addEventListener('click', async e => { const b = e.target.closest('[data-a]'); if (!b) return; try { go(await A[b.dataset.a](b.dataset.v)); } catch (x) { U.err = x.message; go(); } });
document.addEventListener('input', e => { const t = e.target; if (t.dataset.f) U.f[t.dataset.f] = t.value; if (t.dataset.l) U.look[t.dataset.l] = t.value; if (t.id === 'f-agree') U.f.agree = t.checked; });
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'lf') { U.lerr = ''; U.found = null; U.ask = false; try { U.found = (await api('lookup', U.look)).booking; } catch (x) { U.lerr = x.message; } return render('lf'); }
  if (e.target.id !== 'bf') return;
  const f = U.f, E = m => { $('ferr').textContent = m; };
  if (!f.name?.trim()) return E('お名前を入力してください。'); if (!f.tel?.trim()) return E('電話番号を入力してください。'); if (!f.mail?.trim()) return E('メールアドレスを入力してください。'); if (!f.agree) return E('個人情報の取り扱いへの同意が必要です。');
  const g = $('fgo'); g.disabled = true; g.textContent = '送信しています'; E('');
  try {
    const r = await api('book', { req, room: U.room, h: U.h, date: U.date, s: U.s, name: f.name, tel: f.tel, mail: f.mail, num: +(f.num || room(U.room).cap), note: f.note, website: f.website, agree: true });
    U.look = { id: r.booking.id, tel: f.tel }; U.done = { ...r.booking, mail: r.mail }; U.found = r.booking; U.f = {}; req = newReq(); clear(); go('top'); findNext().catch(() => { });
  } catch (x) { if (x.status === 409) { clear(x.message); await load().catch(() => { }); return render(); } g.disabled = false; g.textContent = '予約を確定する'; E(x.message); }
});
(async () => {
  try {
    C = await api('config'); U.h = C.menus[0].h; await home();
    for (let i = 0; i < C.days; i++) { const d = add(today(), i), [o, c] = C.hours[wd(d)]; let ok = false; for (let s = Math.ceil(o / 30) * 30; s + U.h * 60 <= c; s += 30) if (!why(d, s, U.h)) { ok = true; break; } if (ok) { U.date = d; break; } }
    $('app').classList.add('enter'); render(); setTimeout(() => $('app').classList.remove('enter'), 1500);
    findNext().catch(() => { });
  } catch (e) { $('app').innerHTML = `<section class="sum"><p>${esc(e.message)}</p></section>`; }
})();
