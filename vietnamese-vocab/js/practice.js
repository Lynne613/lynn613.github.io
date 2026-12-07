// The practice screen. Everything after a tap or key happens synchronously, speech included (iOS only speaks inside a tap).
import { h, icon, vi, bar, mount, announce } from './ui.js';
import { Round } from './session.js';
import { options, quizSeed, REVIEW_SOFT_CAP } from './plan.js';
import { AGAIN, HARD, GOOD } from './sched.js';
import { dayOf } from './day.js';
import { judge, applyKey, toneHint } from './match.js';
import { hanView, exampleView, moreView, metaLine, speakButton, syllableCount, SHORT_EXAMPLE } from './info.js';

let P = null;
const fresh = () => ({ phase: 'front', shown: null, revealed: false, value: '', note: null, nearUsed: false });

export const active = () => !!P;

/** Starts a round from a plan (or a list of words for extra practice). Called from a click. */
export function start(app, plan, extra = null) {
  P = { round: new Round(plan, { extra }), view: fresh(), day: plan.day, reviewedBefore: plan.reviewedToday ?? 0,
    capShown: false, extra, wrongNote: false, ended: null, keys: {} };
  app.go('#/practice', { quiet: true });
  show(app, true);
}

export function stop() { P = null; }

/** Draws the current step and, when the tap that got here allows it, reads it aloud. */
export function show(app, speak = false) {
  if (!P) { app.go('#/'); return; }
  const now = app.now();
  if (!P.ended && dayOf(now) !== P.day && P.round.current) P.ended = 'day';
  const step = P.round.current;
  if (!P.ended && !P.view.shown && step && isReview(step) && !step.retry && !P.capShown
      && P.reviewedBefore + P.round.reviewed >= REVIEW_SOFT_CAP) {
    P.view.cap = true;
  }
  P.keys = {};
  const body = P.ended ? endedView(app) : P.view.cap ? capView(app) : step || P.view.shown ? stepView(app) : doneView(app);
  const top = h('header.practice-top',
    h('button.icon-btn', { type: 'button', 'aria-label': '結束這一輪', title: '結束（Esc）', onclick: () => leave(app) }, icon('x')),
    h('div.progress', h('span', { 'aria-live': 'off' }, `${P.round.done}／${P.round.total}`), bar(P.round.total ? P.round.done / P.round.total : 1)));
  P.keys.Escape = () => leave(app);
  mount(app.root, h('div.practice', top, body.main, h('footer.practice-actions', h(`div.inner${body.single ? '.single' : ''}`, body.actions))), { focus: !body.focusInput });
  if (body.focusInput) app.root.querySelector('.answer-input')?.focus();
  if (speak && body.speak && app.settings.autoplay) app.say(body.speak);
}

function leave(app) { P = null; app.speaker.stop(); app.go('#/'); }

const isReview = s => s.type === 'recall' || s.type === 'spell';
const kbd = k => h('kbd', k);
const shortcuts = app => app.settings.shortcuts;

function button(app, label, onclick, { primary = false, key = null, big = true, cls = '' } = {}) {
  if (key) for (const k of [].concat(key)) P.keys[k] = onclick;
  return h(`button.btn${primary ? '.primary' : ''}${big ? '.big' : ''}${cls}`, { type: 'button', onclick },
    label, key && shortcuts(app) ? kbd([].concat(key)[0] === ' ' ? '空白' : [].concat(key)[0]) : null);
}

/** After an answer: save its records, then go on. */
function answered(app, records, shown = null) {
  app.saveAnswer(records);
  P.view = { ...fresh(), shown };
}

function next(app) {
  P.view = fresh();
  show(app, true);
}

function headword(app, item, size = 'vi-big') {
  return h('div.headword', vi(item.word, size), speakButton(app, item.word));
}

// MARK: the step views

function stepView(app) {
  const shown = P.view.shown;
  const step = shown?.step ?? P.round.current;
  switch (shown ? shown.kind : step.type) {
    case 'recall': return recallView(app, step);
    case 'spell': return app.settings.typingOn ? typeView(app, step) : spellView(app, step);
    case 'typed': return typedResult(app, shown);
    case 'guess': return guessView(app, step);
    case 'check': case 'quiz': case 'extra': return choiceView(app, step);
    case 'choice': return choiceResult(app, shown);
    case 'intro': return introView(app, step);
    default: return doneView(app);
  }
}

function tag(text, step) { return h('p.tag', text, step?.retry ? ' · 再一次' : ''); }

