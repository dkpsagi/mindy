(() => {
  const STORAGE_KEY = 'adhd_home_anchor_v1';
  const SYNC_CODE_KEY = 'mindy_sync_code_v1';

  const DEFAULT_TASKS = [
    { id: 'bath', name: 'Take a bath', emoji: '🚿', type: 'daily', time: '08:00', hasTimer: false },
    { id: 'plants', name: 'Water plants', emoji: '🪴', type: 'daily', time: '08:30', hasTimer: false },
    { id: 'laundry', name: 'Clean laundry', emoji: '🧺', type: 'daily', time: '10:00', hasTimer: false },
    { id: 'cook', name: 'Cook food', emoji: '🍳', type: 'daily', time: '13:00', hasTimer: false },
    { id: 'dishes', name: 'Clean dishes', emoji: '🍽️', type: 'daily', time: '20:30', hasTimer: false },
    { id: 'parents', name: 'Call parents', emoji: '📞', type: 'daily', time: '21:15', hasTimer: false },
    { id: 'clean_home', name: 'Clean home', emoji: '🧹', type: 'daily', time: '11:00', hasTimer: true }
  ];

  const DEFAULT_STATE = {
    tasks: DEFAULT_TASKS,
    completions: {},
    lastDoneTs: {},
    unmarkedAt: {},
    snoozedUntil: {},
    historyLog: [],
    groceries: [],
    deletedTaskIds: {},
    deletedGroceryIds: {},
    defaultsVersion: 2
  };

  let syncCode = initSyncCode();
  let state = loadState();
  let activeEmoji = '📌';
  let activeFilter = 'all';
  let searchQuery = '';
  let pushTimer = null;
  let lastDeletedTask = null;
  let isSyncing = false;

  const els = {
    syncStatusBtn: document.getElementById('sync-status-btn'),
    syncLabel: document.getElementById('sync-label'),
    pairBtn: document.getElementById('pair-btn'),
    pairModal: document.getElementById('pair-modal'),
    pairClose: document.getElementById('pair-close'),
    pairCodeDisplay: document.getElementById('pair-code-display'),
    pairApplyBtn: document.getElementById('pair-apply-btn'),
    pairLinkText: document.getElementById('pair-link-text'),
    pairCopyLink: document.getElementById('pair-copy-link'),
    pairCopyCode: document.getElementById('pair-copy-code'),
    pairSyncNow: document.getElementById('pair-sync-now'),
    pairNewCode: document.getElementById('pair-new-code'),
    addForm: document.getElementById('laptop-add-form'),
    taskName: document.getElementById('l-task-name'),
    taskTime: document.getElementById('l-task-time'),
    inviteInput: document.getElementById('l-invite-input'),
    inviteBtn: document.getElementById('l-invite-btn'),
    grocForm: document.getElementById('l-groc-form'),
    grocInput: document.getElementById('l-groc-input'),
    grocList: document.getElementById('l-groc-list'),
    grocClear: document.getElementById('l-groc-clear'),
    kpiPending: document.getElementById('kpi-pending'),
    kpiDone: document.getElementById('kpi-done'),
    kpiTotal: document.getElementById('kpi-total'),
    kpiPct: document.getElementById('kpi-pct'),
    kpiBar: document.getElementById('kpi-bar'),
    search: document.getElementById('l-search'),
    taskList: document.getElementById('l-task-list'),
    toast: document.getElementById('l-toast')
  };

  function generateSyncCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    return `MINDY-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  }

  function normalizeCode(raw) {
    const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').trim();
    return clean.length >= 6 && clean.length <= 64 ? clean : null;
  }

  function initSyncCode() {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = normalizeCode(params.get('sync'));
    if (fromUrl) {
      localStorage.setItem(SYNC_CODE_KEY, fromUrl);
      params.delete('sync');
      const nextUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
      history.replaceState(null, '', nextUrl);
      return fromUrl;
    }
    const existing = normalizeCode(localStorage.getItem(SYNC_CODE_KEY));
    if (existing) return existing;
    const created = generateSyncCode();
    localStorage.setItem(SYNC_CODE_KEY, created);
    return created;
  }

  function getAnchorDay(date = new Date()) {
    const shifted = new Date(date.getTime() - 4 * 60 * 60 * 1000);
    return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}-${String(shifted.getDate()).padStart(2, '0')}`;
  }

  function formatHHMM(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  function nextRoundedTime(addMin = 0) {
    const base = new Date(Date.now() + addMin * 60000);
    if (addMin === 0) {
      base.setTime(Math.ceil(base.getTime() / (15 * 60000)) * (15 * 60000));
    }
    return formatHHMM(base);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : structuredClone(DEFAULT_TASKS),
        completions: parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {},
        lastDoneTs: parsed.lastDoneTs && typeof parsed.lastDoneTs === 'object' ? parsed.lastDoneTs : {},
        unmarkedAt: parsed.unmarkedAt && typeof parsed.unmarkedAt === 'object' ? parsed.unmarkedAt : {},
        snoozedUntil: parsed.snoozedUntil && typeof parsed.snoozedUntil === 'object' ? parsed.snoozedUntil : {},
        historyLog: Array.isArray(parsed.historyLog) ? parsed.historyLog : [],
        groceries: Array.isArray(parsed.groceries) ? parsed.groceries : [],
        deletedTaskIds: parsed.deletedTaskIds && typeof parsed.deletedTaskIds === 'object' ? parsed.deletedTaskIds : {},
        deletedGroceryIds: parsed.deletedGroceryIds && typeof parsed.deletedGroceryIds === 'object' ? parsed.deletedGroceryIds : {},
        skips: parsed.skips && typeof parsed.skips === 'object' ? parsed.skips : {},
        lists: parsed.lists && typeof parsed.lists === 'object' ? parsed.lists : {},
        deletedListItemIds: parsed.deletedListItemIds && typeof parsed.deletedListItemIds === 'object' ? parsed.deletedListItemIds : {}
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function syncPayload() {
    return {
      tasks: state.tasks,
      completions: state.completions,
      lastDoneTs: state.lastDoneTs,
      unmarkedAt: state.unmarkedAt,
      snoozedUntil: state.snoozedUntil,
      historyLog: state.historyLog,
      groceries: state.groceries,
      deletedTaskIds: state.deletedTaskIds,
      deletedGroceryIds: state.deletedGroceryIds,
      skips: state.skips || {},
      lists: state.lists || {},
      deletedListItemIds: state.deletedListItemIds || {}
    };
  }

  function applyRemoteState(remote) {
    if (!remote || typeof remote !== 'object') return;
    // Preserve local-only settings inside adhd_home_anchor_v1
    state.tasks = Array.isArray(remote.tasks) ? remote.tasks : state.tasks;
    state.completions = remote.completions && typeof remote.completions === 'object' ? remote.completions : {};
    state.lastDoneTs = remote.lastDoneTs && typeof remote.lastDoneTs === 'object' ? remote.lastDoneTs : {};
    state.unmarkedAt = remote.unmarkedAt && typeof remote.unmarkedAt === 'object' ? remote.unmarkedAt : {};
    state.snoozedUntil = remote.snoozedUntil && typeof remote.snoozedUntil === 'object' ? remote.snoozedUntil : {};
    state.historyLog = Array.isArray(remote.historyLog) ? remote.historyLog : [];
    state.groceries = Array.isArray(remote.groceries) ? remote.groceries : [];
    state.deletedTaskIds = remote.deletedTaskIds && typeof remote.deletedTaskIds === 'object' ? remote.deletedTaskIds : {};
    state.deletedGroceryIds = remote.deletedGroceryIds && typeof remote.deletedGroceryIds === 'object' ? remote.deletedGroceryIds : {};
    state.skips = remote.skips && typeof remote.skips === 'object' ? remote.skips : {};
    state.lists = remote.lists && typeof remote.lists === 'object' ? remote.lists : {};
    state.deletedListItemIds = remote.deletedListItemIds && typeof remote.deletedListItemIds === 'object' ? remote.deletedListItemIds : {};
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function setSyncUi(mode, label) {
    els.syncStatusBtn.className = 'sync-pill' + (mode === 'synced' ? ' is-synced' : mode === 'error' ? ' is-error' : '');
    els.syncLabel.textContent = label;
  }

  function saveState(shouldPush = true) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (shouldPush) {
      clearTimeout(pushTimer);
      pushTimer = setTimeout(pushToCloud, 180);
    }
  }

  async function pushToCloud() {
    if (!syncCode) return;
    isSyncing = true;
    setSyncUi('syncing', 'Syncing…');
    try {
      const res = await fetch('/api/sync-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: syncCode, state: syncPayload() })
      });
      if (!res.ok) throw new Error('Sync failed');
      const data = await res.json();
      if (data && data.state) {
        applyRemoteState(data.state);
        render();
      }
      setSyncUi('synced', 'Synced · Live');
    } catch {
      setSyncUi('error', 'Offline — saved locally');
    } finally {
      isSyncing = false;
    }
  }

  async function pullFromCloud(pushIfMissing = false) {
    if (!syncCode || isSyncing) return;
    try {
      const res = await fetch(`/api/sync-state?code=${encodeURIComponent(syncCode)}`);
      if (!res.ok) throw new Error('Sync read failed');
      const data = await res.json();
      if (data && data.exists && data.state) {
        const before = JSON.stringify(syncPayload());
        applyRemoteState(data.state);
        if (JSON.stringify(syncPayload()) !== before) render();
        setSyncUi('synced', 'Synced · Live');
      } else if (pushIfMissing) {
        await pushToCloud();
      } else {
        setSyncUi('synced', 'Ready to sync');
      }
    } catch {
      setSyncUi('error', 'Offline — saved locally');
    }
  }

  function showToast(msg, undoFn = null) {
    els.toast.innerHTML = `<span>${escapeHtml(msg)}</span>`;
    if (undoFn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo';
      btn.textContent = 'Undo';
      btn.addEventListener('click', () => {
        undoFn();
        els.toast.classList.add('hidden');
      });
      els.toast.appendChild(btn);
    }
    els.toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.add('hidden'), undoFn ? 4500 : 2600);
  }

  function isTaskVisibleToday(task) {
    return window.MindySchedule.isVisible(task, state, getAnchorDay());
  }

  // Done or skipped today
  function isTaskDone(task) {
    const today = getAnchorDay();
    return state.completions[task.id] === today || window.MindySchedule.isSkippedToday(task, state, today);
  }

  function toggleTaskDone(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const today = getAnchorDay();
    const nowTs = Date.now();
    if (isTaskDone(task)) {
      delete state.completions[taskId];
      if (state.skips) delete state.skips[taskId];
      state.unmarkedAt[taskId] = nowTs;
      state.historyLog = (state.historyLog || []).filter((e) => !(e.date === today && e.taskId === taskId));
      showToast(`Reopened "${task.name}"`);
    } else {
      state.completions[taskId] = today;
      state.lastDoneTs[taskId] = nowTs;
      delete state.snoozedUntil[taskId];
      if (!state.historyLog.some((e) => e.date === today && e.taskId === taskId)) {
        state.historyLog.push({ date: today, taskId, name: task.name, emoji: task.emoji || '✓', ts: nowTs });
      }
      showToast(`✓ ${task.name} done`);
    }
    saveState(true);
    render();
  }

  function deleteTask(taskId) {
    const idx = state.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return;
    const removed = state.tasks[idx];
    lastDeletedTask = { task: { ...removed }, idx };
    state.tasks.splice(idx, 1);
    state.deletedTaskIds[taskId] = Date.now();
    saveState(true);
    render();
    showToast(`Deleted "${removed.name}"`, () => {
      if (!lastDeletedTask) return;
      const restored = { ...lastDeletedTask.task, updatedAt: Date.now() };
      delete state.deletedTaskIds[restored.id];
      state.tasks.push(restored);
      lastDeletedTask = null;
      saveState(true);
      render();
    });
  }

  function render() {
    const visibleTasks = state.tasks
      .filter((t) => isTaskVisibleToday(t))
      .sort((a, b) => a.time.localeCompare(b.time));

    const doneCount = visibleTasks.filter((t) => isTaskDone(t)).length;
    const pendingCount = visibleTasks.length - doneCount;
    const pct = visibleTasks.length ? Math.round((doneCount / visibleTasks.length) * 100) : 0;

    els.kpiPending.textContent = String(pendingCount);
    els.kpiDone.textContent = String(doneCount);
    els.kpiTotal.textContent = String(visibleTasks.length);
    els.kpiPct.textContent = `${pct}%`;
    els.kpiBar.style.width = `${pct}%`;

    const q = searchQuery.toLowerCase().trim();
    const filtered = visibleTasks.filter((t) => {
      const done = isTaskDone(t);
      if (activeFilter === 'pending' && done) return false;
      if (activeFilter === 'done' && !done) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.time.includes(q)) return false;
      return true;
    });

    els.taskList.innerHTML = '';
    if (filtered.length === 0) {
      els.taskList.innerHTML = '<div class="empty-state">No matching tasks. Add one on the left to push it straight to your iPhone.</div>';
    } else {
      for (const task of filtered) {
        const done = isTaskDone(task);
        const row = document.createElement('div');
        row.className = 'task-row' + (done ? ' is-done' : '');
        row.innerHTML = `
          <button type="button" class="check-btn" title="${done ? 'Mark pending' : 'Mark done'}" aria-label="Toggle done">${done ? '✓' : ''}</button>
          <div class="row-emoji">${escapeHtml(task.emoji || '📌')}</div>
          <div class="row-name-wrap">
            <input class="row-name-input" type="text" value="${escapeHtml(task.name)}" maxlength="60" aria-label="Task name" />
          </div>
          <input class="row-time" type="time" value="${escapeHtml(task.time)}" aria-label="Task time" />
          <div class="row-actions">
            <button type="button" class="row-btn btn-snooze" title="Snooze 15 minutes">+15m</button>
            <button type="button" class="row-btn danger btn-del" title="Delete task" aria-label="Delete">✕</button>
          </div>
        `;
        row.querySelector('.check-btn').addEventListener('click', () => toggleTaskDone(task.id));
        const nameInput = row.querySelector('.row-name-input');
        nameInput.addEventListener('change', (e) => {
          const val = e.target.value.trim();
          if (!val) { e.target.value = task.name; return; }
          task.name = val;
          task.updatedAt = Date.now();
          saveState(true);
          showToast('Renamed & synced');
        });
        nameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') nameInput.blur();
        });
        row.querySelector('.row-time').addEventListener('change', (e) => {
          if (!e.target.value) return;
          task.time = e.target.value;
          task.updatedAt = Date.now();
          saveState(true);
          render();
          showToast(`Rescheduled to ${task.time}`);
        });
        row.querySelector('.btn-snooze').addEventListener('click', () => {
          state.snoozedUntil[task.id] = Date.now() + 15 * 60 * 1000;
          saveState(true);
          showToast(`Snoozed "${task.name}" 15m`);
        });
        row.querySelector('.btn-del').addEventListener('click', () => deleteTask(task.id));
        els.taskList.appendChild(row);
      }
    }

    // Groceries
    els.grocList.innerHTML = '';
    if (!state.groceries.length) {
      els.grocList.innerHTML = '<div class="empty-state" style="padding:14px;">No grocery or checklist items yet.</div>';
    } else {
      for (const g of state.groceries) {
        const item = document.createElement('div');
        item.className = 'groc-item' + (g.done ? ' is-done' : '');
        item.innerHTML = `<div class="groc-check">${g.done ? '✓' : ''}</div><span class="groc-name">${escapeHtml(g.name)}</span>`;
        item.addEventListener('click', () => {
          g.done = !g.done;
          g.updatedAt = Date.now();
          saveState(true);
          render();
        });
        els.grocList.appendChild(item);
      }
    }
  }

  function updatePairModal() {
    els.pairCodeDisplay.value = syncCode;
    const phoneUrl = `${window.location.origin}/?sync=${encodeURIComponent(syncCode)}`;
    els.pairLinkText.textContent = phoneUrl;
  }

  function openPairModal() {
    updatePairModal();
    els.pairModal.classList.remove('hidden');
  }

  // Event Listeners
  els.taskTime.value = nextRoundedTime(0);

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.qtime;
      if (val === 'now') els.taskTime.value = formatHHMM(new Date());
      else if (val.startsWith('+')) els.taskTime.value = formatHHMM(new Date(Date.now() + parseInt(val.slice(1), 10) * 60000));
      else els.taskTime.value = val;
    });
  });

  document.querySelectorAll('.emoji-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.emoji-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeEmoji = btn.dataset.emoji || '📌';
    });
  });

  els.addForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.taskName.value.trim();
    const time = els.taskTime.value.trim();
    if (!name || !time) return;
    const repeatEl = document.getElementById('l-task-repeat');
    const repeat = repeatEl ? repeatEl.value : 'oneoff';
    state.tasks.push({
      id: 'task_' + Date.now() + Math.random().toString(36).slice(2, 5),
      name,
      emoji: activeEmoji,
      type: repeat,
      onlyDate: getAnchorDay(),
      startDate: getAnchorDay(),
      time,
      hasTimer: false,
      updatedAt: Date.now()
    });
    els.taskName.value = '';
    els.taskTime.value = nextRoundedTime(0);
    saveState(true);
    render();
    showToast(`Added "${name}" · ${time} → syncing to iPhone`);
    els.taskName.focus();
  });

  els.inviteBtn.addEventListener('click', async () => {
    const raw = els.inviteInput.value.trim();
    if (!raw) return;
    els.inviteBtn.disabled = true;
    els.inviteBtn.textContent = 'Scanning…';
    try {
      const res = await fetch('/api/parse-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: raw, nowIso: new Date().toLocaleString() })
      });
      if (!res.ok) throw new Error('Parse failed');
      const data = await res.json();
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      const groceries = Array.isArray(data.groceries) ? data.groceries : [];
      const now = Date.now();
      tasks.forEach((t) => {
        state.tasks.push({
          id: 'mail_' + now + Math.random().toString(36).slice(2, 5),
          name: t.name,
          emoji: t.emoji || '🎯',
          type: 'oneoff',
          onlyDate: getAnchorDay(),
          time: t.time || nextRoundedTime(0),
          hasTimer: false,
          updatedAt: now
        });
      });
      groceries.forEach((name) => {
        state.groceries.push({
          id: 'g_' + now + Math.random().toString(36).slice(2, 5),
          name,
          done: false,
          updatedAt: now
        });
      });
      els.inviteInput.value = '';
      saveState(true);
      render();
      showToast(tasks.length || groceries.length ? `Added ${tasks.length} task(s) & ${groceries.length} item(s)` : 'No meetings or items detected');
    } catch {
      showToast('Could not scan invite');
    } finally {
      els.inviteBtn.disabled = false;
      els.inviteBtn.textContent = 'Scan & Add Task';
    }
  });

  els.grocForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.grocInput.value.trim();
    if (!name) return;
    state.groceries.push({
      id: 'g_' + Date.now() + Math.random().toString(36).slice(2, 5),
      name,
      done: false,
      updatedAt: Date.now()
    });
    els.grocInput.value = '';
    saveState(true);
    render();
    showToast(`Added "${name}" to checklist`);
  });

  els.grocClear.addEventListener('click', () => {
    const now = Date.now();
    state.groceries = state.groceries.filter((g) => {
      if (g.done) {
        state.deletedGroceryIds[g.id] = now;
        return false;
      }
      return true;
    });
    saveState(true);
    render();
  });

  document.querySelectorAll('.filter-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      activeFilter = tab.dataset.filter || 'all';
      render();
    });
  });

  els.search.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    render();
  });

  els.pairBtn.addEventListener('click', openPairModal);
  els.syncStatusBtn.addEventListener('click', openPairModal);
  els.pairClose.addEventListener('click', () => els.pairModal.classList.add('hidden'));
  els.pairModal.addEventListener('click', (e) => {
    if (e.target === els.pairModal) els.pairModal.classList.add('hidden');
  });

  els.pairApplyBtn.addEventListener('click', async () => {
    const next = normalizeCode(els.pairCodeDisplay.value);
    if (!next) { showToast('Enter a valid sync code (6+ letters/numbers)'); return; }
    syncCode = next;
    localStorage.setItem(SYNC_CODE_KEY, syncCode);
    updatePairModal();
    await pullFromCloud(true);
    showToast(`Connected to ${syncCode}`);
  });

  els.pairCopyLink.addEventListener('click', async () => {
    const url = `${window.location.origin}/?sync=${encodeURIComponent(syncCode)}`;
    try { await navigator.clipboard.writeText(url); showToast('Copied iPhone pairing link'); }
    catch { showToast('Copy failed — select link manually'); }
  });

  els.pairCopyCode.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(syncCode); showToast('Copied sync code'); }
    catch { showToast('Copy failed'); }
  });

  els.pairSyncNow.addEventListener('click', () => pushToCloud());

  els.pairNewCode.addEventListener('click', async () => {
    syncCode = generateSyncCode();
    localStorage.setItem(SYNC_CODE_KEY, syncCode);
    updatePairModal();
    await pushToCloud();
    showToast('Generated new sync code');
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if (e.key === 'Escape') {
      els.pairModal.classList.add('hidden');
    } else if (!typing && e.key === '/') {
      e.preventDefault();
      els.search.focus();
    } else if (!typing && (e.key === 'n' || e.key === 'N')) {
      e.preventDefault();
      els.taskName.focus();
    }
  });

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pullFromCloud(false);
  });

  // Initial render + cloud connect + auto-sync every 10 min while the tab is visible.
  // Each pull is an uncached Blob read, and the free plan allows 10,000 per 30 days.
  render();
  pullFromCloud(true);
  setInterval(() => {
    if (document.visibilityState === 'visible') pullFromCloud(false);
  }, 10 * 60 * 1000);
})();
