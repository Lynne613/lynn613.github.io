// Nhớ từ: the page. Screens are rebuilt from state; routes live in the hash.
import { h, icon, vi, bar, mount, announce, ask, fmtDate, touchFirst } from './ui.js';
import { makeList, fold } from './text.js';
import { todayPlan, dueCards, extraCandidates, activeList, LEVELS, NEW_CHOICES, EXTRA_ROUND } from './plan.js';
import { apply, key, isDue } from './sched.js';
import { dayOf, dayStart, DAY_MS } from './day.js';
import { Store, newID, tabLock, DB_NAME } from './store.js';
import { Speaker, chooseVoice, isVietnamese, isOnline, platform, INSTALL_HELP } from './speech.js';
import * as practice from './practice.js';
import { hanView, exampleView, toneView, hanoiHints, regionText, metaLine, speakButton, creditView } from './info.js';

// From the one-year simulation (web/tests/sim-result.json): new words a day on average over the first 120 days,
// and the median number of reviews a day from day 31 to 120.
const ESTIMATE = { 5: [2.3, 32], 10: [4.4, 67], 15: [6.7, 98], 20: [9.0, 129] };
const SOLID = 21; // days of stability counted as "記穩"

const app = {
  root: null, meta: null, list: null, store: null, speaker: new Speaker(), voiceState: { voice: null }, viVoices: [],
  updateReady: null, library: { q: '', level: '', topic: '', status: '', limit: 100 },
  now: () => Date.now(),
  get settings() {
    const s = this.store.settings;
    return { ...s, typingOn: s.typing ?? !touchFirst() };
  },
};

// MARK: boot

async function json(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

// "改用這個分頁" reloads with this flag, and the page takes the lock from the other tab.
const TAKE = 'p036-take-over';
const takeOver = () => { const yes = sessionStorage.getItem(TAKE) === '1'; sessionStorage.removeItem(TAKE); return yes; };
function lostTab() {
  if (!app.store) return;
  app.store.mode = 'tab';
  practice.stop();
  render();
}

async function boot() {
  app.root = document.getElementById('app');
  try {
    const [meta, a1, a2, b1, store] = await Promise.all([json('words/meta.json'), json('words/a1.json'), json('words/a2.json'),
      json('words/b1.json'), Store.open({ lock: () => tabLock(DB_NAME, { steal: takeOver(), onLost: lostTab }) })]);
    app.meta = meta;
    app.list = makeList([...a1, ...a2, ...b1]);
    app.store = store;
  } catch (e) {
    mount(app.root, h('div.page', h('div.note.warn.stack', h('h1', '載入失敗'), h('p', '單字資料沒有載入成功。請檢查網路後重新整理。'),
      h('p.small.muted', String(e.message || e)), h('div.row', h('button.btn.primary', { type: 'button', onclick: () => location.reload() }, '重新整理')))));
    return;
  }
  setupVoices();
  setupViewport();
  registerWorker();
  document.addEventListener('keydown', e => { if (location.hash === '#/practice') practice.onKey(app, e); });
  window.addEventListener('popstate', () => render());
  document.documentElement.classList.toggle('hide-kbd', touchFirst());
  render();
}

function setupVoices() {
  const update = () => {
    const voices = app.speaker.voices();
    app.viVoices = voices.filter(isVietnamese);
    app.voiceState = chooseVoice(voices, app.store.settings.voice, app.store.settings.allowOnline);
    app.speaker.voice = app.voiceState.voice;
  };
  app.speaker.rate = app.store.settings.rate;
  update();
  // iOS Safari lists its voices about 0.1 s after load: redraw the screens that talk about them.
  globalThis.speechSynthesis?.addEventListener?.('voiceschanged', () => {
    update();
    if (!practice.active() && ['', '#/', '#/settings'].includes(location.hash)) render();
  });
  let lastButton = null;
  app.say = (text, button) => {
    if (app.voiceState.ask) return; // only online voices, not agreed yet: lang-only speech would pick one of them
    lastButton?.classList.remove('speaking');
    lastButton = button ?? null;
    app.speaker.speak(text);
  };
  app.speaker.onstate = speaking => lastButton?.classList.toggle('speaking', speaking);
}

/** A Vietnamese voice is listed and may be used. Without one the page still tries lang-only speech, but shows the words. */
app.hasVoice = () => app.speaker.available && !!app.voiceState.voice;

function setupViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  // Keeps the answer buttons above the on-screen keyboard. iOS Safari (measured in the iOS Simulator, Safari 27, keyboard up): innerHeight 517,
  // visualViewport height 363 and offsetTop 182, and the buttons sat at 435 to 517 in the same box the visible area starts in,
  // so offsetTop must not be subtracted. Chrome on Android shrinks the page itself (interactive-widget=resizes-content), so
  // the difference is 0 there. When zoomed in, the bar is left alone.
  const fit = () => {
    const kb = vv.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - vv.height);
    document.documentElement.style.setProperty('--kb', `${Math.round(kb)}px`);
  };
  // When the keyboard opens for the spelling input, scroll just enough that both rows of mark keys clear the buttons,
  // without pushing the input off the top. Only on resize, so the user can still scroll by hand.
  const reveal = () => requestAnimationFrame(() => {
    const input = document.activeElement;
    if (!input?.matches?.('.answer-input')) return;
    const keys = input.form?.querySelector('.mark-keys')?.getBoundingClientRect();
    const bar = document.querySelector('.practice-actions')?.getBoundingClientRect();
    if (!keys || !bar) return;
    const need = Math.min(keys.bottom + 8 - bar.top, input.getBoundingClientRect().top - 8);
    if (need > 1) window.scrollBy(0, need);
  });
  vv.addEventListener('resize', () => { fit(); reveal(); });
  vv.addEventListener('scroll', fit);
}

