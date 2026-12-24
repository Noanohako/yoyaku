/* お客様画面と店舗画面で共通の部品。日付はすべて日本時間で扱う */
export const $ = i => document.getElementById(i);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const WD = '日月火水木金土';
const ms = d => Date.parse(d + 'T00:00:00Z'), iso = t => new Date(t).toISOString().slice(0, 10);
export const today = () => iso(Date.now() + 324e5);
export const nowMin = () => Math.floor((Date.now() + 324e5) % 864e5 / 6e4);
export const add = (d, n) => iso(ms(d) + n * 864e5);
export const wd = d => new Date(ms(d)).getUTCDay();
export const startMs = (d, m) => ms(d) - 324e5 + m * 6e4;
export const hm = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
export const yen = n => Number(n).toLocaleString('ja-JP') + '円';
export const jd = d => { const [, m, x] = d.split('-').map(Number); return `${m}月${x}日（${WD[wd(d)]}）`; };
export const when = b => `${jd(b.date)} <span class="nb">${hm(b.s)}〜${hm(b.s + b.h * 60)}</span>`;
export const btn = (a, label, x = '', c = '') => `<button type="button" data-a="${a}" class="${c}" ${x}>${label}</button>`;
let t; export const toast = m => { $('toast').textContent = m; clearTimeout(t); t = setTimeout(() => $('toast').textContent = '', 4000); };
export async function api(path, body) {
  let r;
  try { r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); }
  catch { throw Object.assign(new Error('通信できませんでした。電波の状態を確認して、もう一度お試しください。'), { status: 0 }); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'エラーが発生しました。時間をおいてお試しください。'), { status: r.status });
  return d;
}
