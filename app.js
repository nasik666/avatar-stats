import { DATA_REPO, HALLS } from './config.js';
import { decrypt } from './crypto.js';
import { summarize, ticks, nameOf, detectLang } from './stats.js';

const $ = (id) => document.getElementById(id);
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const RANGES = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней'], [90, '90 дней']];
const ROLES = { engine: 'Unreal', s2s: 'Речь и ИИ', tablet: 'Киоск' };
const LANGS = { uz: 'Узбекский', ru: 'Русский', en: 'Английский' };
const PAGE = 20;
const STORE = 'avatar-stats-password';

const state = { password: '', hall: HALLS[0], days: 30, data: null, view: null, shown: PAGE };

/** Тексты посетителей попадают на страницу только через textContent. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

// ---------- время зала ----------
const shift = (t) => new Date(t + state.data.tzOffset * 60000);
const two = (n) => String(n).padStart(2, '0');
const stamp = (t) => { const d = shift(t); return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
const dayLabel = (day) => { const d = new Date(day * 86400000); return `${two(d.getUTCDate())}.${two(d.getUTCMonth() + 1)}`; };
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  return m < 2880 ? `${Math.floor(m / 60)} ч назад` : `${Math.floor(m / 1440)} дн назад`;
}

// ---------- загрузка ----------
async function load() {
  const url = LOCAL ? `local/${state.hall.id}.json` : `https://raw.githubusercontent.com/${DATA_REPO}/${state.hall.id}/data.json`;
  let response;
  try {
    response = await fetch(url, { cache: 'no-cache' });
  } catch { throw new Error('Нет связи с GitHub'); }
  if (!response.ok) throw new Error(response.status === 404 ? 'Данных этого зала ещё нет' : `Ошибка загрузки: ${response.status}`);
  const box = await response.json();
  try {
    return await decrypt(box, state.password);
  } catch {
    const error = new Error('Пароль не подошёл');
    error.badPassword = true;
    throw error;
  }
}

// ---------- подсказка ----------
function showTip(target, label, value) {
  const tip = $('tip');
  tip.replaceChildren(el('b', { text: value }), label);
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const x = Math.min(Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8);
  tip.style.left = `${x}px`;
  tip.style.top = `${Math.max(8, box.top - tip.offsetHeight - 6)}px`;
}
const hideTip = () => { $('tip').hidden = true; };

function table(head, rows) {
  const body = rows.map(([name, value]) => el('tr', {}, el('td', { text: name }), el('td', { text: String(value) })));
  return el('details', {}, el('summary', { text: 'Таблица' }),
    el('table', {}, el('tr', {}, ...head.map((h) => el('th', { text: h }))), ...body));
}

/** Столбцы с одной серией. Точки: { label, short, value } */
function columns(box, points, head) {
  if (!points.some((p) => p.value)) return box.replaceChildren(el('p', { class: 'muted', text: 'За этот период сеансов не было.' }));
  const scale = ticks(Math.max(...points.map((p) => p.value)));
  const top = scale[scale.length - 1];
  const plot = el('div', { class: 'plot' });
  for (const value of scale) {
    const line = el('div', { class: 'gridline' }, el('span', { text: String(value) }));
    line.style.bottom = `${(value / top) * 100}%`;
    plot.append(line);
  }
  const cols = el('div', { class: 'cols', tabindex: '0', role: 'group', 'aria-label': `${head[1]}: стрелки влево и вправо, все значения в таблице ниже` });
  const every = Math.ceil(points.length / (box.clientWidth < 500 ? 5 : 10));
  let active = -1;
  const activate = (index) => {
    cols.children[active]?.classList.remove('on');
    active = index;
    if (index < 0) return hideTip();
    cols.children[index].classList.add('on');
    showTip(cols.children[index], points[index].label, String(points[index].value));
    return undefined;
  };
  points.forEach((point, index) => {
    const bar = el('i');
    bar.style.height = `${(point.value / top) * 100}%`;
    const col = el('div', { class: 'col' }, bar);
    if (index % every === 0) col.append(el('span', { text: point.short }));
    col.addEventListener('pointerenter', () => activate(index));
    cols.append(col);
  });
  cols.addEventListener('pointerleave', () => activate(-1));
  cols.addEventListener('blur', () => activate(-1));
  cols.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    activate(Math.min(points.length - 1, Math.max(0, active + step)));
  });
  plot.append(cols);
  box.replaceChildren(plot, table(head, points.map((p) => [p.label, p.value])));
  return undefined;
}