function registerWorker() {
  if (!('serviceWorker' in navigator) || new URLSearchParams(location.search).has('nosw')) return; // ?nosw: development
  navigator.serviceWorker.register('sw.js').then(reg => {
    const watch = worker => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) { app.updateReady = worker; if (!practice.active()) render(); }
    });
    if (reg.waiting && navigator.serviceWorker.controller) app.updateReady = reg.waiting;
    reg.addEventListener('updatefound', () => watch(reg.installing));
  }).catch(() => {});
  let reloading = false;
  // Only after the learner tapped 更新: the first install also changes the controller, and must not reload a round.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (app.updating && !reloading) { reloading = true; location.reload(); } });
}

// MARK: navigation

app.go = (hash, { quiet = false } = {}) => {
  if (location.hash !== hash) history.pushState(null, '', hash === '#/' ? location.pathname + location.search : hash);
  if (!quiet) render();
};

function render() {
  const hash = location.hash || '#/';
  document.documentElement.classList.toggle('in-practice', hash === '#/practice');
  if (hash !== '#/practice' && practice.active()) practice.stop();
  if (hash === '#/practice') return practice.show(app);
  if (hash === '#/library') return mount(app.root, libraryView());
  if (hash.startsWith('#/word/')) return mount(app.root, wordView(decodeURIComponent(hash.slice(7))));
  if (hash === '#/extra') return mount(app.root, extraView());
  if (hash === '#/settings') return mount(app.root, settingsView());
  const first = app.store.records.length === 0 && !app.store.kv.welcomed;
  return mount(app.root, first ? welcomeView() : homeView(), { focus: false });
}
app.render = render;

// MARK: answers

app.saveAnswer = records => {
  let t = app.now();
  for (const r of records) {
    const rec = { id: newID(t), time: t++, ...r };
    let mem = null;
    if (rec.counted) {
      mem = apply(app.store.mems.get(key(rec.item, rec.card)), rec);
      rec.due = mem.due;
    }
    app.store.add(rec, mem).catch(() => { app.saveFailed = true; });
  }
};

// Words ticked in the library ("不再出現"). The settings hold a new array after each change, so the filtered list is
// rebuilt only then; with nothing ticked it is the whole list, and every plan and choice stays as before.
const skippedIDs = () => (Array.isArray(app.store.settings.skipped) ? app.store.settings.skipped : []);
let active = null;
app.active = () => {
  const ids = skippedIDs();
  if (active?.ids !== ids || active.list !== app.list) active = { ids, list: app.list, value: activeList(app.list, new Set(ids)) };
  return active.value;
};
app.isSkipped = id => skippedIDs().includes(id);
app.setSkipped = (id, on) => {
  const ids = skippedIDs().filter(x => x !== id);
  app.store.saveSettings({ skipped: on ? [...ids, id] : ids });
};

/** Marks the first finished round (for the bookmark and protect-progress tip). Returns true the first time. */
app.finishRound = P => {
  if (!P || P.finished) return false;
  P.finished = true;
  if (app.store.kv.firstRound) return false;
  app.store.setKV('firstRound', app.now());
  return true;
};

const plan = () => todayPlan({ list: app.active(), mems: app.store.mems, records: app.store.records, now: app.now(),
  newPerDay: app.store.settings.newPerDay, startLevel: app.store.settings.startLevel });

