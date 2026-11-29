'use strict';
// 我們的行事曆（Sarah & Ben）— 試用版：資料只存在這支手機（localStorage）
// 之後接雲端同步時，只要換掉 Store 這一段。
const APP_VERSION = '0.16.0';
const NO_END_MINS = 30;                // 沒有結束時間的行程，時間軸上畫 30 分鐘高
const HOUR = 76;                       // 每小時高度（px），要跟 style.css 的 --hour 一致
const NAMES = { get ben() { return '<img class="av" src="icons/boy.svg" alt="">' + esc(famName('ben')); }, get sarah() { return '<img class="av" src="icons/girl.svg" alt="">' + esc(famName('sarah')); }, both: '♥ 一起', work: '💼 公事' };
const OWNERS = ['ben', 'sarah', 'both', 'work'];
const isShared = o => o === 'both' || o === 'work';   // 橫跨兩欄的行程
const REPEAT = { none: '不重複', daily: '每天', weekly: '每週', monthly: '每月', yearly: '每年', weekdays: '平日（週一到五）' };
const REPEAT_MENU = ['none', 'daily', 'weekly', 'monthly', 'yearly'];   // 選單顯示這幾個（舊的「平日」只在原本有用時出現）
const WEEK = '日一二三四五六';
const WEEK_MON = '一二三四五六日';           // 一週從星期一開始
const monOffset = d => (d.getDay() + 6) % 7;   // 星期一＝0 … 星期日＝6

const $ = s => document.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = m => { m = Math.max(0, Math.min(1439, Math.round(m))); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const durLabel = m => m < 60 ? `${m} 分` : (m % 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m / 60} 小時`);

// ---------- 資料（存取） ----------
const Store = {
  KEY: 'our-calendar-v1',
  load() { try { return JSON.parse(localStorage.getItem(this.KEY)); } catch (e) { return null; } },
  save(d) { if (window.__bkReloading) return; try { localStorage.setItem(this.KEY, JSON.stringify(d)); } catch (e) { toast('存檔失敗'); } }
};
function seed() {
  const t = ymd(new Date());
  const ev = (title, owner, start, end, repeat) => ({ id: uid(), title, owner, date: t, start, end, repeat, ex: [] });
  return {
    events: [
      ev('起床', 'ben', '07:00', '07:30', 'daily'), ev('起床', 'sarah', '07:00', '07:30', 'daily'),
      ev('就寢', 'ben', '23:00', '23:30', 'daily'), ev('就寢', 'sarah', '23:00', '23:30', 'daily'),
      ev('一起吃晚餐', 'both', '18:30', '20:00', 'none')
    ],
    todos: [
      { id: uid(), title: '寄包裹', owner: 'sarah', mins: 30 },
      { id: uid(), title: '修腳踏車', owner: 'ben', mins: 60 },
      { id: uid(), title: '買家具', owner: 'both', mins: 90 }
    ]
  };
}
let db = Store.load();
if (!db) { db = seed(); Store.save(db); }
// v0.6 新增：記帳、庫存、採買清單（舊資料補上欄位）
if (!db.expenses) db.expenses = [];
if (!db.shop) db.shop = [];
if (!db.stock) db.stock = [
  { id: uid(), name: '洗髮精', icon: '🧴', qty: 1, unit: '瓶', low: 1 },
  { id: uid(), name: '衛生紙', icon: '🧻', qty: 6, unit: '捲', low: 4 },
  { id: uid(), name: '雞蛋', icon: '🥚', qty: 10, unit: '顆', low: 4 }
];
Store.save(db);
const save = () => Store.save(db);
let sel = ymd(new Date());

const isOver = e => !!(e.end && toMin(e.end) <= toMin(e.start));            // v0.36 結束比開始早＝隔天結束
const endMin = e => e.end ? toMin(e.end) + (isOver(e) ? 1440 : 0) : toMin(e.start) + NO_END_MINS;
const isMulti = e => !!(e.endDate && e.endDate > e.date && (!e.repeat || e.repeat === 'none'));
function occursOn(e, day) {
  if (day < e.date || (e.ex || []).includes(day)) return false;
  if (isMulti(e)) return day <= e.endDate;                              // v0.29 多天行程
  const dow = parseYmd(day).getDay();
  switch (e.repeat) {
    case 'daily': return true;
    case 'weekdays': return dow >= 1 && dow <= 5;
    case 'weekly': return dow === parseYmd(e.date).getDay();
    case 'monthly': return day.slice(8) === e.date.slice(8);          // 每月同一號（沒有 31 號的月份就跳過）
    case 'yearly': return day.slice(5) === e.date.slice(5);           // 每年同一天
    default: return day === e.date;
  }
}

// v0.29 信用卡結算／繳費提醒：讀「我們的錢包」存在同一個網站的資料（our-wallet-v1），只讀不改
function cardReminders(day) {
  let w = null; try { w = JSON.parse(localStorage.getItem('our-wallet-v1')); } catch (e) { }
  if (!w || !Array.isArray(w.accounts)) return [];
  const d = parseYmd(day), dn = d.getDate(), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const hit = n => +n > 0 && (+n === dn || (+n > last && dn === last));          // 31 號繳費、這個月只有 30 天 → 30 號提醒
  const sdOf = (n, y, mo) => ymd(new Date(y, mo, Math.min(n, new Date(y, mo + 1, 0).getDate())));
  const out = [];
  w.accounts.filter(a => a.type === 'credit').forEach(a => {
    // 錢包 v2.6：payMode 'free'＝最長免息幾天 → 繳費日＝上一次結算日＋免息天數
    const isPay = a.payMode === 'free' ? (+a.freeDays > 0 && +a.statementDay > 0 && (() => { const p = parseYmd(addDays(day, -(+a.freeDays))); return sdOf(+a.statementDay, p.getFullYear(), p.getMonth()) === ymd(p); })()) : hit(a.payDay);
    if (isPay) out.push({ kind: 'pay', title: `💳 ${a.name} 繳費`, short: `${a.name} 繳費` });
    if (hit(a.statementDay)) out.push({ kind: 'stmt', title: `🧾 ${a.name} 結算`, short: `${a.name} 結算` });
  });
  return out;
}
const allDayOn = day => db.events.filter(e => e.allDay && !e.ghost && occursOn(e, day));

// ---------- v0.21 移動／取消紀錄 ----------
const dayLabel = d => { const x = parseYmd(d); return `週${WEEK[x.getDay()]} ${x.getMonth() + 1}/${x.getDate()}`; };
function leaveGhost(e, day, kind, to) {       // 在原本那天留一個小格子
  db.events.push({ id: uid(), ghost: kind, srcId: e.id, title: e.title, owner: e.owner, date: day, start: e.start, end: '', repeat: 'none', ex: [], to: to || null });
}
function moveEventTo(e, fromDay, toDay, start, end) {
  const oldStart = e.start;
  if (e.repeat !== 'none') {                    // 重複行程：只搬這一天
    (e.ex = e.ex || []).push(fromDay);
    const n = { id: uid(), title: e.title, owner: e.owner, date: toDay, start, end, repeat: 'none', ex: [], note: e.note || '', from: { date: fromDay, start: oldStart } };
    db.events.push(n); leaveGhost(n, fromDay, 'moved', { date: toDay, start }); db.events[db.events.length - 1].start = oldStart; return;
  }
  // 搬回之前待過的那天：把那天的紀錄拿掉
  db.events = db.events.filter(g => !(g.ghost && g.srcId === e.id && g.date === toDay));
  db.events.forEach(g => { if (g.ghost === 'moved' && g.srcId === e.id) g.to = { date: toDay, start }; });   // 更早的紀錄也改指到新的日子
  if (fromDay !== toDay) { leaveGhost(e, fromDay, 'moved', { date: toDay, start }); e.from = { date: fromDay, start: oldStart }; }
  if (e.from && e.from.date === toDay) delete e.from;
  Object.assign(e, { date: toDay, start, end });
}
function cancelEvent(e, day) {
  if (e.repeat !== 'none') { (e.ex = e.ex || []).push(day); leaveGhost(e, day, 'cancelled'); }
  else { e.ghost = 'cancelled'; e.srcId = e.id; delete e.to; }
}
function openGhost(g) {
  const moved = g.ghost === 'moved';
  openSheet(`<h3>${moved ? '↪ 已移動' : '✕ 已取消'}</h3>
    <p class="ghostinfo"><b>${esc(g.title)}</b><br>原本：${dayLabel(g.date)} ${g.start}${moved && g.to ? `<br>移到：${dayLabel(g.to.date)} ${g.to.start}` : ''}</p>
    <div class="btns">${moved && g.to ? '<button class="primary" id="g-go">看移過去的那天</button>' : ''}
      ${!moved ? '<button class="primary" id="g-back">恢復這個活動</button>' : ''}
      <button class="danger" id="g-del">刪除這個紀錄</button><button id="g-no">關閉</button></div>
    <p class="hint">這是移動／取消的紀錄，只是提醒用，不能拖曳。</p>`);
  $('#g-no').onclick = closeSheet;
  if ($('#g-go')) $('#g-go').onclick = () => goDay(g.to.date);
  if ($('#g-back')) $('#g-back').onclick = () => {
    const src = db.events.find(x => x.id === g.srcId && x !== g);
    if (src && src.repeat !== 'none') { src.ex = (src.ex || []).filter(d => d !== g.date); db.events = db.events.filter(x => x !== g); }
    else { delete g.ghost; delete g.to; if (!g.end) g.end = g.end0 || ''; }
    save(); closeSheet(); render(); toast('已恢復');
  };
  $('#g-del').onclick = () => { db.events = db.events.filter(x => x !== g); save(); closeSheet(); render(); toast('已刪除紀錄'); };
}

// ---------- 畫面 ----------
function render() { renderHeader(); renderEvents(); renderTray(); }

// v0.24 今天頁右上角的天空小插畫：白天太陽、傍晚夕陽、晚上月亮星星
function skyDeco() {
  const h = new Date().getHours();
  if (h >= 6 && h < 17) return `<svg viewBox="0 0 60 34" class="sky" aria-hidden="true"><g class="sun-spin"><circle cx="18" cy="15" r="8" fill="#FFD36E"/>${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<rect x="17" y="2" width="2" height="4" rx="1" fill="#FFD36E" transform="rotate(${a} 18 15)"/>`).join('')}</g>
    <g class="cloud-bob"><ellipse cx="38" cy="22" rx="14" ry="7" fill="#fff"/><ellipse cx="32" cy="18" rx="8" ry="7" fill="#fff"/><ellipse cx="44" cy="19" rx="7" ry="6" fill="#fff"/></g></svg>`;
  if (h >= 17 && h < 19) return `<svg viewBox="0 0 60 34" class="sky" aria-hidden="true"><circle cx="22" cy="22" r="10" fill="#FFB27A"/><rect x="0" y="24" width="60" height="10" fill="transparent"/><g class="cloud-bob"><ellipse cx="42" cy="20" rx="13" ry="6" fill="#FFE3EA"/><ellipse cx="36" cy="16" rx="7" ry="6" fill="#FFE3EA"/></g></svg>`;
  return `<svg viewBox="0 0 60 34" class="sky" aria-hidden="true"><path d="M26 6 a11 11 0 1 0 10 16 a9 9 0 1 1 -10 -16z" fill="#FCE7A6"/>
    <g class="twinkle"><path d="M44 6 l1.2 3 3 1.2 -3 1.2 -1.2 3 -1.2 -3 -3 -1.2 3 -1.2z" fill="#FFF3C4"/><circle cx="52" cy="20" r="1.4" fill="#FFF3C4"/><circle cx="10" cy="8" r="1.2" fill="#FFF3C4"/></g></svg>`;
}
function renderHeader() {
  if ($('#sky')) $('#sky').innerHTML = skyDeco();
  const d = parseYmd(sel);
  $('#month').textContent = `${d.getFullYear()}年${d.getMonth() + 1}月`;
  const sun = addDays(sel, -monOffset(d)), today = ymd(new Date());
  let h = '';
  for (let i = 0; i < 7; i++) {
    const day = addDays(sun, i);
    h += `<button class="day${day === sel ? ' sel' : ''}${day === today ? ' today' : ''}" data-day="${day}">
      <span class="w">${WEEK_MON[i]}</span><span class="n">${parseYmd(day).getDate()}</span></button>`;
  }
  $('#days').innerHTML = h;
  document.querySelectorAll('.colhead .ch').forEach(c => { c.lastChild.textContent = famName(c.classList.contains('ben') ? 'ben' : 'sarah'); });
}

function buildHours() {
  let h = '';
  for (let i = 0; i <= 24; i++) h += `<div class="hr" style="top:${i * HOUR}px"><span>${pad(i % 24)}:00</span><span class="r">${pad(i % 24)}:00</span></div>`;
  $('#hours').innerHTML = h;
}

function layoutLanes(items) {
  items.sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], ends = [], clusterEnd = -1;
  const flush = () => { cluster.forEach(it => it.n = ends.length); cluster = []; ends = []; };
  for (const it of items) {
    if (it.s >= clusterEnd) { flush(); clusterEnd = -1; }
    let i = ends.findIndex(x => x <= it.s);
    if (i < 0) { i = ends.length; ends.push(it.e); } else ends[i] = it.e;
    it.lane = i; cluster.push(it); clusterEnd = Math.max(clusterEnd, it.e);
  }
  flush();
}

function renderEvents() {                      // v0.36 回到原本的樣子（不是膠囊）＋空檔＋跨過半夜＋家人泡泡
  const box = $('#events');
  renderAllDay();
  if (!$('#page-month').hidden) renderMonth();
  const items = db.events.filter(e => !e.allDay && occursOn(e, sel) && !famHides(e)).map(e => {
    const s = toMin(e.start), e2 = e.ghost ? s + 15 : e.end ? (isOver(e) ? 1440 : Math.max(toMin(e.end), s + 15)) : s + NO_END_MINS;
    return { ev: e, s, e: e2 };
  });
  db.events.filter(e => !e.allDay && !e.ghost && isOver(e) && occursOn(e, addDays(sel, -1)) && !famHides(e))   // 昨天晚上開始、今天早上結束
    .forEach(e => items.push({ ev: e, s: 0, e: Math.max(15, toMin(e.end)), cont: true }));
  famItems(sel).forEach(f => { const s = toMin(f.start); items.push({ ev: f, s, e: s + 30 }); });
  ['ben', 'sarah'].forEach(o => layoutLanes(items.filter(i => i.ev.owner === o)));
  let h = gapsOn() ? gapHtml(items) : '';
  for (const it of items) {
    const o = it.ev.owner, top = it.s / 60 * HOUR, ht = it.ev.ghost ? 20 : Math.max(24, (it.e - it.s) / 60 * HOUR - 2);
    let left, width;
    if (isShared(o)) { left = 0; width = 100; }
    else { const base = o === 'ben' ? 0 : 50; width = 50 / it.n; left = base + it.lane * width; }
    const pos = `top:${top + 1}px;height:${ht}px;left:calc(${left}% + 2px);width:calc(${width}% - 4px)`;
    if (it.ev.ghost) {
      const g = it.ev, txt = g.ghost === 'moved' ? `↪ ${esc(g.title)} 移至 ${g.to ? dayLabel(g.to.date) + (g.to.start !== g.start ? ' ' + g.to.start : '') : '別天'}` : `✕ ${esc(g.title)} 已取消`;
      h += `<div class="ev evg ${g.ghost} ${o}" data-id="${g.id}" style="${pos}"><b>${txt}</b></div>`;
      continue;
    }
    if (it.ev.fam) { h += `<div class="fb ${o}" data-fam="${o}" style="${pos}"><span class="fb-ic">${it.ev.icon}</span><b>${it.ev.start} ${esc(it.ev.title)}</b></div>`; continue; }
    const e = it.ev, over = isOver(e);
    const fromTag = e.from ? `<small class="from">↩ 從${dayLabel(e.from.date)}移過來</small>` : '';
    const icon = /起床/.test(e.title) ? '☀︎ ' : /就寢|睡/.test(e.title) ? '☾ ' : o === 'both' ? '♥ ' : o === 'work' ? '💼 ' : '';
    const range = it.cont ? `昨天 ${e.start} 開始，到 ${e.end}` : `${e.start}–${e.end}${over ? '（隔天）' : ''}`;
    h += `<div class="ev ${o}${it.cont ? ' cont' : ''}" data-id="${e.id}"${it.cont ? ' data-cont="1"' : ''} style="${pos}">
      <b>${it.cont ? '↪ ' : e.from && ht < 36 ? '↩ ' : ''}${e.end ? '' : `<span class="st">${e.start}</span> `}${icon}${esc(e.title)}</b>${ht >= 36 && !it.cont ? fromTag : ''}${e.end && ht >= 36 ? `<small>${range}${e.repeat !== 'none' && !it.cont ? ' · ↻' + REPEAT[e.repeat] : ''}</small>` : ''}${e.note && ht >= 52 ? `<small class="note">📝 ${esc(e.note)}</small>` : ''}</div>`;
  }
  if (sel === ymd(new Date())) {
    const n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    h += `<div class="now" style="top:${m / 60 * HOUR}px"><img class="nowhead b" src="icons/boy.svg" alt=""><img class="nowhead s" src="icons/girl.svg" alt=""></div>`;
  }
  box.innerHTML = h;
  renderNext();
}
// ---- v0.36 空檔：每個人從起床到就寢，沒有行程的時間（30 分鐘以上）----
const gapsOn = () => { try { return localStorage.getItem('our-calendar-gaps') !== '0'; } catch (e) { return true; } };
function dayBounds(k) {                        // 起床、就寢：家人設定 → 今天的「起床」「就寢」行程 → 07:00／23:00
  const f = famOf(k), find = re => db.events.find(e => !e.allDay && !e.ghost && e.owner === k && re.test(e.title) && occursOn(e, sel));
  const w = f.wake || (find(/起床/) || {}).start || '07:00', s = f.sleep || (find(/就寢|睡覺/) || {}).start || '23:00';
  return [toMin(w), toMin(s) > toMin(w) ? toMin(s) : 1440];
}
function busyOf(k, items) {
  const b = items.filter(i => !i.ev.ghost && !i.ev.fam && (i.ev.owner === k || isShared(i.ev.owner)) && !/起床|就寢/.test(i.ev.title)).map(i => [i.s, i.e]);
  const f = famOf(k), wd = parseYmd(sel).getDay();
  if (wd >= 1 && wd <= 5 && f.out !== 'none' && f.leave && f.back && toMin(f.back) > toMin(f.leave)) b.push([toMin(f.leave), toMin(f.back), 'away']);
  return b.sort((x, y) => x[0] - y[0]);
}
function gapHtml(items) {
  let h = '';
  ['ben', 'sarah'].forEach(k => {
    const [d0, d1] = dayBounds(k), left = k === 'ben' ? 0 : 50;
    const block = (s, e, cls, txt) => { const top = s / 60 * HOUR, ht = (e - s) / 60 * HOUR - 4;
      h += `<div class="gap ${cls} ${k}" style="top:${top + 2}px;height:${ht}px;left:calc(${left}% + 4px);width:calc(50% - 8px)">${ht >= 34 ? txt : ''}</div>`; };
    let t = d0;
    busyOf(k, items).forEach(([s, e, away]) => {
      if (away) block(Math.max(s, d0), Math.min(e, d1), 'away', `<span>${famOf(k).out === 'school' ? '🎒 上學' : '💼 上班'}中</span><small>${toTime(s)}–${toTime(e)}</small>`);
      if (e <= t || s >= d1) { t = Math.max(t, Math.min(e, d1)); return; }
      if (s - t >= 30) block(t, s, 'free', `<span>空檔 ${durLabel(s - t)}</span><small>${toTime(t)}～${toTime(s)}</small>`);
      t = Math.max(t, e);
    });
    if (d1 - t >= 30) block(t, d1, 'free', `<span>空檔 ${durLabel(d1 - t)}</span><small>${toTime(t)}～${toTime(d1 % 1440)}</small>`);
  });
  return h;
}