function recallView(app, step) {
  const item = step.item;
  if (P.view.phase === 'front') {
    return {
      main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('認得', step), headword(app, item), h('p.hint', '先在心裡想意思，再看答案。'))),
      actions: [button(app, '顯示答案', () => { P.view.phase = 'back'; show(app); }, { primary: true, key: [' ', 'Enter'] })],
      single: true, speak: item.word,
    };
  }
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('認得', step), headword(app, item),
      h('p.zh-big', item.meaning), metaLine(item), hanView(item, app.settings),
      item.example.vi.length <= SHORT_EXAMPLE ? exampleView(app, item) : null, moreView(app, item, { example: item.example.vi.length > SHORT_EXAMPLE }))),
    actions: rateButtons(app),
  };
}

function rateButtons(app, extra = {}) {
  const rate = rating => { answered(app, P.round.cardAnswer(rating, extra)); next(app); };
  return [button(app, '忘了', () => rate(AGAIN), { key: '1' }), button(app, '記得', () => rate(GOOD), { primary: true, key: '2' })];
}

function spellPrompt(app, item) {
  const ex = exampleView(app, item, { blank: true });
  return [h('p.zh-big', item.meaning), h('p.meta-line', h('span', item.pos), h('span', '·'), h('span', `${syllableCount(item.word)} 個音節`)), ex];
}

function spellView(app, step) {
  const item = step.item;
  if (P.view.phase === 'front') {
    return {
      main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('拼寫：說出越南文', step), spellPrompt(app, item),
        h('p.hint', '先在心裡拼出來或說出來，再看答案。'))),
      actions: [button(app, '顯示答案', () => { P.view.phase = 'back'; show(app, true); }, { primary: true, key: [' ', 'Enter'] })],
      single: true,
    };
  }
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('拼寫', step), headword(app, item), h('p.zh-big', item.meaning),
      hanView(item, app.settings), exampleView(app, item), moreView(app, item))),
    actions: rateButtons(app), speak: item.word,
  };
}

const MARK_ROWS = [
  [['huyen', 'à', 'huyền'], ['sac', 'á', 'sắc'], ['hoi', 'ả', 'hỏi'], ['nga', 'ã', 'ngã'], ['nang', 'ạ', 'nặng'], ['đ', 'đ', '']],
  [['ă', 'ă', ''], ['â', 'â', ''], ['ê', 'ê', ''], ['ô', 'ô', ''], ['ơ', 'ơ', ''], ['ư', 'ư', '']],
];

function typeView(app, step) {
  const item = step.item;
  const input = h('input.answer-input', { type: 'text', lang: 'vi', autocapitalize: 'none', autocomplete: 'off', autocorrect: 'off',
    spellcheck: false, enterkeyhint: 'done', 'aria-label': '輸入越南文', value: P.view.value });
  input.addEventListener('input', () => { P.view.value = input.value; });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault(); // an input method is still composing
  });
  const keys = h('div.mark-keys', { role: 'group', 'aria-label': '越南文記號' }, MARK_ROWS.map(row => h('div', row.map(([k, glyph, name]) => {
    const b = h('button', { type: 'button', lang: 'vi', title: name ? `聲調 ${name}` : glyph }, glyph, name ? h('span', name) : null);
    b.addEventListener('pointerdown', e => e.preventDefault()); // keep the keyboard open
    b.addEventListener('click', () => {
      if (input.matches(':focus') && input.dataset.composing) return;
      const caret = input.selectionStart ?? input.value.length;
      const r = applyKey(input.value, caret, k);
      input.value = P.view.value = r.value;
      input.focus();
      input.setSelectionRange(r.caret, r.caret);
    });
    return b;
  }))));
  input.addEventListener('compositionstart', () => { input.dataset.composing = '1'; });
  input.addEventListener('compositionend', () => { delete input.dataset.composing; });
  const submit = () => checkTyped(app, step, input.value);
  const form = h('form.answer-form', { onsubmit: e => { e.preventDefault(); submit(); } }, input, keys);
  const note = P.view.note ? h(`div.feedback.${P.view.note.tone}`, { role: 'status' }, h('strong', P.view.note.title), P.view.note.body ? h('p', P.view.note.body) : null) : null;
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('拼寫：打出越南文', step), spellPrompt(app, item), note, form)),
    actions: [button(app, '不會，看答案', () => finishTyped(app, step, 'wrong', AGAIN, ''), {}), h('button.btn.big.primary', { type: 'button', onclick: submit }, '送出')],
    focusInput: true,
  };
}

