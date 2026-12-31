import { decode, fitOf, key, open, tagSet, unlockedKey } from './match.js';

// Static page, no requests: an answer exists here only as ciphertext, hashes or encoded text.
const $ = (s, r = document) => r.querySelector(s);
const data = JSON.parse($('#data').textContent);
const pool = decode(data.pool);  // the letters that drift (a bag of them)
const EVERY = 1500;          // ms between new letters
const SPEED = [26, 42];      // px/s a letter rises
const DENSITY = 28000;       // px² of sky per letter on screen
const TEXT = {
  en: {
    unlocked: 'Unlocked: {n}', soon: 'Unlocked: {n}. Coming soon.', take: 'collect', drop: 'remove', full: 'This row is full: remove a letter first.', other: 'That is another game’s name.',
    fit: '{k} of {n} letters fit · {m} to swap',
  },
  zh: {
    unlocked: '已解锁：{n}', soon: '已解锁：{n}，即将上线。', take: '收集', drop: '移除', full: '格子已满：请先移除一个字符。', other: '这是另一个游戏的名字。',
    fit: '{n} 个中 {k} 个正确 · 需换 {m} 个',
  },
};
const tx = (k, v = {}) => (TEXT[document.documentElement.dataset.lang] ?? TEXT.en)[k]
  .replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
const say = (text) => { $('#status').textContent = text; };
const rand = (a, b) => a + Math.random() * (b - a);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
};
const field = $('#field');
const sky = $('#sky');
// The style of the day (style.js sets data-style): its decoration, motion and per-letter hues.
const styles = JSON.parse($('#styles').textContent);
const cfg = styles.find((x) => x.id === document.documentElement.dataset.style) ?? {};
const motion = cfg.motion ?? { type: 'rise' };
for (const slot of ['head', 'field']) {
  const t = document.querySelector(`template[data-decor="${cfg.id}"][data-slot="${slot}"]`);
  if (t) $(`#decor-${slot}`).append(t.content.cloneNode(true));
}
const kOf = (t) => ((t.charCodeAt(0) * 5) ^ (t.charCodeAt(0) >> 3)) % 8; // one of 8 hues per letter
const UNLOCKED = unlockedKey(data.rev);
const unlocked = store.get(UNLOCKED, {});

// ---- guess fields: one per game; the picked one receives the letters -----------------------
const cards = [...document.querySelectorAll('.game')].map((li) => ({
  li, id: li.dataset.id, len: Number(li.dataset.len), tags: tagSet(data.tags[li.dataset.id]),
  letters: [], points: [], // points: where a letter was caught (null: typed or from the shelf)
  note: '', fails: 0,
}));
let picked = null;
const isOpen = (c) => c.li.classList.contains('open');
const dock = $('#dock'); // a copy of the picked field, shown while the real one is out of view
const inView = new IntersectionObserver(([e]) => { dock.hidden = e.intersectionRatio >= .75; },
  { rootMargin: '0px 0px -64px', threshold: .75 });

function slot(c, i) {
  const full = i < c.letters.length;
  const el = document.createElement(full ? 'button' : 'span');
  el.className = 'slot';
  if (full) {
    el.type = 'button';
    el.textContent = c.letters[i];
    el.dataset.k = kOf(c.letters[i]);
    el.setAttribute('aria-label', `${c.letters[i]}: ${tx('drop')}`);
    el.onclick = () => removeAt(c, i);
  }
  return el;
}

function paint(root, c) {
  $('.slots', root).replaceChildren(...Array.from({ length: c.len }, (_, i) => slot(c, i)));
  $('.clear', root).hidden = !c.letters.length;
  $('.fit', root).textContent = c.note;
  $('.fit', root).hidden = !c.note;
}

function render(c) {
  paint($('.guess', c.li), c);
  if (c === picked) paint(dock, c);
}

function pick(c) {
  if (c === picked) return;
  picked = c;
  for (const o of cards) {
    o.li.classList.toggle('picked', o === c);
    $('.slots', o.li).setAttribute('aria-current', String(o === c));
    for (const p of o.points) if (p) p.el.hidden = o !== c; // the sky shows one field's catch
  }
  drawTrail();
  inView.disconnect();
  dock.hidden = true;
  $('#name').value = '';
  if (!c) return;
  $('#name').maxLength = c.len;
  $('.for', dock).replaceChildren(...$('.blurb', c.li).cloneNode(true).childNodes);
  render(c);
  inView.observe($('.guess', c.li));
}

function shake(c) {
  for (const row of [$('.row', c.li), $('.row', dock)]) {
    row.classList.remove('shake');
    void row.offsetWidth;
    row.classList.add('shake');
  }
}
document.addEventListener('animationend', (e) => {
  if (e.animationName === 'shake') e.target.classList.remove('shake');
});

