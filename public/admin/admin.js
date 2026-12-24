import { $, esc, WD, today, nowMin, add, wd, hm, yen, jd, btn, toast, api } from '/lib.js';
let C, L = [], M = [], AL = [];
const U = { tab: 'day', date: today(), mon: today().slice(0, 7), q: '', ask: false };
const SRC = { web: 'ネット', tel: '電話', shop: '店頭', block: '利用停止' }, ST = { booked: '予約', visited: '来店済', cancelled: 'キャンセル', noshow: '無断キャンセル' };
const room = i => C.rooms.find(r => r.id === i), live = b => b.st !== 'cancelled', blk = b => b.src === 'block';

function login(m = '') { $('root').innerHTML = `<form id="lg" class="login"><h1>NOABOX予約 店舗画面</h1><label>パスワード<input id="pw" type="password" autocomplete="current-password" required></label><p class="err" role="alert">${esc(m)}</p><button class="go">ログイン</button></form>`; $('pw').focus(); }
function shell() {
  const T = [['day', '予約表'], ['cust', '顧客'], ['sales', '売上'], ['set', '設定']];
  $('root').innerHTML = `<header class="top"><div><h1>NOABOX予約 店舗画面</h1>${btn('logout', 'ログアウト')}</div></header><main><div class="row"><div class="seg" role="group" aria-label="メニュー">${T.map(([k, l]) => `<button type="button" data-a="tab" data-v="${k}" aria-pressed="${U.tab === k}">${l}</button>`).join('')}</div></div>${({ day, cust, sales, set })[U.tab]()}</main>`;
}
async function draw() {
  if (U.tab === 'day') [L, AL] = await Promise.all([api('admin/day?date=' + U.date).then(r => r.list), api('admin/alerts').then(r => r.list)]);
  if (U.tab === 'sales') M = (await api('admin/month?m=' + U.mon)).list;
  shell(); if (U.tab === 'cust') await rows();
}
function day() {
  const h = C.hours[wd(U.date)], o = Math.min(h[0], ...L.filter(live).map(b => b.s)), c = Math.max(h[1], ...L.filter(live).map(b => b.s + b.h * 60)), w = c - o, n = nowMin(), act = L.filter(b => live(b) && !blk(b)), ax = [];
  for (let m = Math.ceil(o / 60) * 60; m < c; m += 60) ax.push(`<span style="left:${(m - o) / w * 100}%">${m / 60}時</span>`);
  return `${AL.length ? `<section class="alert"><b>メールが届いていない可能性があります</b>${AL.map(b => `<div class="row"><span>${jd(b.date)} ${hm(b.s)} ${esc(b.name)}：${esc(b.mail_err)}</span>${btn('resend', '再送する', `data-v="${b.id}"`)}${btn('dismiss', '連絡済みにする', `data-v="${b.id}"`)}</div>`).join('')}</section>` : ''}
  <section><div class="row"><h2 style="flex:1 1 200px">${jd(U.date)}${C.closed.includes(U.date) ? ' 休業日' : ''}</h2>${btn('go', '前日', 'data-v="-1"')}${btn('go', '今日', 'data-v="0"')}${btn('go', '翌日', 'data-v="1"')}<input id="adate" type="date" aria-label="日付を選ぶ" value="${U.date}" style="width:170px"></div>
  <p>予約${act.length}件・${yen(act.reduce((t, b) => t + b.price, 0))}</p>
  <div class="line"><div class="lane axr"><b></b><div class="ax">${ax.join('')}</div></div>${C.rooms.map(r => `<div class="lane ${r.id}"><b>${esc(r.name)}</b><div class="track" style="--w:${60 / w * 100}%">${L.filter(b => b.room === r.id && live(b)).map(b => `<button type="button" class="bk ${blk(b) ? 'block' : ''} ${b.st !== 'booked' ? 'done' : ''}" data-a="edit" data-v="${b.id}" style="left:${(b.s - o) / w * 100}%;width:calc(${b.h * 60 / w * 100}% - 2px)">${blk(b) ? '利用停止' : esc(b.name)}<br>${hm(b.s)}〜${hm(b.s + b.h * 60)}</button>`).join('')}${U.date === today() && n > o && n < c ? `<span class="now" style="left:${(n - o) / w * 100}%"></span>` : ''}</div></div>`).join('')}</div>
  <div>${btn('new', '予約・利用停止を追加', '', 'go')}</div></section>
  <section><h2>この日の一覧</h2>${L.length ? `<table class="stack"><thead><tr><th>時間</th><th>部屋</th><th>名前</th><th>電話番号</th><th>受付</th><th>状態</th><th></th></tr></thead><tbody>${L.map(b => `<tr><td data-l="時間">${hm(b.s)}〜${hm(b.s + b.h * 60)}</td><td data-l="部屋">${esc(room(b.room).name)}</td><td data-l="名前">${esc(b.name) || '—'}</td><td data-l="電話番号">${esc(b.tel) || '—'}</td><td data-l="受付">${SRC[b.src]}</td><td data-l="状態">${blk(b) && live(b) ? '—' : ST[b.st]}</td><td data-l="操作"><span class="row">${b.st === 'booked' && !blk(b) ? btn('visited', '来店済にする', `data-v="${b.id}"`) : ''}${btn('edit', '編集', `data-v="${b.id}"`)}</span></td></tr>`).join('')}</tbody></table>` : '<p>予約はまだありません。</p>'}</section>`;
}
const cust = () => `<section><h2>顧客一覧</h2><label>名前か電話番号で検索<input id="q" type="search" value="${esc(U.q)}"></label><table class="stack"><thead><tr><th>名前</th><th>電話番号</th><th class="num">来店</th><th class="num">利用額</th><th class="num">無断</th><th>最新の予約日</th></tr></thead><tbody id="cb"></tbody></table><p class="sub">利用額の多い順に200人まで表示します。</p></section>`;
let seq = 0;
async function rows() { const i = ++seq, r = await api('admin/customers?q=' + encodeURIComponent(U.q)); if (i !== seq || !$('cb')) return; $('cb').innerHTML = r.list.map(x => `<tr><td data-l="名前">${esc(x.name)}</td><td data-l="電話番号">${esc(x.tel) || '—'}</td><td data-l="来店" class="num">${x.n}回</td><td data-l="利用額" class="num">${yen(x.y)}</td><td data-l="無断" class="num">${x.ns}回</td><td data-l="最新の予約日">${jd(x.latest)}</td></tr>`).join('') || '<tr><td colspan="6">該当する人がいません。</td></tr>'; }
function sales() {
  const A = M.filter(live), S = l => l.reduce((t, b) => t + b.price, 0), by = s => M.filter(b => b.st === s), use = A.filter(b => b.st !== 'noshow'), mx = Math.max(1, ...C.rooms.map(r => S(use.filter(b => b.room === r.id)))), [y, m] = U.mon.split('-');
  return `<section><div class="row"><h2 style="flex:1 1 160px">${+y}年${+m}月</h2>${btn('mon', '前月', 'data-v="-1"')}${btn('mon', '翌月', 'data-v="1"')}</div><div class="big"><p>来店済の売上<b>${yen(S(by('visited')))}</b></p><p>来店済にしていない予約<b>${yen(S(by('booked')))}</b></p><p>予約件数<b>${A.length}件</b></p><p>キャンセル<b>${by('cancelled').length}件</b></p><p>無断キャンセル<b>${by('noshow').length}件</b></p></div></section>
  <section><h2>部屋別の金額</h2>${C.rooms.map(r => { const l = use.filter(b => b.room === r.id); return `<div class="${r.id}"><p>${esc(r.name)}　${yen(S(l))}・${l.length}件</p><div class="bar" style="width:${S(l) / mx * 100}%"></div></div>`; }).join('')}<p class="sub">来店済と予約中の合計です。</p><p><a href="/api/admin/csv?m=${U.mon}">この月の予約をCSVで保存</a></p></section>`;
}
function set() {
  const opt = v => Array.from({ length: 49 }, (_, i) => i * 30).map(m => `<option value="${m}" ${m === v ? 'selected' : ''}>${hm(m)}</option>`).join(''), R = C.ready;
  return `<section><h2>ネット予約の受付</h2>${C.rooms.map(r => `<label class="check"><input id="on-${r.id}" type="checkbox" data-on="${r.id}" ${r.online ? 'checked' : ''}><span>${esc(r.name)}をネットで受け付ける</span></label>`).join('')}<p class="sub">STORESと並行して使う間は、同じ部屋を両方で受け付けないでください。</p>
  <div class="two"><label>受付締切（開始の何時間前）<input id="lead" type="number" min="0" max="72" inputmode="numeric" value="${C.lead}"></label><label>受付期間（何日先まで）<input id="sdays" type="number" min="1" max="180" inputmode="numeric" value="${C.days}"></label></div></section>
  <section><h2>料金</h2><div class="two">${C.menus.map(m => `<label>${esc(room(m.room).name)}・${m.h}時間（円）<input id="p-${m.room}-${m.h}" type="number" min="0" inputmode="numeric" data-room="${m.room}" data-hh="${m.h}" value="${m.price}"></label>`).join('')}</div><p class="sub">変更は、これから入る予約に適用されます。</p></section>
  <section><h2>営業時間</h2>${[1, 2, 3, 4, 5, 6, 0].map(d => `<div class="row"><b style="width:2em">${WD[d]}</b><select id="h-${d}-0" aria-label="${WD[d]}曜の開店" data-wd="${d}" style="width:110px">${opt(C.hours[d][0])}</select>〜<select id="h-${d}-1" aria-label="${WD[d]}曜の閉店" data-wd="${d}" style="width:110px">${opt(C.hours[d][1])}</select></div>`).join('')}</section>
  <section><h2>休業日</h2><div class="row"><input id="cd" type="date" aria-label="休業日" style="width:180px">${btn('addc', '追加')}</div><div class="row">${C.closed.map(d => `<span class="chip">${jd(d)}${btn('delc', '削除', `data-v="${d}" aria-label="${jd(d)}を削除"`)}</span>`).join('') || '<p class="sub">登録された休業日はありません。</p>'}</div></section>
  <section><h2>メール</h2><p>${[['Resendのキー', R.mail], ['送信元', R.from], ['店舗の通知先', R.shop], ['予約ページのURL', R.url]].map(([l, v]) => `<span class="nb">${l}：${v ? '設定済み' : '未設定'}</span>`).join('<br>')}</p><div>${btn('testmail', '店舗宛にテストメールを送る')}</div></section>
  <section><h2>データの保存と整理</h2><p><a href="/api/admin/csv">全期間の予約をCSVで保存</a></p><p>古い予約の名前と連絡先を消します。日時と料金は、集計用に残ります。</p><div class="row"><select id="years" aria-label="消す期間" style="width:180px"><option value="1">1年より前</option><option value="2" selected>2年より前</option><option value="3">3年より前</option></select>${btn('forget', U.ask ? 'もう一度押すと消えます（元に戻せません）' : '個人情報を消す')}</div></section>`;
}
const menuPrice = (r, h) => C.menus.find(m => m.room === r && m.h === h)?.price;
function dlg(id) {
  const n = { id: '', room: C.rooms.at(-1).id, date: U.date, s: C.hours[wd(U.date)][0], h: 3, src: 'tel', st: 'booked' }, b = L.find(b => b.id === id) || { ...n, num: C.rooms.at(-1).cap, price: menuPrice(n.room, 3) ?? 0 };
  const sel = (k, l, o) => `<label>${l}<select id="e-${k}" name="${k}">${o.map(([v, t]) => `<option value="${v}" ${String(b[k]) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`, starts = [...new Set([...Array.from({ length: 48 }, (_, i) => i * 30), b.s])].sort((x, y) => x - y);
  $('dlg').innerHTML = `<form id="ef" data-id="${b.id}" novalidate><h2>${b.id ? '予約 ' + b.id : '予約・利用停止を追加'}</h2><div class="two">${sel('src', '受付方法', Object.entries(SRC))}${sel('st', '状態', Object.entries(ST))}${sel('room', '部屋', C.rooms.map(r => [r.id, r.name]))}${sel('h', '利用時間', Array.from({ length: 14 }, (_, i) => [i + 1, i + 1 + '時間']))}<label>日付<input id="e-date" name="date" type="date" value="${b.date}"></label>${sel('s', '開始時刻', starts.map(m => [m, hm(m)]))}</div><div class="two" id="who" ${blk(b) ? 'hidden' : ''}><label>名前<input id="e-name" name="name" maxlength="60" value="${esc(b.name)}"></label><label>電話番号<input id="e-tel" name="tel" type="tel" value="${esc(b.tel)}"></label><label>メール<input id="e-mail" name="mail" type="email" value="${esc(b.mail)}"></label><label>人数<input id="e-num" name="num" type="number" min="0" max="99" value="${b.num ?? ''}"></label><label>料金（円）<input id="e-price" name="price" type="number" min="0" value="${b.price}"></label></div>${b.note ? `<p>お客様の要望：${esc(b.note)}</p>` : ''}<label>店舗メモ<textarea id="e-memo" name="memo" rows="2" maxlength="500">${esc(b.memo)}</textarea></label><label class="check" id="ntf" ${blk(b) ? 'hidden' : ''}><input id="e-notify" name="notify" type="checkbox"><span>この内容をお客様にメールで送る</span></label><p class="err" id="eerr" role="alert"></p><div class="row"><button class="go" id="ego">保存する</button>${btn('close', '閉じる')}</div></form>`;
  $('dlg').showModal();
}
const saveSet = async d => { const r = await api('admin/settings', d), ready = C.ready; C = { ...r, ready }; return r; };
const A = {
  tab: async v => { U.tab = v; U.ask = false; await draw(); }, go: async v => { U.date = +v ? add(U.date, +v) : today(); await draw(); },
  mon: async v => { const [y, m] = U.mon.split('-').map(Number); U.mon = new Date(Date.UTC(y, m - 1 + +v, 1)).toISOString().slice(0, 7); await draw(); },
  new: () => dlg(), edit: v => dlg(v), close: () => $('dlg').close(),
  visited: async v => { await api('admin/visited', { id: v }); await draw(); toast('来店済にしました'); },
  resend: async v => { await api('admin/resend', { id: v }); await draw(); toast('送信しました'); }, dismiss: async v => { await api('admin/dismiss', { id: v }); await draw(); },
  addc: async () => { const v = $('cd').value; if (!v) return toast('日付を選んでください'); const r = await saveSet({ close: v }); shell(); toast(r.hit ? `追加しました。この日には予約が${r.hit}件あります` : '休業日を追加しました'); },
  delc: async v => { await saveSet({ reopen: v }); shell(); }, testmail: async () => { await api('admin/testmail', {}); toast('送信しました。店舗のメールを確認してください'); },
  forget: async () => { const y = +$('years').value; if (!U.ask) { U.ask = true; shell(); $('years').value = y; return; } U.ask = false; const r = await api('admin/forget', { years: y }); shell(); toast(`${r.n}件の個人情報を消しました`); },
  logout: async () => { await api('admin/logout', {}); login(); },
};
const fail = e => { if (e.status === 401 && C) { if ($('dlg').open) $('dlg').close(); login(e.message); } else toast(e.message); };
document.addEventListener('click', async e => { const b = e.target.closest('[data-a]'); if (!b) return; b.disabled = true; try { await A[b.dataset.a](b.dataset.v); } catch (x) { fail(x); } finally { b.disabled = false; } });
let qt; document.addEventListener('input', e => { if (e.target.id === 'q') { U.q = e.target.value; clearTimeout(qt); qt = setTimeout(() => rows().catch(fail), 250); } });
document.addEventListener('change', async e => {
  const t = e.target, num = () => t.value === '' ? NaN : Number(t.value); let d;
  if (t.id === 'adate') { if (t.value) { U.date = t.value; await draw().catch(fail); } return; }
  if (t.id === 'e-src') { $('who').hidden = $('ntf').hidden = t.value === 'block'; return; }
  if (t.id === 'e-room' || t.id === 'e-h') { const p = menuPrice($('e-room').value, +$('e-h').value); if (p !== undefined) $('e-price').value = p; return; }
  if (t.dataset.on) d = { online: { room: t.dataset.on, v: t.checked } }; if (t.dataset.room) d = { price: { room: t.dataset.room, h: +t.dataset.hh, v: num() } };
  if (t.id === 'lead') d = { lead: num() }; if (t.id === 'sdays') d = { days: num() }; if (t.dataset.wd) d = { hours: { wd: +t.dataset.wd, open: +$(`h-${t.dataset.wd}-0`).value, close: +$(`h-${t.dataset.wd}-1`).value } };
  if (d) try { await saveSet(d); toast('保存しました'); } catch (x) { if (x.status !== 401) shell(); fail(x); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'lg') { try { await api('admin/login', { password: $('pw').value }); C = await api('admin/me'); await draw(); } catch (x) { login(x.message); } return; }
  if (e.target.id !== 'ef') return;
  const f = Object.fromEntries(new FormData(e.target)), g = $('ego'); g.disabled = true;
  try { await api('admin/save', { ...f, id: e.target.dataset.id, s: +f.s, h: +f.h, num: +f.num, price: f.price === '' ? NaN : +f.price, notify: f.notify === 'on' }); U.date = f.date || U.date; $('dlg').close(); await draw(); toast('保存しました'); }
  catch (x) { if (x.status === 401) return fail(x); if ($('eerr')) $('eerr').textContent = x.message; } finally { g.disabled = false; }
});
/* 予約表は1分ごとに更新する（編集中は止める） */
setInterval(() => { if (C && U.tab === 'day' && !document.hidden && !$('dlg').open && $('adate') && document.activeElement !== $('adate')) draw().catch(fail); }, 6e4);
(async () => { try { C = await api('admin/me'); await draw(); } catch (e) { login(e.status === 401 ? '' : e.message); } })();