function checkTyped(app, step, value) {
  const item = step.item;
  const r = judge(value, item, app.list);
  const say = (tone, title, body) => { P.view.note = { tone, title, body }; P.view.value = value; show(app); announce(title); refocus(app); };
  switch (r.verdict) {
    case 'empty': return refocus(app);
    case 'invalid': return say('warn', '一個音節只能有一個聲調記號，請改一下。');
    case 'nomarks': return say('info', '請加上聲調和母音記號再送出。', '可以用下面的記號鍵：先打字母，再按聲調。');
    case 'other': return say('info', `「${r.word.word}」也對，但這題要的是另一個詞。`, `提示：${syllableCount(item.word)} 個音節，看看例句的空格。`);
    case 'near':
      if (!P.view.nearUsed) {
        P.view.nearUsed = true;
        return say('warn', '差一點，再打一次。', r.why === 'hanoi' ? '河內 d、gi、r 都念 [z]，s 和 x、ch 和 tr 也一樣，拼法要記清楚。' : '只差一個字母。');
      }
      return finishTyped(app, step, 'wrong', AGAIN, value);
    case 'right': return finishTyped(app, step, P.view.nearUsed ? 'near-fixed' : 'right', P.view.nearUsed ? HARD : GOOD, value, r);
    case 'tone': return finishTyped(app, step, 'tone', HARD, value, r);
    case 'marks': return finishTyped(app, step, 'marks', HARD, value, r);
    default: return finishTyped(app, step, 'wrong', AGAIN, value);
  }
}

function refocus(app) { app.root.querySelector('.answer-input')?.focus(); }

function finishTyped(app, step, verdict, rating, value, r = {}) {
  answered(app, P.round.cardAnswer(rating, { typed: verdict }), { kind: 'typed', step, verdict, value, r });
  show(app);
  app.say(step.item.word);
}

function typedResult(app, shown) {
  const { step, verdict, value, r } = shown;
  const item = step.item;
  const box = {
    right: ['ok', '對了'], 'near-fixed': ['ok', '對了（第二次）'], tone: ['warn', '聲調不對'], marks: ['warn', '母音記號或 đ 不對'], wrong: ['bad', '答案是'],
  }[verdict];
  const body = [];
  if (r.southern) body.push(h('p', '你打的是南部說法 ', vi(r.southern), '，河內說 ', vi(item.word), '。'));
  if (verdict === 'tone') for (const t of r.syllables) body.push(h('p', toneHint(t)));
  if (value && verdict !== 'right') body.push(h('p.small', '你打的：', vi(value)));
  announce(`${box[1]} ${item.word}`);
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, tag('拼寫', step),
      h(`div.feedback.${box[0]}`, { role: 'status' }, h('strong', box[1]), body), headword(app, item), h('p.zh-big', item.meaning),
      hanView(item, app.settings), exampleView(app, item), moreView(app, item))),
    actions: [button(app, '繼續', () => next(app), { primary: true, key: [' ', 'Enter'] })], single: true,
  };
}

function guessView(app, step) {
  const item = step.item;
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, h('p.tag', '新詞'), headword(app, item),
      h('p.hint', '先猜猜看它的意思。猜不到沒關係，看了答案反而記得更牢。'))),
    actions: [
      button(app, '我認得', () => { P.round.guessKnown(); P.view = fresh(); show(app); }, { key: '1' }),
      button(app, '看意思', () => { P.round.guessShow(); next(app); }, { primary: true, key: [' ', '2'] }),
    ],
    speak: item.word,
  };
}

function introView(app, step) {
  const item = step.item;
  const short = item.example.vi.length <= SHORT_EXAMPLE;
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, h('p.tag', '新詞'), headword(app, item), h('p.zh-big', item.meaning),
      metaLine(item), hanView(item, app.settings), short ? exampleView(app, item) : null, moreView(app, item, { example: !short }))),
    actions: [button(app, '下一個', () => { P.round.introDone(); next(app); }, { primary: true, key: [' ', 'Enter'] })], single: true,
    speak: item.word,
  };
}

function seedFor(step) {
  const base = quizSeed(step.item.id, P.day, P.extra ? 1 : 0);
  if (step.type === 'check') return base ^ 0x5bd1e995;
  return (base + (P.round.tries.get(step.item.id) ?? 0) * 7919) >>> 0;
}