function bars(box, rows, empty) {
  if (!rows.length) return box.replaceChildren(el('p', { class: 'muted', text: empty }));
  const max = Math.max(...rows.map((r) => r[1]));
  box.replaceChildren(...rows.map(([name, value]) => {
    const bar = el('i');
    bar.style.width = `calc((100% - 3.5em) * ${value / max})`;
    return el('div', { class: 'bar' }, el('span', { class: 'label', text: name }),
      el('div', { class: 'track' }, bar, el('span', { text: String(value) })));
  }));
  return undefined;
}

// ---------- экран ----------
function renderHealth() {
  const { data } = state;
  const { health } = data;
  const minutes = (Date.now() - data.publishedAt) / 60000;
  const stale = minutes > Math.max(30, data.everyMinutes * 3);
  $('title').textContent = data.site;
  $('updated').textContent = `Данные от ${stamp(data.publishedAt)}, ${ago(data.publishedAt)}. Обновляются раз в ${data.everyMinutes} мин.`;

  const items = [[health.hub ? 'good' : 'bad', health.hub ? 'Хаб работает' : 'Хаб не отвечает']];
  for (const c of health.components) {
    const title = ROLES[c.role] || c.role;
    if (!health.hub || c.online === null) items.push(['unknown', `${title}: нет данных`]);
    else items.push(c.online ? ['good', title] : ['bad', `${title}: нет связи, ${ago(c.since)}`]);
  }
  for (const d of health.disks) {
    items.push([d.low ? 'bad' : 'good', d.free === null ? `Диск ${d.name}: недоступен` : `Диск ${d.name}: свободно ${d.free} ГБ`]);
  }
  const signs = { good: '✓', bad: '✕', unknown: '?' };
  $('health').replaceChildren(...items.map(([kind, text]) => el('li', {},
    el('span', { class: `mark ${stale ? 'unknown' : kind}`, 'aria-hidden': 'true', text: stale ? '?' : signs[kind] }), text)));
  const problems = items.filter(([kind]) => kind === 'bad').map(([, text]) => text);
  $('alert').hidden = !stale && !problems.length;
  $('alert').textContent = stale
    ? `Нет свежих данных: последние получены ${ago(data.publishedAt)}. Компьютер зала выключен, пропал интернет или остановилась отправка. Состояние ниже устарело.`
    : `Требует внимания: ${problems.join('; ')}`;
}

function renderDialogs() {
  const query = $('search').value.trim().toLowerCase();
  const who = $('who').value;
  const list = state.view.dialogs.filter((d) => (!who || nameOf(d.q) === who) && (!$('failed').checked || !d.a)
    && (!query || `${d.q.text || ''} ${d.a?.text || ''}`.toLowerCase().includes(query)));
  $('found').textContent = list.length ? `Найдено: ${list.length}` : 'Диалогов не найдено.';
  $('dialogs').replaceChildren(...list.slice(0, state.shown).map((d) => {
    const lang = d.q.text ? `, ${LANGS[detectLang(d.q.text)].toLowerCase()}` : '';
    const answer = d.a ? el('p', { text: d.a.text || 'Текст ответа не сохранён' })
      : el('p', { class: 'fail' }, el('span', { class: 'mark bad', 'aria-hidden': 'true', text: '✕' }),
        d.error ? `Ошибка: ${d.error.text || 'без описания'}` : 'Ответа нет');
    return el('li', {}, el('p', { class: 'muted', text: `${stamp(d.q.t)}, ${nameOf(d.q)}${lang}` }),
      el('p', { class: 'q', text: d.q.text || 'Текст вопроса не сохранён' }), answer);
  }));
  $('more').hidden = list.length <= state.shown;
}

