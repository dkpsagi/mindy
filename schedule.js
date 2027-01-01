// Shared repeat rules for Mindy tasks (iPhone display + laptop dashboard).
// A task's `type` says how often it comes back: oneoff, daily, weekly, monthly, quarterly, yearly.
// Weekly/monthly/quarterly/yearly tasks fall on the weekday or date of their `startDate`
// and stay on the Today dock until they are done or skipped, then hide until the next time.
(() => {
  const REPEATS = [
    { id: 'oneoff', label: 'Just once' },
    { id: 'daily', label: 'Every day' },
    { id: 'weekly', label: 'Every week' },
    { id: 'monthly', label: 'Every month' },
    { id: 'quarterly', label: 'Every 3 months' },
    { id: 'yearly', label: 'Every year' }
  ];
  const IDS = new Set(REPEATS.map((r) => r.id));
  const MONTH_STEP = { monthly: 1, quarterly: 3, yearly: 12 };

  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`; // m is 0-based
  const parse = (s) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return { y, m: m - 1, d };
  };
  const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();

  function repeatOf(task) {
    return task && IDS.has(task.type) ? task.type : 'daily';
  }

  // The most recent date (YYYY-MM-DD) on or before `today` when this task was meant to happen.
  function occurrence(task, today) {
    const repeat = repeatOf(task);
    if (repeat === 'daily') return today;
    if (repeat === 'oneoff') return task.onlyDate || today;
    const start = task.startDate || task.onlyDate;
    if (!start) return today;
    if (start > today) return null;
    const s = parse(start);
    const t = parse(today);
    if (repeat === 'weekly') {
      const startDay = new Date(s.y, s.m, s.d).getDay();
      const todayDate = new Date(t.y, t.m, t.d);
      const back = (todayDate.getDay() - startDay + 7) % 7;
      const occ = new Date(t.y, t.m, t.d - back);
      return fmt(occ.getFullYear(), occ.getMonth(), occ.getDate());
    }
    const step = MONTH_STEP[repeat];
    let months = (t.y - s.y) * 12 + (t.m - s.m);
    months -= ((months % step) + step) % step;
    for (let i = 0; i < 2; i++) {
      const total = s.m + months;
      const y = s.y + Math.floor(total / 12);
      const m = ((total % 12) + 12) % 12;
      const candidate = fmt(y, m, Math.min(s.d, daysIn(y, m)));
      if (candidate <= today) return candidate;
      months -= step;
    }
    return null;
  }

  function skipDay(state, id) {
    const s = state.skips && state.skips[id];
    return s && s.day ? s.day : null;
  }

  // Done or skipped for the current time round.
  function isHandled(task, state, today) {
    const occ = occurrence(task, today);
    if (!occ) return false;
    const done = state.completions && state.completions[task.id];
    const skipped = skipDay(state, task.id);
    return Boolean((done && done >= occ) || (skipped && skipped >= occ));
  }

  function isDoneToday(task, state, today) {
    return Boolean(state.completions && state.completions[task.id] === today);
  }

  function isSkippedToday(task, state, today) {
    return skipDay(state, task.id) === today;
  }

  // Shown on the Today dock: due and open, or finished/skipped today.
  function isVisible(task, state, today) {
    if (repeatOf(task) === 'oneoff') {
      const done = state.completions && state.completions[task.id];
      const skipped = skipDay(state, task.id);
      if (skipped && skipped !== today) return false;
      return !done || done === today;
    }
    if (!occurrence(task, today)) return false;
    if (!isHandled(task, state, today)) return true;
    return isDoneToday(task, state, today) || isSkippedToday(task, state, today);
  }

  function label(repeat) {
    const r = REPEATS.find((x) => x.id === repeat);
    return r ? r.label : 'Every day';
  }

  window.MindySchedule = { REPEATS, repeatOf, occurrence, isHandled, isDoneToday, isSkippedToday, isVisible, label };
})();