app.forecast = () => {
  const tomorrow = dayStart(dayOf(app.now()) + 1) + 8 * 36e5;
  return dueCards(app.active(), app.store.mems, tomorrow).length;
};

function startToday() {
  const p = plan();
  if (!p.reviews.length && !p.newItems.length) return;
  practice.start(app, p);
  if (app.voiceState.ask) askOnline();
  else if (!app.hasVoice()) installHelp();
}

async function askOnline() {
  const ok = await ask('只有線上語音', h('p', ONLINE_TEXT),
    [{ label: '先不要', value: false }, { label: '使用線上語音', value: true, primary: true }]);
  if (!ok) return;
  allowOnline();
  if (practice.active()) practice.show(app);
}

const ONLINE_TEXT = '這個瀏覽器只有線上越南語語音，要念的文字會送到語音提供者（例如 Microsoft）。要使用嗎？不用也可以練習，聽音題會直接顯示越南文。';
const allowOnline = () => { app.store.saveSettings({ allowOnline: true }); setupVoices(); };

app.persist = async button => {
  const ok = await navigator.storage?.persist?.().catch(() => false);
  await app.store.setKV('persist', !!ok);
  announce(ok ? '已請瀏覽器保護這個網頁的資料。' : '這個瀏覽器沒有答應保護資料，請記得定期匯出備份。');
  if (button) button.replaceChildren(icon(ok ? 'check' : 'warning'), ok ? '已保護' : '瀏覽器沒有答應，請定期備份');
};

// MARK: screens

const isIOSSafari = () => platform() === 'ios' && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone);

function storageNote() {
  const mode = app.store.mode;
  if (mode === 'ok' && !app.saveFailed) return null;
  const text = {
    newer: '這裡的進度是比較新的版本存的，這一頁只能看、不能存。請重新整理網頁。',
    broken: '這裡的進度有一部分讀不懂，為了不弄壞它，這一頁先不存檔。可以先匯出備份。',
    tab: '另一個分頁正在使用這個網頁，這一頁只能看、不能存。',
    none: '這個瀏覽器不能存資料（例如某些私密瀏覽模式），練習照常，但關掉後不會保存。',
    ok: '剛剛有一筆作答沒有存成功。請匯出備份，並重新整理網頁。',
  }[mode];
  return h('div.note.warn.stack', { role: 'status' }, h('p', icon('warning'), ' ', text),
    mode === 'tab' ? h('div.row', h('button.btn', { type: 'button', onclick: () => { sessionStorage.setItem(TAKE, '1'); location.reload(); } }, '改用這個分頁')) : null);
}

function welcomeView() {
  const levels = h('div.row', { hidden: true }, LEVELS.map(l => h('button.btn', { type: 'button', onclick: () => begin(l) }, `從 ${l} 開始`)));
  const file = importInput();
  const begin = level => {
    app.store.saveSettings({ startLevel: level });
    app.store.setKV('welcomed', true);
    startToday();
  };
  return h('div.page',
    h('header.brand', h('b', { lang: 'vi' }, 'Nhớ từ'), h('span', '越南語單字・河內北音')),
    h('section.card.stack-lg',
      h('h1', '每天幾分鐘，把越南語單字記久一點'),
      h('ol.stack', { class: 'welcome-list' },
        h('li', '每張卡先自己想，再看答案；每天回來複習，記得最久。'),
        h('li', '進度只存在這個瀏覽器，不用帳號。換裝置要用備份檔。'),
        h('li', '等級是估計的 A1、A2、B1；中文和例句多為 AI 草稿，還沒給母語者看過。')),
      isIOSSafari() ? h('p.note', '建議先加到主畫面再開始：Safari 和主畫面的進度分開存。（分享按鈕 > 加入主畫面）') : null,
      h('div.stack',
        h('button.btn.primary.big.block', { type: 'button', onclick: () => begin('A1') }, '從 A1 開始'),
        h('div.row', h('button.btn.ghost', { type: 'button', onclick: () => { levels.hidden = !levels.hidden; } }, '選其他等級'),
          h('button.btn.ghost', { type: 'button', onclick: () => file.click() }, '我有備份'), file),
        levels)),
    storageNote(),
    h('p.footer', h('a', { href: 'about.html' }, '關於這個網頁'), h('span', '第一個詞會自動念出來，也順便試試有沒有聲音。')));
}