function render() {
  const { data, days } = state;
  const view = summarize(data.rows, days, data.tzOffset, Date.now());
  state.view = view;
  renderHealth();
  for (const button of $('ranges').children) button.setAttribute('aria-pressed', String(Number(button.dataset.days) === days));

  const share = view.questions ? ` (${Math.round((view.unanswered / view.questions) * 100)}%)` : '';
  $('tiles').replaceChildren(...[
    [view.sessions, 'Сеансов'], [view.questions, 'Вопросов голосом'], [view.prompts, 'Готовых реплик'],
    [`${view.unanswered}${share}`, 'Без ответа'],
    [view.medianWait === null ? '—' : `${view.medianWait.toFixed(1).replace('.', ',')} с`, 'Ответ готов через (медиана)'],
  ].map(([value, label]) => el('div', { class: 'tile' }, el('b', { text: String(value) }), el('span', { text: label }))));

  columns($('by-day'), view.byDay.map((p) => ({ label: dayLabel(p.day), short: dayLabel(p.day), value: p.value })), ['День', 'Сеансы']);
  columns($('by-hour'), view.byHour.map((p) => ({ label: `${two(p.hour)}:00–${two(p.hour)}:59`, short: String(p.hour), value: p.value })), ['Час', 'Сеансы']);
  bars($('avatars'), view.avatars, 'Никого.');
  bars($('langs'), view.langs.map(([k, n]) => [LANGS[k], n]), 'Вопросов с текстом не было.');

  const previous = $('who').value;
  const names = [...new Set(view.dialogs.map((d) => nameOf(d.q)))].sort();
  $('who').replaceChildren(el('option', { value: '', text: 'Все' }), ...names.map((n) => el('option', { value: n, text: n })));
  $('who').value = names.includes(previous) ? previous : '';
  renderDialogs();
  $('errors').replaceChildren(...(view.errors.length ? view.errors.slice(0, 20).map((e) => el('li', {
    text: `${stamp(e.t)}, ${e.type === 'ai_error' ? 'ИИ' : 'Unreal'}, ${nameOf(e)}: ${e.text || 'без описания'}`,
  })) : [el('li', { class: 'muted', text: 'Ошибок не было.' })]));
}

async function open() {
  state.data = await load();
  $('login').hidden = true;
  $('board').hidden = false;
  render();
}

function showLogin(message = '') {
  $('board').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
  $('password').focus();
}

function forget() {
  localStorage.removeItem(STORE);
  sessionStorage.removeItem(STORE);
}

async function refresh() {
  try {
    state.data = await load();
    render();
  } catch (error) {
    if (error.badPassword) { forget(); showLogin('Пароль сменился, введите новый'); return; }
    renderHealth();
    $('alert').hidden = false;
    $('alert').textContent = `${error.message}. Показаны данные от ${stamp(state.data.publishedAt)}.`;
  }
}

// ---------- события ----------
$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  state.password = $('password').value.trim();
  button.disabled = true;
  $('login-error').textContent = 'Проверяю…';
  try {
    await open();
    forget();
    ($('remember').checked ? localStorage : sessionStorage).setItem(STORE, state.password);
    $('password').value = '';
  } catch (error) {
    $('login-error').textContent = error.message;
  }
  button.disabled = false;
});
$('logout').addEventListener('click', () => { forget(); location.reload(); });
$('ranges').append(...RANGES.map(([days, text]) => {
  const button = el('button', { type: 'button', 'data-days': days, text });
  button.addEventListener('click', () => { state.days = days; state.shown = PAGE; render(); });
  return button;
}));
$('hall').append(...HALLS.map((h) => el('option', { value: h.id, text: h.name })));
$('hall-box').hidden = HALLS.length < 2;
$('hall').addEventListener('change', async () => {
  const before = state.hall;
  state.hall = HALLS.find((h) => h.id === $('hall').value);
  state.shown = PAGE;
  try {
    state.data = await load();
    render();
  } catch (error) {
    state.hall = before;
    $('hall').value = before.id;
    $('alert').hidden = false;
    $('alert').textContent = error.message;
  }
});
for (const id of ['search', 'who', 'failed']) $(id).addEventListener('input', () => { state.shown = PAGE; renderDialogs(); });
$('more').addEventListener('click', () => { state.shown += PAGE; renderDialogs(); });
setInterval(() => { if (state.data && !document.hidden && !$('board').hidden) refresh(); }, 5 * 60000);

state.password = localStorage.getItem(STORE) || sessionStorage.getItem(STORE) || '';
if (state.password) open().catch((error) => { if (error.badPassword) forget(); showLogin(error.message); });
else showLogin();