function choiceView(app, step) {
  const item = step.item;
  const opts = options(item, app.active(), seedFor(step)); // never a word ticked off in the library
  const listening = step.type !== 'check';
  const canHear = app.hasVoice();
  const showWord = !listening || P.view.revealed || !canHear;
  const choose = picked => {
    const right = picked.id === item.id;
    const recs = step.type === 'check' ? P.round.checkAnswer(right) : step.type === 'extra' ? P.round.extraAnswer(right) : P.round.quizAnswer(right);
    answered(app, recs, { kind: 'choice', step, opts, picked, right });
    show(app);
    if (!right) app.say(item.word);
  };
  const head = listening
    ? h('div.listen', h('button.play', { type: 'button', 'aria-label': '再聽一次', onclick: () => app.say(item.word) }, icon('speaker-high')),
      showWord ? vi(item.word, 'vi-mid') : h('button.btn.ghost', { type: 'button', onclick: () => { P.view.revealed = true; show(app); } }, icon('eye'), '看文字'))
    : headword(app, item);
  P.keys.s = () => app.say(item.word);
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' },
      h('p.tag', step.type === 'check' ? '我認得：選出意思' : step.type === 'extra' ? '額外練習：聽音選意思' : '聽音選意思', step.retry ? ' · 再一次' : ''),
      head, h('div.options', { role: 'group', 'aria-label': '選項' }, opts.map((o, i) => {
        P.keys[String(i + 1)] = () => choose(o);
        return h('button.option', { type: 'button', onclick: () => choose(o) }, o.meaning, shortcuts(app) ? kbd(i + 1) : null);
      })))),
    actions: [], speak: item.word,
  };
}

function choiceResult(app, shown) {
  const { step, opts, picked, right } = shown;
  const item = step.item;
  let title = right ? '答對了' : `答案是「${item.meaning}」`;
  let body = null;
  if (step.type === 'check') body = right ? '這個詞先跳過，過幾天再複習。' : '接著看介紹。';
  else if (!right) {
    body = step.type === 'quiz' && !P.wrongNote ? '等一下會再考一次。練習時錯比較多是正常的，這樣反而記得更久。' : '等一下會再考一次。';
    if (step.type === 'quiz') P.wrongNote = true;
  }
  announce(title);
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' },
      h(`div.feedback.${right ? 'ok' : 'bad'}`, { role: 'status' }, h('strong', title), body ? h('p', body) : null),
      headword(app, item, 'vi-mid'),
      h('div.options', opts.map(o => h(`button.option${o.id === item.id ? '.right' : o === picked ? '.wrong' : ''}`, { type: 'button', disabled: true },
        o.meaning, o.id === item.id ? icon('check', '正確答案') : o === picked ? icon('x', '你選的') : null))))),
    actions: [button(app, '繼續', () => next(app), { primary: true, key: [' ', 'Enter'] })], single: true,
  };
}

function capView(app) {
  const go = () => { P.capShown = true; P.view.cap = false; show(app, true); };
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, h('h2', `今天已經複習 ${REVIEW_SOFT_CAP} 張，可以停了`),
      h('p', '剩下的卡明天會再出現。想繼續也可以，一樣會排進複習。'))),
    actions: [button(app, '結束', () => { app.finishRound(P); leave(app); }, {}), button(app, '繼續複習', go, { primary: true, key: [' ', 'Enter'] })],
  };
}

function endedView(app) {
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, h('h2', '已經過了凌晨 4 點，這一輪先結束'),
      h('p', '答過的都已經存好。新的一天從首頁開始。'))),
    actions: [button(app, '回首頁', () => { app.finishRound(P); leave(app); }, { primary: true, key: [' ', 'Enter'] })], single: true,
  };
}

function doneView(app) {
  const first = app.finishRound(P);
  const forecast = app.forecast();
  const extra = !!P.extra;
  return {
    main: h('main.practice-body', h('section.card.word-card.flash', { 'data-focus': '' }, h('h2', extra ? '這一輪額外練習完成了' : '這一輪完成了'),
      extra ? h('p.muted', '額外練習不影響複習時間。') : h('p', `明天預計複習 ${forecast} 張。`),
      first ? h('div.note.stack', h('p', '明天記得回來：加書籤或加到主畫面。'),
        h('p.small.muted', '按「保護進度」可以請瀏覽器不要自動清掉這個網頁的資料。'),
        h('div.row', h('button.btn', { type: 'button', onclick: e => app.persist(e.currentTarget) }, icon('shield-check'), '保護進度'))) : null)),
    actions: [
      button(app, '額外練習', () => { P = null; app.go('#/extra'); }, {}),
      button(app, '回首頁', () => leave(app), { primary: true, key: [' ', 'Enter'] }),
    ],
  };
}

/** Keyboard: space shows or continues, 1 to 4 answer, s speaks, Esc ends. */
export function onKey(app, e) {
  if (!P || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return false;
  const typing = e.target.matches?.('input, textarea, select');
  if (typing && e.key !== 'Escape') return false;
  if (!app.settings.shortcuts && e.key !== 'Escape' && e.key !== 'Enter') return false;
  const fn = P.keys[e.key] ?? P.keys[e.key.toLowerCase()];
  if (!fn || (e.target.matches?.('button, a, summary') && (e.key === ' ' || e.key === 'Enter'))) return false;
  e.preventDefault();
  fn();
  return true;
}