function homeView() {
  const p = plan();
  const s = app.store.settings;
  const hasWork = p.reviews.length + p.newItems.length > 0;
  const started = app.list.items.filter(i => app.store.mems.has(key(i.id, 'r')));
  const reason = p.reduced && p.newItems.length < s.newPerDay
    ? (p.quota === 0 ? '到期的卡多，今天先不學新詞。' : `到期的卡多，今天新詞減為 ${p.quota} 個。`) : null;
  const notes = [storageNote(), updateNote(), backupNote(), voiceNote()].filter(Boolean);
  const today = hasWork
    ? h('section.card.today',
      h('div.spread', h('h1', '今天'), p.reviewedToday + p.introducedToday ? h('span.muted.small', `已答 ${p.reviewedToday + p.introducedToday}`) : null),
      h('div.count', h('div', h('b', p.reviews.length), h('span', '張要複習')), h('div', h('b', p.newItems.length), h('span', '個新詞'))),
      reason ? h('p.small.muted', reason) : null,
      p.reviews.length + p.reviewedToday > 100 ? h('p.small.muted', '今天到期的超過 100 張，複習滿 100 張後可以先停。') : null,
      h('button.btn.primary.big.block', { type: 'button', onclick: startToday }, '開始'))
    : h('section.card.today', h('h1', '今天的份量完成了'),
      h('p', `明天預計複習 ${app.forecast()} 張。`),
      started.length ? h('div.row', h('a.btn', { href: '#/extra', onclick: link('#/extra') }, icon('repeat'), '額外練習')) : null);
  return h('div.page',
    h('header.topbar', h('div.brand', h('b', { lang: 'vi' }, 'Nhớ từ'), h('span', '越南語單字')), h('span', { class: 'spacer' }),
      h('a.icon-btn', { href: '#/settings', onclick: link('#/settings'), 'aria-label': '設定', title: '設定' }, icon('gear-six'))),
    notes, today,
    h('section.panel.levels', { 'aria-label': '各等級進度' }, LEVELS.map(level => {
      const all = app.list.byLevel[level];
      const n = all.filter(i => app.store.mems.has(key(i.id, 'r'))).length;
      const off = all.length - app.active().byLevel[level].length;
      return h('div.level', h('div.spread', h('span', `${level}（估計）`),
        h('span.muted.small', `已學 ${num(n)}／${num(all.length)}${off ? `・不再出現 ${num(off)}` : ''}`)), bar(n / all.length));
    })),
    h('nav.panel.nav-list', { 'aria-label': '其他' },
      h('a', { href: '#/library', onclick: link('#/library') }, icon('books'), h('span', '單字庫'), h('span.muted.small', `${num(app.list.items.length)} 個詞`)),
      h('a', { href: '#/extra', onclick: link('#/extra') }, icon('repeat'), h('span', '額外練習'), h('span.muted.small', '不影響排程')),
      h('a', { href: '#/settings', onclick: link('#/settings') }, icon('gear-six'), h('span', '設定'), null)),
    h('footer.footer', h('p', '等級是估計的；中文意思和例句多為 AI 草稿。進度只存在這個瀏覽器。'),
      h('p', h('a', { href: 'about.html' }, '關於、資料來源和授權'))));
}

const link = hash => e => { e.preventDefault(); app.go(hash); };
const num = n => n.toLocaleString('zh-TW');

function updateNote() {
  if (!app.updateReady) return null;
  return h('div.note.stack', h('p', '有新版本。'), h('div.row', h('button.btn', { type: 'button', onclick: () => { app.updating = true; app.updateReady.postMessage('skipWaiting'); } }, '更新')));
}

function backupNote() {
  const b = app.store.kv.backup;
  const since = app.store.records.length - (b?.records ?? 0);
  const first = app.store.records[0]?.time ?? app.now();
  if (since < 50 || app.now() - (b?.time ?? first) < 7 * DAY_MS) return null;
  return h('div.note.stack', h('p', b ? `上次備份是 ${fmtDate(b.time)}，之後又多了 ${since} 筆作答。` : `已經有 ${since} 筆作答，還沒備份過。`),
    h('div.row', h('button.btn', { type: 'button', onclick: exportBackup }, icon('download-simple'), '匯出備份')));
}

function voiceNote() {
  if (app.hasVoice() && !app.voiceState.ask) return null;
  if (app.voiceState.ask) return h('div.note.stack', h('p', ONLINE_TEXT),
    h('div.row', h('button.btn', { type: 'button', onclick: () => { allowOnline(); render(); } }, '使用線上語音'),
      h('button.btn.ghost', { type: 'button', onclick: installHelp }, '改裝本機語音')));
  return h('div.note.stack', h('p', '這個瀏覽器沒有列出越南語語音，可能念不出來。'),
    h('div.row', h('button.btn', { type: 'button', onclick: installHelp }, '安裝說明')));
}