const SVG = 'http://www.w3.org/2000/svg';
function node(tag, attrs) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** The picked field's caught letters, joined in click order: nothing is joined before a click. */
function drawTrail() {
  const pts = (picked?.points ?? []).filter(Boolean);
  pts.forEach((p, i) => { p.el.dataset.n = i + 1; });
  $('#trail').replaceChildren(...(pts.length > 1
    ? [node('polyline', { class: 'line', points: pts.map((p) => `${p.x},${p.y}`).join(' ') })]
    : []));
}

/** A caught letter stays where it was caught, lit; clicking it takes it back out of its field. */
function pin(t, glyph, c) {
  const f = field.getBoundingClientRect();
  const x = glyph.left - f.left + glyph.width / 2;
  const y = glyph.top - f.top + glyph.height / 2;
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'pick';
  el.textContent = t;
  el.dataset.k = kOf(t);
  el.setAttribute('aria-label', `${t}: ${tx('drop')}`);
  el.style.cssText = `left:${x}px;top:${y}px`;
  el.onclick = () => removeAt(c, c.points.findIndex((p) => p?.el === el));
  $('#picks').append(el);
  return { x, y, el };
}

function removeAt(c, i) {
  if (i < 0) return;
  c.letters.splice(i, 1);
  c.points.splice(i, 1).forEach((p) => p?.el.remove());
  c.note = '';
  render(c);
  drawTrail();
}

function clear(c) {
  c.points.forEach((p) => p?.el.remove());
  c.letters = [];
  c.points = [];
  c.note = '';
  render(c);
  drawTrail();
}

/** A full field is a guess for its own game only; a miss says how many letters fit. */
async function check(c) {
  const letters = [...c.letters];
  const hit = await open(key(letters), data.seals);
  const fit = hit ? 0 : await fitOf(letters, c.tags);
  if (letters.join('') !== c.letters.join('')) return; // changed while we looked
  if (hit?.i === c.id) { clear(c); $('#name').value = ''; unlock(hit); return; }
  c.note = hit ? tx('other') : tx('fit', { k: fit, n: c.len, m: c.len - fit });
  say(c.note);
  render(c);
  shake(c);
  if (!hit && ++c.fails >= 3) revealHint(c);
}

function add(t, point = null) { // into the picked field
  const c = picked;
  if (c.letters.length >= c.len) { say(tx('full')); shake(c); return; }
  c.note = '';
  c.letters.push(t);
  c.points.push(point);
  render(c);
  drawTrail();
  if (c.letters.length === c.len) check(c);
}

// ---- games ------------------------------------------------------------------------------
function revealHint({ li, id }) { // the text clue is encoded in the page and decoded only now
  const el = $('.hint', li);
  const clue = data.clues[id];
  if (!el.hidden || !clue) return;
  const h = decode(clue);
  el.replaceChildren(...['en', 'zh'].map((lang) => {
    const s = document.createElement('span');
    s.lang = lang;
    s.textContent = h[lang];
    return s;
  }));
  el.hidden = false;
}

function reveal({ i, n, u }, fresh) { // no u: the name is found, the game is coming soon
  const li = $(`.game[data-id="${i}"]`);
  if (!li || (u !== undefined && !/^\/[a-z0-9-]+\/$/.test(u))) return;
  li.classList.add('open');
  li.classList.toggle('fresh', fresh);
  const name = document.createElement('strong');
  name.className = 'name';
  name.textContent = n;
  $('.meta', li).replaceChildren(name);
  $('.guess', li).hidden = true;
  $('.hint', li).hidden = true;
  const link = $('.play', li);
  if (u) link.href = u;
  link.hidden = !u;
  $('.soon', li).hidden = !!u;
  document.querySelectorAll('.found').forEach((f) => { f.textContent = document.querySelectorAll('.game.open').length; });
  if (!fresh) return;
  if (u) link.focus();
  else li.scrollIntoView({ block: 'nearest' });
}

function unlock(hit) {
  unlocked[hit.i] = hit;
  store.set(UNLOCKED, unlocked);
  reveal(hit, true);
  say(tx(hit.u ? 'unlocked' : 'soon', { n: hit.n }));
  pick(cards.find((c) => !isOpen(c)) ?? null); // on to the next closed door
}

// ---- drifting letters -------------------------------------------------------------------
let bag = [];
let live = 0;
let motionOff = store.get('portal.motion', 'on') === 'off';
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const capacity = () => Math.max(7, Math.min(motion.max ?? 16, Math.round((field.clientWidth * field.clientHeight) / DENSITY)));

function draw() { // a freshly shuffled bag: every needed letter turns up once per bag
  if (!bag.length) {
    bag = [...pool];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
  }
  return bag.pop();
}

