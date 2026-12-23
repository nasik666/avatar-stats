// Расчёты без обращения к странице. row = { t, type, id, name, text }

const DAY = 86400000;
const USE = new Set(['avatar', 'prompt', 'question']);
const SESSION_GAP = 2 * 60000;

/** Номер дня по времени зала, а не того, кто смотрит. */
export const dayOf = (t, tz) => Math.floor((t + tz * 60000) / DAY);
export const hourOf = (t, tz) => new Date(t + tz * 60000).getUTCHours();
export const nameOf = (row) => row.name || `аватар ${row.id ?? '?'}`;

export function pairDialogs(rows) {
  const dialogs = [];
  let current = null;
  for (const row of rows) {
    if (row.type === 'question') {
      current = { q: row, a: null, error: null };
      dialogs.push(current);
    } else if ((row.type === 'answer' || row.type === 'ai_error') && current && row.id === current.q.id) {
      current[row.type === 'answer' ? 'a' : 'error'] = row;
      current = null;
    }
  }
  return dialogs;
}

/** Начала сеансов: действия подряд с паузой не больше 2 минут. */
export function sessionStarts(rows) {
  const starts = [];
  let last = -Infinity;
  for (const row of rows) {
    if (!USE.has(row.type)) continue;
    if (row.t - last > SESSION_GAP) starts.push(row.t);
    last = row.t;
  }
  return starts;
}

function tally(list) {
  const counts = new Map();
  for (const key of list) counts.set(key, (counts.get(key) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Всё для экрана за последние days дней вместе с сегодняшним. */
export function summarize(allRows, days, tz, now) {
  const today = dayOf(now, tz);
  const first = today - days + 1;
  const inRange = (t) => dayOf(t, tz) >= first && dayOf(t, tz) <= today;
  const rows = allRows.filter((r) => inRange(r.t));
  const starts = sessionStarts(rows);
  const dialogs = pairDialogs(rows);
  const waits = dialogs.filter((d) => d.a).map((d) => (d.a.t - d.q.t) / 1000).sort((a, b) => a - b);

  const byDay = Array.from({ length: days }, (_, i) => ({ day: first + i, value: 0 }));
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, value: 0 }));
  for (const t of starts) {
    byDay[dayOf(t, tz) - first].value += 1;
    byHour[hourOf(t, tz)].value += 1;
  }
  return {
    sessions: starts.length,
    prompts: rows.filter((r) => r.type === 'prompt').length,
    questions: dialogs.length,
    unanswered: dialogs.length - waits.length,
    medianWait: waits.length ? waits[Math.floor(waits.length / 2)] : null,
    byDay,
    byHour,
    avatars: tally(rows.filter((r) => r.type === 'prompt' || r.type === 'question').map(nameOf)),
    langs: tally(dialogs.filter((d) => d.q.text).map((d) => detectLang(d.q.text))),
    dialogs: dialogs.reverse(),
    errors: rows.filter((r) => r.type === 'ai_error' || r.type === 'engine_error').reverse(),
  };
}

/** Круглые деления оси для целых чисел. */
export function ticks(max) {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * power).find((s) => s >= raw));
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

// Язык вопроса. Копия правил из guide_lang.py, совпадение проверяет тест.
const UZ = new Set(`va bilan uchun men sizga sizni siz bu shu esa ham yoki emas mumkin kerak haqida bo'lgan bo'lib edi
rahmat salom assalomu alaykum xush kelibsiz qanday nima qayerda kim qachon necha muzey muzeyi zal zalda
savol savolingizni marhamat iltimos ha yo'q biz bizning uning ular bor yo'l qilib qiling yaxshi`.split(/\s+/));
const EN = new Set(`the and is are was were of to in on at you your we our i am it this that with for from can do does how
what where who when why hello hi thank thanks please welcome yes no not museum hall question a an my me have has`.split(/\s+/));

export function detectLang(raw, fallback = 'uz') {
  const text = (raw || '').replace(/[\u2018\u2019\u02bb\u02bc\u0060\u00b4]/g, "'").toLowerCase();
  const cyr = (text.match(/[\u0400-\u04FF]/g) || []).length;
  const lat = (text.match(/[a-z]/g) || []).length;
  if (cyr + lat === 0) return fallback;
  if (cyr > lat) return /[ўқғҳ]/.test(text) ? 'uz' : 'ru';
  const words = text.match(/[a-z']+/g) || [];
  const en = words.filter((w) => EN.has(w)).length;
  const uz = words.filter((w) => UZ.has(w)).length
    + 2 * (text.match(/\b\w*[og]'\w+/g) || []).length
    + words.filter((w) => w.length > 4 && !EN.has(w)
      && /(lar|ning|dagi|imiz|ingiz|moqda|gan|dir|ish|man|siz)$/.test(w)).length;
  if (uz === en) return fallback;
  return uz > en ? 'uz' : 'en';
}