function installHelp() {
  const steps = INSTALL_HELP[platform()];
  ask('安裝越南語語音', h('div.stack', h('ol', steps.map(s => h('li', s))), h('p.small.muted', '沒有語音也可以練習：聽音題會直接顯示越南文。')),
    [{ label: '知道了', value: true, primary: true }]);
}

// MARK: library and word

function status(item) {
  if (app.isSkipped(item.id)) return { id: 'skip', label: '不再出現' };
  const r = app.store.mems.get(key(item.id, 'r'));
  if (!r) return { id: 'new', label: '未學' };
  return r.s >= SOLID ? { id: 'solid', label: '記穩' } : { id: 'learning', label: '學習中' };
}

function libraryView() {
  const L = app.library;
  const results = h('ul.word-list', { 'aria-live': 'polite' });
  const count = h('p.small.muted');
  const draw = () => {
    const found = searchWords(L);
    count.textContent = `${num(found.length)} 個詞`;
    results.replaceChildren(...(found.length ? found.slice(0, L.limit).map(row) : [h('li.empty', h('p', '找不到符合的詞。'), h('p.small', '越南文可以不打聲調，例如 dien thoai。'))]));
    more.hidden = found.length <= L.limit;
  };
  const more = h('button.btn.block', { type: 'button', onclick: () => { L.limit += 200; draw(); } }, '顯示更多');
  const input = h('input', { type: 'search', placeholder: '搜尋越南文或中文', 'aria-label': '搜尋越南文或中文', value: L.q, autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  input.addEventListener('input', () => { L.q = input.value; L.limit = 100; draw(); });
  const select = (label, prop, choices) => h('label.field', h('span', label), h('select', { onchange: e => { L[prop] = e.target.value; L.limit = 100; draw(); } },
    choices.map(([v, t]) => h('option', { value: v, selected: L[prop] === v }, t))));
  const page = h('div.page.page-wide',
    h('header.topbar', backButton(), h('h1', '單字庫')),
    h('div.search', icon('magnifying-glass'), input),
    h('div.filters', select('等級', 'level', [['', '全部'], ...LEVELS.map(l => [l, l])]),
      select('主題', 'topic', [['', '全部'], ...app.meta.topics.map(t => [t, t])]),
      select('狀態', 'status', [['', '全部'], ['new', '未學'], ['learning', '學習中'], ['solid', '記穩'], ['skip', '不再出現']])),
    storageNote(),
    h('p.small.muted', '勾選右邊的方塊，這個詞就不會再出現在練習裡：新詞、複習、額外練習和選項都不出。取消勾選就恢復，原本的進度還在。'),
    count, results, more);
  draw();
  return page;
}

export function searchWords(L, list = app.list, statusOf = status) {
  const q = L.q.trim();
  const fq = fold(q);
  const hits = [];
  for (const item of list.items) {
    if (L.level && item.level !== L.level) continue;
    if (L.topic && item.topic !== L.topic) continue;
    if (L.status && statusOf(item).id !== L.status) continue;
    let score = 0;
    if (!q) score = 1;
    else if (item.key === fq) score = 4;
    else if (fq && item.key.startsWith(fq)) score = 3;
    else if (fq && item.key.includes(fq)) score = 2;
    else if (item.meaning.includes(q) || item.han?.includes(q)) score = 1.5;
    if (score) hits.push([score, item]);
  }
  return hits.sort((a, b) => b[0] - a[0] || (q ? a[1].word.length - b[1].word.length : 0) || a[1].index - b[1].index).map(x => x[1]);
}

function row(item) {
  const href = `#/word/${encodeURIComponent(item.id)}`;
  const side = h('span.s');
  const li = h('li.word', h('a', { href, onclick: link(href) }, vi(item.word, 'w'), h('span.m', item.meaning), side));
  // Only this row changes: the list is not redrawn under the finger, even when the word no longer fits the filter.
  const paint = () => {
    const st = status(item);
    li.classList.toggle('skipped', st.id === 'skip');
    side.replaceChildren(h('span', h('i', { class: `dot ${st.id}` }), ' ', st.label), h('span', item.level));
  };
  const box = h('input', { type: 'checkbox', checked: app.isSkipped(item.id), 'aria-label': `${item.word}：不再出現在練習`,
    onchange: e => { app.setSkipped(item.id, e.target.checked); paint(); } });
  li.append(h('label.tick', { title: '不再出現在練習' }, box));
  paint();
  return li;
}

function backButton(hash = null) {
  return h('button.icon-btn', { type: 'button', 'aria-label': '返回', title: '返回', onclick: () => (hash ? app.go(hash) : history.length > 1 ? history.back() : app.go('#/')) }, icon('arrow-left'));
}

function wordView(id) {
  const item = app.list.byID.get(id);
  if (!item) return h('div.page', h('header.topbar', backButton('#/library'), h('h1', '找不到這個詞')));
  const stateLine = h('p');
  const paintState = () => { const st = status(item); stateLine.replaceChildren(h('i', { class: `dot ${st.id}` }), ' ', st.label); };
  paintState();
  const r = app.store.mems.get(key(id, 'r')), p = app.store.mems.get(key(id, 'p'));
  const next = m => m ? (isDue(m, app.now()) ? '今天' : fmtDate(Math.max(dayStart(m.due), m.after ?? 0))) : null;
  const hints = hanoiHints(item.word);
  return h('div.page',
    h('header.topbar', backButton(), h('h1.sr-only', item.word)),
    h('section.card.word-card', h('div.headword', vi(item.word, 'vi-big'), speakButton(app, item.word)),
      h('p.zh-big', item.meaning), metaLine(item), hanView(item, app.store.settings),
      item.draft?.meaning ? h('p.small.muted', '中文意思是 AI 草稿。') : null),
    h('section.panel.stack', h('h2', '例句'), exampleView(app, item, { credit: true })),
    h('section.panel.stack', h('h2', '聲調'), toneView(app, item),
      hints.length ? h('div.stack', h('h3', '北音提示'), hints.map(x => h('p.small', x))) : null),
    h('section.panel.stack', h('h2', '南北用法'), h('p', regionText(item))),
    h('section.panel.stack', h('h2', '我的進度'), stateLine,
      r ? h('p.small.muted', `認得卡下次複習：${next(r)}`) : null,
      p ? h('p.small.muted', `拼寫卡下次複習：${next(p)}`) : null,
      h('label.setting', h('span.label', h('span', '不再出現在練習'), h('small', '新詞、複習、額外練習和選項都不出這個詞。關掉就恢復，進度還在。')),
        h('input.switch', { type: 'checkbox', role: 'switch', checked: app.isSkipped(id),
          onchange: e => { app.setSkipped(id, e.target.checked); paintState(); } }))));
}

// MARK: extra practice

function extraView() {
  const ctx = { list: app.active(), mems: app.store.mems, records: app.store.records, now: app.now() };
  const state = { level: '', topic: '' };
  const begin = set => {
    const words = extraCandidates(set, ctx).slice(0, EXTRA_ROUND);
    if (!words.length) return;
    practice.start(app, { day: dayOf(app.now()), reviews: [], groups: [], newItems: words }, set.kind);
  };
  const option = (title, sub, set) => {
    const n = extraCandidates(set, ctx).length;
    return h('button.option.pick', { type: 'button', disabled: !n, onclick: () => begin(set) },
      h('span.stack', { class: 'grow' }, h('b', title), h('span.small.muted', n ? `${sub}・${n} 個詞` : `${sub}・目前沒有`)), icon('caret-right'));
  };
  const groupCount = h('span.small.muted');
  const sel = (label, prop, choices) => h('label.field', h('span', label), h('select', { onchange: e => { state[prop] = e.target.value; update(); } },
    choices.map(([v, t]) => h('option', { value: v }, t))));
  const start = h('button.btn.primary.block', { type: 'button', onclick: () => begin({ kind: 'group', level: state.level || null, topic: state.topic || null }) }, '開始');
  const update = () => {
    const n = extraCandidates({ kind: 'group', level: state.level || null, topic: state.topic || null }, ctx).length;
    groupCount.textContent = n ? `學過的有 ${n} 個詞，每輪 ${EXTRA_ROUND} 個。` : '這一組還沒有學過的詞。';
    start.disabled = !n;
  };
  const page = h('div.page',
    h('header.topbar', backButton('#/'), h('h1', '額外練習')),
    h('p.muted', '聽音選意思，每輪 10 個。不影響複習時間，想多練的時候用。今天到期的詞不會出現，留給正式複習。'),
    h('div.options', option('今天學的詞', '剛學過的再聽一次', { kind: 'today' }), option('最近 7 天答錯的', '最近答錯的先練', { kind: 'mistakes' })),
    h('section.panel.stack', h('h2', '依等級和主題'),
      h('div.filters.two', sel('等級', 'level', [['', '全部'], ...LEVELS.map(l => [l, l])]), sel('主題', 'topic', [['', '全部'], ...app.meta.topics.map(t => [t, t])])),
      groupCount, start));
  update();
  return page;
}

// MARK: settings and backup

function settingsView() {
  const s = app.store.settings;
  const save = patch => { app.store.saveSettings(patch); };
  const toggle = (label, sub, prop, value) => {
    const input = h('input.switch', { type: 'checkbox', role: 'switch', checked: value, onchange: e => { save({ [prop]: e.target.checked }); if (prop === 'shortcuts') render(); } });
    return h('label.setting', h('span.label', h('span', label), sub ? h('small', sub) : null), input);
  };
  const voices = app.viVoices;
  const voiceSelect = h('select', { 'aria-label': '語音', onchange: e => {
    const v = voices.find(x => x.voiceURI === e.target.value);
    save({ voice: v ? { uri: v.voiceURI, name: v.name, lang: v.lang } : null });
    setupVoices();
  } }, h('option', { value: '' }, '自動選擇'), voices.map(v => h('option', { value: v.voiceURI, selected: s.voice?.uri === v.voiceURI },
    `${v.name}（${v.lang}${isOnline(v) ? '，線上' : ''}）`)));
  const rateOut = h('output', `${s.rate.toFixed(1)}`);
  const rate = h('input', { type: 'range', min: 0.6, max: 1.2, step: 0.1, value: s.rate, 'aria-label': '語速',
    oninput: e => { const r = Number(e.target.value); rateOut.textContent = r.toFixed(1); app.speaker.rate = r; save({ rate: r }); } });
  const est = h('p.small.muted');
  const showEst = n => { const [w, r] = ESTIMATE[n]; est.textContent = `模擬一年的結果：前 4 個月平均每天約 ${w} 個新詞、複習約 ${r} 張。到期的卡多時新詞會自動減少。`; };
  showEst(s.newPerDay);
  const perDay = h('div.segmented', { role: 'radiogroup', 'aria-label': '每天新詞數' }, NEW_CHOICES.map(n => h('label',
    h('input', { type: 'radio', name: 'perday', value: n, checked: s.newPerDay === n, onchange: () => { save({ newPerDay: n }); showEst(n); } }), h('span', n))));
  const startLevel = h('select', { 'aria-label': '新詞從哪一級開始', onchange: e => save({ startLevel: e.target.value }) },
    LEVELS.map(l => h('option', { value: l, selected: s.startLevel === l }, l)));
  const testResult = h('div.stack', { 'aria-live': 'polite' });
  const test = () => {
    app.say('Xin chào. ma, má, mà, mả, mã, mạ. ra, da, gia.');
    testResult.replaceChildren(h('p', '有聽到越南語嗎？'), h('div.row',
      h('button.btn', { type: 'button', onclick: () => testResult.replaceChildren(h('p.small.muted', '好，可以開始練習。')) }, '有'),
      h('button.btn', { type: 'button', onclick: installHelp }, '沒有聲音'),
      h('button.btn', { type: 'button', onclick: installHelp }, '不像越南語')));
  };
  const file = importInput();
  const b = app.store.kv.backup;
  const persisted = app.store.kv.persist;
  return h('div.page',
    h('header.topbar', backButton('#/'), h('h1', '設定')),
    storageNote(),
    h('h2.section-title', '朗讀'),
    h('section.panel',
      h('label.setting', h('span.label', h('span', '語音'), h('small', voices.length ? `這個瀏覽器有 ${voices.length} 個越南語語音` : '這個瀏覽器沒有列出越南語語音')), voiceSelect),
      h('div.setting', h('div.label', h('span', '語速'), h('small', '預設 0.9')), rateOut),
      rate,
      toggle('自動朗讀', '用螢幕閱讀器時可以關掉，避免聲音重疊', 'autoplay', s.autoplay),
      h('div.setting', h('div.label', h('span', '試聽'), h('small', 'Xin chào、六個聲調、ra／da／gia（河內念起來一樣）')),
        h('button.btn', { type: 'button', onclick: test }, icon('play'), '試聽')),
      testResult,
      h('div.row', h('button.btn.ghost', { type: 'button', onclick: installHelp }, '安裝越南語語音的方法'))),
    h('h2.section-title', '每天'),
    h('section.panel.stack', h('div.label', h('span', '每天最多幾個新詞')), perDay, est,
      h('label.setting', h('span.label', h('span', '新詞從哪一級開始'), h('small', '學完這一級後接著學其他等級')), startLevel)),
    h('h2.section-title', '練習'),
    h('section.panel',
      toggle('顯示漢字', '只顯示審查過的漢越字', 'showHan', s.showHan),
      toggle('拼寫卡用打字', s.typing === null ? `目前依裝置：${touchFirst() ? '關' : '開'}` : '', 'typing', app.settings.typingOn),
      toggle('單鍵快捷鍵', '空白鍵翻卡、1／2 評分、1–4 選答案、s 念出、Esc 結束', 'shortcuts', s.shortcuts)),
    h('h2.section-title', '進度'),
    h('section.panel.stack',
      h('p.small.muted', `這個瀏覽器裡有 ${app.store.records.length} 筆作答。${b ? `上次備份：${fmtDate(b.time)}。` : '還沒備份過。'}`),
      h('div.row',
        h('button.btn', { type: 'button', onclick: exportBackup }, icon('download-simple'), '匯出備份'),
        h('button.btn', { type: 'button', onclick: () => file.click() }, icon('upload-simple'), '匯入備份'), file),
      app.store.hasUndo ? h('div.row', h('button.btn.ghost', { type: 'button', onclick: undoImport }, icon('arrow-counter-clockwise'), '復原上次匯入')) : null,
      h('div.row', h('button.btn', { type: 'button', onclick: e => app.persist(e.currentTarget) }, icon('shield-check'), persisted ? '已保護進度' : '保護進度')),
      h('p.small.muted', 'Safari 在 7 天沒有使用這個網站時，可能清掉它的資料。保護進度和定期備份可以避免。'),
      h('hr.divider'),
      h('div.row', h('button.btn.danger', { type: 'button', onclick: clearAll }, icon('trash'), '清除進度'))),
    h('p.footer', h('a', { href: 'about.html' }, '關於、資料來源和授權')));
}

function importInput() {
  const input = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); Store.check(data); } catch (e) {
      ask('沒有匯入', h('p', e instanceof SyntaxError ? '這個檔案不是 JSON。' : e.message), [{ label: '知道了', value: true, primary: true }]);
      return;
    }
    const ok = await ask('匯入備份', h('div.stack', h('p', `備份裡有 ${data.records.length} 筆作答，匯出於 ${fmtDate(data.exported ?? Date.now())}。`),
      h('p', `匯入會取代這個瀏覽器目前的進度（${app.store.records.length} 筆）。取代前會先留一份，可以復原。`)),
    [{ label: '取消', value: false }, { label: '匯入', value: true, primary: true }]);
    if (!ok) return;
    try {
      await app.store.importData(data);
      await app.store.setKV('welcomed', true);
      app.speaker.rate = app.store.settings.rate;
      setupVoices();
      announce('匯入完成。');
      app.go('#/');
    } catch (e) {
      ask('沒有匯入', h('p', e.message), [{ label: '知道了', value: true, primary: true }]);
    }
  });
  return input;
}