function renderAllDay() {
  const box = $('#allday'); if (!box) return;
  const evs = allDayOn(sel), cards = cardReminders(sel);
  const nth = e => isMulti(e) ? `<small>${diffDays(e.date, sel) + 1}/${diffDays(e.date, e.endDate) + 1}</small>` : '';
  box.innerHTML = `<span class="ad-l">整天</span><div class="ad-list">${evs.map(e => `<button class="adc ${e.owner}" data-id="${e.id}">${e.owner === 'both' ? '♥ ' : ''}${esc(e.title)}${nth(e)}</button>`).join('')}
    ${cards.map(c => `<span class="adc card-${c.kind}">${esc(c.title)}</span>`).join('')}${evs.length || cards.length ? '' : '<span class="ad-empty">節日、提醒、旅行…</span>'}</div>
    <button class="ad-add" id="ad-add" aria-label="新增整天的行程">＋</button>`;
}
function renderTray() {
  $('#tcount').textContent = db.todos.length ? `（${db.todos.length}）` : '';
  $('#chips').innerHTML = db.todos.length
    ? db.todos.map(t => `<div class="chip ${t.owner}" data-id="${t.id}">${esc(t.title)}${t.note ? '<small>📝</small>' : ''}</div>`).join('')
    : '<p class="empty">目前沒有待安排的事，按「＋ 新增」加一個吧</p>';
}

function scrollToNow() {
  const sc = $('#scroller');
  const m = sel === ymd(new Date()) ? new Date().getHours() * 60 - 90 : 6.5 * 60;
  sc.scrollTop = Math.max(0, m / 60 * HOUR);
}