function spawn(early) {
  const w = field.clientWidth;
  const h = field.clientHeight;
  if (motionOff || document.hidden || !w || live >= capacity()) return;
  const t = draw();
  const b = document.createElement('button');
  const s = document.createElement('span');
  s.textContent = t;
  b.append(s);
  b.type = 'button';
  b.className = 'ch';
  b.dataset.k = kOf(t);
  b.setAttribute('aria-label', `${tx('take')} ${t}`);
  if (motion.type === 'orbit') { // circles the centre of the sky on one of the rings
    const life = rand(...motion.period);
    const ring = Math.floor(Math.random() * motion.rings.length);
    b.classList.add('orbit');
    b.style.cssText = `--life:${life}s;--delay:${early ? -rand(0, life) : 0}s;--r:${(motion.rings[ring] * Math.min(w, h)) / 2}px;` +
      `--a0:${rand(0, 360)}deg;--dir:${ring % 2 ? -1 : 1};--rot:${rand(-9, 9)}deg`;
  } else {
    const life = (h + 60) / rand(...SPEED);
    b.style.cssText = `left:${rand(4, Math.max(8, w - 52))}px;--life:${life}s;` +
      `--delay:${early ? -rand(0, life * 0.8) : 0}s;--from:${h + 10}px;--to:-50px;` +
      `--sway:${rand(6, 16)}px;--swt:${rand(4, 7)}s;--rot:${rand(-9, 9)}deg`;
  }
  b.onclick = () => {
    if (!picked) return; // every door is open
    if (picked.letters.length >= picked.len) { say(tx('full')); shake(picked); return; } // keep it
    const point = pin(t, s.getBoundingClientRect(), picked); // where the letter is drawn right now
    const next = document.activeElement === b ? b.nextElementSibling ?? sky.firstElementChild : null;
    b.remove();
    live -= 1;
    if (next && next !== b) next.focus();
    add(t, point);
  };
  b.addEventListener('animationend', (e) => { if (e.target === b) { b.remove(); live -= 1; } });
  sky.append(b);
  live += 1;
}

function setMotion(off) {
  motionOff = off || reduce.matches;
  sky.replaceChildren();
  live = 0;
  $('#pause').setAttribute('aria-pressed', String(motionOff));
  $('#bar').hidden = !motionOff; // the shelf of still letters
  if (!motionOff) for (let i = 0; i < Math.ceil(capacity() * 0.7); i++) spawn(true);
}

function drawShelf() { // the same letters without motion: one button each, unlimited supply
  $('#shelf').replaceChildren(...[...new Set(pool)].sort().map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    b.setAttribute('aria-label', `${tx('take')} ${t}`);
    b.onclick = () => picked && add(t);
    return b;
  }));
}

// ---- start ------------------------------------------------------------------------------
document.querySelectorAll('.game').forEach((li) => li.style.setProperty('--accent', li.dataset.accent));
// A saved door is drawn at once, then re-read from this build's seals (a name always opens its
// own game): a game that was coming soon may be live now.
for (const saved of Object.values(unlocked)) {
  reveal(saved, false);
  open(key(saved.n), data.seals).then((now) => now && reveal(now, false));
}
for (const c of cards) {
  const choose = () => { if (!isOpen(c)) pick(c); };
  c.li.addEventListener('click', choose);
  c.li.addEventListener('focusin', choose);
  $('.clear', c.li).onclick = () => clear(c);
  if (isOpen(c)) continue;
  $('.guess', c.li).hidden = false;
  render(c);
}
$('.clear', dock).onclick = () => clear(picked);
$('#tools').hidden = false;
drawShelf();
pick(cards.find((c) => !isOpen(c)) ?? null);
$('#pause').onclick = () => {
  const off = $('#pause').getAttribute('aria-pressed') !== 'true';
  store.set('portal.motion', off ? 'off' : 'on');
  setMotion(off);
};
reduce.addEventListener('change', () => setMotion(store.get('portal.motion', 'on') === 'off'));
const know = $('#know');
const name = $('#name');
const toggleName = (show) => {
  name.hidden = !show;
  know.setAttribute('aria-expanded', String(show));
  if (show) name.focus();
};
know.onclick = () => toggleName(name.hidden);
name.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleName(false); know.focus(); } });
name.addEventListener('input', () => { // typing fills the picked field
  const c = picked;
  if (!c) return;
  const typed = [...name.value.toLowerCase().replace(/\s+/g, '')].slice(0, c.len);
  clear(c);
  c.letters = typed;
  c.points = typed.map(() => null);
  render(c);
  if (typed.length === c.len) check(c);
});
setMotion(motionOff);
setInterval(() => spawn(false), EVERY);