async function undoImport() {
  const ok = await ask('復原上次匯入', h('p', '回到匯入之前的進度。'), [{ label: '取消', value: false }, { label: '復原', value: true, primary: true }]);
  if (!ok) return;
  await app.store.undoImport();
  setupVoices();
  announce('已復原。');
  render();
}

async function clearAll() {
  const ok = await ask('清除進度', h('div.stack', h('p', '清除這個瀏覽器裡的所有作答紀錄和設定。'), h('p', '這個動作不能復原，除非你有備份檔。')),
    [{ label: '取消', value: false, primary: true }, { label: '清除', value: true, danger: true }]);
  if (!ok) return;
  await app.store.clear();
  setupVoices();
  announce('已清除。');
  app.go('#/');
}

function exportBackup() {
  const data = JSON.stringify(app.store.exportData(app.now()));
  const d = new Date(app.now());
  const name = `nho-tu-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const done = () => { app.store.markBackup(app.now()); announce('已匯出備份。'); };
  const file = typeof File === 'function' ? new File([data], name, { type: 'application/json' }) : null;
  if (touchFirst() && file && navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file], title: 'Nhớ từ 備份' }).then(done).catch(e => { if (e?.name !== 'AbortError') download(); });
    return;
  }
  download();
  function download() {
    try {
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const a = h('a', { href: url, download: name, hidden: true });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      done();
    } catch {
      navigator.clipboard?.writeText(data).then(() => {
        done();
        ask('已複製備份', h('p', '下載不能用，所以把備份內容複製了。請貼到記事本存成 .json 檔。'), [{ label: '知道了', value: true, primary: true }]);
      });
    }
  }
}

if (typeof document !== 'undefined' && document.getElementById('app')) boot();
export { app };