// ---------- 小工具 ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}
function openSheet(html) { $('#sheet').innerHTML = html; $('#sheetwrap').hidden = false; }
function closeSheet() { $('#sheetwrap').hidden = true; $('#sheet').innerHTML = ''; }
function segHtml(owner) {
  return `<div class="seg">${OWNERS.map(o =>
    `<button type="button" class="${o}${o === owner ? ' on' : ''}" data-owner="${o}">${NAMES[o]}</button>`).join('')}</div>`;
}
function bindSeg() {
  $('#sheet .seg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $('#sheet .seg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  });
}
const segValue = () => $('#sheet .seg .on').dataset.owner;

// ---------- 新增／編輯行程 ----------
function openEvent(e, preset = {}) {
  const isNew = !e;
  const v = e || { title: '', owner: preset.owner || 'sarah', date: preset.date || sel, start: preset.start || '09:00',
    end: preset.end || '', repeat: 'none', allDay: !!preset.allDay, endDate: preset.endDate || '' };
  const rep = v.repeat !== 'none';
  // 結束時間：無／15 分／30 分／1 小時／自選
  const dur = v.end ? endMin(v) - toMin(v.start) : 0;
  const endSel = !v.end ? 'none' : [15, 30, 60].includes(dur) ? String(dur) : 'custom';
  const END_OPTS = [['none', '無'], ['15', '15 分鐘'], ['30', '30 分鐘'], ['60', '1 小時'], ['len', '自選多長時間'], ['custom', '自選結束時間']];
  const lh0 = dur > 0 ? Math.floor(dur / 60) : 1, lm0 = dur > 0 ? Math.round(dur % 60 / 5) * 5 % 60 : 0;
  openSheet(`
    <h3>${isNew ? '新增行程' : '編輯行程'}</h3>
    <label>要做什麼？</label><input id="f-title" value="${esc(v.title)}" placeholder="例如：看牙醫">
    <label>是誰的？</label>${segHtml(v.owner)}
    <label class="check fcheck"><input type="checkbox" id="f-allday"${v.allDay ? ' checked' : ''}> 整天（節日、提醒、旅行）</label>
    <label>${rep ? '從哪一天開始' : '日期'}</label><input id="f-date" type="date" value="${v.date}">
    <div id="f-daysbox"><label>到哪一天 <span class="opt-tag">好幾天的才填，例如旅行</span></label><input id="f-enddate" type="date" value="${v.endDate || ''}"></div>
    <div id="f-timebox"><div class="row2">
      <div><label>開始</label><input id="f-start" type="time" step="300" value="${v.start}"></div>
      <div><label>結束</label>
        <select id="f-endsel">${END_OPTS.map(([k, t]) => `<option value="${k}"${k === endSel ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    </div>
    <div id="f-lenbox" hidden><label>多長時間</label><div class="row2"><div><select id="f-lh">${Array.from({ length: 24 }, (_, i) => `<option value="${i}"${i === lh0 ? ' selected' : ''}>${i} 小時</option>`).join('')}</select></div>
      <div><select id="f-lm">${Array.from({ length: 12 }, (_, i) => i * 5).map(i => `<option value="${i}"${i === lm0 ? ' selected' : ''}>${i} 分</option>`).join('')}</select></div></div><p class="hint" id="f-lenhint"></p></div>
    <div id="f-endbox"${endSel === 'custom' ? '' : ' hidden'}><label>結束時間</label><input id="f-end" type="time" step="300" value="${v.end || toTime(toMin(v.start) + 90)}"><p class="hint">比開始早＝隔天結束（例如 23:00 睡到 07:00）</p></div></div>
    <label>重複</label>
    <select id="f-repeat">${Object.entries(REPEAT).filter(([k]) => REPEAT_MENU.includes(k) || k === v.repeat).map(([k, t]) => `<option value="${k}"${k === v.repeat ? ' selected' : ''}>${t}</option>`).join('')}</select>
    <label>備註</label><input id="f-note" value="${esc(v.note || '')}" placeholder="例如：記得帶健保卡、地址">
    ${!isNew && rep ? '<p class="hint">這是重複的行程，修改會套用到每一天。只想搬這一天，按下面「移到別天」。</p>' : ''}
    ${!isNew && v.from ? `<p class="hint">↩ 從${dayLabel(v.from.date)} ${v.from.start} 移過來</p>` : ''}
    <p class="err" id="f-err"></p>
    <div class="btns" id="f-btns">
      <button class="primary" id="f-save">儲存</button>
      ${isNew ? '' : v.allDay ? '<button class="danger" id="f-del">刪除</button>' : `<button id="f-move">📅 移到別天${rep ? '（只搬這一天）' : ''}</button><button id="f-cxl">✕ 取消活動（留紀錄）</button><button id="f-back">移回待安排</button><button class="danger" id="f-del">刪除（不留紀錄）</button>`}
      <button id="f-cancel">取消</button>
    </div>`);
  bindSeg();
  if (isNew) setTimeout(() => $('#f-title').focus(), 50);
  $('#sheet').querySelectorAll('input').forEach(i => i.addEventListener('input', () => $('#f-err').textContent = ''));
  const lenHint = () => { const len = +$('#f-lh').value * 60 + +$('#f-lm').value, st = $('#f-start').value || '00:00', m = toMin(st) + len;
    $('#f-lenhint').textContent = len ? `結束：${toTime(m % 1440)}${m >= 1440 ? '（隔天）' : ''}` : ''; };
  $('#f-endsel').onchange = () => { const es = $('#f-endsel').value; $('#f-endbox').hidden = es !== 'custom'; $('#f-lenbox').hidden = es !== 'len'; $('#f-err').textContent = ''; lenHint(); };
  ['#f-lh', '#f-lm', '#f-start'].forEach(s => $(s).addEventListener('change', lenHint)); lenHint();
  const paintAll = () => { const on = $('#f-allday').checked; $('#f-timebox').hidden = on; $('#f-daysbox').hidden = !on; };
  paintAll(); $('#f-allday').onchange = paintAll;
  $('#f-cancel').onclick = closeSheet;
  $('#f-save').onclick = () => {
    const title = $('#f-title').value.trim(), start = $('#f-start').value, date = $('#f-date').value, es = $('#f-endsel').value;
    if (!title) return $('#f-err').textContent = '請先寫要做什麼';
    if ($('#f-allday').checked) {                           // v0.29 整天／多天
      if (!date) return $('#f-err').textContent = '請選日期';
      let endDate = $('#f-enddate').value;
      if (endDate && endDate < date) return $('#f-err').textContent = '「到哪一天」要在開始那天之後';
      if (endDate === date) endDate = '';
      const repeat = endDate ? 'none' : $('#f-repeat').value;
      const data = { title, owner: segValue(), date, start: '00:00', end: '', repeat, note: $('#f-note').value.trim(), allDay: true, endDate };
      if (isNew) db.events.push({ id: uid(), ex: [], ...data }); else Object.assign(e, data);
      save(); closeSheet(); renderEvents(); toast(endDate ? `已儲存（${diffDays(date, endDate) + 1} 天）` : '已儲存'); return;
    }
    if (!date || !start) return $('#f-err').textContent = '日期和開始時間都要填';
    let end = '';                                     // 「無」＝只記開始時間
    if (es === 'custom') {
      end = $('#f-end').value;
      if (!end || end === start) return $('#f-err').textContent = '請選結束時間（不能跟開始一樣）';
    } else if (es !== 'none') {
      const len = es === 'len' ? +$('#f-lh').value * 60 + +$('#f-lm').value : Number(es);
      if (!len) return $('#f-err').textContent = '請選多長時間';
      end = toTime((toMin(start) + len) % 1440);
    }
    const data = { title, owner: segValue(), date, start, end, repeat: $('#f-repeat').value, note: $('#f-note').value.trim(), allDay: false, endDate: '' };
    if (isNew) db.events.push({ id: uid(), ex: [], ...data });
    else if (!rep && data.repeat === 'none' && data.date !== e.date) {      // 單次行程改了日期＝移動，留紀錄
      const from = e.date; moveEventTo(e, from, data.date, data.start, data.end);
      Object.assign(e, data); save(); closeSheet(); render(); toast(`已移到${dayLabel(data.date)}，${dayLabel(from)}留了紀錄`); return;
    } else Object.assign(e, data);
    save(); closeSheet(); renderEvents(); toast('已儲存');
  };
  if (isNew) return;
  if ($('#f-move')) $('#f-move').onclick = () => {
    const day = rep ? sel : e.date;
    openSheet(`<h3>📅 移到別天</h3><p class="hint">「${esc(e.title)}」原本 ${dayLabel(day)} ${e.start}</p>
      <div class="row2"><div><label>新的日期</label><input id="mv-date" type="date" value="${addDays(day, 1)}"></div>
        <div><label>開始時間</label><input id="mv-start" type="time" step="300" value="${e.start}"></div></div>
      <p class="hint">原本那天會留一個小格子寫「移至…」，新的那天會寫「從…移過來」。</p><p class="err" id="mv-err"></p>
      <div class="btns"><button class="primary" id="mv-ok">移過去</button><button id="mv-no">取消</button></div>`);
    $('#mv-no').onclick = closeSheet;
    $('#mv-ok').onclick = () => {
      const to = $('#mv-date').value, start = $('#mv-start').value;
      if (!to || !start) return $('#mv-err').textContent = '請選日期和時間';
      if (to === day && start === e.start) return $('#mv-err').textContent = '日期和時間都沒變';
      const dur = e.end ? endMin(e) - toMin(e.start) : 0;
      const end = dur ? toTime((toMin(start) + dur) % 1440) : '';
      if (to === day) { if (rep) { (e.ex = e.ex || []).push(day); db.events.push({ id: uid(), title: e.title, owner: e.owner, date: day, start, end, repeat: 'none', ex: [], note: e.note || '' }); } else Object.assign(e, { start, end }); }
      else moveEventTo(e, day, to, start, end);
      save(); closeSheet(); render(); toast(to === day ? `已改到 ${start}` : `已移到${dayLabel(to)}`);
    };
  };
  if ($('#f-cxl')) $('#f-cxl').onclick = () => {
    const day = rep ? sel : e.date;
    e.end0 = e.end;
    cancelEvent(e, day); save(); closeSheet(); render(); toast(`已取消，${dayLabel(day)}留了紀錄`);
  };
  if ($('#f-back')) $('#f-back').onclick = () => {
    db.todos.push({ id: uid(), title: e.title, owner: e.owner, mins: 0, note: e.note || '' });
    removeEvent(e, rep ? 'one' : 'all');
    toast('已移回待安排');
  };
  $('#f-del').onclick = () => {
    if (!rep) { removeEvent(e, 'all'); toast('已刪除'); return; }
    $('#f-btns').innerHTML = `<p class="hint">這是重複的行程，要刪除哪些？</p>
      <button class="danger" id="d-one">只刪 ${parseYmd(sel).getMonth() + 1}/${parseYmd(sel).getDate()} 這一天</button>
      <button class="danger" id="d-all">每一天都刪除</button><button id="d-no">取消</button>`;
    $('#d-one').onclick = () => { removeEvent(e, 'one'); toast('已刪除這一天'); };
    $('#d-all').onclick = () => { removeEvent(e, 'all'); toast('已全部刪除'); };
    $('#d-no').onclick = closeSheet;
  };
}
function removeEvent(e, mode) {
  if (mode === 'one') (e.ex = e.ex || []).push(sel);
  else db.events = db.events.filter(x => x !== e);
  save(); closeSheet(); render();
}

// ---------- 新增／編輯待辦 ----------
function openTodo(t) {
  // 待安排只記：要做什麼、是誰的、備註（時間等拖進時間軸再決定）
  const isNew = !t;
  const v = t || { title: '', owner: 'sarah', note: '' };
  openSheet(`
    <h3>${isNew ? '新增待安排' : '編輯待安排'}</h3>
    <label>要做什麼？</label><input id="t-title" value="${esc(v.title)}" placeholder="例如：寄包裹">
    <label>是誰的？</label>${segHtml(v.owner)}
    <label>備註</label><input id="t-note" value="${esc(v.note || '')}" placeholder="例如：郵局 5 點關門">
    <p class="err" id="t-err"></p>
    <div class="btns">
      <button class="primary" id="t-save">儲存</button>
      ${isNew ? '' : '<button class="danger" id="t-del">刪除</button>'}
      <button id="t-cancel">取消</button>
    </div>`);
  bindSeg();
  if (isNew) setTimeout(() => $('#t-title').focus(), 50);
  $('#t-title').addEventListener('input', () => $('#t-err').textContent = '');
  $('#t-cancel').onclick = closeSheet;
  $('#t-save').onclick = () => {
    const title = $('#t-title').value.trim();
    if (!title) return $('#t-err').textContent = '請先寫要做什麼';
    const data = { title, owner: segValue(), note: $('#t-note').value.trim(), mins: 0 };
    if (isNew) db.todos.push({ id: uid(), ...data }); else Object.assign(t, data);
    save(); closeSheet(); renderTray(); toast('已儲存');
  };
  if (!isNew) $('#t-del').onclick = () => { db.todos = db.todos.filter(x => x !== t); save(); closeSheet(); renderTray(); toast('已刪除'); };
}

// ---------- 拖曳待辦到時間軸 ----------
let drag = null;
const PV = document.getElementById('preview');   // 拖曳時的虛線預覽框
function onChipDown(ev) {
  const chip = ev.target.closest('.chip'); if (!chip) return;
  const t = db.todos.find(x => x.id === chip.dataset.id); if (!t) return;
  ev.preventDefault();
  try { chip.setPointerCapture(ev.pointerId); } catch (e) { }
  drag = { t, chip, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, active: false, ghost: null, drop: null, raf: 0 };
}
function onChipMove(ev) {
  if (!drag) return;
  drag.x = ev.clientX; drag.y = ev.clientY;
  if (!drag.active) {
    if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 6) return;
    drag.active = true;
    const g = drag.chip.cloneNode(true); g.classList.add('ghost'); document.body.appendChild(g);
    drag.ghost = g; drag.chip.classList.add('lifted');
    drag.raf = requestAnimationFrame(dragLoop);
  }
  drag.ghost.style.left = drag.x + 'px'; drag.ghost.style.top = drag.y + 'px';
  updateDrop();
}
function dragLoop() {
  if (!drag || !drag.active) return;
  const r = $('#scroller').getBoundingClientRect();
  if (drag.y < r.top + 50 && drag.y > r.top - 40) { $('#scroller').scrollTop -= 8; updateDrop(); }
  else if (drag.y > r.bottom - 50 && drag.y < r.bottom + 10) { $('#scroller').scrollTop += 8; updateDrop(); }
  drag.raf = requestAnimationFrame(dragLoop);
}
function updateDrop() {
  const sc = $('#scroller').getBoundingClientRect(), box = $('#events'), br = box.getBoundingClientRect(), pv = PV;
  const inside = drag.y >= sc.top && drag.y <= sc.bottom && drag.x >= sc.left && drag.x <= sc.right;
  if (!inside) { drag.drop = null; pv.hidden = true; return; }
  const mins = NO_END_MINS;                  // 待安排沒有時間長度，拖進去只定開始時間
  let start = Math.round(((drag.y - br.top) / HOUR * 60 - 15) / 15) * 15;
  start = Math.max(0, Math.min(1440 - mins, start));
  drag.drop = start;
  const o = drag.t.owner, left = o === 'sarah' ? 50 : 0, width = isShared(o) ? 100 : 50;
  if (pv.parentNode !== box) box.appendChild(pv);
  pv.hidden = false;
  pv.className = '';
  pv.style.cssText = `top:${start / 60 * HOUR}px;height:${Math.max(24, mins / 60 * HOUR)}px;left:calc(${left}% + 2px);width:calc(${width}% - 4px);border-color:var(--${o}-bd);color:var(--${o}-fg)`;
  pv.textContent = toTime(start);
}
function onChipUp() {
  if (!drag) return;
  const d = drag; drag = null;
  cancelAnimationFrame(d.raf);
  if (!d.active) { openTodo(d.t); return; }
  d.ghost.remove(); d.chip.classList.remove('lifted');
  PV.hidden = true; document.body.appendChild(PV);
  if (d.drop == null) return;
  db.events.push({ id: uid(), title: d.t.title, owner: d.t.owner, date: sel,
    start: toTime(d.drop), end: '', repeat: 'none', ex: [], note: d.t.note || '' });
  db.todos = db.todos.filter(x => x !== d.t);
  save(); render(); toast(`已排進 ${toTime(d.drop)}`);
}

// ---------- 事件綁定 ----------
function bind() {
  $('#days').addEventListener('click', e => {
    const b = e.target.closest('.day'); if (!b) return;
    sel = b.dataset.day; render(); scrollToNow();
  });
  $('#prev').onclick = () => { sel = addDays(sel, -7); render(); };
  $('#next').onclick = () => { sel = addDays(sel, 7); render(); };
  $('#today').onclick = () => { sel = ymd(new Date()); render(); scrollToNow(); };
  $('#add').onclick = () => openEvent(null);
  $('#addtodo').onclick = () => openTodo(null);
  $('#events').addEventListener('click', e => {
    if (Date.now() < suppressClickUntil) return;
    const ck = e.target.closest('[data-ck]'); if (ck) return toggleDone(ck.dataset.ck, sel);
    if (e.target.closest('.fb')) return openFamily();
    const evEl = e.target.closest('.ev');
    if (evEl) { const ev = db.events.find(x => x.id === evEl.dataset.id); if (ev) ev.ghost ? openGhost(ev) : openEvent(ev); return; }
    const r = $('#events').getBoundingClientRect();
    const owner = e.clientX - r.left < r.width / 2 ? 'ben' : 'sarah';
    const s = Math.floor((e.clientY - r.top) / HOUR * 2) * 30;
    openEvent(null, { owner, start: toTime(s) });
  });
  $('#sheetwrap').addEventListener('click', e => { if (e.target.id === 'sheetwrap') closeSheet(); });
  const chips = $('#chips');
  chips.addEventListener('pointerdown', onChipDown);
  chips.addEventListener('pointermove', onChipMove);
  chips.addEventListener('pointerup', onChipUp);
  chips.addEventListener('pointercancel', onChipUp);
  // 每分鐘更新「現在」那條線；回到 App 時也更新
  setInterval(() => { if (!drag && !mv && sel === ymd(new Date())) renderEvents(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderEvents(); });
}

// ---------- 久按行程 → 拖到別的時間 ----------
// 手指按住不動約 0.4 秒，行程會「浮起來」，這時可以上下移動；放開就改到新時間。
// 按住前就開始滑動 → 當作一般捲動，不會移動行程。
let mv = null, suppressClickUntil = 0;
const HOLD_MS = 400;
function evStart(x, y, el) {
  const e = db.events.find(v => v.id === el.dataset.id); if (!e || e.ghost || isOver(e) || el.dataset.cont) return;
  mv = { e, el, x0: x, y0: y, y, active: false, raf: 0,
    s0: toMin(e.start), dur: e.end ? Math.max(15, toMin(e.end) - toMin(e.start)) : NO_END_MINS, newStart: null,
    timer: setTimeout(() => liftEvent(), HOLD_MS) };
}
function liftEvent() {
  if (!mv) return;
  mv.active = true; mv.newStart = mv.s0;
  mv.el.classList.add('moving');
  mv.label = document.createElement('div'); mv.label.className = 'move-label'; mv.el.appendChild(mv.label);
  updateMove(); mv.raf = requestAnimationFrame(moveLoop);
}
function evMove(x, y) {
  if (!mv) return false;
  mv.y = y;
  if (!mv.active) {
    if (Math.hypot(x - mv.x0, y - mv.y0) > 8) { clearTimeout(mv.timer); mv = null; }   // 是在捲動
    return false;
  }
  updateMove(); return true;
}
function updateMove() {
  const scTop = $('#scroller').scrollTop;
  if (mv.scroll0 == null) mv.scroll0 = scTop;
  const delta = (mv.y - mv.y0 + (scTop - mv.scroll0)) / HOUR * 60;
  let s = Math.round((mv.s0 + delta) / 15) * 15;
  s = Math.max(0, Math.min(1440 - mv.dur, s));
  mv.newStart = s;
  mv.el.style.top = (s / 60 * HOUR + 1) + 'px';
  mv.label.textContent = mv.e.end ? `${toTime(s)}–${toTime(Math.min(1439, s + mv.dur))}` : toTime(s);
}
function moveLoop() {
  if (!mv || !mv.active) return;
  const r = $('#scroller').getBoundingClientRect(), sc = $('#scroller');
  if (mv.y < r.top + 50) { sc.scrollTop -= 8; updateMove(); }
  else if (mv.y > r.bottom - 50) { sc.scrollTop += 8; updateMove(); }
  mv.raf = requestAnimationFrame(moveLoop);
}
function evEnd() {
  if (!mv) return;
  const m = mv; mv = null;
  clearTimeout(m.timer); cancelAnimationFrame(m.raf);
  if (!m.active) return;                       // 只是點一下 → 交給 click 開編輯
  suppressClickUntil = Date.now() + 400;
  const e = m.e, s = m.newStart, start = toTime(s), end = e.end ? toTime(Math.min(1439, s + m.dur)) : '';
  if (s === m.s0) { renderEvents(); return; }
  if (e.repeat === 'none') {
    e.start = start; e.end = end; save(); renderEvents(); toast(`已改到 ${start}`); return;
  }
  openSheet(`<h3>改時間</h3><p class="hint">「${esc(e.title)}」是重複的行程，要改哪些？</p>
    <div class="btns"><button class="primary" id="m-one">只改 ${parseYmd(sel).getMonth() + 1}/${parseYmd(sel).getDate()} 這一天</button>
    <button id="m-all">每一天都改成 ${start}</button><button id="m-no">取消</button></div>`);
  $('#m-one').onclick = () => {
    (e.ex = e.ex || []).push(sel);
    db.events.push({ id: uid(), title: e.title, owner: e.owner, date: sel, start, end, repeat: 'none', ex: [] });
    save(); closeSheet(); renderEvents(); toast(`已改到 ${start}`);
  };
  $('#m-all').onclick = () => { e.start = start; e.end = end; save(); closeSheet(); renderEvents(); toast('每一天都改好了'); };
  $('#m-no').onclick = () => { closeSheet(); renderEvents(); };
}
function bindMove() {
  const box = $('#events');
  // 手機（觸控）
  box.addEventListener('touchstart', ev => {
    const el = ev.target.closest('.ev'); if (!el || ev.touches.length > 1) return;
    const t = ev.touches[0]; evStart(t.clientX, t.clientY, el);
  }, { passive: true });
  box.addEventListener('touchmove', ev => {
    const t = ev.touches[0];
    if (evMove(t.clientX, t.clientY)) ev.preventDefault();      // 行程浮起來時，不要讓畫面捲動
  }, { passive: false });
  box.addEventListener('touchend', evEnd);
  box.addEventListener('touchcancel', evEnd);
  box.addEventListener('contextmenu', ev => { if (ev.target.closest('.ev')) ev.preventDefault(); });
  // 電腦（滑鼠）
  box.addEventListener('mousedown', ev => { const el = ev.target.closest('.ev'); if (el) evStart(ev.clientX, ev.clientY, el); });
  window.addEventListener('mousemove', ev => { if (mv) evMove(ev.clientX, ev.clientY); });
  window.addEventListener('mouseup', evEnd);
}

// ====================================================================
// 月曆＋經期紀錄
// 經期資料「只存在這支手機」（獨立的 Private），之後接雲端同步也不會上傳。
// ====================================================================
const Private = {
  KEY: 'our-calendar-private-v1',
  load() { try { return JSON.parse(localStorage.getItem(this.KEY)); } catch (e) { return null; } },
  save(d) { if (window.__bkReloading) return; try { localStorage.setItem(this.KEY, JSON.stringify(d)); } catch (e) { toast('存檔失敗'); } }
};
let pv = Private.load() || { periods: [], logs: {} };
const savePv = () => Private.save(pv);
const diffDays = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const md = s => `${parseYmd(s).getMonth() + 1}/${parseYmd(s).getDate()}`;
const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
const FLOW = ['少', '中', '多'];
const PAIN = ['沒有', '輕微', '中等', '嚴重'];
const MOOD = ['😄', '🙂', '😐', '😣', '😢'];
const SYMPTOMS = ['肚子痛', '腰痠', '頭痛', '胸部脹痛', '長痘痘', '疲倦', '脹氣', '情緒起伏'];
const DISCHARGE = ['乾乾的', '黏稠', '乳白色', '蛋白狀（拉絲）', '水水的', '顏色或味道怪怪的'];
const SEX = ['沒有', '有（有避孕）', '有（沒避孕）'];
const POOP = ['沒有大', '正常', '偏硬／便秘', '偏軟', '拉肚子'];

function cycleStats() {
  const starts = pv.periods.map(p => p.start).sort();
  const cyc = [];
  for (let i = 1; i < starts.length; i++) { const d = diffDays(starts[i - 1], starts[i]); if (d >= 15 && d <= 60) cyc.push(d); }
  const c6 = cyc.slice(-6);
  const lens = pv.periods.filter(p => p.end).sort((a, b) => a.start < b.start ? -1 : 1)
    .map(p => diffDays(p.start, p.end) + 1).filter(n => n >= 1 && n <= 14).slice(-6);
  return { starts, avgCycle: c6.length ? Math.round(avg(c6)) : 28, avgLen: lens.length ? Math.round(avg(lens)) : 5,
    hasData: starts.length > 0, enough: c6.length > 0 };
}
function periodEnd(p, st) {           // 還沒按「結束」的經期：先用平均天數顯示，最多 10 天
  if (p.end) return p.end;
  const today = ymd(new Date());
  let e = addDays(p.start, st.avgLen - 1);
  if (today > e) e = today <= addDays(p.start, 9) ? today : addDays(p.start, 9);
  return e;
}
function periodOn(day, st) { return pv.periods.find(p => day >= p.start && day <= periodEnd(p, st)) || null; }
function predictions(st) {
  if (!st.hasData) return [];
  const today = ymd(new Date());
  let s = addDays(st.starts[st.starts.length - 1], st.avgCycle);
  while (addDays(s, st.avgLen - 1) < today) s = addDays(s, st.avgCycle);
  const out = [];
  for (let k = 0; k < 4; k++) { out.push(s); s = addDays(s, st.avgCycle); }
  return out;
}
const predictedOn = (day, preds, st) => preds.some(s => day >= s && day <= addDays(s, st.avgLen - 1));

function renderCycleLog(st) {           // v0.24 週期紀錄：每次經期開始、經期幾天、週期幾天
  const box = $('#cycle-log'); if (!box) return;
  const ps = pv.periods.slice().sort((a, b) => a.start < b.start ? -1 : 1), today = ymd(new Date());
  if (!ps.length) { box.innerHTML = ''; return; }
  const rows = ps.map((p, i) => {
    const next = ps[i + 1], cyc = next ? diffDays(p.start, next.start) : null;
    const len = p.end ? diffDays(p.start, p.end) + 1 : null;
    return { p, cyc, len, sinceNow: diffDays(p.start, today) + 1 };
  }).reverse();
  const cycs = rows.filter(r => r.cyc).map(r => r.cyc);
  box.innerHTML = `<div class="sec cl-head"><span>🩷 週期紀錄</span><small>${cycs.length ? `最短 ${Math.min(...cycs)}・最長 ${Math.max(...cycs)} 天` : ''}</small></div>
    <div class="clog">${rows.map(r => `<button class="clrow" data-day="${r.p.start}"><span class="cl-d">${md(r.p.start)}<small>${r.p.start.slice(0, 4)}</small></span>
      <span class="cl-m">經期 <b>${r.len ? r.len + ' 天' : '進行中'}</b></span>
      <span class="cl-m">週期 <b>${r.cyc ? r.cyc + ' 天' : `第 ${r.sinceNow} 天`}</b></span>
      <span class="cl-bar"><i style="width:${Math.min(100, (r.cyc || r.sinceNow) / 40 * 100)}%"></i><em style="width:${Math.min(100, (r.len || st.avgLen) / 40 * 100)}%"></em></span></button>`).join('')}</div>`;
  box.querySelectorAll('.clrow').forEach(b => b.onclick = () => openDay(b.dataset.day));
}
function renderCycleCard(st, preds) {          // v0.35 預估 4 格（參考圖：經期.png）
  const today = ymd(new Date()), card = $('#cycle-card');
  if (!st.hasData) { card.innerHTML = '<b>還沒有經期紀錄</b><p>點經期開始的那一天，按「經期這天開始」，之後就會幫你預測下一次。</p>'; return; }
  const last = st.starts[st.starts.length - 1], cur = periodOn(today, st), expected = addDays(last, st.avgCycle);
  const next = preds[0], nd = diffDays(today, next), ov = addDays(next, -14);
  const status = cur ? `經期第 ${diffDays(cur.start, today) + 1} 天` : expected < today ? `比預測晚了 ${diffDays(expected, today)} 天` : '';
  card.innerHTML = `<div class="pc-h"><b>預估</b>${status ? `<span class="pc-st">${status}</span>` : ''}</div>
    <div class="pc-g"><div class="pc c1"><small>平均週期</small><b>${st.avgCycle} 天</b></div>
      <div class="pc c2"><small>上次開始</small><b>${last}</b></div>
      <div class="pc c3"><small>預估下次</small><b>${next}</b><em>${nd === 0 ? '就是今天' : `還有 ${nd} 天`}</em></div>
      <div class="pc c4"><small>預估排卵</small><b>${ov}</b><em>${ov >= today ? `還有 ${diffDays(today, ov)} 天` : ''}</em></div></div>
    <p>經期約 ${st.avgLen} 天${st.enough ? '' : '・記錄兩次以上，預測會更準'}。排卵期、黃體期、安全期只是用平均週期推算的參考，不能拿來避孕。</p>`;
}
function phaseOn(day, st, preds) {               // v0.35 這天在週期的哪一段：ovul 排卵期／luteal 黃體期／safe 安全期
  if (!st.hasData || day < st.starts[0]) return '';
  const starts = [...new Set(st.starts.concat(preds))].sort();
  let S = null, N = null;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= day) { S = starts[i]; N = starts[i + 1] || addDays(S, st.avgCycle); }
  if (!S) return '';
  if (N > addDays(S, 60)) N = addDays(S, st.avgCycle);
  const p = pv.periods.find(x => x.start === S), pe = p ? periodEnd(p, st) : addDays(S, st.avgLen - 1);
  if (day <= pe || day >= N) return '';
  const ov = addDays(N, -14);
  if (day >= addDays(ov, -2) && day <= addDays(ov, 2)) return 'ovul';
  return day > addDays(ov, 2) ? 'luteal' : 'safe';
}

let mCur = ymd(new Date()).slice(0, 7);
let mMode = (() => { try { return localStorage.getItem('our-calendar-mmode') || 'events'; } catch (e) { return 'events'; } })();   // v0.30 多了 week＝週
const mondayOf = day => addDays(day, -monOffset(parseYmd(day)));
let wCur = mondayOf(ymd(new Date()));   // events＝只看行程、period＝只看經期
function renderMonth() {
  const [y, m] = mCur.split('-').map(Number);
  $('#m-title').textContent = `${y}年${m}月`;
  const first = new Date(y, m - 1, 1), daysIn = new Date(y, m, 0).getDate();
  const start = addDays(ymd(first), -monOffset(first)), cells = Math.ceil((monOffset(first) + daysIn) / 7) * 7;
  const st = cycleStats(), preds = predictions(st), today = ymd(new Date()), evMode = mMode !== 'period', wkMode = mMode === 'week';
  if (wkMode) { const a = parseYmd(wCur), b = parseYmd(addDays(wCur, 6));
    $('#m-title').textContent = `${a.getMonth() + 1}/${a.getDate()} – ${b.getMonth() + 1}/${b.getDate()}`; }
  $('#m-today').textContent = wkMode ? '回到本週' : '回到本月';
  document.querySelector('.mframe').classList.toggle('wk', wkMode);
  document.querySelectorAll('.mtabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === mMode));
  $('#cycle-card').hidden = evMode;
  document.body.classList.toggle('th-period', !evMode);
  document.body.classList.toggle('th-week', wkMode);                 // v0.32 週曆自己的顏色
  if (!$('#page-month').hidden) document.querySelector('meta[name=theme-color]').setAttribute('content', wkMode ? '#E3EEFA' : evMode ? '#E4F4EC' : '#FDEAE1');
  $('#cycle-log').hidden = evMode; if (!evMode) renderCycleLog(st);
  $('#m-deco').hidden = true;                    // v0.29 Sarah：月曆下面不要人物貓狗
  $('#mgrid').classList.toggle('evmode', evMode && !wkMode); $('#mgrid').classList.toggle('wkmode', wkMode);
  $('#legend').innerHTML = evMode
    ? '<span><i class="dot ben"></i>Ben</span><span><i class="dot sarah"></i>Sarah</span><span><i class="dot both"></i>一起</span><span><i class="dot work"></i>公事</span>'
    : '<span class="lgc period">月經期</span><span class="lgc predict">預估月經</span><span class="lgc ovul">排卵期</span><span class="lgc luteal">黃體期</span><span class="lgc safe">安全期</span><span class="lg-icons">💧量　🤕症狀　🫧分泌物　💩大便　❤️親密　📝備註</span>';
  $('#m-hint').textContent = wkMode ? '左右滑可以換週，或點上面小月曆的日期跳到那週。點一欄可以看、也可以新增行程；每天、平日重複的（例如起床）不顯示。' : evMode
    ? '左右滑可以換月份。點日期可以看、也可以新增行程。整天和好幾天的行程（例如旅行）會變成一條色條；每天、平日重複的（例如起床）不顯示。'
    : '左右滑可以換月份。點一下日期記錄經期和身體狀況；這些紀錄只存在這支手機，不會給別人看到。';
  if (!evMode) renderCycleCard(st, preds);
  if (wkMode) { $('#mgrid').innerHTML = weekList(wCur, today) + habitTable(wCur, today); return; }
  if (evMode) { $('#mgrid').innerHTML = monthWeeks(start, cells, today); return; }
  let h = '';
  for (let i = 0; i < cells; i++) {
    const day = addDays(start, i);
    const cls = ['mday'];
    if (day.slice(0, 7) !== mCur) cls.push('out');
    if (day === today) cls.push('today');
    let inner = '';
    if (evMode) {
      const evs = db.events.filter(e => e.repeat !== 'daily' && e.repeat !== 'weekdays' && occursOn(e, day))
        .sort((a, b) => a.start < b.start ? -1 : 1);
      inner = evs.slice(0, 3).map(e => `<span class="mini ${e.owner}${e.ghost ? ' evg' : ''}">${e.ghost === 'moved' ? '↪' : e.ghost ? '✕' : ''}${esc(e.title)}</span>`).join('')
        + (evs.length > 3 ? `<span class="more">+${evs.length - 3}</span>` : '');
    } else {
      const pd = periodOn(day, st);
      if (pd && (pd.end || day <= today)) cls.push('period');            // 還沒結束的經期，未來的日子用「預測」樣式
      else if (pd || predictedOn(day, preds, st)) cls.push('predict');
      else { const ph = phaseOn(day, st, preds); if (ph) cls.push('ph-' + ph); }
      if (pv.logs[day]) inner = logIcons(pv.logs[day]);
    }
    h += `<button class="${cls.join(' ')}" data-day="${day}"><span class="num">${parseYmd(day).getDate()}</span>${inner}</button>`;
  }
  $('#mgrid').innerHTML = h;
}

// v0.29 月曆（行事曆模式）：一週一列、有格線；整天／多天＝實心長條，一般行程＝淡底小格
function monthWeeks(start, cells, today) {
  let h = '';
  for (let w = 0; w < cells / 7; w++) {
    const ws = addDays(start, w * 7), days = Array.from({ length: 7 }, (_, i) => addDays(ws, i)), we = days[6];
    const segs = [];
    db.events.filter(e => e.allDay && !e.ghost).forEach(e => {
      if (isMulti(e)) {
        if (e.endDate < ws || e.date > we) return;
        const a = e.date < ws ? ws : e.date, b = e.endDate > we ? we : e.endDate;
        segs.push({ c0: diffDays(ws, a), c1: diffDays(ws, b), cls: e.owner, t: e.title, cont: e.date < ws, on: e.endDate > we });
      } else days.forEach((d, i) => { if (occursOn(e, d)) segs.push({ c0: i, c1: i, cls: e.owner, t: e.title }); });
    });
    days.forEach((d, i) => cardReminders(d).forEach(r => segs.push({ c0: i, c1: i, cls: 'card-' + r.kind, t: r.short })));
    segs.sort((p, q) => (q.c1 - q.c0) - (p.c1 - p.c0) || p.c0 - q.c0);          // 長的先排
    const lanes = [];
    segs.forEach(s => { let l = 0; while ((lanes[l] || []).some(o => !(s.c1 < o.c0 || s.c0 > o.c1))) l++; (lanes[l] = lanes[l] || []).push(s); s.lane = l; });
    h += `<div class="mwk" style="--lanes:${lanes.length}">`;
    days.forEach(day => {
      const cls = ['mday']; if (day.slice(0, 7) !== mCur) cls.push('out'); if (day === today) cls.push('today');
      const evs = db.events.filter(e => !e.allDay && e.repeat !== 'daily' && e.repeat !== 'weekdays' && occursOn(e, day)).sort((a, b) => a.start < b.start ? -1 : 1);
      const inner = evs.map(e => `<span class="mini ${e.owner}${e.ghost ? ' evg' : ''}">${e.ghost === 'moved' ? '↪' : e.ghost ? '✕' : ''}${esc(e.title)}</span>`).join('');
      h += `<button class="${cls.join(' ')}" data-day="${day}"><span class="num">${parseYmd(day).getDate()}</span><span class="mtimed">${inner}</span></button>`;
    });
    h += segs.map(s => `<span class="mbar ${s.cls}${s.cont ? ' cont' : ''}${s.on ? ' on' : ''}" style="--c0:${s.c0};--span:${s.c1 - s.c0 + 1};--lane:${s.lane}">${s.cls === 'both' ? '♥ ' : ''}${esc(s.t)}</span>`).join('');
    h += '</div>';
  }
  return h;
}

// v0.31 週檢視：上面小月曆，下面七天並排七欄
function weekList(ws, today) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  // 小月曆：顯示這週所在的月份（這週跨月時，以星期四那天的月份為準）
  const ref = parseYmd(days[3]), y = ref.getFullYear(), m = ref.getMonth();
  const first = new Date(y, m, 1), st = addDays(ymd(first), -monOffset(first)), n = Math.ceil((monOffset(first) + new Date(y, m + 1, 0).getDate()) / 7) * 7;
  let mini = `<div class="wmini"><div class="wmini-h"><button class="wm-nav" data-wm="-1" aria-label="上個月">‹</button><b>${y}年${m + 1}月</b><button class="wm-nav" data-wm="1" aria-label="下個月">›</button></div><div class="wmini-g">`
    + WEEK_MON.split('').map(c => `<span class="wm-w">${c}</span>`).join('');
  for (let i = 0; i < n; i++) {
    const d = addDays(st, i), has = allDayOn(d).length || db.events.some(e => !e.allDay && !e.ghost && e.repeat !== 'daily' && e.repeat !== 'weekdays' && occursOn(e, d));
    mini += `<button class="wm-d${parseYmd(d).getMonth() !== m ? ' out' : ''}${d >= ws && d <= days[6] ? ' inwk' : ''}${d === today ? ' today' : ''}" data-wday="${d}">${parseYmd(d).getDate()}${has ? '<i></i>' : ''}</button>`;
  }
  mini += '</div></div>';
  const cols = days.map(day => {
    const d = parseYmd(day), ad = allDayOn(day), cards = cardReminders(day);
    const evs = db.events.filter(e => !e.allDay && !e.ghost && e.repeat !== 'daily' && e.repeat !== 'weekdays' && occursOn(e, day)).sort((a, b) => a.start < b.start ? -1 : 1);
    return `<button class="wcol${day === today ? ' today' : ''}${d.getDay() % 6 === 0 ? ' wkend' : ''}" data-day="${day}">
      <span class="wc-h"><small>${WEEK[d.getDay()]}</small><b>${d.getDate()}</b></span>
      ${ad.map(e => `<span class="wc-ad ${e.owner}">${esc(e.title)}</span>`).join('')}${cards.map(c => `<span class="wc-ad card-${c.kind}">${esc(c.short || c.title)}</span>`).join('')}
      ${evs.map(e => `<span class="wc-ev ${e.owner}"><em>${e.start}</em>${esc(e.title)}</span>`).join('')}</button>`;
  }).join('');
  return mini + `<div class="wcols">${cols}</div>`;
}

function startPeriod(day, st) {
  pv.periods.filter(x => !x.end && x.start < day).forEach(x => {   // 上一次忘了按結束 → 自動補上
    const e1 = addDays(x.start, st.avgLen - 1), e2 = addDays(day, -1); x.end = e1 < e2 ? e1 : e2;
  });
  pv.periods.push({ start: day, end: null });
  savePv(); renderMonth(); openDay(day, true); toast('已記錄經期開始');
}
function logIcons(l) {                        // 月曆日期下面的小圖示：有記錄哪些狀況
  const ic = [];
  if (l.mood != null) ic.push(MOOD[l.mood]);
  if (l.flow != null) ic.push('💧');
  if (l.pain > 0 || (l.sym && l.sym.length)) ic.push('🤕');
  if (l.dis != null) ic.push('🫧');
  if (l.poop != null) ic.push('💩');
  if (l.sex > 0) ic.push('❤️');
  if (l.note) ic.push('📝');
  return ic.length ? `<span class="licons">${ic.slice(0, 4).join('')}${ic.length > 4 ? '…' : ''}</span>` : '';
}
function openDay(day, edit = false) {
  const st = cycleStats(), today = ymd(new Date()), p = periodOn(day, st);
  const evs = db.events.filter(e => occursOn(e, day)).sort((a, b) => a.start < b.start ? -1 : 1);
  const d = parseYmd(day);
  let html = `<h3>${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）</h3>`;
  if (mMode !== 'period') {
    const cards = cardReminders(day);
    evs.sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0));
    html += `<div class="evlist">${cards.map(c => `<div class="evrow card-${c.kind}"><span>整天</span>${esc(c.title)}</div>`).join('')}${evs.length ? evs.map(e => `<button class="evrow ${e.owner}${e.ghost ? ' evg' : ''}" ${e.allDay ? `data-ev="${e.id}"` : 'data-goto="1"'}>
      <span>${e.allDay ? (isMulti(e) ? `${md(e.date)}–${md(e.endDate)}` : '整天') : e.start + (e.end && !e.ghost ? '–' + e.end : '')}</span>${e.ghost === 'moved' ? `↪ ${esc(e.title)} 移至${e.to ? dayLabel(e.to.date) : '別天'}` : e.ghost ? `✕ ${esc(e.title)} 已取消` : esc(e.title)}${e.from ? `<em class="evnote">↩ 從${dayLabel(e.from.date)}移過來</em>` : ''}${e.note && !e.ghost ? `<em class="evnote">📝 ${esc(e.note)}</em>` : ''}</button>`).join('') : (cards.length ? '' : '<p class="hint">這天沒有行程</p>')}</div>
      <div class="btns"><button class="primary" id="d-add">＋ 在這天新增行程</button><button id="d-trip">✈️ 新增一起的多天行程（例如旅行）</button><button id="d-goto">打開這天的時間軸</button><button id="p-close">關閉</button></div>`;
    openSheet(html);
    $('#sheet').querySelectorAll('[data-goto]').forEach(b => b.onclick = () => goDay(day));
    $('#d-goto').onclick = () => goDay(day);
    $('#d-add').onclick = () => openEvent(null, { date: day });
    $('#d-trip').onclick = () => openEvent(null, { date: day, owner: 'both', allDay: true, endDate: addDays(day, 2) });
    $('#sheet').querySelectorAll('[data-ev]').forEach(b => b.onclick = () => openEvent(db.events.find(x => x.id === b.dataset.ev)));
    $('#p-close').onclick = closeSheet;
    return;
  }
  const log = pv.logs[day] || {};
  const opt = (key, arr, cls = '') => `<div class="opts ${cls}">${arr.map((t, i) => `<button class="${log[key] === i ? 'on' : ''}" data-k="${key}" data-i="${i}">${t}</button>`).join('')}</div>`;
  const multi = (key, arr) => `<div class="opts wrap">${arr.map((t, i) => `<button class="${(log[key] || []).includes(i) ? 'on' : ''}" data-m="${key}" data-i="${i}">${t}</button>`).join('')}</div>`;
  const body = `<label>症狀（可以選很多個）</label>${multi('sym', SYMPTOMS)}
      <label>分泌物</label>${opt('dis', DISCHARGE, 'wrap')}
      <label>大便</label>${opt('poop', POOP, 'wrap')}
      <label>性行為</label>${opt('sex', SEX, 'wrap')}
      <label>心情</label>${opt('mood', MOOD)}
      <label>備註</label><input id="p-note" value="${esc(log.note || '')}" placeholder="例如：想吃甜的、睡不好">`;
  // 以前的日子：先只顯示那天有選的項目，按「修改紀錄」才出現全部選項
  if (day < today && !edit) {
    const rows = [];
    if (log.flow != null) rows.push(['量', FLOW[log.flow]]);
    if (log.pain != null) rows.push(['經痛', PAIN[log.pain]]);
    if (log.sym && log.sym.length) rows.push(['症狀', log.sym.map(i => SYMPTOMS[i]).join('、')]);
    if (log.dis != null) rows.push(['分泌物', DISCHARGE[log.dis]]);
    if (log.poop != null) rows.push(['大便', POOP[log.poop]]);
    if (log.sex != null) rows.push(['性行為', SEX[log.sex]]);
    if (log.mood != null) rows.push(['心情', MOOD[log.mood]]);
    if (log.note) rows.push(['備註', esc(log.note)]);
    html += (p ? `<p class="period-tag">經期第 ${diffDays(p.start, day) + 1} 天</p>` : '')
      + (rows.length ? `<div class="summary">${rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`
        : '<p class="hint">這天沒有記錄身體狀況。</p>')
      + `<div class="btns"><button class="primary" id="p-edit">${rows.length ? '修改紀錄' : '新增紀錄'}</button>
        ${p ? '' : '<button id="p-start">經期這天開始</button>'}<button id="p-close">關閉</button></div>`;
    openSheet(html);
    $('#p-edit').onclick = () => openDay(day, true);
    $('#p-close').onclick = () => { closeSheet(); renderMonth(); };
    if ($('#p-start')) $('#p-start').onclick = () => startPeriod(day, st);
    return;
  }
  if (p) {
    html += `<p class="period-tag">經期第 ${diffDays(p.start, day) + 1} 天${p.end ? '' : '（還沒按結束）'}</p>
      <label>量</label>${opt('flow', FLOW)}
      <label>經痛</label>${opt('pain', PAIN)}
      ${body}
      <div class="btns">
        ${p.end === day ? '' : '<button id="p-end">經期在這天結束</button>'}
        <button class="danger" id="p-del">刪除這次經期紀錄</button>
        <button id="p-close">完成</button>
      </div>`;
  } else if (day > today) {
    html += `<p class="hint">還沒到的日子不能記錄經期。</p><div class="btns"><button id="p-close">關閉</button></div>`;
  } else {
    html += `<div class="btns"><button class="primary" id="p-start">經期這天開始</button></div>
      <p class="hint">不是經期的日子，也可以記錄身體狀況：</p>${body}
      <div class="btns"><button id="p-close">完成</button></div>`;
  }
  openSheet(html);
  $('#p-close').onclick = () => { if ($('#p-note')) $('#p-note').onchange(); closeSheet(); renderMonth(); };
  if ($('#p-start')) $('#p-start').onclick = () => startPeriod(day, st);
  if (day > today) return;
  $('#sheet').querySelectorAll('.opts button').forEach(b => b.onclick = () => {
    const log = pv.logs[day] = pv.logs[day] || {}, i = Number(b.dataset.i);
    if (b.dataset.m) {                                   // 可以複選（症狀）
      const k = b.dataset.m, arr = log[k] = log[k] || [];
      const at = arr.indexOf(i); if (at >= 0) arr.splice(at, 1); else arr.push(i);
      if (!arr.length) delete log[k];
      b.classList.toggle('on', at < 0);
    } else {                                             // 單選（再按一次取消）
      const k = b.dataset.k;
      if (log[k] === i) delete log[k]; else log[k] = i;
      b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && log[k] === i));
    }
    if (!Object.keys(log).length) delete pv.logs[day];
    savePv();
  });
  $('#p-note').onchange = () => {
    const v = $('#p-note').value.trim(), log = pv.logs[day] = pv.logs[day] || {};
    if (v) log.note = v; else delete log.note;
    if (!Object.keys(log).length) delete pv.logs[day];
    savePv();
  };
  if (!p) return;
  if ($('#p-end')) $('#p-end').onclick = () => { p.end = day; savePv(); renderMonth(); openDay(day, true); toast('已記錄經期結束'); };
  $('#p-del').onclick = () => {
    $('#p-del').outerHTML = '<button class="danger" id="p-del2">確定刪除（不能復原）</button>';
    $('#p-del2').onclick = () => {
      const end = periodEnd(p, st);
      Object.keys(pv.logs).forEach(k => { if (k >= p.start && k <= end) {      // 只刪經期的量和經痛，其他症狀留著
        delete pv.logs[k].flow; delete pv.logs[k].pain; if (!Object.keys(pv.logs[k]).length) delete pv.logs[k]; } });
      pv.periods = pv.periods.filter(x => x !== p); savePv(); closeSheet(); renderMonth(); toast('已刪除');
    };
  };
}

// ---------- 切換頁面 ----------
function showPage(name) {
  ['day', 'month', 'stock'].forEach(n => $('#page-' + n).hidden = n !== name);
  document.body.className = 'th-' + name;                      // 每個分頁不同顏色
  const tc = { day: '#FCE9EF', month: mMode === 'period' ? '#FDEAE1' : mMode === 'week' ? '#E3EEFA' : '#E4F4EC', stock: '#ECE6F7' }[name];
  if (name === 'month') wCur = mondayOf(sel);
  document.querySelector('meta[name=theme-color]').setAttribute('content', tc);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.page === name));
  if (name === 'month') { mCur = sel.slice(0, 7); renderMonth(); }
  else if (name === 'stock') renderStock();
  else render();
}
function goDay(day) { sel = day; closeSheet(); showPage('day'); scrollToNow(); }
function slideMonth(n) {
  const g = $('#mgrid'); g.classList.remove('slide-l', 'slide-r'); void g.offsetWidth;
  if (mMode === 'week') { wCur = addDays(wCur, 7 * n); renderMonth(); } else shiftMonth(n);
  g.classList.add(n > 0 ? 'slide-l' : 'slide-r');
}
const shiftMonth = n => { const [y, m] = mCur.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); mCur = ymd(d).slice(0, 7); renderMonth(); };
function bindAllDay() {
  const box = $('#allday'); if (!box) return;
  box.addEventListener('click', ev => {
    if (ev.target.closest('#ad-add')) return openEvent(null, { allDay: true });
    const b = ev.target.closest('[data-id]'); if (b) openEvent(db.events.find(x => x.id === b.dataset.id));
  });
}
function bindMonth() {
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => showPage(b.dataset.page));
  // 左右滑換月
  let sx = null, sy = 0;
  const ms = $('#page-month .mscroll');
  ms.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  ms.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) slideMonth(dx < 0 ? 1 : -1);
  });
  $('#m-today').onclick = () => { mCur = ymd(new Date()).slice(0, 7); wCur = mondayOf(ymd(new Date())); renderMonth(); };
  $('#mgrid').addEventListener('click', habitClick);
  $('#mgrid').addEventListener('click', e => {
    const nav = e.target.closest('[data-wm]'); if (nav) { const r = parseYmd(addDays(wCur, 3)); wCur = mondayOf(ymd(new Date(r.getFullYear(), r.getMonth() + +nav.dataset.wm, 1))); return renderMonth(); }
    const w = e.target.closest('[data-wday]'); if (w) { wCur = mondayOf(w.dataset.wday); return renderMonth(); }
    const b = e.target.closest('.mday,.wday,.wcol'); if (b) openDay(b.dataset.day); });
  document.querySelectorAll('.mtabs button').forEach(b => b.onclick = () => {
    mMode = b.dataset.mode; try { localStorage.setItem('our-calendar-mmode', mMode); } catch (e) { }
    renderMonth();
  });
}

// ====================================================================
// 庫存＋採買清單（兩人共用）
// ====================================================================
const ICONS = ['🧴', '🧻', '🧼', '🪥', '🧽', '🧺', '🥚', '🥛', '🍞', '🧀', '🍚', '🍜', '☕', '🧂', '🍳', '🥫', '🍎', '🐱', '💊', '📦'];
let stockTab = 'stock';
const isLow = s => s.qty <= s.low;
const fmtQty = n => Math.round(n * 100) / 100;

// ---------- v0.17 庫存區域＋小房子（參考 HomeStock，Adam 原創 SVG） ----------
// db.zones：[{ id, name, icon, spot }]；spot＝房子裡的位置（fridge/counter/sink/shower 是家具，f1–f5 是地上的紙箱）
// db.stock 每一項多一個 zone（區域 id，'' ＝未分區）
const SPOTS = { fridge: [0.8, 0.8, 2.8], counter: [4.3, 0.5, 1.25], dining: [2.4, 3.9, .8], pantry: [.6, 3.3, 1.9], toilet: [8.0, 1.2, 1.5], bed: [1.8, 7.3, .8],
  garage: [12.0, 8.6, .8], garden: [2.9, 11.6, .5], pet: [12.2, 2.0, .9],
  f1: [2.4, 4.8, .6], f2: [5.6, 9.2, .6], f3: [9.2, 9.1, .6], f4: [3.9, 9.3, .6], f5: [8.9, 6.0, .6] };
const ZICONS = ['🐾', '🧊', '🍳', '🍽️', '🥫', '🛁', '🚽', '🌷', '🧰', '🚰', '🚿', '🛋️', '🛏️', '🧺', '🚪', '🐱', '🚗', '📦', '🗄️', '🪴', '🧸'];
if (!db.zones) {
  db.zones = [{ id: 'z-fridge', name: '冰箱', icon: '🧊', spot: 'fridge' }, { id: 'z-counter', name: '流理臺', icon: '🍳', spot: 'counter' },
    { id: 'z-sink', name: '洗手台', icon: '🚰', spot: 'sink' }, { id: 'z-shower', name: '淋浴間', icon: '🚿', spot: 'shower' }];
  const guess = n => /蛋|奶|起司|乳酪|肉|火腿|菜|果|優格/.test(n) ? 'z-fridge' : /洗髮|沐浴|潤髮/.test(n) ? 'z-shower'
    : /牙|洗手|洗面|刮鬍|衛生紙/.test(n) ? 'z-sink' : /米|麵|油|鹽|糖|醬|洗碗|菜瓜布/.test(n) ? 'z-counter' : '';
  db.stock.forEach(s => { if (s.zone === undefined) s.zone = guess(s.name); });
  save();
}
if ((db.zoneV || 1) < 2) {
  const sink = db.zones.find(z => z.spot === 'sink'), shower = db.zones.find(z => z.spot === 'shower');
  let wc = shower || db.zones.find(z => z.spot === 'toilet');
  if (!wc) { wc = { id: 'z-wc', name: '廁所', icon: '🚽', spot: 'toilet' }; db.zones.push(wc); }
  Object.assign(wc, { name: shower && shower.name !== '淋浴間' ? shower.name : '廁所', icon: shower && shower.name !== '淋浴間' ? shower.icon : '🚽', spot: 'toilet' });
  if (sink) { db.stock.forEach(s => { if (s.zone === sink.id) s.zone = wc.id; }); db.zones = db.zones.filter(z => z !== sink); }
  if (!db.zones.some(z => z.spot === 'bed')) db.zones.push({ id: 'z-room', name: '房間', icon: '🛏️', spot: 'bed' });
  db.zones.forEach(z => { if (z.spot && !SPOTS[z.spot]) z.spot = ''; });
  db.zoneV = 2; save();
}
setTimeout(() => { if ((db.zoneV || 1) >= 6) return;   // v0.24：加寵物房（等其他搬家跑完）
  if (!db.zones.some(z => z.spot === 'pet')) db.zones.push({ id: 'z-pet', name: '寵物房', icon: '🐾', spot: 'pet' });
  db.zoneV = 6; save(); if (!$('#page-stock').hidden) renderStock();
}, 0);
if ((db.zoneV || 1) === 4) {                                // v0.23：加餐廳
  if (!db.zones.some(z => z.spot === 'dining')) db.zones.push({ id: 'z-dining', name: '餐廳', icon: '🍽️', spot: 'dining' });
  db.zoneV = 5; save();
}
if ((db.zoneV || 1) < 4 && (db.zoneV || 1) >= 3) {          // v0.22：加車庫、花園
  if (!db.zones.some(z => z.spot === 'garage')) db.zones.push({ id: 'z-garage', name: '車庫', icon: '🚗', spot: 'garage' });
  if (!db.zones.some(z => z.spot === 'garden')) db.zones.push({ id: 'z-garden', name: '花園', icon: '🌷', spot: 'garden' });
  if (!db.zones.some(z => z.spot === 'dining')) db.zones.push({ id: 'z-dining', name: '餐廳', icon: '🍽️', spot: 'dining' });
  db.zoneV = 5; save();
}
if ((db.zoneV || 1) < 3) {
  const wc = db.zones.find(z => z.spot === 'toilet');
  if (wc && wc.name === '廁所') Object.assign(wc, { name: '浴室廁所', icon: '🛁' });
  if (!db.zones.some(z => z.spot === 'pantry')) {
    const pz = { id: 'z-pantry', name: '儲藏櫃', icon: '🥫', spot: 'pantry' }; db.zones.push(pz);
    db.stock.forEach(s => { if ((!db.zones.some(z => z.id === s.zone) || s.zone === 'z-counter') && /泡麵|麵|醬|鹽|糖|胡椒|調味|罐頭|醋|味精/.test(s.name)) s.zone = pz.id; });
  }
  db.zoneV = 3;
  if (!db.zones.some(z => z.spot === 'garage')) db.zones.push({ id: 'z-garage', name: '車庫', icon: '🚗', spot: 'garage' });
  if (!db.zones.some(z => z.spot === 'garden')) db.zones.push({ id: 'z-garden', name: '花園', icon: '🌷', spot: 'garden' });
  if (!db.zones.some(z => z.spot === 'dining')) db.zones.push({ id: 'z-dining', name: '餐廳', icon: '🍽️', spot: 'dining' });
  db.zoneV = 5; save();
}
let selZone = '';                       // '' ＝全部；'_none' ＝未分區；其他＝區域 id
const zoneOf = id => db.zones.find(z => z.id === id);
const inZone = (s, z) => z === '' ? true : z === '_none' ? !zoneOf(s.zone) : s.zone === z;

// 等角投影：房間 10×10 格，牆高 3
const ISO = (x, y, z = 0) => [178 + (x - y) * 12.2, 50 + (x + y) * 6.1 - z * 10.6];   // v0.22 縮小，放得下車庫和花園
const P = a => a.map(p => ISO(...p).map(n => n.toFixed(1)).join(',')).join(' ');
const poly = (a, fill, extra = '') => `<polygon points="${P(a)}" fill="${fill}" ${extra}/>`;
function box(x, y, w, d, h, top, left, right, z0 = 0) {
  return poly([[x, y + d, z0], [x + w, y + d, z0], [x + w, y + d, z0 + h], [x, y + d, z0 + h]], left) +
    poly([[x + w, y, z0], [x + w, y + d, z0], [x + w, y + d, z0 + h], [x + w, y, z0 + h]], right) +
    poly([[x, y, z0 + h], [x + w, y, z0 + h], [x + w, y + d, z0 + h], [x, y + d, z0 + h]], top);
}
function tiles(x0, y0, x1, y1, a, b) {
  let h = '';
  for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) h += poly([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]], (x + y) % 2 ? a : b);
  return h;
}
function houseStatic() {
  // v0.20 格局：後左＝廚房（冰箱、流理臺、儲藏櫃）、後右＝浴室廁所（浴缸＋馬桶）、前左＝房間（離浴室最遠）、前右＝客廳
  let h = '';
  h += box(-.9, -.9, 14.6, 14.1, .3, '#BFDDA6', '#A3C98B', '#93BB7C', -.7);                      // 草地（v0.22 加大）
  h += box(0, 0, 10, 10, .4, '#E9C99B', '#C9A77A', '#B8966A', -.4);                                // 地板
  h += tiles(0, 0, 5, 4, '#F6E3C9', '#FBEFDF') + tiles(5, 0, 10, 4, '#D4E8F1', '#EEF6FA');         // 廚房、浴室地磚
  for (let y = 4.5; y < 10; y += 1) h += `<polyline points="${P([[0, y], [10, y]])}" stroke="#DDB989" stroke-width=".8" fill="none"/>`;
  h += poly([[0, 5.55], [4.7, 5.55], [4.7, 10], [0, 10]], '#F2DDC0');                                // 房間地板
  h += poly([[1.0, 8.95], [4.3, 8.95], [4.3, 9.8], [1.0, 9.8]], '#F6D6DC', 'opacity=".9"');          // 房間地毯
  h += poly([[5.8, 5.7], [9.6, 5.7], [9.6, 8.4], [5.8, 8.4]], '#F7D88F', 'opacity=".85"');           // 客廳地毯
  // 後面兩道牆＋窗
  h += poly([[0, 0, 0], [5, 0, 0], [5, 0, 3], [0, 0, 3]], '#F6E7D6') + poly([[5, 0, 0], [10, 0, 0], [10, 0, 3], [5, 0, 3]], '#E2EEF4');
  h += poly([[0, 0, 0], [0, 5.5, 0], [0, 5.5, 3], [0, 0, 3]], '#F6E7D6') + poly([[0, 5.5, 0], [0, 10, 0], [0, 10, 3], [0, 5.5, 3]], '#F1DCE3');
  h += poly([[-.3, -.3, 3], [10, -.3, 3], [10, 0, 3], [0, 0, 3], [0, 10, 3], [-.3, 10, 3]], '#CDB8A4');
  const win = (a, fill = '#BFE0F2') => poly(a, fill, 'stroke="#fff" stroke-width="2"');
  h += win([[2.2, 0, 1.7], [3.6, 0, 1.7], [3.6, 0, 2.7], [2.2, 0, 2.7]]) + win([[6.6, 0, 1.8], [7.6, 0, 1.8], [7.6, 0, 2.7], [6.6, 0, 2.7]]);
  h += win([[0, 8.8, 1.3], [0, 9.7, 1.3], [0, 9.7, 2.5], [0, 8.8, 2.5]]);
  h += poly([[0, 6.6, 1.7], [0, 7.8, 1.7], [0, 7.8, 2.5], [0, 6.6, 2.5]], '#F2A7B5', 'stroke="#fff" stroke-width="1.5"');   // 床頭上的畫
  // 廚房：冰箱
  h += box(.15, .2, 1.3, 1.2, 2.8, '#C6ECE1', '#8FD1C1', '#7BC0B0');
  h += `<polyline points="${P([[.15, 1.41, 1.9], [1.45, 1.41, 1.9]])}" stroke="#6FB2A2" stroke-width="1" fill="none"/>`;
  h += `<polyline points="${P([[1.2, 1.42, 1.1], [1.2, 1.42, 1.7]])} ${P([[1.2, 1.42, 2.1], [1.2, 1.42, 2.6]])}" stroke="#fff" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
  // 廚房：儲藏櫃（調味料、泡麵）— 靠左牆、冰箱前面
  h += box(.15, 1.6, .95, 1.8, 2.4, '#EBD3B4', '#D9B78C', '#C9A57A');
  h += `<polyline points="${P([[1.11, 2.5, .1], [1.11, 2.5, 2.3]])}" stroke="#B48E62" stroke-width="1" fill="none"/>`;
  h += `<polyline points="${P([[1.11, 1.6, 1.2], [1.11, 3.4, 1.2]])}" stroke="#B48E62" stroke-width="1" fill="none"/>`;
  [[2.3, 1.5], [2.7, 1.5], [2.3, 1.9], [2.7, 1.9]].forEach(([y, z]) => h += `<polyline points="${P([[1.11, y, z], [1.11, y, z + .3]])}" stroke="#fff" stroke-width="1.4" stroke-linecap="round" fill="none"/>`);
  { [[.55, 2.0, '#E9776B'], [.6, 2.45, '#F2C14E'], [.55, 2.9, '#7FB07A']].forEach(([x, y, c]) => h += box(x - .12, y - .12, .24, .24, .32, c, c, c, 2.4)); }   // 櫃子上的調味罐
  // 餐廳（v0.23）：廚房前半部，地墊＋餐桌＋四張椅子＋桌上小花
  h += poly([[1.6, 2.1], [4.6, 2.1], [4.6, 4.3], [1.6, 4.3]], '#F1DFC6');
  const chair = (x, y, back) => box(x, y, .5, .45, .45, '#E3B988', '#C99A68', '#B98A58') + (back ? box(x, back === 'n' ? y : y + .38, .5, .07, 1.0, '#E3B988', '#C99A68', '#B98A58') : '');
  h += chair(2.35, 2.25, 'n') + chair(3.25, 2.25, 'n');
  h += box(2.1, 2.75, 1.9, 1.0, .75, '#F4E1C7', '#D9B88E', '#C9A67A');                                     // 餐桌
  { const [fx, fy] = ISO(3.05, 3.25, .76); h += `<rect x="${fx - 1.5}" y="${fy - 6}" width="3" height="6" rx="1" fill="#BFE0F2"/><circle cx="${fx}" cy="${fy - 7}" r="2.4" fill="#F28CA8"/>`; }
  h += chair(2.35, 3.85, 's') + chair(3.25, 3.85, 's');
  // 流理臺（水槽＋爐子）
  h += box(1.6, .15, 3.1, 1.1, 1.25, '#FFFFFF', '#ECCDA5', '#DBB88C');
  h += poly([[1.9, .35, 1.26], [2.8, .35, 1.26], [2.8, 1.05, 1.26], [1.9, 1.05, 1.26]], '#C9DEE9');
  h += poly([[3.3, .35, 1.26], [4.4, .35, 1.26], [4.4, 1.05, 1.26], [3.3, 1.05, 1.26]], '#4A3A3F', 'opacity=".75"');
  [[3.6, .7], [4.1, .7]].forEach(([x, y]) => { const [cx, cy] = ISO(x, y, 1.27); h += `<ellipse cx="${cx}" cy="${cy}" rx="3.4" ry="1.7" fill="none" stroke="#F2A7B5" stroke-width="1"/>`; });
  [2.3, 3.4].forEach(x => h += `<polyline points="${P([[x, 1.26, .3], [x, 1.26, 1]])}" stroke="#C9A97E" stroke-width="1" fill="none"/>`);
  // 廚房和浴室中間的矮牆
  h += box(4.9, 0, .2, 2.8, 1.6, '#CDB8A4', '#EADFD3', '#F1E6DA');
  // 浴室廁所：馬桶＋浴缸＋毛巾
  h += poly([[5.6, 1.6], [7.9, 1.6], [7.9, 2.8], [5.6, 2.8]], '#B9D9E8', 'opacity=".55"');                 // 腳踏墊
  h += box(6.0, .15, 1.1, .4, 1.45, '#FFFFFF', '#EEF3F6', '#DCE5EA') + box(6.1, .55, .9, 1, .7, '#FFFFFF', '#F2F6F8', '#DCE5EA');
  h += poly([[6.25, .7, .71], [6.85, .7, .71], [6.85, 1.4, .71], [6.25, 1.4, .71]], '#D6E6EE');
  h += box(8.2, .15, 1.7, 2.7, .85, '#FFFFFF', '#EEF3F6', '#DCE5EA');                                     // 浴缸
  h += poly([[8.4, .35, .86], [9.7, .35, .86], [9.7, 2.65, .86], [8.4, 2.65, .86]], '#A9D3EA');
  h += `<polyline points="${P([[8.8, .9, .87], [9.3, .9, .87]])} " stroke="#E6F4FA" stroke-width="1.5" stroke-linecap="round" fill="none"/>`;
  h += `<polyline points="${P([[9.0, 0, 2.2], [9.0, .4, 2.0]])}" stroke="#9FB6C4" stroke-width="2" stroke-linecap="round" fill="none"/>`;   // 水龍頭
  h += poly([[7.4, 0, 1.7], [8.0, 0, 1.7], [8.0, 0, 2.2], [7.4, 0, 2.2]], '#F2B8C2');                     // 毛巾
  h += box(6.2, 3.9, 3.8, .2, 1.4, '#CDB8A4', '#EADFD3', '#F1E6DA');                                     // 浴室和客廳中間的牆
  // 房間（前左，離浴室最遠）：矮牆、床、床頭櫃
  h += box(0, 5.45, 3.4, .2, 1.4, '#CDB8A4', '#EADFD3', '#F1E6DA');                                       // 走道和房間中間（門在右邊）
  h += box(.15, 6.1, .3, 2.5, 1.25, '#C9B0D9', '#B79BC9', '#A88BBB');                                    // 床頭板
  h += box(.45, 6.1, 2.6, 2.5, .55, '#FFFFFF', '#E3D7EC', '#D6C7E2');
  h += box(1.4, 6.1, 1.65, 2.5, .58, '#C7B2DE', '#B39BCF', '#A58DC2');                                    // 被子
  h += box(.55, 6.3, .6, .95, .7, '#FFF8F0', '#F1E6DA', '#E6D8C8') + box(.55, 7.45, .6, .95, .7, '#FFF8F0', '#F1E6DA', '#E6D8C8');
  h += box(.15, 8.75, .5, .5, .65, '#EBD3B4', '#D4B48C', '#C4A37A');
  // 客廳（前右）：沙發靠浴室那道牆、盆栽
  h += box(6.4, 4.15, 3.2, 1.1, .7, '#8CC3B3', '#73AE9E', '#65A090') + box(6.4, 4.15, 3.2, .4, 1.45, '#8CC3B3', '#73AE9E', '#65A090');
  h += box(6.1, 4.15, .3, 1.2, 1, '#8CC3B3', '#73AE9E', '#65A090') + box(9.6, 4.15, .3, 1.2, 1, '#8CC3B3', '#73AE9E', '#65A090');
  h += box(5.3, 4.25, .5, .5, .5, '#C98F6A', '#B97E59', '#A96F4C');
  { const [px, py] = ISO(5.55, 4.5, 1.2); h += `<circle cx="${px}" cy="${py - 4}" r="7" fill="#86BE7E"/><circle cx="${px + 4}" cy="${py - 8}" r="4.5" fill="#9CCD93"/>`; }
  h += box(4.6, 5.55, .2, 4.45, 1.4, '#CDB8A4', '#EADFD3', '#F1E6DA');                                    // 房間和客廳中間（最後畫，在前面）
  h += houseOutside();
  return h;
}
const TABLE = [7.1, 6.3, 1.6, 1.0];        // 茶几（人物會繞過、前後遮擋要排序）
// v0.22 房子外面：右前＝車庫（藍車、工具架）、左前＝小花園（柵欄、花圃、菜園、灑水壺）
function houseOutside() {
  let h = '';
  // 寵物房（v0.24）：粉色牆、貓跳台、狗窩、飯碗、貓砂盆、腳印地墊
  h += box(10.15, .3, 2.95, 3.7, .12, '#FBEBDD', '#E9D3BF', '#DCC4AE');
  h += box(10.15, .15, 2.95, .18, 2.2, '#CDB8A4', '#F7DCD3', '#EECCC2');                                   // 後牆
  h += box(10.0, .15, .15, 3.85, 1.9, '#CDB8A4', '#F7DCD3', '#F3D2C8');                                    // 和浴室中間的牆
  h += poly([[10.5, 1.4, .13], [12.6, 1.4, .13], [12.6, 3.0, .13], [10.5, 3.0, .13]], '#F6C9D3', 'opacity=".55"');   // 地墊
  [[10.9, 1.9], [11.6, 2.5], [12.2, 1.8]].forEach(([x, y]) => { const [cx, cy] = ISO(x, y, .14); h += `<circle cx="${cx}" cy="${cy}" r="1.6" fill="#E79AB0"/><circle cx="${cx - 2}" cy="${cy - 2}" r=".8" fill="#E79AB0"/><circle cx="${cx + 2}" cy="${cy - 2}" r=".8" fill="#E79AB0"/>`; });
  h += box(10.35, .45, .35, .35, 2.4, '#D9B98E', '#C8A577', '#B89568');                                    // 貓跳台柱子
  h += box(10.2, .35, .9, .8, .14, '#F1E6DA', '#E2D3C2', '#D3C2AF', 1.2) + box(10.2, .35, .9, .8, .14, '#F1E6DA', '#E2D3C2', '#D3C2AF', 2.3);
  h += box(11.6, .45, 1.3, 1.05, .3, '#C9A6E3', '#B591D3', '#A580C4');                                     // 狗窩
  h += box(11.75, .6, 1.0, .75, .12, '#F6EEFB', '#E6DAF0', '#DACCE8', .3);
  [[10.55, 3.45, '#F28CA8'], [11.05, 3.45, '#7FB2E0']].forEach(([x, y, c]) => { const [cx, cy] = ISO(x, y, .15); h += `<ellipse cx="${cx}" cy="${cy}" rx="4.2" ry="2.2" fill="${c}"/><ellipse cx="${cx}" cy="${cy - .6}" rx="2.8" ry="1.2" fill="#8B6B4A"/>`; });
  h += box(12.2, 3.0, .75, .75, .3, '#BFD9C8', '#A9C8B4', '#97B8A2');                                       // 貓砂盆
  // 車庫：水泥地、後牆、屋頂只畫邊、工具架
  h += box(10.25, 4.4, 3.2, 5.4, .12, '#DADAD6', '#C4C4BF', '#B5B5B0');
  h += box(10.25, 4.25, 3.2, .2, 2.3, '#B9B2A6', '#E4DED4', '#D3CCC0');
  h += poly([[10.25, 4.25, 2.3], [13.45, 4.25, 2.3], [13.45, 4.45, 2.55], [10.25, 4.45, 2.55]], '#8E9BAA');
  h += box(13.25, 4.45, .2, 5.35, .25, '#8E9BAA', '#7D8A99', '#6F7C8B', 2.3);                              // 屋簷
  h += box(13.2, 4.5, .18, .18, 2.3, '#9AA6B4', '#8894A2', '#7A8694') + box(13.2, 9.55, .18, .18, 2.3, '#9AA6B4', '#8894A2', '#7A8694');   // 柱子
  h += box(10.4, 4.5, 2.6, .55, 1.6, '#D9B98E', '#C8A577', '#B89568');                                    // 工具架
  [.55, 1.1].forEach(z => h += `<polyline points="${P([[10.4, 5.06, z], [13.0, 5.06, z]])}" stroke="#A88458" stroke-width="1" fill="none"/>`);
  [[10.8, '#E9776B'], [11.5, '#7FB07A'], [12.2, '#F2C14E']].forEach(([x, c]) => h += box(x, 4.7, .45, .3, .4, c, c, c, 1.1));
  // 車（側面朝右前）
  h += box(10.9, 6.4, 1.6, 2.9, .55, '#7FB2E0', '#6FA4D6', '#5E93C4', .25) + box(11.0, 7.0, 1.4, 1.7, .45, '#DDEFFB', '#BFDDF1', '#A9CDE6', .8);
  [[11.35, 9.31], [12.15, 9.31], [12.51, 6.9], [12.51, 8.6]].forEach(([x, y]) => { const [cx, cy] = ISO(x, y, .3); h += `<ellipse cx="${cx}" cy="${cy}" rx="2.6" ry="3" fill="#3E3236"/><ellipse cx="${cx}" cy="${cy}" rx="1" ry="1.2" fill="#C9C9C9"/>`; });
  // 花園：柵欄、花圃、菜園、小路、灑水壺
  h += poly([[.2, 10.4], [5.6, 10.4], [5.6, 12.9], [.2, 12.9]], '#B5D69A');
  h += poly([[2.6, 10.4], [3.3, 10.4], [3.3, 12.9], [2.6, 12.9]], '#EADCC0');                              // 小路
  h += box(.4, 10.7, 2, 1.9, .25, '#9C7A5A', '#86664A', '#76583E');                                       // 花圃
  [[.8, 11.0, '#F28CA8'], [1.4, 11.1, '#F7C95A'], [2.0, 11.0, '#B79BE0'], [.9, 11.7, '#F7C95A'], [1.6, 11.8, '#F28CA8'], [2.1, 11.9, '#F8F0E3'], [1.1, 12.3, '#B79BE0'], [1.8, 12.4, '#F28CA8']]
    .forEach(([x, y, c]) => { const [cx, cy] = ISO(x, y, .45); h += `<circle cx="${cx}" cy="${cy}" r="2.6" fill="#6EA55E"/><circle cx="${cx}" cy="${cy - 2}" r="2.2" fill="${c}"/>`; });
  h += box(3.6, 10.7, 1.8, 1.9, .25, '#9C7A5A', '#86664A', '#76583E');                                     // 菜園
  [[3.9, 11.0], [4.5, 11.0], [5.1, 11.0], [3.9, 11.7], [4.5, 11.7], [5.1, 11.7], [3.9, 12.3], [4.5, 12.3], [5.1, 12.3]]
    .forEach(([x, y]) => { const [cx, cy] = ISO(x, y, .3); h += `<path d="M${cx} ${cy} q-3 -3 -1.5 -6 M${cx} ${cy} q3 -3 1.5 -6" stroke="#5E9A4E" stroke-width="1.8" fill="none" stroke-linecap="round"/>`; });
  h += box(5.75, 12.35, .35, .3, .35, '#8EC3E0', '#7AB2D2', '#6AA2C2');                                   // 灑水壺
  // 柵欄（前面和左邊）
  for (let x = .2; x <= 5.61; x += .45) h += box(x, 12.95, .12, .12, .7, '#FFFFFF', '#EFE7DA', '#E2D8C8');
  h += box(.2, 12.97, 5.5, .06, .1, '#FFFFFF', '#EFE7DA', '#E2D8C8', .5);
  return h;
}
// v0.23 房子上的小泡泡
const CAT_DO = ['睡午覺', '散步中', '理毛中', '發呆中', '吃飯中', '爬跳台'], DOG_DO = ['啃骨頭', '睡覺中', '巡邏中', '等吃飯', '搖尾巴', '玩球中'];
function familyStatus(who) {                 // 從今天的時間軸看現在在做什麼
  const now = new Date(), day = ymd(now), m = now.getHours() * 60 + now.getMinutes();
  const ev = db.events.filter(e => !e.ghost && !e.allDay && occursOn(e, day) && (e.owner === who || e.owner === 'both' || e.owner === 'work'))
    .find(e => { const s = toMin(e.start), en = endMin(e); return m >= s && m < en; });
  return ev ? ev.title : '休息中';
}
function houseClock() { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function houseOverlay() {
  const lows = db.stock.filter(isLow).length;
  const cat = CAT_DO[Math.floor(Date.now() / 600000) % CAT_DO.length], dog = DOG_DO[Math.floor(Date.now() / 600000 + 3) % DOG_DO.length];   // 每 10 分鐘換一件事
  return `<div class="hs-ov tl" id="hs-clock">${houseClock()}</div>
    <button class="hs-ov tr${lows ? ' warn' : ''}" id="hs-low">🔔 ${lows ? `需要補貨 ${lows} 項` : '庫存都夠'}</button>
    <div class="hs-famrow hs-fam" id="hs-fam"><small>家人動態</small>
      <span><i class="dot b"></i>Ben<em>${esc(familyStatus('ben'))}</em></span>
      <span><i class="dot s"></i>Sarah<em>${esc(familyStatus('sarah'))}</em></span>
      <span><i class="dot c"></i>貓<em>${cat}</em></span>
      <span><i class="dot d"></i>狗<em>${dog}</em></span></div>`;
}
setInterval(() => { if (!$('#hs-clock') || $('#page-stock').hidden) return;
  $('#hs-clock').textContent = houseClock();
  const f = $('#hs-fam'); if (f) f.outerHTML = (new DOMParser().parseFromString(houseOverlay(), 'text/html').querySelector('#hs-fam')).outerHTML; }, 20000);
function houseSVG() {
  const zs = db.zones.filter(z => SPOTS[z.spot]);
  let crates = '';
  zs.filter(z => z.spot[0] === 'f').forEach(z => { const [x, y] = SPOTS[z.spot]; crates += box(x - .35, y - .35, .7, .7, .6, '#EDCB94', '#D8AE70', '#C79C5E'); });
  // v0.25 泡泡放在房子外圍（左上、右上、左下、右下四個空角），用虛線連到真正的位置
  const SLOTS = { TL: [[66, 34], [66, 57], [60, 80]], TR: [[292, 34], [292, 57], [300, 80]], BL: [[62, 200], [62, 224], [140, 236]], BR: [[296, 200], [296, 224], [226, 236]] };
  const used = { TL: 0, TR: 0, BL: 0, BR: 0 }, place = {};
  zs.map(z => { const [x, y, zz] = SPOTS[z.spot]; const [ax, ay] = ISO(x, y, zz + .2); return { z, ax, ay }; })
    .sort((a, b) => a.ay - b.ay).forEach(o => {
      const L = o.ax < 182, T = o.ay < 104;
      const pref = [(T ? 'T' : 'B') + (L ? 'L' : 'R'), (T ? 'B' : 'T') + (L ? 'L' : 'R'), (T ? 'T' : 'B') + (L ? 'R' : 'L'), (T ? 'B' : 'T') + (L ? 'R' : 'L')];
      const r = pref.find(k => used[k] < SLOTS[k].length);
      place[o.z.id] = r ? { ax: o.ax, ay: o.ay, s: SLOTS[r][used[r]++] } : { ax: o.ax, ay: o.ay, s: [o.ax, o.ay] };
    });
  const leaders = zs.map(z => { const p = place[z.id]; if (p.s[0] === p.ax) return '';
    return `<path class="zl${selZone === z.id ? ' on' : ''}" d="M${p.s[0]} ${p.s[1] - 4} L${p.ax.toFixed(1)} ${p.ay.toFixed(1)}"/><circle class="zd${selZone === z.id ? ' on' : ''}" cx="${p.ax.toFixed(1)}" cy="${p.ay.toFixed(1)}" r="2.6"/>`; }).join('');
  const bubbles = leaders + zs.map(z => {
    const [bx, by] = place[z.id].s;
    const items = db.stock.filter(s => s.zone === z.id), lows = items.filter(isLow).length;
    const w = z.name.length * 10.5 + 40;
    return `<g class="zb${selZone === z.id ? ' on' : ''}${lows ? ' low' : ''}" data-zone="${z.id}" transform="translate(${(+bx).toFixed(1)},${(+by).toFixed(1)})">
      <path d="M-4 -6 L0 0 L4 -6Z" class="tip"/><rect x="${-w / 2}" y="-23" width="${w}" height="18" rx="9"/>
      <text x="${-w / 2 + 7}" y="-10.2">${z.icon} ${esc(z.name)}</text>
      <circle cx="${w / 2 - 10}" cy="-14" r="6.4" class="cnt"/><text x="${w / 2 - 10}" y="-10.8" class="n">${lows || items.length}</text></g>`;
  }).join('');
  const [tx, ty, tw, td] = TABLE;
  return `<svg viewBox="20 -20 320 260" role="img" aria-label="家裡的小房子">${houseStatic()}${crates}
    <g id="hs-movers">
      <g class="mv" id="mv-table" data-d="${tx + tw / 2 + ty + td / 2}">${box(tx, ty, tw, td, .55, '#EBC495', '#D3A472', '#C29462')}</g>
      <g class="mv person" id="mv-ben"><g class="flip">${charOf('ben')}</g></g>
      <g class="mv person" id="mv-sarah"><g class="flip">${charOf('sarah')}</g></g>
      <g class="mv pet" id="mv-cat"><g class="flip"><g class="walk">${charCat('hs-catmask')}</g></g></g>
      <g class="mv pet" id="mv-dog"><g class="flip"><g class="walk">${charDog()}</g></g></g>
    </g>${bubbles}</svg>`;
}

// 人和貓在客廳走來走去
let houseRaf = 0;
function houseWalkable(x, y) {
  if (x < .5 || x > 9.6 || y < 4.35 || y > 9.6) return false;
  if (y > 5.3 && y < 5.8 && x < 3.5) return false;                                           // 房間上面的矮牆（門在 x 3.5–4.6）
  if (x > 4.45 && x < 4.95 && y > 5.4) return false;                                         // 房間和客廳中間的牆
  if (x < 3.3 && y > 5.9 && y < 9.4) return false;                                           // 床、床頭櫃
  if (x > 5.0 && x < 6.0 && y < 4.9) return false;                                           // 盆栽
  if (x > 5.9 && y < 5.5) return false;                                                      // 沙發
  if (x > TABLE[0] - .5 && x < TABLE[0] + TABLE[2] + .3 && y > TABLE[1] - .4 && y < TABLE[1] + TABLE[3] + .4) return false;
  return !db.zones.some(z => z.spot && z.spot[0] === 'f' && SPOTS[z.spot] && Math.hypot(SPOTS[z.spot][0] - x, SPOTS[z.spot][1] - y) < .8);
}
function petWalkable(x, y) {            // 寵物房裡面（避開貓跳台、狗窩、碗、貓砂盆）
  if (x < 10.45 || x > 12.95 || y < 1.65 || y > 3.85) return false;
  if (x > 12.05 && y > 2.85) return false;
  if (x < 11.35 && y > 3.15) return false;
  return true;
}
function petSpot() { for (let i = 0; i < 60; i++) { const x = 10.45 + Math.random() * 2.5, y = 1.65 + Math.random() * 2.2; if (petWalkable(x, y)) return [x, y]; } return [11.5, 2.4]; }
function houseSpot() { for (let i = 0; i < 80; i++) { const x = .5 + Math.random() * 9.1, y = 4.4 + Math.random() * 5.2; if (houseWalkable(x, y)) return [x, y]; } return [6, 9]; }
function startHouse() {
  cancelAnimationFrame(houseRaf);
  const movers = [['mv-ben', 2.6, 8.4, .55, .52], ['mv-sarah', 5.6, 8.6, .55, .52], ['mv-cat', 11.0, 2.2, .5, .36, 1], ['mv-dog', 12.2, 2.4, .6, .34, 1]].map(([id, x, y, speed, size, pet]) => {
    const el = document.getElementById(id); if (!el) return null;
    const walk = pet ? petWalkable : houseWalkable, spot = pet ? petSpot : houseSpot;
    if (!walk(x, y)) [x, y] = spot();
    return { el, x, y, tx: x, ty: y, speed, size, dir: 1, wait: 600 + Math.random() * 2500, walk, spot };
  }).filter(Boolean);
  if (!movers.length) return;
  const group = document.getElementById('hs-movers'), table = document.getElementById('mv-table');
  let last = performance.now();
  const step = now => {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!document.body.contains(group) || $('#page-stock').hidden) return;          // 換頁就停
    for (const p of movers) {
      if (p.wait > 0) { p.wait -= dt * 1000; p.el.classList.remove('moving'); }
      else {
        const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
        if (d < .05) { [p.tx, p.ty] = p.spot(); p.wait = 1200 + Math.random() * 3500; }
        else {
          const v = Math.min(d, p.speed * dt), nx = p.x + dx / d * v, ny = p.y + dy / d * v;
          if (p.walk(nx, ny) || !p.walk(p.x, p.y)) { p.x = nx; p.y = ny; } else [p.tx, p.ty] = p.spot();
          const sdx = dx - dy;                                                         // 螢幕上的左右
          if (Math.abs(sdx) > .02) p.dir = sdx > 0 ? 1 : -1;
          p.el.classList.add('moving');
        }
      }
      const [sx, sy] = ISO(p.x, p.y);
      p.el.setAttribute('transform', `translate(${sx.toFixed(1)},${sy.toFixed(1)})`);
      p.el.firstElementChild.setAttribute('transform', `scale(${p.dir * p.size},${p.size})`);
      p.el.dataset.d = p.x + p.y;
    }
    [table, ...movers.map(p => p.el)].sort((a, b) => a.dataset.d - b.dataset.d).forEach(n => group.appendChild(n));
    houseRaf = requestAnimationFrame(step);
  };
  houseRaf = requestAnimationFrame(step);
}

// 區域管理
function openZones() {
  const cnt = id => db.stock.filter(s => s.zone === id).length;
  openSheet(`<h3>家裡的區域</h3>
    <div class="zlist">${db.zones.map(z => `<button class="zrow" data-id="${z.id}"><span>${z.icon}</span><b>${esc(z.name)}</b><small>${cnt(z.id)} 樣</small><span class="chev">›</span></button>`).join('')
      || '<p class="empty">還沒有區域</p>'}</div>
    <div class="btns"><button class="primary" id="z-add">＋ 新增區域</button><button id="z-close">完成</button></div>
    <p class="hint">新增的區域會在小房子地上多一個紙箱（最多 5 個），超過的只出現在下面的按鈕。</p>`);
  $('#z-close').onclick = closeSheet;
  $('#z-add').onclick = () => editZone(null);
  $('#sheet .zlist').onclick = e => { const b = e.target.closest('.zrow'); if (b) editZone(zoneOf(b.dataset.id)); };
}
function editZone(z) {
  const isNew = !z, v = z || { name: '', icon: '📦' };
  openSheet(`<h3>${isNew ? '新增區域' : '修改區域'}</h3>
    <label>名稱</label><input id="z-name" value="${esc(v.name)}" placeholder="例如：客廳、儲藏室">
    <label>圖示</label><div class="icongrid">${ZICONS.map(i => `<button type="button" class="${i === v.icon ? 'on' : ''}">${i}</button>`).join('')}</div>
    <p class="err" id="z-err"></p>
    <div class="btns"><button class="primary" id="z-save">儲存</button>${isNew ? '' : '<button class="danger" id="z-del">刪除</button>'}<button id="z-back">取消</button></div>
    ${isNew ? '' : '<p class="hint">刪除區域不會刪掉裡面的用品，它們會變成「未分區」。</p>'}`);
  if (isNew) setTimeout(() => $('#z-name').focus(), 50);
  $('#sheet .icongrid').onclick = e => { const b = e.target.closest('button'); if (!b) return;
    $('#sheet .icongrid').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#z-back').onclick = openZones;
  $('#z-save').onclick = () => {
    const name = $('#z-name').value.trim(); if (!name) return $('#z-err').textContent = '請寫名稱';
    const icon = ($('#sheet .icongrid .on') || {}).textContent || '📦';
    if (isNew) {
      const used = new Set(db.zones.map(x => x.spot)), spot = ['f1', 'f2', 'f3', 'f4', 'f5'].find(f => !used.has(f)) || '';
      db.zones.push({ id: uid(), name, icon, spot });
    } else Object.assign(z, { name, icon });
    save(); renderStock(); openZones(); toast('已儲存');
  };
  if (!isNew) $('#z-del').onclick = () => {
    db.stock.forEach(s => { if (s.zone === z.id) s.zone = ''; });
    db.zones = db.zones.filter(x => x !== z); if (selZone === z.id) selZone = '';
    save(); renderStock(); openZones(); toast('已刪除區域');
  };
}

function renderStock() {
  if (selZone && selZone !== '_none' && !zoneOf(selZone)) selZone = '';
  const allLows = db.stock.filter(isLow);
  const mine = db.stock.filter(s => inZone(s, selZone));
  const lows = mine.filter(isLow), oks = mine.filter(s => !isLow(s)).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  const shopCount = allLows.length + db.shop.filter(x => !x.done).length;
  document.querySelectorAll('.stabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === stockTab));
  $('#shop-badge').textContent = shopCount || '';
  $('#shop-badge').hidden = !shopCount;
  $('#stock-view').hidden = stockTab !== 'stock';
  $('#shop-view').hidden = stockTab !== 'shop';
  $('#log-view').hidden = stockTab !== 'log';
  $('#set-view').hidden = stockTab !== 'set'; if (stockTab === 'set') renderFamily();
  if (stockTab === 'log') renderBuyLog();
  const row = s => {
    const pct = Math.min(100, s.qty / Math.max(s.low * 3, s.qty, 1) * 100), mark = Math.min(100, s.low / Math.max(s.low * 3, s.qty, 1) * 100);
    return `<div class="srow${isLow(s) ? ' low' : ''}" data-id="${s.id}">
      <span class="si">${s.icon}</span>
      <div class="sm"><b data-edit="1">${esc(s.name)}</b><div class="bar"><i style="width:${pct}%"></i><em style="left:${mark}%"></em></div></div>
      <span class="sq">${fmtQty(s.qty)}<small>${esc(s.unit)}</small></span>
      ${isLow(s) ? `<button class="sbuy" data-buy="1">🛒 買了</button>` : ''}<span class="spm"><button data-d="-1" aria-label="少一個">−</button><button data-d="1" aria-label="多一個">＋</button></span>
    </div>`;
  };
  if (stockTab === 'stock') {
    $('#house').innerHTML = houseSVG() + houseOverlay();
    const n = id => db.stock.filter(s => inZone(s, id)).length, none = n('_none');
    $('#zchips').innerHTML = `<button data-z="" class="${selZone === '' ? 'on' : ''}">全部 <small>${db.stock.length}</small></button>` +
      db.zones.map(z => `<button data-z="${z.id}" class="${selZone === z.id ? 'on' : ''}${db.stock.some(s => s.zone === z.id && isLow(s)) ? ' low' : ''}">${z.icon} ${esc(z.name)} <small>${n(z.id)}</small></button>`).join('') +
      (none ? `<button data-z="_none" class="${selZone === '_none' ? 'on' : ''}">未分區 <small>${none}</small></button>` : '') +
      `<button class="zedit" id="zone-edit">✎ 區域</button>`;
    startHouse();
  }
  let body = lows.length ? `<div class="sec low">需要補貨（${lows.length}）</div>${lows.map(row).join('')}` : '';
  if (selZone === '') {           // 全部：依區域分段
    db.zones.forEach(z => { const g = oks.filter(s => s.zone === z.id); if (g.length) body += `<div class="sec">${z.icon} ${esc(z.name)}（${g.length}）</div>${g.map(row).join('')}`; });
    const g = oks.filter(s => !zoneOf(s.zone)); if (g.length) body += `<div class="sec">未分區（${g.length}）</div>${g.map(row).join('')}`;
    if (!db.stock.length) body += '<p class="empty">還沒有用品，按「＋ 新增」加一個</p>';
  } else {
    const z = zoneOf(selZone);
    body += `<div class="sec">${z ? z.icon + ' ' + esc(z.name) : '未分區'}（${oks.length}）</div>${oks.map(row).join('')}`;
    if (!mine.length) body += '<p class="empty">這裡還沒有東西，按「＋ 新增」加一個</p>';
  }
  $('#stock-list').innerHTML = body;
  const manual = db.shop;
  $('#shop-list').innerHTML =
    (allLows.length ? `<div class="sec low">庫存偏低（自動加入）</div>` + allLows.map(s => `<button class="shrow" data-stock="${s.id}">
      <span class="box"></span><span>${s.icon} ${esc(s.name)}</span><small>${zoneOf(s.zone) ? esc(zoneOf(s.zone).name) + '・' : ''}剩 ${fmtQty(s.qty)} ${esc(s.unit)}</small></button>`).join('') : '') +
    `<div class="sec">自己加的</div>` +
    (manual.length ? manual.map(x => `<button class="shrow${x.done ? ' done' : ''}" data-shop="${x.id}"><span class="box"></span><span>${esc(x.name)}</span></button>`).join('')
      : '<p class="empty">在上面輸入要買的東西</p>') +
    (manual.some(x => x.done) ? '<div class="btns"><button id="shop-clear">清掉已買的</button></div>' : '');
  if ($('#shop-clear')) $('#shop-clear').onclick = () => { db.shop = db.shop.filter(x => !x.done); save(); renderStock(); };
}

// ---------- v0.19 購買紀錄：幾號買進來、幾號用完 ----------
const openBuys = s => (s.buys || []).filter(b => !b.end);
const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const mdd = d => { const x = parseYmd(d); return `${x.getMonth() + 1}/${x.getDate()}`; };
const BUY_STORES = ['Woolworths', 'Coles', 'ALDI', 'IGA', 'Costco', 'Chemist Warehouse', 'Kmart', 'Bunnings', '亞洲超市'];
const CARD_WHO = [['', '沒用'], ['ben', 'Ben 的'], ['sarah', 'Sarah 的']];
const buyFields = (v, s) => {
  const store = v.store || '', card = v.card || '';          // v0.24 Sarah：不要自動帶上次的店和卡
  return `<label>在哪裡買</label><input id="x-store" list="x-stores" value="${esc(store)}" placeholder="例如：Woolworths"><datalist id="x-stores">${BUY_STORES.map(x => `<option value="${x}">`).join('')}</datalist>
    <label>用誰的會員卡</label><div class="cardseg" id="x-card">${CARD_WHO.map(([k, n]) => `<button type="button" data-c="${k}" class="${k === card ? 'on' : ''}">${n}</button>`).join('')}</div>`;
};
function bindBuyFields() { $('#x-card').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#x-card').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); }; }
const readBuyFields = () => ({ store: $('#x-store').value.trim(), card: ($('#x-card .on') || {}).dataset ? $('#x-card .on').dataset.c : '' });
const buyWhere = b => [b.store, b.card ? (b.card === 'ben' ? 'Ben' : 'Sarah') + ' 的卡' : ''].filter(Boolean).join('・');
function avgDays(s) { const f = (s.buys || []).filter(b => b.end); return f.length ? Math.round(f.reduce((t, b) => t + dayDiff(b.date, b.end), 0) / f.length) : null; }
function renderBuyLog() {
  const all = db.stock.flatMap(s => (s.buys || []).map(b => ({ s, b }))).sort((x, y) => x.b.date < y.b.date ? 1 : -1);
  const today = ymd(new Date());
  const avgs = db.stock.map(s => [s, avgDays(s)]).filter(([, a]) => a !== null);
  const row = ({ s, b }) => `<button class="blog" data-item="${s.id}" data-buy="${b.id}"><span class="si">${s.icon}</span>
    <span class="bm"><b>${esc(s.name)} <small>×${fmtQty(b.qty)} ${esc(s.unit)}</small></b>
    <small>${mdd(b.date)} 買進來 → ${b.end ? `${mdd(b.end)} 用完` : '還在用'}</small>${buyWhere(b) ? `<small class="where">🏪 ${esc(buyWhere(b))}</small>` : ''}</span>
    <em class="${b.end ? '' : 'using'}">${b.end ? dayDiff(b.date, b.end) + ' 天' : '已 ' + dayDiff(b.date, today) + ' 天'}</em></button>`;
  $('#log-list').innerHTML =
    (avgs.length ? `<div class="sec">平均多久用完</div><div class="avgs">${avgs.map(([s, a]) => `<span>${s.icon} ${esc(s.name)} <b>${a} 天</b></span>`).join('')}</div>` : '') +
    `<div class="sec">購買紀錄（${all.length}）</div>` + (all.map(row).join('') || '<p class="empty">還沒有紀錄。在採買清單或「需要補貨」按「買了」，就會記下購入日期；用到 0 會自動記用完。也可以按下面自己加。</p>') +
    `<div class="btns"><button class="primary" id="blog-add">＋ 記一筆購買</button></div>`;
  $('#blog-add').onclick = () => editBuy(null, null);
  $('#log-list').querySelectorAll('.blog').forEach(el => el.onclick = () => { const s = db.stock.find(z => z.id === el.dataset.item); editBuy(s, s.buys.find(b => b.id === el.dataset.buy)); });
}
function editBuy(s, b) {
  const isNew = !b, v = b || { date: ymd(new Date()), qty: 1, end: '' };
  if (!db.stock.length) return toast('先在庫存新增用品');
  openSheet(`<h3>${isNew ? '記一筆購買' : `${s.icon} ${esc(s.name)}`}</h3>
    ${isNew ? `<label>買了什麼</label><select id="u-item">${db.stock.map(z => `<option value="${z.id}">${z.icon} ${esc(z.name)}</option>`).join('')}</select>` : ''}
    <div class="row2"><div><label>購入日期</label><input id="u-date" type="date" value="${v.date}"></div><div><label>數量</label><input id="u-qty" type="number" inputmode="decimal" min="0" step="any" value="${v.qty}"></div></div>
    ${buyFields(b ? v : {}, s)}
    <label>用完日期（還在用就空白）</label><input id="u-end" type="date" value="${v.end}">
    <div class="btns"><button id="u-today">今天用完了</button></div>
    ${isNew ? '<label class="chk"><input type="checkbox" id="u-add" checked> 同時加到庫存數量</label>' : ''}
    <p class="err" id="u-err"></p>
    <div class="btns"><button class="primary" id="u-save">儲存</button>${isNew ? '' : '<button class="danger" id="u-del">刪除這筆紀錄</button>'}<button id="u-cancel">取消</button></div>`);
  $('#u-today').onclick = () => { $('#u-end').value = ymd(new Date()); }; bindBuyFields();
  $('#u-cancel').onclick = closeSheet;
  $('#u-save').onclick = () => {
    const item = isNew ? db.stock.find(z => z.id === $('#u-item').value) : s;
    const date = $('#u-date').value, end = $('#u-end').value, qty = parseFloat($('#u-qty').value);
    if (!date) return $('#u-err').textContent = '請選購入日期';
    if (!(qty > 0)) return $('#u-err').textContent = '數量請填數字';
    if (end && end < date) return $('#u-err').textContent = '用完日期不能比購入日期早';
    if (isNew) { (item.buys = item.buys || []).push({ id: uid(), date, qty, end, ...readBuyFields() }); if ($('#u-add').checked && !end) item.qty = fmtQty(item.qty + qty); }
    else Object.assign(b, { date, qty, end, ...readBuyFields() });
    save(); closeSheet(); renderStock(); toast('已儲存');
  };
  if (!isNew) $('#u-del').onclick = () => { s.buys = s.buys.filter(z => z !== b); save(); closeSheet(); renderStock(); toast('已刪除'); };
}

function openStock(s) {
  const isNew = !s;
  const v = s || { name: '', icon: '📦', qty: 1, unit: '個', low: 1, zone: zoneOf(selZone) ? selZone : '' };
  let zsel = zoneOf(v.zone) ? v.zone : '';
  openSheet(`
    <h3>${isNew ? '新增用品' : '修改用品'}</h3>
    <label>名稱</label><input id="s-name" value="${esc(v.name)}" placeholder="例如：沐浴乳">
    <label>放在哪裡</label><div class="zpick">${db.zones.map(z => `<button type="button" data-z="${z.id}" class="${z.id === zsel ? 'on' : ''}">${z.icon} ${esc(z.name)}</button>`).join('')}<button type="button" data-z="" class="${zsel ? '' : 'on'}">不分區</button></div>
    <label>圖示</label><div class="icongrid">${ICONS.map(i => `<button type="button" class="${i === v.icon ? 'on' : ''}">${i}</button>`).join('')}</div>
    <div class="row2"><div><label>現在有幾個</label><input id="s-qty" type="number" inputmode="decimal" min="0" step="any" value="${v.qty}"></div>
      <div><label>單位</label><input id="s-unit" value="${esc(v.unit)}" placeholder="瓶、包、顆"></div></div>
    ${s && (s.buys || []).length ? `<p class="hint">最近一次 ${mdd(s.buys.slice().sort((a, b) => a.date < b.date ? 1 : -1)[0].date)} 買${avgDays(s) !== null ? `・平均 ${avgDays(s)} 天用完` : ''}（看全部：購買紀錄）</p>` : ''}
    <label>剩幾個以下要提醒補貨？</label><input id="s-low" type="number" inputmode="decimal" min="0" step="any" value="${v.low}">
    <p class="err" id="s-err"></p>
    <div class="btns"><button class="primary" id="s-save">儲存</button>
      ${isNew ? '' : '<button class="danger" id="s-del">刪除</button>'}<button id="s-cancel">取消</button></div>`);
  if (isNew) setTimeout(() => $('#s-name').focus(), 50);
  $('#sheet .icongrid').onclick = e => { const b = e.target.closest('button'); if (!b) return;
    $('#sheet .icongrid').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); };
  $('#sheet .zpick').onclick = e => { const b = e.target.closest('button'); if (!b) return; zsel = b.dataset.z;
    $('#sheet .zpick').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#s-cancel').onclick = closeSheet;
  $('#s-save').onclick = () => {
    const name = $('#s-name').value.trim(), qty = parseFloat($('#s-qty').value), low = parseFloat($('#s-low').value);
    if (!name) return $('#s-err').textContent = '請寫名稱';
    if (!(qty >= 0) || !(low >= 0)) return $('#s-err').textContent = '數量請填數字';
    const data = { name, icon: $('#sheet .icongrid .on').textContent, qty, unit: $('#s-unit').value.trim() || '個', low, zone: zsel };
    if (isNew) db.stock.push({ id: uid(), ...data }); else Object.assign(s, data);
    save(); closeSheet(); renderStock(); toast('已儲存');
  };
  if (!isNew) $('#s-del').onclick = () => { db.stock = db.stock.filter(z => z !== s); save(); closeSheet(); renderStock(); toast('已刪除'); };
}

function buyStock(s) {   // 採買清單勾選庫存品 → 問買了幾個，加回庫存
  const suggest = Math.max(1, Math.ceil(s.low * 2 - s.qty));
  openSheet(`<h3>${s.icon} ${esc(s.name)} 買了幾${esc(s.unit)}？</h3>
    <input id="b-n" type="number" inputmode="decimal" min="0" step="any" value="${suggest}" class="big">
    <label>購入日期</label><input id="b-date" type="date" value="${ymd(new Date())}">
    ${buyFields({}, s)}
    <p class="hint">會加到庫存裡（現在剩 ${fmtQty(s.qty)} ${esc(s.unit)}）</p>
    <div class="btns"><button class="primary" id="b-ok">買好了</button><button id="b-no">取消</button></div>`);
  $('#b-no').onclick = closeSheet; bindBuyFields();
  $('#b-ok').onclick = () => { const n = parseFloat($('#b-n').value) || 0; s.qty = fmtQty(s.qty + n);
    if (n > 0) (s.buys = s.buys || []).push({ id: uid(), date: $('#b-date').value || ymd(new Date()), qty: n, end: '', ...readBuyFields() });
    save(); closeSheet(); renderStock(); toast('已補貨，記在購買紀錄'); };
}

function bindStock() {
  document.querySelectorAll('.stabs button').forEach(b => b.onclick = () => { stockTab = b.dataset.tab; renderStock(); });
  $('#stock-add').onclick = () => openStock(null);
  $('#house').addEventListener('click', e => { if (e.target.closest('#hs-low')) { stockTab = 'shop'; renderStock(); return; }
    const b = e.target.closest('.zb'); if (!b) return;
    selZone = selZone === b.dataset.zone ? '' : b.dataset.zone; renderStock(); });
  $('#zchips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'zone-edit') return openZones();
    selZone = b.dataset.z; renderStock(); });
  $('#stock-list').onclick = e => {
    const r = e.target.closest('.srow'); if (!r) return;
    const s = db.stock.find(x => x.id === r.dataset.id); if (!s) return;
    if (e.target.closest('[data-buy]')) return buyStock(s);
    const pm = e.target.closest('[data-d]');
    if (pm) {
      s.qty = Math.max(0, fmtQty(s.qty + Number(pm.dataset.d)));
      if (s.qty === 0 && openBuys(s).length) { openBuys(s).forEach(b => b.end = ymd(new Date())); toast(`${s.name} 用完了，已記在購買紀錄`); }
      save(); renderStock(); return;
    }
    openStock(s);
  };
  $('#shop-form').onsubmit = e => {
    e.preventDefault(); const v = $('#shop-input').value.trim(); if (!v) return;
    db.shop.push({ id: uid(), name: v, done: false }); $('#shop-input').value = ''; save(); renderStock();
  };
  $('#shop-list').addEventListener('click', e => {
    const b = e.target.closest('.shrow'); if (!b) return;
    if (b.dataset.stock) { const s = db.stock.find(x => x.id === b.dataset.stock); if (s) buyStock(s); return; }
    const x = db.shop.find(z => z.id === b.dataset.shop); if (x) { x.done = !x.done; save(); renderStock(); }
  });
}

// ====================================================================
// v0.35（2026-11-29）膠囊時間軸、下一個任務倒數、家人設定（泡泡）、週打卡表
// ====================================================================
// ---- 膠囊的圖示：照行程名稱自動選 ----
const EV_ICONS = [[/起床|早安/, '☀️'], [/就寢|睡覺|晚安/, '🌙'], [/午睡/, '😴'], [/咖啡/, '☕'], [/早餐|午餐|晚餐|吃|飯|餐|聚餐/, '🍽️'],
  [/車|公車|捷運|火車|開車|接送|通勤/, '🚌'], [/衣服|化妝|打扮|換裝/, '👕'], [/運動|健身|跑步|瑜伽|游泳|散步|重訓/, '🏃'],
  [/上班|工作|會議|開會|客人|治療|上工/, '💼'], [/上學|上課|學校|課程/, '🎒'], [/洗澡|泡澡/, '🛁'], [/買|超市|購物|採買/, '🛒'],
  [/醫|看診|牙醫|醫院|回診/, '🏥'], [/書|讀/, '📖'], [/電視|電影|追劇/, '📺'], [/打掃|洗衣|家事|倒垃圾|整理/, '🧹'],
  [/生日|派對|慶祝/, '🎂'], [/旅行|機場|飛機|出國/, '✈️'], [/電話|視訊/, '📞'], [/約會/, '💕'], [/狗|貓|寵物|遛/, '🐾'], [/澆花|花園/, '🪴']];
function evIcon(e) { for (const [re, ic] of EV_ICONS) if (re.test(e.title)) return ic; return { ben: '👦', sarah: '👧', both: '♥', work: '💼' }[e.owner] || '•'; }
// ---- 打勾完成（每一天分開記）----
function isDone(e, day) { return !!(db.done && db.done[e.id + '|' + day]); }
function toggleDone(id, day) { db.done = db.done || {}; const k = id + '|' + day; if (db.done[k]) delete db.done[k]; else db.done[k] = 1; save(); renderEvents(); }

// ---- 家人設定（庫存 › 設定）----
const FAM_HABITS = [['coffee', '☕', '喝咖啡'], ['sport', '🏃', '運動'], ['nap', '😴', '午睡'], ['tv', '📺', '看電視'], ['pc', '💻', '用電腦'], ['book', '📖', '看書'], ['plant', '🪴', '澆花'], ['wc', '🚽', '常跑廁所']];
const OUT_KIND = { none: '不出門', work: '上班', school: '上學' };
function famOf(k) { const d = { name: '', wake: '', sleep: '', out: 'none', leave: '', back: '', habits: [] }; return Object.assign(d, (db.family || {})[k] || {}); }
function famSet(k, f) { db.family = db.family || {}; db.family[k] = f; save(); }
function famName(k) { return famOf(k).name || (k === 'ben' ? 'Ben' : 'Sarah'); }
function famItems(day) {                       // 今天時間軸上的泡泡：起床、出門、回家、就寢
  const out = [], wd = parseYmd(day).getDay(), weekday = wd >= 1 && wd <= 5;
  ['ben', 'sarah'].forEach(k => {
    const f = famOf(k), add = (t, title, icon) => { if (t) out.push({ fam: true, owner: k, title, icon, start: t }); };
    add(f.wake, '起床', '☀️');
    if (weekday && f.out !== 'none') { add(f.leave, '出門' + OUT_KIND[f.out], f.out === 'work' ? '💼' : '🎒'); add(f.back, '回家', '🏠'); }
    add(f.sleep, '就寢', '🌙');
  });
  return out;
}
function famHides(e) {                         // 有填起床／就寢 → 原本每天重複的「起床」「就寢」行程藏起來，不重複
  const f = (db.family || {})[e.owner];
  return !!(f && e.repeat && e.repeat !== 'none' && ((f.wake && e.title === '起床') || (f.sleep && e.title === '就寢')));
}
function openFamily() { closeSheet(); stockTab = 'set'; showPage('stock'); }
function styleName(k) { const p = pOf(k); return (p.g === 'm' ? HAIRS : GHAIRS)[p.hair].name; }
function renderFamily() {
  const box = $('#set-view');
  box.innerHTML = '<div class="sec"><span>👨‍👩 家人</span></div>' + ['ben', 'sarah'].map(k => {
    const f = famOf(k);
    return `<div class="fam-card" data-k="${k}">
      <div class="fam-top"><svg viewBox="-18 -58 36 62" class="fam-fig" aria-hidden="true">${charOf(k)}</svg>
        <div class="fam-nm"><label>名字</label><input data-f="name" value="${esc(f.name)}" placeholder="${k === 'ben' ? 'Ben' : 'Sarah'}" maxlength="12">
          <button class="pill" data-style="${k}">換造型・${esc(styleName(k))}</button></div></div>
      <div class="fam-row"><label>☀️ 起床<input type="time" data-f="wake" value="${f.wake}"></label><label>🌙 就寢<input type="time" data-f="sleep" value="${f.sleep}"></label></div>
      <label>平日外出（週一到五）</label><div class="seg3x">${Object.keys(OUT_KIND).map(o => `<button data-out="${o}" class="${f.out === o ? 'on' : ''}">${OUT_KIND[o]}</button>`).join('')}</div>
      ${f.out === 'none' ? '' : `<div class="fam-row"><label>🚪 出門<input type="time" data-f="leave" value="${f.leave}"></label><label>🏠 回家<input type="time" data-f="back" value="${f.back}"></label></div>`}
      <label>生活習慣</label><div class="fam-hb">${FAM_HABITS.map(([id, ic, n]) => `<button data-hab="${id}" class="${f.habits.includes(id) ? 'on' : ''}">${ic} ${n}</button>`).join('')}</div>
    </div>`;
  }).join('') + '<p class="tray-hint">填了起床、就寢、平日出門／回家的時間，「今天」的時間軸每天會自動出現這些泡泡（點泡泡可以回來改）。原本每天重複的「起床」「就寢」行程會自動藏起來，不會重複。</p>';
  box.querySelectorAll('.fam-card').forEach(card => {
    const k = card.dataset.k, f = famOf(k);
    card.querySelectorAll('[data-f]').forEach(i => i.onchange = () => { f[i.dataset.f] = i.value.trim(); famSet(k, f); if (i.dataset.f === 'name') renderHeader(); toast('存好了'); });
    card.querySelectorAll('[data-out]').forEach(b => b.onclick = () => { f.out = b.dataset.out; famSet(k, f); renderFamily(); });
    card.querySelectorAll('[data-hab]').forEach(b => b.onclick = () => { const id = b.dataset.hab; f.habits = f.habits.includes(id) ? f.habits.filter(x => x !== id) : f.habits.concat(id); famSet(k, f); b.classList.toggle('on'); });
    card.querySelector('[data-style]').onclick = () => pickStyle(k);
  });
}
function pickStyle(k) {                        // 10 種造型（chars.js：GHAIRS 6 種＋HAIRS 4 種），存在 db.people（跟錢包一樣的格式）
  const p = pOf(k), all = [...Object.keys(GHAIRS).map(h => [h, 'f', GHAIRS[h].name]), ...Object.keys(HAIRS).map(h => [h, 'm', HAIRS[h].name])];
  openSheet(`<h3>${esc(famName(k))}的造型</h3>
    <div class="hair4">${all.map(([h, g, n]) => `<button data-h="${h}" data-g="${g}" class="${p.hair === h && p.g === g ? 'on' : ''}"><svg viewBox="-18 -58 36 62" aria-hidden="true">${g === 'm' ? charBen(h) : charSarah(h)}</svg>${n}</button>`).join('')}</div>
    <div class="btns"><button class="primary" id="ps-ok">好了</button></div>`);
  $('#ps-ok').onclick = () => { closeSheet(); renderFamily(); };
  $('#sheet').querySelectorAll('[data-h]').forEach(b => b.onclick = () => { db.people = db.people || {}; db.people[k] = { g: b.dataset.g, hair: b.dataset.h }; save(); toast('換好了'); pickStyle(k); });
}

// ---- 上方「距離下一個任務還有幾分」（只有看今天時顯示；每分鐘跟著時間軸更新）----
function renderNext() {                        // v0.36 左邊 Ben、右邊 Sarah 各自的「現在／下一個」
  const bar = $('#nextbar'); if (!bar) return;
  if (sel !== ymd(new Date())) { bar.hidden = true; return; }
  const n = new Date(), m = n.getHours() * 60 + n.getMinutes(), yest = addDays(sel, -1);
  const side = k => {
    const mine = e => e.owner === k || isShared(e.owner);
    const list = db.events.filter(e => !e.allDay && !e.ghost && mine(e) && occursOn(e, sel) && !famHides(e))
      .map(e => ({ t: e.title, ic: evIcon(e), s: toMin(e.start), e: endMin(e) }))
      .concat(db.events.filter(e => !e.allDay && !e.ghost && mine(e) && isOver(e) && occursOn(e, yest)).map(e => ({ t: e.title, ic: evIcon(e), s: -1, e: toMin(e.end) })))
      .concat(famItems(sel).filter(f => f.owner === k).map(f => ({ t: f.title, ic: f.icon, s: toMin(f.start), e: toMin(f.start) })));
    const cur = list.filter(x => x.s <= m && x.e > m).sort((a, b) => a.e - b.e)[0];
    const nx = list.filter(x => x.s > m).sort((a, b) => a.s - b.s)[0];
    return `<div class="nb ${k}">${cur ? `<span class="nb-cur">▶ ${cur.ic} ${esc(cur.t)}・剩 ${durLabel(cur.e - m)}</span>` : ''}
      ${nx ? `<span class="nb-l">⏱ 還有 <b>${durLabel(nx.s - m)}</b></span><span class="nb-l">下一個：${nx.ic} ${esc(nx.t)}</span>` : '<span class="nb-l">🌙 今天沒有下一個了</span>'}</div>`;
  };
  bar.innerHTML = '<span></span>' + side('ben') + side('sarah') + '<span></span>'; bar.hidden = false;
}

// ---- 週頁打卡表（參考圖：週頁_打卡表.jpg）----
const HB_COLORS = ['#CFE8FA', '#F8C9CF', '#A9B4D6', '#E6D6F4', '#A8DDA0', '#FBDCC4', '#BFE3F2', '#F6E3A1'];
// v0.37 打卡：新增項目時選是誰的（Ben／Sarah／一起），每格一個勾；那個項目一整週都打卡＝PERFECT（不用兩個人都有）
// 資料：db.habits[i].owner、db.habitLog['項目id|日期']
const HB_WHO = { ben: 'Ben', sarah: 'Sarah', both: '一起' };
function habitTable(ws, today) {
  const hs = db.habits || [], log = db.habitLog || {}, days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const done = (h, d) => !!log[h.id + '|' + d], best = d => hs.length > 0 && hs.every(h => done(h, d));
  const who = h => h.owner === 'both' ? '<span class="hb-tag both">♥</span>' : `<img class="hb-av" src="icons/${h.owner === 'ben' ? 'boy' : 'girl'}.svg" alt="${esc(famName(h.owner))}">`;
  let t = '<div class="hb"><div class="hb-h"><b>✅ 打卡表</b><button class="pill" id="hb-add">＋ 新增項目</button></div>';
  if (!hs.length) return t + '<p class="hb-empty">還沒有打卡項目。按「＋ 新增項目」加一個，例如：喝水、運動、早睡。</p></div>';
  t += `<div class="hb-g"><span></span>${days.map((d, i) => `<span class="hb-w${d === today ? ' today' : ''}">${WEEK_MON[i]}</span>`).join('')}<span></span>`;
  hs.forEach(h => {
    t += `<button class="hb-name" data-hbe="${h.id}">${who(h)}<i>${esc(h.icon || '⭐')}</i><span>${esc(h.name)}</span></button>`
      + days.map(d => `<button class="hb-c ${h.owner}${done(h, d) ? ' on' : ''}" data-hb="${h.id}" data-d="${d}" style="--c:${h.color}" aria-label="${esc(h.name)} ${d}"></button>`).join('')
      + `<span class="hb-p">${days.every(d => done(h, d)) ? '<em class="perfect">PERFECT</em>' : ''}</span>`;
  });
  t += `<span class="hb-best">BestDay</span>${days.map(d => `<span class="hb-bd">${best(d) ? '🏅' : ''}</span>`).join('')}<span class="hb-bd">${days.every(best) ? '👑' : ''}</span></div>`;
  return t + '<p class="hb-tip">點格子打卡，再點一次取消；點項目名稱可以改或刪除。那個項目一整週都打卡＝PERFECT，那天全部項目都打卡＝🏅 BestDay，七天都是＝👑。</p></div>';
}
function habitClick(e) {
  const c = e.target.closest('[data-hb]');
  if (c) { db.habitLog = db.habitLog || {}; const k = c.dataset.hb + '|' + c.dataset.d; if (db.habitLog[k]) delete db.habitLog[k]; else db.habitLog[k] = 1; save(); renderMonth(); return; }
  const n = e.target.closest('[data-hbe]'); if (n) return editHabit((db.habits || []).find(x => x.id === n.dataset.hbe));
  if (e.target.closest('#hb-add')) editHabit(null);
}
function editHabit(h) {
  const isNew = !h, v = h || { icon: '⭐', name: '', owner: 'sarah', color: HB_COLORS[(db.habits || []).length % HB_COLORS.length] };
  openSheet(`<h3>${isNew ? '新增打卡項目' : '修改打卡項目'}</h3>
    <label>是誰的打卡？</label><div class="seg seg3">${Object.keys(HB_WHO).map(o => `<button type="button" class="${o}${o === (v.owner || 'sarah') ? ' on' : ''}" data-owner="${o}">${o === 'both' ? '♥ 一起' : esc(famName(o))}</button>`).join('')}</div>
    <label>圖示（打一個 emoji，例如 💧）</label><input id="hb-icon" value="${esc(v.icon)}" maxlength="4">
    <label>項目名稱</label><input id="hb-name" value="${esc(v.name)}" placeholder="例如：喝水">
    <label>顏色</label><div class="hb-cols">${HB_COLORS.map(c => `<button type="button" data-c="${c}" class="${c === v.color ? 'on' : ''}" style="background:${c}"></button>`).join('')}</div>
    <p class="err" id="hb-err"></p>
    <div class="btns"><button class="primary" id="hb-ok">儲存</button>${isNew ? '' : '<button class="danger" id="hb-del">刪除這個項目</button>'}<button id="hb-x">取消</button></div>`);
  bindSeg();
  let color = v.color;
  $('#sheet').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { color = b.dataset.c; $('#sheet').querySelectorAll('[data-c]').forEach(z => z.classList.toggle('on', z === b)); });
  $('#hb-x').onclick = closeSheet;
  $('#hb-ok').onclick = () => {
    const name = $('#hb-name').value.trim(); if (!name) return $('#hb-err').textContent = '請先寫項目名稱';
    const data = { name, icon: $('#hb-icon').value.trim() || '⭐', color, owner: segValue() };
    db.habits = db.habits || [];
    if (isNew) db.habits.push({ id: uid(), ...data }); else Object.assign(h, data);
    save(); closeSheet(); renderMonth(); toast('存好了');
  };
  if (!isNew) $('#hb-del').onclick = () => { db.habits = db.habits.filter(x => x !== h); Object.keys(db.habitLog || {}).forEach(k => { if (k.startsWith(h.id + '|')) delete db.habitLog[k]; }); save(); closeSheet(); renderMonth(); toast('刪掉了'); };
}
// 舊資料：v0.35 'id|日期'、v0.36 'id|日期|ben/sarah' → 項目沒選過是誰的，就看誰打的卡多（一樣多算 Sarah）；打卡變成 'id|日期'
(function migrateHabits() {
  const log = db.habitLog || {}; let changed = false;
  (db.habits || []).forEach(h => {
    if (h.owner) return;
    const ks = Object.keys(log).filter(k => k.startsWith(h.id + '|')), nb = ks.filter(k => k.endsWith('|ben')).length;
    h.owner = nb > ks.length - nb ? 'ben' : 'sarah'; changed = true;
  });
  Object.keys(log).forEach(k => { const p = k.split('|'); if (p.length === 3) { log[p[0] + '|' + p[1]] = 1; delete log[k]; changed = true; } });
  if (changed) save();
})();

$('#gapbtn').classList.toggle('on', gapsOn());
$('#gapbtn').onclick = () => { const on = !gapsOn(); try { localStorage.setItem('our-calendar-gaps', on ? '1' : '0'); } catch (e) { } $('#gapbtn').classList.toggle('on', on); renderEvents(); toast(on ? '顯示空檔' : '不顯示空檔'); };
$('#m-deco').innerHTML = `<svg viewBox="0 0 220 60"><g transform="translate(40,58) scale(.95)">${charOf('ben')}</g><g transform="translate(78,58) scale(.95)">${charOf('sarah')}</g>
  <g transform="translate(140,56) scale(.75)">${charCat('mdecomask')}</g><g transform="translate(185,56) scale(-.7,.7)">${charDog()}</g></svg>`;
buildHours(); bind(); bindMove(); bindMonth(); bindAllDay(); bindStock(); render(); scrollToNow();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });

// ====================================================================
// 備份檔（2026-11-28 加；錢包 v2.9／行事曆 v0.34／朋友版 v1.5 共用同一段，只有 BK 那行不一樣）
//  匯出：做成 .json 檔 → iPhone 跳出分享選單 →「儲存到檔案」（iCloud 雲碟）
//  匯入：選備份檔 → 取代這支手機上的資料（不合併）。匯入前的資料自動留一份在 <app>-before-import，可以「救回」
// ====================================================================
const BK = { app: 'our-calendar', name: '我們的行事曆', keys: [Store.KEY, Private.KEY],
  hint: '兩支手機的資料是分開的，要各自備份。備份檔裡有經期紀錄，不要傳給別人。',
  summary: d => { const c = d[Store.KEY] || {}, p = d[Private.KEY] || {};
    return `${(c.events || []).filter(e => !e.ghost).length} 個行程、${(c.todos || []).length} 個待辦、${(c.stock || []).length} 樣庫存、${(p.periods || []).length} 次經期紀錄`; } };
const bkGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const bkSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
const bkDate = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function bkCollect() {
  const data = {};
  BK.keys.forEach(k => { const v = bkGet(k); if (v != null) { try { data[k] = JSON.parse(v); } catch (e) { } } });
  return data;
}
let bkBack = null;
function openBackup(back) {
  if (typeof back === 'function') bkBack = back; else if (back !== undefined) bkBack = null;
  const last = bkGet(BK.app + '-lastbackup'), undo = bkGet(BK.app + '-before-import');
  let undoAt = ''; try { undoAt = undo ? JSON.parse(undo).exported : ''; } catch (e) { }
  openSheet(`<h3>💾 備份</h3>
    <p class="hint bk-hint">資料只存在這支手機，換手機、刪掉 App 就會不見。建議每個月匯出一次，存到「檔案」App（iCloud 雲碟）。換手機時，在新手機打開這個 App →「匯入備份檔」。${BK.hint || ''}</p>
    <div class="btns bkbtns">
      <button class="primary" id="bk-out">📤 匯出備份檔<small>${last ? '上次匯出：' + bkDate(last) : '還沒匯出過'}</small></button>
      <button id="bk-in">📥 匯入備份檔<small>會取代這支手機上現在的資料</small></button>
      ${undo ? `<button id="bk-undo">↩️ 救回匯入前的資料<small>${undoAt ? bkDate(undoAt) + ' 那時候的資料' : ''}</small></button>` : ''}
      <button id="bk-close">${bkBack ? '‹ 返回' : '關閉'}</button>
    </div>`);
  $('#bk-close').onclick = () => bkBack ? bkBack() : closeSheet();
  $('#bk-out').onclick = exportBackup;
  $('#bk-in').onclick = () => {
    const i = document.createElement('input'); i.type = 'file';      // 不限制副檔名：iPhone 有時會把 .json 變灰選不到
    i.onchange = () => { const f = i.files && i.files[0]; if (f) f.text().then(t => askImport(t, false)); };
    i.click();
  };
  if (undo) $('#bk-undo').onclick = () => { let j = null; try { j = JSON.parse(undo); } catch (e) { } if (j) askImport(j, true); else toast('救不回來，資料壞掉了'); };
}
async function exportBackup() {
  const now = new Date(), out = { app: BK.app, name: BK.name, format: 1, exported: now.toISOString(), data: bkCollect() };
  const fname = `${BK.name}備份_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  let shared = false;
  try {
    const f = new File([blob], fname, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); shared = true; }
  } catch (e) { if (e && e.name === 'AbortError') { toast('沒有匯出'); return; } }
  if (!shared) {                                    // 電腦或不支援分享 → 直接下載
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
  }
  bkSet(BK.app + '-lastbackup', now.toISOString());
  toast('備份檔做好了'); openBackup();
}
function askImport(src, isUndo) {
  let j = src;
  if (typeof src === 'string') { try { j = JSON.parse(src); } catch (e) { toast('看不懂這個檔案'); return; } }
  if (!j || j.app !== BK.app || !j.data || typeof j.data !== 'object') { toast(`這不是「${BK.name}」的備份檔`); return; }
  let sum = ''; try { sum = BK.summary(j.data); } catch (e) { }
  openSheet(`<h3>${isUndo ? '↩️ 救回匯入前的資料' : '📥 匯入備份檔'}</h3>
    <p class="bk-info">${j.exported ? `${isUndo ? '資料時間' : '備份時間'}：<b>${bkDate(j.exported)}</b><br>` : ''}${esc(sum)}</p>
    <p class="hint">這支手機上現在的資料會被<b>取代</b>（不會合併）。現在的資料會先自動留一份，之後可以在「備份」救回來。</p>
    <div class="btns"><button class="primary" id="bk-ok">確定${isUndo ? '救回' : '匯入'}</button><button id="bk-no">‹ 返回</button></div>`);
  $('#bk-no').onclick = () => openBackup();
  $('#bk-ok').onclick = () => {
    bkSet(BK.app + '-before-import', JSON.stringify({ app: BK.app, name: BK.name, format: 1, exported: new Date().toISOString(), data: bkCollect() }));
    let ok = true;
    BK.keys.forEach(k => { if (k in j.data) ok = bkSet(k, JSON.stringify(j.data[k])) && ok; });
    if (!ok) { toast('匯入失敗：手機空間不夠'); return; }
    window.__bkReloading = true;
    toast(isUndo ? '救回來了' : '匯入好了'); setTimeout(() => location.reload(), 400);
  };
}

$('#backup').onclick = () => openBackup(null);
