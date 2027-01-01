(() => {
  const STORAGE_KEY = 'adhd_home_anchor_v1';
  const SYNC_CODE_KEY = 'mindy_sync_code_v1';

  const DEFAULT_TASKS = [
    // Default Daily Tasks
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
    completions: {}, // { [taskId]: "YYYY-MM-DD" (anchor day, resets at 4 AM) }
    lastDoneTs: {},  // { [taskId]: timestamp_ms }
    unmarkedAt: {},  // { [taskId]: timestamp_ms }
    deletedTaskIds: {}, // { [taskId]: timestamp_ms }
    deletedGroceryIds: {}, // { [groceryId]: timestamp_ms }
    historyLog: [],  // [{ date: "YYYY-MM-DD", taskId: string, ts: number }]
    snoozedUntil: {}, // { [taskId]: timestamp_ms }
    alertedForCycle: {}, // { [taskId]: "YYYY-MM-DD" }
    nudgedForCycle: {},  // { [taskId]: "YYYY-MM-DD" }
    brainDump: [],       // [{ text: string, ts: number }]
    groceries: [],       // [{ id: string, name: string, done: boolean }]
    skips: {},           // { [taskId]: { day: "YYYY-MM-DD", ts } } — skipped for this time round
    lists: {},           // { [listKey]: [{ id, name, note, done, updatedAt }] } — carry / kept-at / important lists
    deletedListItemIds: {}, // { [itemId]: timestamp_ms }
    calendarUrls: [],    // ["https://.../basic.ics"]
    connections: {
      gmailIcs: '',
      outlookIcs: '',
      zoomIcs: '',
      icloudIcs: ''
    },
    location: { at: null, since: 0, home: null, auto: false }, // this phone only; never synced
    lowEnergyDay: null,  // "YYYY-MM-DD" when minimum-day mode is active
    eveningRecapDay: null, // "YYYY-MM-DD" when 21:30 wins recap already spoke
    settings: {
      voiceEnabled: true,
      nudgeEnabled: true,
      quietHoursEnabled: true,
      quietStart: '23:00',
      quietEnd: '07:30',
      geminiKey: ''
    }
  };

  let state = loadState();
  let audioCtx = null;
  let soundArmed = false;
  let bypassQuiet = false;
  let focusTimerInterval = null;
  let focusTimerRemaining = 0;
  let recognition = null;
  let isRecognizing = false;
  let voiceListening = false;
  let suppressVoiceUntil = 0;
  let voiceDebounceTimer = null;
  let lastHandledCmd = { text: '', ts: 0 };
  let agentHistory = [];
  let activeStatsPeriod = 'week';
  let lastMarqueeMsg = '';
  let marqueeOffset = 0;
  let marqueeLastTs = performance.now();

  // DOM refs
  const els = {
    armOverlay: document.getElementById('arm-overlay'),
    armBtn: document.getElementById('arm-btn'),
    nightDimmer: document.getElementById('night-dimmer'),
    soundPill: document.getElementById('sound-pill'),
    voicePill: document.getElementById('voice-pill'),
    voiceLabel: document.getElementById('voice-label'),
    voiceConsole: document.getElementById('voice-console'),
    voiceHeard: document.getElementById('voice-heard'),
    voiceReply: document.getElementById('voice-reply'),
    testSoundBtn: document.getElementById('test-sound-btn'),
    syncAllBtn: document.getElementById('sync-all-btn'),
    syncStatusLine: document.getElementById('sync-status-line'),
    signinGmailBtn: document.getElementById('signin-gmail-btn'),
    fetchGmailBtn: document.getElementById('fetch-gmail-btn'),
    signinOutlookBtn: document.getElementById('signin-outlook-btn'),
    fetchOutlookBtn: document.getElementById('fetch-outlook-btn'),
    signinZoomBtn: document.getElementById('signin-zoom-btn'),
    fetchZoomBtn: document.getElementById('fetch-zoom-btn'),
    signinIcloudBtn: document.getElementById('signin-icloud-btn'),
    fetchIcloudBtn: document.getElementById('fetch-icloud-btn'),
    badgeGmail: document.getElementById('badge-gmail'),
    badgeOutlook: document.getElementById('badge-outlook'),
    badgeZoom: document.getElementById('badge-zoom'),
    badgeIcloud: document.getElementById('badge-icloud'),
    syncInvitePaste: document.getElementById('sync-invite-paste'),
    syncInviteBtn: document.getElementById('sync-invite-btn'),
    groceryInput: document.getElementById('grocery-input'),
    groceryAddBtn: document.getElementById('grocery-add-btn'),
    groceryList: document.getElementById('grocery-list'),
    groceryClearBtn: document.getElementById('grocery-clear-btn'),
    kpiTotal: document.getElementById('kpi-total'),
    kpiDays: document.getElementById('kpi-days'),
    kpiStreak: document.getElementById('kpi-streak'),
    heatmapGrid: document.getElementById('heatmap-grid'),
    heatmapTitle: document.getElementById('heatmap-title'),
    statsBreakdown: document.getElementById('stats-breakdown'),
    marqueeBanner: document.getElementById('marquee-banner'),
    marqueeTrack: document.getElementById('marquee-track'),
    marqueeText1: document.getElementById('marquee-text-1'),
    marqueeText2: document.getElementById('marquee-text-2'),
    nowCard: document.getElementById('now-card'),
    nowBadge: document.getElementById('now-badge'),
    nowCountdown: document.getElementById('now-countdown'),
    nowEmoji: document.getElementById('now-emoji'),
    nowTitle: document.getElementById('now-title'),
    nowSubtitle: document.getElementById('now-subtitle'),
    nowDoneBtn: document.getElementById('now-done-btn'),
    nowSnoozeBtn: document.getElementById('now-snooze-btn'),
    nowSkipBtn: document.getElementById('now-skip-btn'),
    views: document.querySelectorAll('.view'),
    navBtns: document.querySelectorAll('[data-nav]'),
    moreTabs: document.querySelectorAll('[data-more-tab]'),
    todayDock: document.getElementById('today-dock'),
    awayCard: document.getElementById('away-card'),
    markHomeBtn: document.getElementById('mark-home-btn'),
    awayCarryBtn: document.getElementById('away-carry-btn'),
    awayGpsBtn: document.getElementById('away-gps-btn'),
    locationChip: document.getElementById('location-chip'),
    locationLabel: document.getElementById('location-label'),
    locationModal: document.getElementById('location-modal'),
    locationModalSub: document.getElementById('location-modal-sub'),
    closeLocationBtn: document.getElementById('close-location-btn'),
    locHomeBtn: document.getElementById('loc-home-btn'),
    locOutBtn: document.getElementById('loc-out-btn'),
    locAuto: document.getElementById('loc-auto'),
    locAutoDesc: document.getElementById('loc-auto-desc'),
    homeLocStatus: document.getElementById('home-loc-status'),
    setHomeSpotBtn: document.getElementById('set-home-spot-btn'),
    clearHomeSpotBtn: document.getElementById('clear-home-spot-btn'),
    tasksAddBtn: document.getElementById('tasks-add-btn'),
    tasksSummary: document.getElementById('tasks-summary'),
    newTaskRepeat: document.getElementById('new-task-repeat'),
    listTabs: document.querySelectorAll('[data-list-tab]'),
    listPaneGrocery: document.getElementById('list-pane-grocery'),
    listPaneOther: document.getElementById('list-pane-other'),
    listSubtabs: document.getElementById('list-subtabs'),
    listHint: document.getElementById('list-hint'),
    listNameInput: document.getElementById('list-name-input'),
    listNoteInput: document.getElementById('list-note-input'),
    listAddBtn: document.getElementById('list-add-btn'),
    listSuggest: document.getElementById('list-suggest'),
    listItemsEl: document.getElementById('list-items'),
    listResetBtn: document.getElementById('list-reset-btn'),
    nowTimerBtn: document.getElementById('now-timer-btn'),
    focusTimerBar: document.getElementById('focus-timer-bar'),
    focusTimerDisplay: document.getElementById('focus-timer-display'),
    focusTimerStop: document.getElementById('focus-timer-stop'),
    timeDrainFill: document.getElementById('time-drain-fill'),
    progressCount: document.getElementById('progress-count'),
    progressRingFg: document.getElementById('progress-ring-fg'),
    listPending: document.getElementById('list-pending'),
    pendingPill: document.getElementById('pending-pill'),
    addTaskBtn: document.getElementById('add-task-btn'),
    addTaskModal: document.getElementById('add-task-modal'),
    closeAddTaskBtn: document.getElementById('close-add-task-btn'),
    addTaskForm: document.getElementById('add-task-form'),
    newTaskName: document.getElementById('new-task-name'),
    newTaskTime: document.getElementById('new-task-time'),
    optVoice: document.getElementById('opt-voice'),
    optNudge: document.getElementById('opt-nudge'),
    optQuiet: document.getElementById('opt-quiet'),
    optGeminiKey: document.getElementById('opt-gemini-key'),
    optSyncCode: document.getElementById('opt-sync-code'),
    saveSyncCodeBtn: document.getElementById('save-sync-code-btn'),
    copyLaptopUrlBtn: document.getElementById('copy-laptop-url-btn'),
    syncCodeStatus: document.getElementById('sync-code-status'),
    optCalUrls: document.getElementById('opt-cal-urls'),
    syncCalBtn: document.getElementById('sync-cal-btn'),
    optEmailPaste: document.getElementById('opt-email-paste'),
    parseEmailBtn: document.getElementById('parse-email-btn'),
    scheduleEditor: document.getElementById('schedule-editor'),
    resetTodayBtn: document.getElementById('reset-today-btn'),
    resetAllBtn: document.getElementById('reset-all-btn'),
    toast: document.getElementById('toast')
  };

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
      const merged = {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        completions: parsed.completions && typeof parsed.completions === 'object' ? parsed.completions : {},
        lastDoneTs: parsed.lastDoneTs && typeof parsed.lastDoneTs === 'object' ? parsed.lastDoneTs : {},
        unmarkedAt: parsed.unmarkedAt && typeof parsed.unmarkedAt === 'object' ? parsed.unmarkedAt : {},
        deletedTaskIds: parsed.deletedTaskIds && typeof parsed.deletedTaskIds === 'object' ? parsed.deletedTaskIds : {},
        deletedGroceryIds: parsed.deletedGroceryIds && typeof parsed.deletedGroceryIds === 'object' ? parsed.deletedGroceryIds : {},
        snoozedUntil: parsed.snoozedUntil && typeof parsed.snoozedUntil === 'object' ? parsed.snoozedUntil : {},
        alertedForCycle: parsed.alertedForCycle && typeof parsed.alertedForCycle === 'object' ? parsed.alertedForCycle : {},
        nudgedForCycle: parsed.nudgedForCycle && typeof parsed.nudgedForCycle === 'object' ? parsed.nudgedForCycle : {},
        historyLog: Array.isArray(parsed.historyLog) ? parsed.historyLog : [],
        brainDump: Array.isArray(parsed.brainDump) ? parsed.brainDump : [],
        groceries: Array.isArray(parsed.groceries) ? parsed.groceries : [],
        skips: parsed.skips && typeof parsed.skips === 'object' ? parsed.skips : {},
        lists: parsed.lists && typeof parsed.lists === 'object' ? parsed.lists : {},
        deletedListItemIds: parsed.deletedListItemIds && typeof parsed.deletedListItemIds === 'object' ? parsed.deletedListItemIds : {},
        calendarUrls: Array.isArray(parsed.calendarUrls) ? parsed.calendarUrls : [],
        connections: { ...DEFAULT_STATE.connections, ...(parsed.connections || {}) },
        location: { ...DEFAULT_STATE.location, ...(parsed.location || {}) },
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
      };
      // Sync default task list once to the 7 confirmed defaults while keeping custom tasks & history
      if (merged.defaultsVersion !== 2) {
        const customTasks = (merged.tasks || []).filter((t) => t.type === 'oneoff');
        merged.tasks = [...structuredClone(DEFAULT_TASKS), ...customTasks];
        merged.defaultsVersion = 2;
      }
      delete merged.skipped;
      return merged;
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  // Cross-device cloud sync (Mumbai private Vercel Blob via /api/sync-state)
  let cloudSyncCode = initCloudSyncCode();
  let cloudPushTimer = null;
  let cloudBusy = false;

  function generateSyncCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    return `MINDY-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  }

  function normalizeSyncCode(raw) {
    const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').trim();
    return clean.length >= 6 && clean.length <= 64 ? clean : null;
  }

  function initCloudSyncCode() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = normalizeSyncCode(params.get('sync'));
      if (fromUrl) {
        localStorage.setItem(SYNC_CODE_KEY, fromUrl);
        params.delete('sync');
        const nextUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
        history.replaceState(null, '', nextUrl);
        return fromUrl;
      }
      const existing = normalizeSyncCode(localStorage.getItem(SYNC_CODE_KEY));
      if (existing) return existing;
      const created = generateSyncCode();
      localStorage.setItem(SYNC_CODE_KEY, created);
      return created;
    } catch {
      return null;
    }
  }

  function buildSyncPayload() {
    return {
      tasks: state.tasks,
      completions: state.completions,
      lastDoneTs: state.lastDoneTs,
      unmarkedAt: state.unmarkedAt || {},
      snoozedUntil: state.snoozedUntil,
      historyLog: state.historyLog,
      groceries: state.groceries,
      deletedTaskIds: state.deletedTaskIds || {},
      deletedGroceryIds: state.deletedGroceryIds || {},
      skips: state.skips || {},
      lists: state.lists || {},
      deletedListItemIds: state.deletedListItemIds || {}
    };
  }

  function setCloudStatus(text) {
    if (els.syncCodeStatus) els.syncCodeStatus.textContent = text;
  }

  function applyCloudState(remote) {
    if (!remote || typeof remote !== 'object') return false;
    const prevTasksSig = (state.tasks || []).map((t) => `${t.id}:${t.name}:${t.time}:${t.updatedAt || 0}`).join('|');
    const prevCompSig = JSON.stringify(state.completions || {});
    const prevGrocSig = JSON.stringify(state.groceries || {}) + JSON.stringify(state.lists || {}) + JSON.stringify(state.skips || {});

    if (Array.isArray(remote.tasks)) state.tasks = remote.tasks;
    if (remote.completions && typeof remote.completions === 'object') state.completions = remote.completions;
    if (remote.lastDoneTs && typeof remote.lastDoneTs === 'object') state.lastDoneTs = remote.lastDoneTs;
    if (remote.unmarkedAt && typeof remote.unmarkedAt === 'object') state.unmarkedAt = remote.unmarkedAt;
    if (remote.snoozedUntil && typeof remote.snoozedUntil === 'object') state.snoozedUntil = remote.snoozedUntil;
    if (Array.isArray(remote.historyLog)) state.historyLog = remote.historyLog;
    if (Array.isArray(remote.groceries)) state.groceries = remote.groceries;
    if (remote.deletedTaskIds && typeof remote.deletedTaskIds === 'object') state.deletedTaskIds = remote.deletedTaskIds;
    if (remote.deletedGroceryIds && typeof remote.deletedGroceryIds === 'object') state.deletedGroceryIds = remote.deletedGroceryIds;
    if (remote.skips && typeof remote.skips === 'object') state.skips = remote.skips;
    if (remote.lists && typeof remote.lists === 'object') state.lists = remote.lists;
    if (remote.deletedListItemIds && typeof remote.deletedListItemIds === 'object') state.deletedListItemIds = remote.deletedListItemIds;

    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

    const nextTasksSig = (state.tasks || []).map((t) => `${t.id}:${t.name}:${t.time}:${t.updatedAt || 0}`).join('|');
    const nextCompSig = JSON.stringify(state.completions || {});
    const nextGrocSig = JSON.stringify(state.groceries || {}) + JSON.stringify(state.lists || {}) + JSON.stringify(state.skips || {});
    return prevTasksSig !== nextTasksSig || prevCompSig !== nextCompSig || prevGrocSig !== nextGrocSig;
  }

  async function pushCloudState() {
    if (!cloudSyncCode) return;
    cloudBusy = true;
    setCloudStatus('Syncing…');
    try {
      const res = await fetch('/api/sync-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cloudSyncCode, state: buildSyncPayload() })
      });
      if (!res.ok) throw new Error('Sync push failed');
      const data = await res.json();
      if (data && data.state) {
        const changed = applyCloudState(data.state);
        if (changed) {
          render();
          renderGroceries();
          renderLists();
        }
      }
      setCloudStatus(`Synced · Live (${cloudSyncCode})`);
    } catch {
      setCloudStatus('Offline — saved locally');
    } finally {
      cloudBusy = false;
    }
  }

  async function pullCloudState(pushIfMissing = false) {
    if (!cloudSyncCode || cloudBusy) return;
    try {
      const res = await fetch(`/api/sync-state?code=${encodeURIComponent(cloudSyncCode)}`);
      if (!res.ok) throw new Error('Sync pull failed');
      const data = await res.json();
      if (data && data.exists && data.state) {
        const prevCount = state.tasks.length;
        const changed = applyCloudState(data.state);
        if (changed) {
          render();
          renderGroceries();
          renderLists();
          if (state.tasks.length > prevCount) {
            showToast('Synced new task from laptop');
          }
        }
        setCloudStatus(`Synced · Live (${cloudSyncCode})`);
      } else if (pushIfMissing) {
        await pushCloudState();
      }
    } catch {
      setCloudStatus('Offline — saved locally');
    }
  }

  function saveState(skipCloud = false) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (!skipCloud && cloudSyncCode) {
      clearTimeout(cloudPushTimer);
      cloudPushTimer = setTimeout(pushCloudState, 250);
    }
  }

  // Anchor day resets at 4:00 AM so late-night tasks still count for "today"
  function getAnchorDay(date = new Date()) {
    const shifted = new Date(date.getTime() - 4 * 60 * 60 * 1000);
    const y = shifted.getFullYear();
    const m = String(shifted.getMonth() + 1).padStart(2, '0');
    const d = String(shifted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseTimeToday(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  }

  function isQuietHours(now = new Date()) {
    if (bypassQuiet) return false;
    if (!state.settings.quietHoursEnabled) return false;
    const mins = now.getHours() * 60 + now.getMinutes();
    const [sh, sm] = state.settings.quietStart.split(':').map(Number);
    const [eh, em] = state.settings.quietEnd.split(':').map(Number);
    const startMins = sh * 60 + sm;
    const endMins = eh * 60 + em;
    if (startMins > endMins) {
      return mins >= startMins || mins < endMins;
    }
    return mins >= startMins && mins < endMins;
  }

  function daysSinceDone(task) {
    const ts = state.lastDoneTs[task.id];
    if (!ts) return Infinity;
    const diffMs = Date.now() - ts;
    return Math.floor(diffMs / (24 * 60 * 60 * 1000));
  }

  const MINIMUM_DAY_IDS = new Set(['bath', 'cook', 'parents']);

  const STARTER_STEPS = {
    bath: 'Just turn on the water and step inside for three minutes.',
    plants: 'Just fill one cup of water and pour it on the nearest plant.',
    laundry: 'Just toss three items into the basket or machine.',
    cook: 'Just put the pan on the stove and gather two ingredients.',
    dishes: 'Just wash two plates and pause if you want.',
    parents: 'Just send a quick hello or dial for a three-minute check-in.',
    clean_home: 'Just pick up three items off the floor and put them back.'
  };

  function isLowEnergyToday() {
    return state.lowEnergyDay === getAnchorDay();
  }

  // Repeats (daily, weekly, monthly, every 3 months, yearly, just once) live in schedule.js.
  // A task shows on Today when its time has come and stays until it is done or skipped.
  function isTaskDueToday(task) {
    return window.MindySchedule.isVisible(task, state, getAnchorDay());
  }

  function isTaskSkippedToday(task) {
    return window.MindySchedule.isSkippedToday(task, state, getAnchorDay());
  }

  // Handled today: done or skipped
  function isTaskDoneForCycle(task) {
    return state.completions[task.id] === getAnchorDay() || isTaskSkippedToday(task);
  }

  function getTaskStatus(task, now = new Date()) {
    if (isTaskDoneForCycle(task)) return 'done';

    const snoozeTs = state.snoozedUntil[task.id] || 0;
    if (snoozeTs > now.getTime()) return 'snoozed';

    const dueDate = parseTimeToday(task.time);
    const diffMin = Math.round((now.getTime() - dueDate.getTime()) / 60000);

    if (diffMin >= 15) return 'overdue';
    if (diffMin >= 0) return 'due';
    return 'upcoming';
  }

  // Web Audio Gentle Marimba Chime (No external MP3 required)
  function ensureAudioContext() {
    if (navigator.audioSession) {
      try { navigator.audioSession.type = 'playback'; } catch {}
    }
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted')) {
      audioCtx.resume().catch(() => {});
    }
    if (window.TaskSoundscape && window.TaskSoundscape.unlockAudio) {
      window.TaskSoundscape.unlockAudio(audioCtx);
    }
    return audioCtx;
  }

  function armAudio(fromExplicitOverride = false) {
    ensureAudioContext();
    if (fromExplicitOverride && state.settings.quietHoursEnabled) {
      bypassQuiet = true;
    }
    soundArmed = true;
    els.armOverlay.classList.add('hidden');
    requestWakeLock();
    playChime('success');
    const focus = pickFocusTask(new Date());
    if (focus && window.TaskSoundscape && !isQuietHours() && isAtHome()) {
      setTimeout(() => {
        if (!soundArmed || isQuietHours() || !isAtHome()) return;
        window.TaskSoundscape.playTaskSound(focus.id, 30, audioCtx);
      }, 450);
    }
    if (isQuietHours()) {
      showToast(`Quiet hours (${state.settings.quietStart}–${state.settings.quietEnd}) — tap speaker to override`);
    }
    render();
  }

  function playChime(kind = 'alert') {
    if (!soundArmed || !audioCtx) return;
    ensureAudioContext();
    if (kind !== 'success' && kind !== 'home' && isQuietHours()) return;
    if (window.TaskSoundscape && window.TaskSoundscape.playUiSound) {
      window.TaskSoundscape.playUiSound(kind, audioCtx);
      return;
    }

    const now = audioCtx.currentTime;
    const notes = kind === 'celebrate'
      ? [523.25, 659.25, 783.99, 1046.5]
      : kind === 'success'
        ? [523.25, 659.25, 783.99]
        : [440, 554.37, 659.25];

    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.linearRampToValueAtTime(0.26, now + idx * 0.11 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.65);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.7);
    });
  }

  function pickFemaleVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const preferred = [
      'samantha', 'karen', 'moira', 'tessa', 'veena', 'lekha',
      'ava', 'zoe', 'allison', 'serena', 'victoria', 'female'
    ];
    for (const key of preferred) {
      const match = voices.find((v) => v.name.toLowerCase().includes(key) && v.lang.toLowerCase().startsWith('en'));
      if (match) return match;
    }
    return voices.find((v) => v.lang.toLowerCase().startsWith('en-')) || voices[0];
  }

  function restartRecognitionSafe() {
    if (!voiceListening || !recognition || isRecognizing) return;
    try {
      recognition.start();
    } catch {
      // Already starting or active
    }
  }

  function speakReminder(text) {
    if (!soundArmed || !state.settings.voiceEnabled || isQuietHours()) return;
    if (!('speechSynthesis' in window)) return;
    try {
      const wasListening = voiceListening;
      suppressVoiceUntil = Date.now() + 8000;
      if (wasListening && recognition && isRecognizing) {
        try { recognition.stop(); } catch {}
      }
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(text);
      const femaleVoice = pickFemaleVoice();
      if (femaleVoice) utter.voice = femaleVoice;
      utter.rate = 0.96;
      utter.pitch = 1.06;
      utter.volume = 0.92;

      let resumed = false;
      const resumeMic = () => {
        if (resumed) return;
        resumed = true;
        suppressVoiceUntil = Date.now() + 650;
        if (wasListening) setTimeout(restartRecognitionSafe, 350);
      };
      utter.onend = resumeMic;
      utter.onerror = resumeMic;
      // Safety fallback in case iOS Safari drops onend
      setTimeout(resumeMic, Math.max(2500, text.length * 95));

      setTimeout(() => {
        try { window.speechSynthesis.speak(utter); } catch { resumeMic(); }
      }, 60);
    } catch {
      // Ignore TTS errors on unsupported devices
    }
  }

  function voiceRespond(replyText) {
    if (els.voiceReply) els.voiceReply.textContent = replyText;
    showToast(replyText);
    speakReminder(replyText);
  }

  function findTaskFromSpeech(cmd) {
    const keywordMap = [
      { id: 'bath', words: ['bath', 'shower', 'bathe', 'bathed', 'bathing', 'fresh up', 'freshen up'] },
      { id: 'plants', words: ['plant', 'plants', 'water', 'watered', 'watering'] },
      { id: 'parents', words: ['parent', 'parents', 'mom', 'dad', 'mother', 'father', 'call', 'called', 'spoke'] },
      { id: 'portfolio', words: ['portfolio', 'project', 'coding', 'design'] },
      { id: 'job', words: ['job', 'jobs', 'search', 'searched', 'apply', 'applied', 'linkedin', 'resume'] },
      { id: 'cook', words: ['cook', 'cooked', 'cooking', 'food', 'meal', 'lunch', 'dinner', 'breakfast'] },
      { id: 'dishes', words: ['dish', 'dishes', 'utensil', 'utensils', 'plates', 'sink'] },
      { id: 'laundry', words: ['laundry', 'clothes', 'wash', 'washed', 'washing'] },
      { id: 'clean_home', words: ['clean home', 'cleaned home', 'clean room', 'clean house', 'sweep', 'swept', 'mop', 'mopped', 'cleaning'] }
    ];

    const byKeyword = keywordMap.find((entry) => entry.words.some((w) => cmd.includes(w)));
    if (byKeyword) return state.tasks.find((t) => t.id === byKeyword.id) || null;

    // Also match any custom/user-added task by its name words
    return state.tasks.find((t) => cmd.includes(t.name.toLowerCase())) || null;
  }

  function executeAgentActions(actions = []) {
    for (const act of actions) {
      if (!act || !act.type) continue;
      if (act.type === 'mark_done' && act.taskId) {
        markTaskDone(act.taskId);
      } else if (act.type === 'uncheck' && act.taskId) {
        unmarkTaskDone(act.taskId);
      } else if (act.type === 'snooze' && act.taskId) {
        snoozeTask(act.taskId, Number(act.minutes) || 15);
      } else if (act.type === 'skip' && act.taskId) {
        skipTask(act.taskId);
      } else if (act.type === 'add_task' && act.name) {
        const now = new Date();
        const fallbackTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        state.tasks.push({
          id: 'custom_' + Date.now(),
          name: act.name,
          emoji: '📌',
          type: window.MindySchedule.REPEATS.some((r) => r.id === act.repeat) ? act.repeat : 'oneoff',
          onlyDate: getAnchorDay(now),
          startDate: getAnchorDay(now),
          time: act.time || fallbackTime,
          hasTimer: false,
          updatedAt: Date.now()
        });
        saveState();
        render();
      } else if (act.type === 'reschedule' && act.taskId && act.time) {
        const t = state.tasks.find((x) => x.id === act.taskId);
        if (t) {
          t.time = act.time;
          saveState();
          render();
        }
      } else if (act.type === 'start_timer') {
        startFocusTimer(Number(act.minutes) || 25);
      } else if (act.type === 'stop_timer') {
        stopFocusTimer();
      } else if (act.type === 'set_low_energy') {
        state.lowEnergyDay = act.enabled ? getAnchorDay() : null;
        saveState();
        render();
      } else if (act.type === 'save_note' && act.text) {
        if (!Array.isArray(state.brainDump)) state.brainDump = [];
        state.brainDump.push({ text: act.text, ts: Date.now() });
        saveState();
      } else if (act.type === 'clear_notes') {
        state.brainDump = [];
        saveState();
      }
    }
  }

  async function askAnchorAgent(transcript) {
    const taskSnapshot = state.tasks.map((t) => ({
      id: t.id,
      name: t.name,
      type: t.type,
      time: t.time,
      done: isTaskDoneForCycle(t),
      dueToday: isTaskDueToday(t)
    }));
    const payload = {
      transcript,
      tasks: taskSnapshot,
      nowIso: new Date().toLocaleString(),
      history: agentHistory.slice(-6),
      lowEnergy: isLowEnergyToday(),
      notes: Array.isArray(state.brainDump) ? state.brainDump.slice(-10).map((n) => n.text) : []
    };

    // 1. Try local Gemini key if user added one in Settings
    const userKey = (state.settings.geminiKey || '').trim();
    if (userKey) {
      const systemPrompt = [
        'You are Mindy, a warm, concise, guilt-free ADHD home voice assistant on an iPhone display.',
        'Never shame or highlight missed tasks. Celebrate wins and suggest tiny 3-minute starter steps when the user feels stuck or overwhelmed.',
        'Your reply will be spoken aloud by a warm female voice, so keep "reply" to 1-2 short natural sentences with no markdown or emojis.',
        'Return valid JSON with exact shape: {"reply": string, "actions": Array}.',
        'Allowed actions: {"type":"mark_done","taskId":"..."}, {"type":"uncheck","taskId":"..."}, {"type":"snooze","taskId":"...","minutes":15}, {"type":"skip","taskId":"..."}, {"type":"add_task","name":"...","time":"HH:MM","repeat":"oneoff|daily|weekly|monthly|quarterly|yearly"}, {"type":"reschedule","taskId":"...","time":"HH:MM"}, {"type":"start_timer","minutes":3}, {"type":"stop_timer"}, {"type":"set_low_energy","enabled":true}, {"type":"save_note","text":"..."}, {"type":"clear_notes"}.',
        `Current time: ${payload.nowIso}`,
        `Low-energy minimum day mode: ${Boolean(payload.lowEnergy)}`,
        `Parked brain-dump notes: ${JSON.stringify(payload.notes)}`,
        `Tasks: ${JSON.stringify(taskSnapshot)}`,
        `Recent chat: ${JSON.stringify(payload.history)}`
      ].join('\n');

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(userKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\nUser said: "${transcript}"` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.4 }
          })
        }
      );
      if (res.ok) {
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
        return JSON.parse(raw);
      }
    }

    // 2. Try Vercel /api/agent serverless endpoint (uses server GEMINI_API_KEY if configured)
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) return await res.json();
    } catch {
      // Fall through to local rule-based agent
    }
    return null;
  }

  async function handleVoiceCommand(transcript) {
    const cmd = transcript.toLowerCase().trim();
    if (!cmd) return;

    // Dedup identical command within 2.5 seconds
    const nowMs = Date.now();
    if (lastHandledCmd.text === cmd && nowMs - lastHandledCmd.ts < 2500) return;
    lastHandledCmd = { text: cmd, ts: nowMs };

    if (els.voiceHeard) els.voiceHeard.textContent = `"${transcript.trim()}"`;
    if (els.voiceReply) els.voiceReply.textContent = 'Thinking…';

    // Try conversational AI agent first (if Gemini key or /api/agent is available)
    try {
      const aiResult = await askAnchorAgent(transcript.trim());
      if (aiResult && aiResult.reply) {
        agentHistory.push({ user: transcript.trim(), anchor: aiResult.reply });
        if (Array.isArray(aiResult.actions) && aiResult.actions.length > 0) {
          executeAgentActions(aiResult.actions);
        }
        voiceRespond(aiResult.reply);
        return;
      }
    } catch {
      // Fallback to built-in local voice processor below
    }

    const matchedTask = findTaskFromSpeech(cmd);

    // 0a. Grocery / Shopping List & Background Brain Dump
    const groceryAddMatch = cmd.match(/(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+)?(?:grocery|shopping|checklist|groceries)/i);
    if (groceryAddMatch && groceryAddMatch[1]) {
      const items = groceryAddMatch[1].split(/,| and /i).map((s) => s.trim()).filter(Boolean);
      if (!Array.isArray(state.groceries)) state.groceries = [];
      items.forEach((name) => {
        state.groceries.push({ id: 'g_' + Date.now() + Math.random().toString(36).slice(2, 5), name, done: false });
      });
      saveState();
      renderGroceries();
      voiceRespond(`Added ${items.join(', ')} to your grocery list.`);
      return;
    }
    if (cmd.includes('read') && (cmd.includes('grocery') || cmd.includes('shopping') || cmd.includes('checklist'))) {
      const left = (state.groceries || []).filter((g) => !g.done);
      if (left.length === 0) {
        voiceRespond('Your grocery and shopping list is empty.');
      } else {
        voiceRespond(`On your shopping list: ${left.map((g) => g.name).join(', ')}.`);
      }
      return;
    }
    if (cmd.includes('sync calendar') || cmd.includes('check calendar')) {
      syncCalendars(true);
      return;
    }

    if (cmd.includes('read my notes') || cmd.includes('what did i park') || cmd.includes('my notes')) {
      const notes = Array.isArray(state.brainDump) ? state.brainDump : [];
      if (notes.length === 0) {
        voiceRespond('Your brain dump is empty right now.');
      } else {
        voiceRespond(`You parked ${notes.length} note${notes.length > 1 ? 's' : ''}: ${notes.slice(-5).map((n) => n.text).join(', ')}.`);
      }
      return;
    }
    if (cmd.includes('clear notes') || cmd.includes('clear my notes')) {
      state.brainDump = [];
      saveState();
      voiceRespond('Cleared your parked thoughts.');
      return;
    }
    const noteMatch = cmd.match(/(?:note:|note to self|park thought|park this|remember this|remember that)\s+(.+)/i);
    if (noteMatch && noteMatch[1]) {
      if (!Array.isArray(state.brainDump)) state.brainDump = [];
      state.brainDump.push({ text: noteMatch[1].trim(), ts: Date.now() });
      saveState();
      voiceRespond('Parked that thought quietly so you can stay focused.');
      return;
    }

    // 0b. Low-Energy Minimum Day Mode (invisible, voice-controlled)
    if (['low energy', 'rough day', 'tired today', 'minimum day', 'overwhelmed', 'bad day'].some((p) => cmd.includes(p))) {
      state.lowEnergyDay = getAnchorDay();
      saveState();
      render();
      voiceRespond('Switching to minimum day mode. Just focus on bath, food, and calling parents today.');
      return;
    }
    if (['normal day', 'full day', 'high energy', 'exit minimum'].some((p) => cmd.includes(p))) {
      state.lowEnergyDay = null;
      saveState();
      render();
      voiceRespond('Back to your full daily routine.');
      return;
    }

    // 0c. 3-Minute Starter Step ("break this down", "how do I start", "stuck")
    if (['break this down', 'break it down', 'how do i start', 'tiny step', 'too hard', 'stuck', 'starter step'].some((p) => cmd.includes(p))) {
      const target = matchedTask || pickFocusTask();
      if (target) {
        const step = STARTER_STEPS[target.id] || `Just spend three minutes starting ${target.name}.`;
        startFocusTimer(3);
        voiceRespond(`${step} I started a gentle three minute timer.`);
      } else {
        voiceRespond('Nothing pending right now — you are all clear.');
      }
      return;
    }

    // 0d. Task priorities query (all tasks have equal hierarchy)
    if (cmd.includes('important') || cmd.includes('priorit')) {
      const remaining = state.tasks.filter((t) => !isTaskDoneForCycle(t) && isTaskDueToday(t));
      if (remaining.length === 0) {
        voiceRespond('All of your tasks are already done today!');
      } else {
        voiceRespond(`All tasks carry the same weight today. Next up: ${remaining.map((t) => t.name).join(', ')}.`);
      }
      return;
    }

    // 1. Add a new task by voice: "add task ..." or "remind me to ..."
    const addMatch = cmd.match(/(?:add task|new task|remind me to)\s+(.+)/i);
    if (addMatch && addMatch[1]) {
      const name = addMatch[1].replace(/\b(please|thanks|thank you)\b/gi, '').trim();
      if (name.length > 1) {
        const prettyName = name.charAt(0).toUpperCase() + name.slice(1);
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        state.tasks.push({
          id: 'custom_' + Date.now(),
          name: prettyName,
          emoji: '📌',
          type: 'oneoff',
          onlyDate: getAnchorDay(now),
          time: `${hh}:${mm}`,
          hasTimer: false
        });
        saveState();
        render();
        voiceRespond(`Added "${prettyName}" just for today.`);
        return;
      }
    }

    // 2. Undo / uncheck a task: "undo", "haven't taken bath", "uncheck ..."
    const isUndo = ['undo', 'uncheck', 'not done', "haven't", 'did not', "didn't"].some((w) => cmd.includes(w));
    if (isUndo) {
      const target = matchedTask || state.tasks.find((t) => isTaskDoneForCycle(t));
      if (target && isTaskDoneForCycle(target)) {
        unmarkTaskDone(target.id);
        voiceRespond(`Unchecked ${target.name}.`);
      } else {
        voiceRespond('Nothing to undo right now.');
      }
      return;
    }

    // 2a. Where am I: "I'm home", "I'm back", "heading out", "leaving"
    if (/\b(i'?m|i am) (home|back)\b|\bback home\b/.test(cmd)) {
      setLocation('home');
      voiceRespond('Welcome home.');
      return;
    }
    if (/\b(heading out|leaving|going out|i'?m out)\b/.test(cmd)) {
      setLocation('out');
      activeListTab = 'carry';
      showView('lists');
      voiceRespond('Okay, tasks are paused until you are home. Here is what to carry.');
      return;
    }

    // 2b. Skip this time: "skip", "skip laundry", "not today"
    if (cmd.includes('skip') || cmd.includes('not today')) {
      const target = matchedTask || pickFocusTask();
      if (target && !isTaskDoneForCycle(target)) {
        skipTask(target.id);
        voiceRespond(`Okay, skipping ${target.name} this time.`);
      } else {
        voiceRespond('Nothing to skip right now.');
      }
      return;
    }

    // 2c. What to carry: "what do I need for the office / hike / trip"
    const carryKey = cmd.includes('office') || cmd.includes('work') ? 'carry_office'
      : cmd.includes('hike') || cmd.includes('trek') ? 'carry_hike'
      : cmd.includes('trip') || cmd.includes('travel') ? 'carry_travel' : null;
    if (carryKey && ['carry', 'take', 'pack', 'need', 'bring'].some((w) => cmd.includes(w))) {
      const info = findListInfo(carryKey);
      const items = listItems(carryKey).filter((i) => !i.done).map((i) => i.name);
      voiceRespond(items.length
        ? `For ${info.label.toLowerCase()}: ${items.slice(0, 8).join(', ')}.`
        : `Your ${info.label.toLowerCase()} list is all ticked.`);
      return;
    }

    // 3. Snooze (supports custom minutes like "snooze 30 minutes" or default 15)
    if (cmd.includes('snooze') || cmd.includes('later') || cmd.includes('remind me') || cmd.includes('postpone')) {
      const minsMatch = cmd.match(/(\d+)\s*(?:min|minute|minutes)/);
      const mins = minsMatch ? Math.min(180, Math.max(1, parseInt(minsMatch[1], 10))) : 15;
      const target = matchedTask || pickFocusTask();
      if (target) {
        snoozeTask(target.id, mins);
        voiceRespond(`Snoozed ${target.name} for ${mins} minutes.`);
      } else {
        voiceRespond('No pending task to snooze.');
      }
      return;
    }

    // 4. Timer controls
    if (cmd.includes('stop timer') || cmd.includes('cancel timer')) {
      stopFocusTimer();
      voiceRespond('Timer stopped.');
      return;
    }

    if (cmd.includes('start timer') || cmd.includes('focus timer') || cmd.includes('timer')) {
      const minsMatch = cmd.match(/(\d+)\s*(?:min|minute|minutes)/);
      const mins = minsMatch ? Math.min(120, Math.max(1, parseInt(minsMatch[1], 10))) : 25;
      startFocusTimer(mins);
      voiceRespond(`Starting a ${mins} minute focus timer.`);
      return;
    }

    // 5. Status / Read list / Time
    if (cmd.includes('time is it') || cmd.includes('current time')) {
      const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      voiceRespond(`It is ${nowStr}.`);
      return;
    }

    if (
      cmd.includes("what's next") || cmd.includes('what is next') ||
      cmd.includes("what's left") || cmd.includes('what is left') ||
      cmd.includes('status') || cmd.includes('pending') || cmd.includes('read')
    ) {
      const pending = state.tasks.filter((t) => !isTaskDoneForCycle(t) && isTaskDueToday(t));
      if (pending.length === 0) {
        voiceRespond('All due tasks are done!');
      } else if (pending.length === 1) {
        voiceRespond(`Only ${pending[0].name} is left, ${formatCountdown(pending[0])}.`);
      } else {
        voiceRespond(`You have ${pending.length} tasks left. Next up is ${pending[0].name}, ${formatCountdown(pending[0])}.`);
      }
      return;
    }

    // 6. Task completion — works for ANY natural sentence naming a task OR generic "done/finished"
    if (matchedTask) {
      markTaskDone(matchedTask.id);
      voiceRespond(`Done! Checked off ${matchedTask.name}.`);
      return;
    }

    const hasGenericDone = [
      'done', 'finish', 'finished', 'complete', 'completed',
      'did it', 'checked', 'tick', 'mark done'
    ].some((w) => cmd.includes(w));

    if (hasGenericDone) {
      const focus = pickFocusTask();
      if (focus) {
        markTaskDone(focus.id);
        voiceRespond(`Done! Checked off ${focus.name}.`);
      } else {
        voiceRespond('All due tasks are already done.');
      }
      return;
    }

    // 7. Always respond politely instead of staying silent
    voiceRespond(`Heard "${transcript.trim()}". Say a task like "took a bath", "what's left", or "snooze".`);
  }

  function toggleVoiceListening() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice requires HTTPS & Safari/Chrome');
      return;
    }
    if (!window.isSecureContext) {
      showToast('Mic requires HTTPS (deploy to Vercel/Netlify)');
      return;
    }

    if (voiceListening) {
      voiceListening = false;
      if (recognition) {
        try { recognition.stop(); } catch {}
      }
      render();
      return;
    }

    if (!soundArmed) armAudio();

    if (!recognition) {
      recognition = new SpeechRec();
      recognition.lang = navigator.language || 'en-US';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        isRecognizing = true;
      };

      recognition.onresult = (event) => {
        if (Date.now() < suppressVoiceUntil) return;
        const last = event.results[event.results.length - 1];
        if (!last || !last[0]) return;
        const text = last[0].transcript.trim();
        if (!text) return;

        clearTimeout(voiceDebounceTimer);
        if (last.isFinal) {
          handleVoiceCommand(text);
        } else {
          if (els.voiceHeard) els.voiceHeard.textContent = `"${text}..."`;
          voiceDebounceTimer = setTimeout(() => {
            handleVoiceCommand(text);
          }, 850);
        }
      };

      recognition.onerror = (e) => {
        isRecognizing = false;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          voiceListening = false;
          showToast('Mic permission denied — allow in Safari settings');
          render();
        } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
          showToast(`Voice error: ${e.error}`);
        }
      };

      recognition.onend = () => {
        isRecognizing = false;
        // Auto-restart on iOS Safari when still armed and not speaking
        if (voiceListening && Date.now() >= suppressVoiceUntil) {
          setTimeout(restartRecognitionSafe, 350);
        }
      };
    }

    try {
      voiceListening = true;
      recognition.start();
      showToast('🎤 Voice commands active');
      render();
    } catch {
      voiceListening = false;
      showToast('Could not start mic');
      render();
    }
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        await navigator.wakeLock.request('screen');
      }
    } catch {
      // iOS Auto-Lock: Never is the primary mechanism
    }
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.add('hidden'), 2600);
  }

  let nextTaskSoundTimer = null;

  function scheduleNextTaskSound(delayMs = 850) {
    clearTimeout(nextTaskSoundTimer);
    if (!soundArmed || isQuietHours() || !window.TaskSoundscape || !isAtHome()) return;
    const nextFocus = pickFocusTask(new Date());
    if (!nextFocus) return;
    const targetId = nextFocus.id;
    nextTaskSoundTimer = setTimeout(() => {
      if (!soundArmed || isQuietHours() || !window.TaskSoundscape) return;
      const current = pickFocusTask(new Date());
      if (current && current.id === targetId) {
        window.TaskSoundscape.playTaskSound(current.id, 30, audioCtx);
      }
    }, Math.max(0, delayMs));
  }

  function markTaskDone(taskId) {
    const today = getAnchorDay();
    const task = state.tasks.find((t) => t.id === taskId);
    state.completions[taskId] = today;
    state.lastDoneTs[taskId] = Date.now();
    if (!Array.isArray(state.historyLog)) state.historyLog = [];
    if (!state.historyLog.some((e) => e.date === today && e.taskId === taskId)) {
      state.historyLog.push({
        date: today,
        taskId,
        name: task ? task.name : taskId,
        emoji: task ? task.emoji : '✓',
        ts: Date.now()
      });
    }
    delete state.snoozedUntil[taskId];
    clearTimeout(nextTaskSoundTimer);
    if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
    saveState();
    const allCleared = pickFocusTask(new Date()) === null;
    playChime(allCleared ? 'celebrate' : 'success');
    if (els.nowCard) {
      els.nowCard.classList.remove('is-celebrating');
      void els.nowCard.offsetWidth;
      els.nowCard.classList.add('is-celebrating');
      setTimeout(() => els.nowCard.classList.remove('is-celebrating'), 900);
      burstConfetti(els.nowCard, allCleared ? 28 : 14);
    }
    if (allCleared) {
      showToast('🎉 All tasks done! Celebrate your win!');
      speakReminder('Amazing job! You completed everything for today. Celebrate your win!');
    } else if (task) {
      showToast(`✓ ${task.name} done!`);
    }
    render();
    if (!allCleared) scheduleNextTaskSound(850);
  }

  // Small, quick burst of soft dots from the Done button (skipped when reduced motion is on)
  function burstConfetti(anchor, count = 14) {
    if (!anchor || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = document.createElement('div');
    layer.className = 'burst';
    const colors = ['#6bd8cb', '#9ef2e6', '#ffddb8', '#c8f7f0', '#f5d08a'];
    for (let i = 0; i < count; i++) {
      const dot = document.createElement('i');
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const dist = 60 + Math.random() * 70;
      dot.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      dot.style.setProperty('--dy', `${Math.sin(angle) * dist - 30}px`);
      dot.style.setProperty('--d', `${0.55 + Math.random() * 0.35}s`);
      dot.style.background = colors[i % colors.length];
      layer.appendChild(dot);
    }
    anchor.appendChild(layer);
    setTimeout(() => layer.remove(), 1100);
  }

  function unmarkTaskDone(taskId) {
    const prevFocus = pickFocusTask(new Date());
    const today = getAnchorDay();
    delete state.completions[taskId];
    if (state.skips) delete state.skips[taskId];
    if (!state.unmarkedAt) state.unmarkedAt = {};
    state.unmarkedAt[taskId] = Date.now();
    if (Array.isArray(state.historyLog)) {
      state.historyLog = state.historyLog.filter((e) => !(e.date === today && e.taskId === taskId));
    }
    saveState();
    render();
    const nextFocus = pickFocusTask(new Date());
    if (nextFocus && (!prevFocus || nextFocus.id !== prevFocus.id)) {
      scheduleNextTaskSound(250);
    }
  }

  function toggleTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (isTaskDoneForCycle(task)) {
      unmarkTaskDone(taskId);
    } else {
      markTaskDone(taskId);
    }
  }

  function snoozeTask(taskId, minutes = 15) {
    state.snoozedUntil[taskId] = Date.now() + minutes * 60 * 1000;
    clearTimeout(nextTaskSoundTimer);
    if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
    saveState();
    showToast(`Snoozed ${minutes}m`);
    render();
    scheduleNextTaskSound(250);
  }

  // Skip: let this time round go without doing it. Not logged as done, no guilt.
  function skipTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (!state.skips) state.skips = {};
    state.skips[taskId] = { day: getAnchorDay(), ts: Date.now() };
    delete state.snoozedUntil[taskId];
    clearTimeout(nextTaskSoundTimer);
    if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
    saveState();
    const repeat = window.MindySchedule.repeatOf(task);
    playChime('skip');
    showToast(repeat === 'oneoff' ? `Skipped ${task.name}` : `Skipped ${task.name} this time`);
    render();
    scheduleNextTaskSound(250);
  }

  function startFocusTimer(minutes = 3) {
    clearInterval(focusTimerInterval);
    focusTimerRemaining = minutes * 60;
    els.focusTimerBar.classList.remove('hidden');
    updateTimerDisplay();
    playChime('alert');
    focusTimerInterval = setInterval(() => {
      focusTimerRemaining--;
      updateTimerDisplay();
      if (focusTimerRemaining <= 0) {
        clearInterval(focusTimerInterval);
        els.focusTimerBar.classList.add('hidden');
        playChime('success');
        speakReminder('Timer complete! Great job getting started.');
        showToast('Timer complete!');
      }
    }, 1000);
  }

  function stopFocusTimer() {
    clearInterval(focusTimerInterval);
    els.focusTimerBar.classList.add('hidden');
  }

  function updateTimerDisplay() {
    const m = String(Math.floor(focusTimerRemaining / 60)).padStart(2, '0');
    const s = String(focusTimerRemaining % 60).padStart(2, '0');
    els.focusTimerDisplay.textContent = `${m}:${s}`;
  }

  function checkAlerts(now = new Date()) {
    if (!soundArmed || isQuietHours(now) || !isAtHome()) return;
    const today = getAnchorDay(now);

    for (const task of state.tasks) {
      if (isTaskDoneForCycle(task) || !isTaskDueToday(task)) continue;

      const snoozeTs = state.snoozedUntil[task.id] || 0;
      if (snoozeTs > now.getTime()) continue;

      const dueDate = parseTimeToday(task.time);
      const diffMin = (now.getTime() - dueDate.getTime()) / 60000;

      // Tier 1: Task starts now (0 to 14 mins) -> 30s background soundscape + gentle narration
      if (diffMin >= 0 && diffMin < 15 && state.alertedForCycle[task.id] !== today) {
        state.alertedForCycle[task.id] = today;
        saveState();
        playChime('alert');
        if (window.TaskSoundscape) {
          window.TaskSoundscape.playTaskSound(task.id, 30, audioCtx);
        }
        setTimeout(() => speakReminder(`Time to ${task.name}`), 750);
        break;
      }

      // Tier 2: Not picked up after 15 mins -> Reverberant Clock Sound + gentle reminder
      if (state.settings.nudgeEnabled && diffMin >= 15 && state.nudgedForCycle[task.id] !== today) {
        state.nudgedForCycle[task.id] = today;
        saveState();
        if (window.TaskSoundscape) {
          window.TaskSoundscape.playReverbClockReminder(audioCtx);
        } else {
          playChime('alert');
        }
        setTimeout(() => speakReminder(`Clock reminder: ${task.name} is waiting for you.`), 2200);
        break;
      }
    }

    // Warm Evening Wins Recap (21:30 — celebrates only completed tasks, zero guilt)
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hhmm >= '21:30' && hhmm < '22:00' && state.eveningRecapDay !== today) {
      state.eveningRecapDay = today;
      saveState();
      const doneToday = (state.historyLog || []).filter((e) => e.date === today);
      if (doneToday.length > 0) {
        const names = doneToday.slice(0, 4).map((e) => e.name || e.taskId).join(', ');
        playChime('success');
        setTimeout(() => speakReminder(`Evening check-in: today you completed ${doneToday.length} ${doneToday.length === 1 ? 'thing' : 'things'}, including ${names}. Well done today.`), 700);
      } else {
        setTimeout(() => speakReminder('Evening check-in: rest easy tonight. Tomorrow is a fresh start.'), 700);
      }
    }
  }

  function pickFocusTask(now = new Date()) {
    const pending = state.tasks.filter((t) => !isTaskDoneForCycle(t) && isTaskDueToday(t));
    if (pending.length === 0) return null;

    // Order purely by schedule status (overdue -> due -> upcoming -> snoozed), then scheduled time — equal hierarchy for all tasks
    const statusOrder = { overdue: 0, due: 1, upcoming: 2, snoozed: 3 };
    pending.sort((a, b) => {
      const sa = statusOrder[getTaskStatus(a, now)];
      const sb = statusOrder[getTaskStatus(b, now)];
      if (sa !== sb) return sa - sb;
      return a.time.localeCompare(b.time);
    });
    return pending[0];
  }

  function formatCountdown(task, now = new Date()) {
    const status = getTaskStatus(task, now);
    if (status === 'snoozed') {
      const mins = Math.max(1, Math.ceil((state.snoozedUntil[task.id] - now.getTime()) / 60000));
      return `Snoozed (${mins}m)`;
    }
    const due = parseTimeToday(task.time);
    const diffMin = Math.round((due.getTime() - now.getTime()) / 60000);
    if (diffMin > 60) {
      const h = Math.floor(diffMin / 60);
      const m = diffMin % 60;
      return `in ${h}h ${m}m`;
    }
    if (diffMin > 0) return `in ${diffMin}m`;
    if (diffMin === 0) return 'Right now';
    return `${Math.abs(diffMin)}m ago`;
  }

  function setMarqueeText(msg) {
    if (msg === lastMarqueeMsg) return;
    lastMarqueeMsg = msg;
    els.marqueeText1.textContent = msg;
    els.marqueeText2.textContent = msg;
    marqueeOffset = 0;
  }

  function tickMarquee(now) {
    const dt = Math.min(0.05, (now - marqueeLastTs) / 1000);
    marqueeLastTs = now;
    if (els.marqueeTrack && els.marqueeText1) {
      const spanW = els.marqueeText1.offsetWidth;
      if (spanW > 0) {
        marqueeOffset -= 96 * dt;
        if (marqueeOffset <= -spanW) marqueeOffset += spanW;
        els.marqueeTrack.style.transform = `translate3d(${marqueeOffset}px, 0, 0)`;
      }
    }
    requestAnimationFrame(tickMarquee);
  }

  function render() {
    const now = new Date();
    const quiet = isQuietHours(now);
    els.nightDimmer.classList.toggle('hidden', !quiet);

    // Sound & Voice pills (crisp inline SVGs)
    const SVG_SOUND = '<svg class="ctrl-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.6a9 9 0 0 1 0 12.8"/></svg>';
    const SVG_MUTED = '<svg class="ctrl-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
    const SVG_MOON = '<svg class="ctrl-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

    els.soundPill.className = 'icon-btn ' + (quiet ? 'is-quiet' : soundArmed ? '' : 'is-muted');
    els.soundPill.innerHTML = quiet ? SVG_MOON : soundArmed ? SVG_SOUND : SVG_MUTED;
    if (els.voicePill) {
      els.voicePill.className = 'nav-voice pill ' + (voiceListening ? 'pill-listening' : 'pill-muted');
      els.voiceLabel.textContent = voiceListening ? 'Listening' : 'Off';
    }
    if (els.voiceConsole) {
      els.voiceConsole.classList.toggle('hidden', !voiceListening);
    }
    document.body.classList.toggle('voice-first', voiceListening);

    // Home gate: tasks appear only once the person marks themselves at home
    const atHome = isAtHome();
    renderLocationChip();
    document.body.classList.toggle('is-away', !atHome);
    els.awayCard.classList.toggle('hidden', atHome);
    els.nowCard.classList.toggle('hidden', !atHome);
    els.todayDock.classList.toggle('hidden', !atHome);
    if (!atHome) {
      document.body.dataset.state = 'away';
      els.marqueeBanner.classList.remove('state-calm', 'state-due', 'state-overdue', 'state-all-done');
      els.marqueeBanner.classList.add('state-away');
      setMarqueeText('MINDY  •  MARK YOURSELF AT HOME TO SEE TODAY\'S TASKS  •  ');
      if (window.TaskMotion) window.TaskMotion.setScene('default');
      return;
    }
    els.marqueeBanner.classList.remove('state-away');

    // Focus Hero Card & Running Marquee Banner
    const focus = pickFocusTask(now);
    els.nowCard.classList.remove('state-calm', 'state-due', 'state-overdue', 'state-all-done');
    els.marqueeBanner.classList.remove('state-calm', 'state-due', 'state-overdue', 'state-all-done');

    if (!focus) {
      document.body.dataset.state = 'all-done';
      els.nowCard.classList.add('state-all-done');
      els.marqueeBanner.classList.add('state-all-done');
      setMarqueeText('🎉 ALL TASKS COMPLETE! • YOU CRUSHED TODAY • CELEBRATE YOUR WIN!  •  ');

      els.nowBadge.textContent = '🎉 CELEBRATE';
      els.nowCountdown.textContent = 'All Done!';
      if (els.timeDrainFill) els.timeDrainFill.style.width = '100%';
      if (window.TaskMotion) window.TaskMotion.setScene('all_done');
      els.nowEmoji.textContent = '🏆';
      els.nowTitle.textContent = 'You Crushed Today!';
      els.nowSubtitle.textContent = 'Every task is complete — enjoy your moment.';
      els.nowDoneBtn.classList.add('hidden');
      els.nowSnoozeBtn.classList.add('hidden');
      if (els.nowSkipBtn) els.nowSkipBtn.classList.add('hidden');
      els.nowTimerBtn.classList.add('hidden');
    } else {
      const status = getTaskStatus(focus, now);
      const stateClass = status === 'overdue' ? 'state-overdue' : status === 'due' ? 'state-due' : 'state-calm';
      document.body.dataset.state = status === 'overdue' ? 'overdue' : status === 'due' ? 'due' : 'calm';
      els.nowCard.classList.add(stateClass);
      els.marqueeBanner.classList.add(stateClass);

      const prefix = status === 'overdue' ? 'OVERDUE' : status === 'due' ? 'DO NOW' : 'NEXT UP';
      const countdown = formatCountdown(focus, now);
      const baseMsg = `${focus.emoji} ${prefix}: ${focus.name.toUpperCase()}  •  `;
      setMarqueeText(`${baseMsg}${baseMsg}`);

      els.nowBadge.textContent = status === 'overdue' ? 'OVERDUE' : status === 'due' ? 'DUE NOW' : 'NEXT UP';
      els.nowCountdown.textContent = countdown;
      if (els.timeDrainFill) {
        const dueMs = parseTimeToday(focus.time).getTime();
        const minsUntil = (dueMs - now.getTime()) / 60000;
        const pctLeft = status === 'overdue'
          ? 100
          : status === 'due'
            ? Math.max(0, Math.min(100, ((15 + minsUntil) / 15) * 100))
            : Math.max(0, Math.min(100, (minsUntil / 60) * 100));
        els.timeDrainFill.style.width = `${Math.round(pctLeft)}%`;
      }
      if (window.TaskMotion) window.TaskMotion.setScene(focus.id);
      els.nowEmoji.textContent = focus.emoji;
      els.nowTitle.textContent = focus.name;
      els.nowSubtitle.textContent = focus.time;

      els.nowDoneBtn.classList.remove('hidden');
      els.nowSnoozeBtn.classList.remove('hidden');
      if (els.nowSkipBtn) {
        els.nowSkipBtn.classList.remove('hidden');
        els.nowSkipBtn.onclick = () => skipTask(focus.id);
      }
      els.nowTimerBtn.classList.toggle('hidden', !focus.hasTimer);

      els.nowDoneBtn.onclick = () => markTaskDone(focus.id);
      els.nowSnoozeBtn.onclick = () => snoozeTask(focus.id, 15);
      els.nowTimerBtn.onclick = () => startFocusTimer(25);
    }

    // Today's Progress Ring (all tasks due today share equal weight)
    const dueToday = state.tasks.filter((t) => isTaskDueToday(t) && !isTaskSkippedToday(t));
    const doneToday = dueToday.filter((t) => isTaskDoneForCycle(t)).length;
    const pct = dueToday.length ? Math.round((doneToday / dueToday.length) * 100) : 0;
    els.progressCount.textContent = `${doneToday}/${dueToday.length}`;
    if (els.progressRingFg) {
      const circumference = 113.1;
      els.progressRingFg.style.strokeDashoffset = circumference - (pct / 100) * circumference;
    }

    // Merged Horizontal Dock: all tasks treated as one (pending + done, excluding active focus task)
    const focusId = focus ? focus.id : null;
    const pendingTasks = state.tasks
      .filter((t) => !isTaskDoneForCycle(t) && isTaskDueToday(t) && t.id !== focusId)
      .sort((a, b) => a.time.localeCompare(b.time));
    const doneTasks = state.tasks
      .filter((t) => isTaskDoneForCycle(t) && isTaskDueToday(t))
      .sort((a, b) => a.time.localeCompare(b.time));

    const pillParts = [];
    if (pendingTasks.length > 0) pillParts.push(`${pendingTasks.length} next`);
    if (doneTasks.length > 0) pillParts.push(`${doneTasks.length} done`);
    els.pendingPill.textContent = pillParts.length ? pillParts.join(' • ') : 'All clear';

    renderHorizontalBar(els.listPending, [...pendingTasks, ...doneTasks]);
  }

  let lastBarSignature = null;

  function renderHorizontalBar(container, tasks) {
    const signature = tasks
      .map((t) => `${t.id}|${t.name}|${t.emoji}|${t.time}|${isTaskDoneForCycle(t) ? 1 : 0}|${isTaskSkippedToday(t) ? 1 : 0}`)
      .join(';;');
    if (signature === lastBarSignature) return;
    lastBarSignature = signature;

    container.innerHTML = '';
    if (tasks.length === 0) {
      container.innerHTML = '<div class="setting-desc" style="padding:6px 4px;">No other tasks yet — tap + Add.</div>';
      return;
    }
    for (const task of tasks) {
      const done = isTaskDoneForCycle(task);
      const chip = document.createElement('div');
      chip.className = 'task-chip' + (done ? ' is-done' : '');
      const skipped = isTaskSkippedToday(task);
      const iconText = skipped ? '↷' : done ? '✓' : escapeHtml(task.emoji);
      const subText = skipped ? 'Skipped' : done ? 'Done' : escapeHtml(task.time);
      chip.innerHTML = `
        <span class="task-chip-emoji">${iconText}</span>
        <div class="task-chip-info">
          <div class="task-chip-name">${escapeHtml(task.name)}</div>
          <div class="task-chip-time">${subText}</div>
        </div>
      `;
      chip.addEventListener('click', () => toggleTask(task.id));
      container.appendChild(chip);
    }
  }

  function computeStreak(log) {
    const dates = new Set(log.map((e) => e.date));
    let streak = 0;
    let cursor = new Date();
    // If nothing logged today yet, check starting from yesterday
    if (!dates.has(getAnchorDay(cursor))) {
      cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
    }
    while (dates.has(getAnchorDay(cursor))) {
      streak++;
      cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
    }
    return streak;
  }

  function renderStatsModal() {
    const log = Array.isArray(state.historyLog) ? state.historyLog : [];
    const now = new Date();
    const todayStr = getAnchorDay(now);

    // Determine date filter for Week / Month / Year 2027
    let filtered = log;
    if (activeStatsPeriod === 'week') {
      const weekAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      const minDate = getAnchorDay(weekAgo);
      filtered = log.filter((e) => e.date >= minDate && e.date <= todayStr);
    } else if (activeStatsPeriod === 'month') {
      const ym = todayStr.slice(0, 7);
      filtered = log.filter((e) => e.date.startsWith(ym));
    } else {
      filtered = log.filter((e) => e.date.startsWith('2027-'));
    }

    const activeDays = new Set(filtered.map((e) => e.date)).size;
    els.kpiTotal.textContent = String(filtered.length);
    els.kpiDays.textContent = String(activeDays);
    els.kpiStreak.textContent = `${computeStreak(log)}d`;

    // Render 2027 Consistency Heatmap (only days with marked-done tasks light up)
    const countsByDate = {};
    for (const entry of log) {
      countsByDate[entry.date] = (countsByDate[entry.date] || 0) + 1;
    }
    els.heatmapGrid.innerHTML = '';
    const start2027 = new Date(2027, 0, 1);
    for (let i = 0; i < 365; i++) {
      const d = new Date(start2027.getTime() + i * 24 * 60 * 60 * 1000);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;
      const c = countsByDate[key] || 0;
      const lvl = c === 0 ? 'hm-0' : c <= 2 ? 'hm-1' : c <= 5 ? 'hm-2' : 'hm-3';
      const cell = document.createElement('div');
      cell.className = `hm-cell ${lvl}`;
      cell.title = `${key}: ${c} done`;
      els.heatmapGrid.appendChild(cell);
    }

    // Per-activity breakdown: ONLY show activities actually marked done in this period
    const byTask = new Map();
    for (const entry of filtered) {
      const existing = byTask.get(entry.taskId);
      if (existing) {
        existing.count++;
      } else {
        const currentTask = state.tasks.find((t) => t.id === entry.taskId);
        byTask.set(entry.taskId, {
          name: entry.name || (currentTask ? currentTask.name : entry.taskId),
          emoji: entry.emoji || (currentTask ? currentTask.emoji : '✓'),
          count: 1
        });
      }
    }

    els.statsBreakdown.innerHTML = '';
    const items = Array.from(byTask.values()).sort((a, b) => b.count - a.count);
    if (items.length === 0) {
      els.statsBreakdown.innerHTML = '<div class="empty-state">No completed tasks logged for this period yet.</div>';
      return;
    }
    const maxCount = items[0].count || 1;
    for (const item of items) {
      const pct = Math.max(8, Math.round((item.count / maxCount) * 100));
      const row = document.createElement('div');
      row.className = 'stat-row';
      row.innerHTML = `
        <div class="stat-row-top">
          <div class="stat-row-left"><span>${escapeHtml(item.emoji)}</span><span>${escapeHtml(item.name)}</span></div>
          <div class="stat-row-count">${item.count}×</div>
        </div>
        <div class="stat-bar-track"><div class="stat-bar-fill" style="width:${pct}%"></div></div>
      `;
      els.statsBreakdown.appendChild(row);
    }
  }

  function renderGroceries() {
    if (!els.groceryList) return;
    const list = Array.isArray(state.groceries) ? state.groceries : [];
    els.groceryList.innerHTML = '';
    if (list.length === 0) {
      els.groceryList.innerHTML = '<div class="empty-state">No items yet — add groceries above or say "Add milk to grocery list".</div>';
      return;
    }
    for (const g of list) {
      const row = document.createElement('div');
      row.className = 'task-item' + (g.done ? ' is-done' : '');
      row.innerHTML = `
        <div class="task-check">${g.done ? '✓' : ''}</div>
        <div class="task-emoji">🛒</div>
        <div class="task-info">
          <div class="task-name">${escapeHtml(g.name)}</div>
        </div>
      `;
      row.addEventListener('click', () => {
        g.done = !g.done;
        g.updatedAt = Date.now();
        saveState();
        renderGroceries();
      });
      els.groceryList.appendChild(row);
    }
  }

  // ── Lists: what to carry, where things are kept, important stuff ──
  const LIST_GROUPS = {
    carry: {
      hint: 'Tick each thing as it goes in your bag. Untick all when you are back.',
      lists: [
        { key: 'carry_office', label: 'Office', emoji: '💼', notePh: 'Note (optional)',
          suggest: ['Phone', 'Keys', 'Wallet', 'Laptop', 'Laptop charger', 'ID badge', 'Earphones', 'Water bottle', 'Lunch', 'Medication'] },
        { key: 'carry_hike', label: 'Hike', emoji: '🥾', notePh: 'Note (optional)',
          suggest: ['Water', 'Snacks', 'Sunscreen', 'Hat', 'Rain jacket', 'First-aid kit', 'Power bank', 'Offline map', 'Torch', 'Medication'] },
        { key: 'carry_travel', label: 'Multi-day trip', emoji: '🧳', notePh: 'How many, or a note',
          suggest: ['ID or passport', 'Tickets and bookings', 'Phone charger', 'Medication', 'Toothbrush and paste', 'Clothes for each day', 'Sleepwear', 'Travel adapter', 'Glasses or contacts', 'Cash and cards'] }
      ]
    },
    kept: {
      hint: 'What lives here and exactly where, so you do not have to hunt. Tick when you have checked it is there.',
      lists: [
        { key: 'room_bedroom', label: 'Bedroom', emoji: '🛏️', notePh: 'Where exactly? e.g. top drawer',
          suggest: ['Spare keys', 'Chargers', 'Glasses', 'Medication', 'Documents folder', 'Torch'] },
        { key: 'room_living', label: 'Living room', emoji: '🛋️', notePh: 'Where exactly? e.g. shelf by the TV',
          suggest: ['TV remote', 'Spare batteries', 'Scissors', 'Tape', 'First-aid kit', 'Umbrella'] },
        { key: 'room_bag', label: 'Bag', emoji: '🎒', notePh: 'Which pocket?',
          suggest: ['Wallet', 'Keys', 'Earphones', 'Pen', 'Tissues', 'Hand sanitiser', 'Power bank', 'Lip balm'] }
      ]
    },
    important: {
      hint: 'Things you should never lose track of. Add the detail you would need in a hurry.',
      lists: [
        { key: 'imp_products', label: 'Products', emoji: '📦', notePh: 'Model, warranty, where you bought it', suggest: [] },
        { key: 'imp_devices', label: 'Devices', emoji: '💻', notePh: 'Serial number, where it is kept', suggest: [] },
        { key: 'imp_notes', label: 'Notes', emoji: '📝', notePh: 'The detail to remember', suggest: [] },
        { key: 'imp_people', label: 'People', emoji: '👤', notePh: 'Phone, or how you know them', suggest: [] },
        { key: 'imp_places', label: 'Places', emoji: '🏠', notePh: 'Address or opening hours', suggest: [] },
        { key: 'imp_locations', label: 'Locations', emoji: '📍', notePh: 'Address or map link', suggest: [] }
      ]
    }
  };
  let activeListTab = 'grocery';
  const activeListKey = { carry: 'carry_office', kept: 'room_bedroom', important: 'imp_products' };

  function findListInfo(key) {
    for (const g of Object.values(LIST_GROUPS)) {
      const found = g.lists.find((l) => l.key === key);
      if (found) return found;
    }
    return { key, label: 'List', emoji: '•', notePh: 'Note', suggest: [] };
  }

  function listItems(key) {
    if (!state.lists || typeof state.lists !== 'object') state.lists = {};
    if (!Array.isArray(state.lists[key])) state.lists[key] = [];
    return state.lists[key];
  }

  function addListItem(key, name, note = '') {
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean) return false;
    const items = listItems(key);
    if (items.some((i) => i.name.toLowerCase() === clean.toLowerCase())) {
      showToast(`${clean} is already on this list`);
      return false;
    }
    items.push({
      id: 'li_' + Date.now() + Math.random().toString(36).slice(2, 6),
      name: clean,
      note: String(note || '').trim().slice(0, 160),
      done: false,
      updatedAt: Date.now()
    });
    saveState();
    return true;
  }

  function setListTab(tab) {
    activeListTab = tab;
    els.listTabs.forEach((b) => b.classList.toggle('active', b.dataset.listTab === tab));
    if (els.listPaneGrocery) els.listPaneGrocery.classList.toggle('hidden', tab !== 'grocery');
    if (els.listPaneOther) els.listPaneOther.classList.toggle('hidden', tab === 'grocery');
    if (tab === 'grocery') renderGroceries(); else renderLists();
  }

  function renderLists() {
    if (!els.listItemsEl || activeListTab === 'grocery') return;
    const group = LIST_GROUPS[activeListTab];
    const key = activeListKey[activeListTab];
    const info = findListInfo(key);
    const items = listItems(key);

    els.listSubtabs.innerHTML = '';
    for (const l of group.lists) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'list-chip' + (l.key === key ? ' active' : '');
      const count = listItems(l.key).length;
      btn.innerHTML = `<span aria-hidden="true">${l.emoji}</span> ${escapeHtml(l.label)}${count ? ` <span class="list-chip-count">${count}</span>` : ''}`;
      btn.addEventListener('click', () => {
        activeListKey[activeListTab] = l.key;
        renderLists();
      });
      els.listSubtabs.appendChild(btn);
    }
    els.listHint.textContent = group.hint;
    els.listNameInput.placeholder = `Add to ${info.label.toLowerCase()}…`;
    els.listNoteInput.placeholder = info.notePh;

    const have = new Set(items.map((i) => i.name.toLowerCase()));
    const suggestions = info.suggest.filter((s) => !have.has(s.toLowerCase()));
    els.listSuggest.innerHTML = '';
    els.listSuggest.classList.toggle('hidden', suggestions.length === 0);
    for (const sug of suggestions) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'suggest-chip';
      chip.textContent = `+ ${sug}`;
      chip.addEventListener('click', () => {
        if (addListItem(key, sug)) renderLists();
      });
      els.listSuggest.appendChild(chip);
    }

    els.listItemsEl.innerHTML = '';
    if (items.length === 0) {
      els.listItemsEl.innerHTML = `<div class="empty-state">Nothing here yet. Add your own${suggestions.length ? ' or tap a suggestion' : ''}.</div>`;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'task-item list-row' + (item.done ? ' is-done' : '');
      row.innerHTML = `
        <div class="task-check">${item.done ? '✓' : ''}</div>
        <div class="task-info">
          <div class="task-name">${escapeHtml(item.name)}</div>
          ${item.note ? `<div class="list-note">${escapeHtml(item.note)}</div>` : ''}
        </div>
        <button class="row-btn" type="button" data-act="edit" aria-label="Edit ${escapeHtml(item.name)}">✎</button>
        <button class="row-btn" type="button" data-act="del" aria-label="Remove ${escapeHtml(item.name)}">✕</button>
      `;
      row.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        if (act && act.dataset.act === 'del') {
          state.lists[key] = items.filter((i) => i.id !== item.id);
          state.deletedListItemIds[item.id] = Date.now();
          saveState();
          renderLists();
          showToast(`Removed ${item.name}`);
          return;
        }
        if (act && act.dataset.act === 'edit') {
          const nextName = window.prompt('Name', item.name);
          if (nextName === null) return;
          const nextNote = window.prompt(info.notePh, item.note || '');
          item.name = nextName.trim().slice(0, 80) || item.name;
          if (nextNote !== null) item.note = nextNote.trim().slice(0, 160);
          item.updatedAt = Date.now();
          saveState();
          renderLists();
          return;
        }
        item.done = !item.done;
        item.updatedAt = Date.now();
        saveState();
        renderLists();
      });
      els.listItemsEl.appendChild(row);
    }
    const anyDone = items.some((i) => i.done);
    els.listResetBtn.classList.toggle('hidden', !anyDone);
  }

  function getAllCalendarUrls() {
    const conn = state.connections || {};
    const combined = [
      conn.gmailIcs,
      conn.outlookIcs,
      conn.zoomIcs,
      conn.icloudIcs,
      ...(Array.isArray(state.calendarUrls) ? state.calendarUrls : [])
    ].map((u) => String(u || '').trim()).filter(Boolean);
    return Array.from(new Set(combined));
  }

  const PLATFORMS = [
    { key: 'gmail', label: 'Gmail & Google Meet', loginUrl: 'https://mail.google.com', icsKey: 'gmailIcs', badge: () => els.badgeGmail },
    { key: 'outlook', label: 'Outlook & MS Teams', loginUrl: 'https://outlook.live.com/mail/', icsKey: 'outlookIcs', badge: () => els.badgeOutlook },
    { key: 'zoom', label: 'Zoom', loginUrl: 'https://zoom.us/signin', icsKey: 'zoomIcs', badge: () => els.badgeZoom },
    { key: 'icloud', label: 'Apple iCloud', loginUrl: 'https://www.icloud.com/calendar', icsKey: 'icloudIcs', badge: () => els.badgeIcloud }
  ];

  function renderSyncModal() {
    const conn = state.connections || {};
    for (const p of PLATFORMS) {
      const badge = p.badge();
      if (!badge) continue;
      const signed = Boolean(conn[p.key + 'SignedIn'] || conn[p.icsKey]);
      badge.textContent = signed ? 'Signed In' : 'Not signed in';
      badge.className = 'platform-status' + (signed ? ' is-connected' : '');
    }
  }

  function signInPlatform(key) {
    const p = PLATFORMS.find((x) => x.key === key);
    if (!p) return;
    if (!state.connections) state.connections = {};
    state.connections[key + 'SignedIn'] = true;
    saveState();
    renderSyncModal();
    window.open(p.loginUrl, '_blank', 'noopener');
    if (els.syncStatusLine) {
      els.syncStatusLine.textContent = `Opened ${p.label} sign-in. Once signed in, tap Fetch or paste an invite below.`;
    }
  }

  async function fetchPlatformOne(key) {
    const p = PLATFORMS.find((x) => x.key === key);
    if (!p) return 0;
    const conn = state.connections || {};
    if (els.syncStatusLine) els.syncStatusLine.textContent = `Fetching ${p.label}…`;
    const url = conn[p.icsKey];
    if (url) {
      const res = await fetch('/api/sync-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [url] })
      });
      if (res.ok) {
        const data = await res.json();
        const events = Array.isArray(data.events) ? data.events : [];
        let added = 0;
        for (const ev of events) {
          if (!state.tasks.some((t) => t.id === ev.id)) {
            state.tasks.push({
              id: ev.id,
              name: ev.name,
              emoji: ev.emoji || '📅',
              type: 'oneoff',
              onlyDate: ev.onlyDate || getAnchorDay(),
              time: ev.time || '10:00',
              hasTimer: false
            });
            added++;
          }
        }
        if (added > 0) {
          saveState();
          render();
        }
        if (els.syncStatusLine) els.syncStatusLine.textContent = `${p.label}: synced ${added} new event(s).`;
        return added;
      }
    }
    if (!conn[key + 'SignedIn']) {
      signInPlatform(key);
      return 0;
    }
    if (els.syncStatusLine) {
      els.syncStatusLine.textContent = `${p.label} is open—paste any copied invite below or add your OAuth/calendar link in Settings to auto-pull.`;
    }
    return 0;
  }

  async function fetchAllSequential() {
    let total = 0;
    for (const p of PLATFORMS) {
      const conn = state.connections || {};
      if (conn[p.key + 'SignedIn'] || conn[p.icsKey]) {
        total += await fetchPlatformOne(p.key);
      }
    }
    if (total > 0) {
      voiceRespond(`Fetched ${total} new event${total > 1 ? 's' : ''} across your accounts.`);
    } else if (els.syncStatusLine) {
      els.syncStatusLine.textContent = 'Checked all connected accounts.';
    }
  }

  async function syncCalendars(announce = false) {
    const urls = getAllCalendarUrls();
    if (urls.length === 0) {
      if (announce) voiceRespond('Connect a Gmail, Outlook, Zoom, or iCloud link in the Connections menu first.');
      return;
    }
    try {
      const res = await fetch('/api/sync-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls })
      });
      if (!res.ok) return;
      const data = await res.json();
      const events = Array.isArray(data.events) ? data.events : [];
      let added = 0;
      for (const ev of events) {
        if (!state.tasks.some((t) => t.id === ev.id)) {
          state.tasks.push({
            id: ev.id,
            name: ev.name,
            emoji: ev.emoji || '📅',
            type: 'oneoff',
            onlyDate: ev.onlyDate || getAnchorDay(),
            time: ev.time || '10:00',
            hasTimer: false
          });
          added++;
        }
      }
      if (added > 0) {
        saveState();
        render();
      }
      if (announce) {
        voiceRespond(added > 0 ? `Synced ${added} new event${added > 1 ? 's' : ''} from your calendars.` : 'Your calendars are up to date.');
      } else if (added > 0) {
        showToast(`📅 Synced ${added} calendar event(s)`);
      }
    } catch {
      if (announce) showToast('Calendar sync failed');
    }
  }

  async function parseEmailText(rawText) {
    const text = (rawText || '').trim();
    if (!text) return;
    try {
      const res = await fetch('/api/parse-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text, nowIso: new Date().toLocaleString() })
      });
      if (!res.ok) {
        showToast('Could not parse email');
        return;
      }
      const data = await res.json();
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      const groceries = Array.isArray(data.groceries) ? data.groceries : [];
      tasks.forEach((t) => {
        state.tasks.push({
          id: 'mail_' + Date.now() + Math.random().toString(36).slice(2, 5),
          name: t.name,
          emoji: t.emoji || '🎯',
          type: 'oneoff',
          onlyDate: getAnchorDay(),
          time: t.time || '10:00',
          hasTimer: false
        });
      });
      groceries.forEach((name) => {
        if (!Array.isArray(state.groceries)) state.groceries = [];
        state.groceries.push({ id: 'g_' + Date.now() + Math.random().toString(36).slice(2, 5), name, done: false });
      });
      saveState();
      render();
      renderGroceries();
      showToast(tasks.length || groceries.length ? `Added ${tasks.length} task(s) & ${groceries.length} item(s)` : 'No meetings or items detected');
    } catch {
      showToast('Email scan failed');
    }
  }

  function repeatOptions(selected) {
    return window.MindySchedule.REPEATS
      .map((r) => `<option value="${r.id}"${r.id === selected ? ' selected' : ''}>${escapeHtml(r.label)}</option>`)
      .join('');
  }

  function openSettings() {
    els.optVoice.checked = state.settings.voiceEnabled;
    els.optNudge.checked = state.settings.nudgeEnabled;
    els.optQuiet.checked = state.settings.quietHoursEnabled;
    if (els.optGeminiKey) els.optGeminiKey.value = state.settings.geminiKey || '';
    if (els.optSyncCode) els.optSyncCode.value = cloudSyncCode || '';
    if (els.optCalUrls) els.optCalUrls.value = (state.calendarUrls || []).join('\n');

    renderLocationSettings();
  }

  // ── Tasks screen: every task, grouped by how often it comes back ──
  function renderTaskManager() {
    const S = window.MindySchedule;
    const today = getAnchorDay();
    els.scheduleEditor.innerHTML = '';
    const dueNow = state.tasks.filter((t) => isTaskDueToday(t) && !isTaskDoneForCycle(t)).length;
    if (els.tasksSummary) {
      els.tasksSummary.textContent = state.tasks.length
        ? `${state.tasks.length} ${state.tasks.length === 1 ? 'task' : 'tasks'} · ${dueNow} open today`
        : 'Nothing yet. Add the first one.';
    }
    for (const rep of S.REPEATS) {
      const group = state.tasks
        .filter((t) => S.repeatOf(t) === rep.id)
        .sort((a, b) => a.time.localeCompare(b.time));
      if (!group.length) continue;
      const section = document.createElement('section');
      section.className = 'task-group';
      section.innerHTML = `<h3 class="task-group-title">${escapeHtml(rep.label)} <span>${group.length}</span></h3>`;
      for (const task of group) {
        const done = state.completions[task.id] === today;
        const skipped = isTaskSkippedToday(task);
        const open = isTaskDueToday(task) && !isTaskDoneForCycle(task);
        const statusText = done ? 'Done today' : skipped ? 'Skipped today' : open ? 'Today' : '';
        const row = document.createElement('div');
        row.className = 'sched-row' + (done || skipped ? ' is-handled' : '');
        row.innerHTML = `
          <div class="sched-main">
            <span class="sched-emoji" aria-hidden="true">${escapeHtml(task.emoji || '📌')}</span>
            <div class="sched-text">
              <div class="sched-name">${escapeHtml(task.name)}</div>
              ${statusText ? `<div class="sched-status">${statusText}</div>` : ''}
            </div>
            <button class="row-btn" type="button" data-act="del" aria-label="Delete ${escapeHtml(task.name)}">✕</button>
          </div>
          <div class="sched-controls">
            <select class="sched-repeat" aria-label="How often">${repeatOptions(S.repeatOf(task))}</select>
            <input type="time" value="${escapeHtml(task.time)}" aria-label="Time" />
          </div>
        `;
        row.querySelector('select').addEventListener('change', (e) => {
          task.type = e.target.value;
          if (!task.startDate) task.startDate = today;
          task.onlyDate = task.onlyDate || today;
          task.updatedAt = Date.now();
          saveState();
          render();
          renderTaskManager();
          showToast(`${task.name}: ${S.label(task.type).toLowerCase()}`);
        });
        row.querySelector('input').addEventListener('change', (e) => {
          task.time = e.target.value;
          task.updatedAt = Date.now();
          delete state.alertedForCycle[task.id];
          delete state.nudgedForCycle[task.id];
          saveState();
          render();
        });
        row.querySelector('[data-act="del"]').addEventListener('click', () => {
          if (!window.confirm(`Delete "${task.name}"?`)) return;
          state.tasks = state.tasks.filter((t) => t.id !== task.id);
          if (!state.deletedTaskIds) state.deletedTaskIds = {};
          state.deletedTaskIds[task.id] = Date.now();
          saveState();
          render();
          renderTaskManager();
          showToast(`Deleted ${task.name}`);
        });
        section.appendChild(row);
      }
      els.scheduleEditor.appendChild(section);
    }
  }

  // ── Bottom navigation ──
  let activeView = 'home';
  let activeMoreTab = 'activity';

  function showView(name) {
    if (!['home', 'tasks', 'lists', 'more'].includes(name)) name = 'home';
    const changed = name !== activeView;
    activeView = name;
    document.body.dataset.view = name;
    els.views.forEach((v) => v.classList.toggle('is-active', v.dataset.view === name));
    els.navBtns.forEach((b) => {
      const on = b.dataset.nav === name;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (name === 'tasks') renderTaskManager();
    if (name === 'lists') setListTab(activeListTab);
    if (name === 'more') showMoreTab(activeMoreTab);
    if (name === 'home') render();
    if (changed) playChime('tap');
  }

  function showMoreTab(tab) {
    activeMoreTab = tab;
    els.moreTabs.forEach((b) => b.classList.toggle('active', b.dataset.moreTab === tab));
    ['activity', 'sync', 'settings'].forEach((id) => {
      const pane = document.getElementById(`more-${id}`);
      if (pane) pane.classList.toggle('hidden', id !== tab);
    });
    if (tab === 'activity') renderStatsModal();
    if (tab === 'sync') renderSyncModal();
    if (tab === 'settings') openSettings();
  }

  els.navBtns.forEach((b) => b.addEventListener('click', () => showView(b.dataset.nav)));
  els.moreTabs.forEach((b) => b.addEventListener('click', () => { showMoreTab(b.dataset.moreTab); playChime('tap'); }));
  if (els.tasksAddBtn) els.tasksAddBtn.addEventListener('click', () => openAddTaskModal());

  // ── At home? Tasks show only after the person marks themselves at home ──
  const HOME_RADIUS_M = 150;
  let geoWatchId = null;

  function isAtHome() {
    return Boolean(state.location && state.location.at === 'home');
  }

  function setLocation(at, source = 'manual') {
    const prev = state.location.at;
    state.location.at = at;
    state.location.since = Date.now();
    saveState(true);
    if (prev === at) { render(); return; }
    if (at === 'home') {
      ensureAudioContext();
      playChime('home');
      showToast(source === 'gps' ? 'Welcome home — you’re back' : 'Welcome home');
      if (els.nowCard) {
        els.nowCard.classList.remove('is-arriving');
        void els.nowCard.offsetWidth;
        els.nowCard.classList.add('is-arriving');
        setTimeout(() => els.nowCard.classList.remove('is-arriving'), 900);
      }
      render();
      scheduleNextTaskSound(900);
    } else {
      clearTimeout(nextTaskSoundTimer);
      if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
      playChime('skip');
      showToast(source === 'gps' ? 'You’ve left home — tasks are paused' : 'Tasks paused until you’re home');
      render();
    }
  }

  function renderLocationChip() {
    const home = isAtHome();
    els.locationChip.classList.toggle('is-home', home);
    els.locationChip.classList.toggle('is-away', !home);
    els.locationLabel.textContent = home ? 'At home' : state.location.at === 'out' ? 'Out' : 'Not at home';
  }

  function distanceMeters(a, b) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function handlePosition(pos) {
    const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    const home = state.location.home;
    if (!home) return;
    const d = distanceMeters(here, home);
    if (d <= HOME_RADIUS_M && !isAtHome()) setLocation('home', 'gps');
    else if (d > HOME_RADIUS_M + 80 && isAtHome()) setLocation('out', 'gps');
  }

  function startGeoWatch() {
    if (!('geolocation' in navigator) || geoWatchId !== null) return;
    geoWatchId = navigator.geolocation.watchPosition(handlePosition, () => {}, {
      enableHighAccuracy: false, maximumAge: 60000, timeout: 30000
    });
  }

  function stopGeoWatch() {
    if (geoWatchId !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }

  // Save the current spot as home (asks for location permission once)
  function useThisSpotAsHome(then) {
    if (!('geolocation' in navigator)) {
      showToast('This browser can’t share location — use “I’m home” instead');
      return;
    }
    showToast('Finding this spot…');
    navigator.geolocation.getCurrentPosition((pos) => {
      state.location.home = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 0) };
      state.location.auto = true;
      saveState(true);
      startGeoWatch();
      renderLocationSettings();
      setLocation('home', 'manual');
      showToast('Home saved — Mindy will notice when you’re back');
      if (then) then();
    }, () => {
      showToast('Location not allowed — you can still tap “I’m home”');
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  function renderLocationSettings() {
    const L = state.location;
    const text = L.home
      ? `Home spot saved. ${L.auto ? 'Mindy notices when you arrive or leave.' : 'Automatic check-in is off.'}`
      : 'No home spot saved. Tap “I’m home” when you arrive, or save this spot.';
    if (els.homeLocStatus) els.homeLocStatus.textContent = text;
    if (els.clearHomeSpotBtn) els.clearHomeSpotBtn.classList.toggle('hidden', !L.home);
    if (els.locAuto) els.locAuto.checked = Boolean(L.home && L.auto);
    if (els.locAutoDesc) {
      els.locAutoDesc.textContent = L.home
        ? 'Uses your location on this phone only. Nothing is sent anywhere.'
        : 'Saves where you are now as home. Location stays on this phone.';
    }
  }

  function openLocationModal() {
    renderLocationSettings();
    const home = isAtHome();
    els.locHomeBtn.classList.toggle('hidden', home);
    els.locOutBtn.classList.toggle('hidden', !home);
    els.locationModalSub.textContent = home ? 'You’re marked at home' : 'Home tasks show only when you’re at home';
    els.locationModal.classList.remove('hidden');
  }

  els.locationChip.addEventListener('click', openLocationModal);
  els.closeLocationBtn.addEventListener('click', () => els.locationModal.classList.add('hidden'));
  els.markHomeBtn.addEventListener('click', () => setLocation('home'));
  els.locHomeBtn.addEventListener('click', () => { els.locationModal.classList.add('hidden'); setLocation('home'); });
  els.locOutBtn.addEventListener('click', () => {
    els.locationModal.classList.add('hidden');
    setLocation('out');
    activeListTab = 'carry';
    showView('lists');
  });
  els.awayCarryBtn.addEventListener('click', () => { activeListTab = 'carry'; showView('lists'); });
  els.awayGpsBtn.addEventListener('click', () => useThisSpotAsHome());
  els.locAuto.addEventListener('change', (e) => {
    if (e.target.checked) {
      if (!state.location.home) { useThisSpotAsHome(); return; }
      state.location.auto = true;
      startGeoWatch();
    } else {
      state.location.auto = false;
      stopGeoWatch();
    }
    saveState(true);
    renderLocationSettings();
  });
  if (els.setHomeSpotBtn) els.setHomeSpotBtn.addEventListener('click', () => useThisSpotAsHome());
  if (els.clearHomeSpotBtn) {
    els.clearHomeSpotBtn.addEventListener('click', () => {
      state.location.home = null;
      state.location.auto = false;
      stopGeoWatch();
      saveState(true);
      renderLocationSettings();
      showToast('Home spot forgotten');
    });
  }
  if (state.location.home && state.location.auto) startGeoWatch();

  // Event Listeners
  els.armBtn.addEventListener('click', () => armAudio(false));

  // Auto-resume AudioContext & wake lock on return from iOS sleep / tab switch / tap
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pullCloudState(false);
      if (soundArmed) {
        ensureAudioContext();
        requestWakeLock();
      }
    }
  });
  window.addEventListener('pageshow', () => {
    if (soundArmed) ensureAudioContext();
  });
  document.addEventListener('pointerdown', () => {
    if (soundArmed && audioCtx && audioCtx.state !== 'running') {
      ensureAudioContext();
    }
  }, { passive: true });
  // Tap backdrop outside bottom sheet to dismiss any open modal
  [els.addTaskModal, els.locationModal].forEach((modal) => {
    if (!modal) return;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
  });

  function openAddTaskModal() {
    if (!els.addTaskModal) return;
    const now = new Date();
    const rounded = new Date(Math.ceil(now.getTime() / (15 * 60000)) * (15 * 60000));
    const hh = String(rounded.getHours()).padStart(2, '0');
    const mm = String(rounded.getMinutes()).padStart(2, '0');
    if (els.newTaskName) els.newTaskName.value = '';
    if (els.newTaskTime) els.newTaskTime.value = `${hh}:${mm}`;
    if (els.newTaskRepeat) els.newTaskRepeat.value = 'oneoff';
    els.addTaskModal.classList.remove('hidden');
    if (els.newTaskName) setTimeout(() => els.newTaskName.focus(), 60);
  }

  if (els.addTaskBtn) {
    els.addTaskBtn.addEventListener('click', openAddTaskModal);
  }
  if (els.closeAddTaskBtn) {
    els.closeAddTaskBtn.addEventListener('click', () => els.addTaskModal.classList.add('hidden'));
  }
  if (els.addTaskForm) {
    els.addTaskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = (els.newTaskName ? els.newTaskName.value : '').trim();
      const time = (els.newTaskTime ? els.newTaskTime.value : '').trim();
      if (!name || !time) return;
      const repeat = els.newTaskRepeat ? els.newTaskRepeat.value : 'oneoff';
      const prevFocus = pickFocusTask(new Date());
      state.tasks.push({
        id: 'task_' + Date.now() + Math.random().toString(36).slice(2, 5),
        name,
        emoji: '📌',
        type: repeat,
        onlyDate: getAnchorDay(),
        startDate: getAnchorDay(),
        time,
        hasTimer: false,
        updatedAt: Date.now()
      });
      saveState();
      els.addTaskModal.classList.add('hidden');
      render();
      if (activeView === 'tasks') renderTaskManager();
      showToast(repeat === 'oneoff' ? `Added ${name} • ${time}` : `Added ${name} • ${window.MindySchedule.label(repeat).toLowerCase()} at ${time}`);
      const nextFocus = pickFocusTask(new Date());
      if (nextFocus && (!prevFocus || nextFocus.id !== prevFocus.id)) {
        scheduleNextTaskSound(250);
      }
    });
  }
  if (els.voicePill) {
    els.voicePill.addEventListener('click', toggleVoiceListening);
  }
  els.soundPill.addEventListener('click', () => {
    if (!soundArmed) {
      armAudio(true);
      showToast('Sound on');
    } else if (isQuietHours()) {
      bypassQuiet = true;
      ensureAudioContext();
      playChime('success');
      showToast('Sound on (quiet hours bypassed)');
      render();
    } else {
      soundArmed = false;
      bypassQuiet = false;
      if (window.TaskSoundscape) {
        window.TaskSoundscape.stopTaskSound();
      }
      showToast('Sound muted');
      render();
    }
  });
  els.testSoundBtn.addEventListener('click', () => {
    armAudio(true);
    const focus = pickFocusTask(new Date());
    if (window.TaskSoundscape) {
      setTimeout(() => {
        window.TaskSoundscape.playReverbClockReminder(audioCtx);
      }, 450);
      setTimeout(() => {
        window.TaskSoundscape.playTaskSound(focus ? focus.id : 'bath', 12, audioCtx);
      }, 2800);
    }
    showToast('Testing chime, clock & soundscape');
  });
  els.focusTimerStop.addEventListener('click', stopFocusTimer);
  if (els.signinGmailBtn) els.signinGmailBtn.addEventListener('click', () => signInPlatform('gmail'));
  if (els.fetchGmailBtn) els.fetchGmailBtn.addEventListener('click', () => fetchPlatformOne('gmail'));
  if (els.signinOutlookBtn) els.signinOutlookBtn.addEventListener('click', () => signInPlatform('outlook'));
  if (els.fetchOutlookBtn) els.fetchOutlookBtn.addEventListener('click', () => fetchPlatformOne('outlook'));
  if (els.signinZoomBtn) els.signinZoomBtn.addEventListener('click', () => signInPlatform('zoom'));
  if (els.fetchZoomBtn) els.fetchZoomBtn.addEventListener('click', () => fetchPlatformOne('zoom'));
  if (els.signinIcloudBtn) els.signinIcloudBtn.addEventListener('click', () => signInPlatform('icloud'));
  if (els.fetchIcloudBtn) els.fetchIcloudBtn.addEventListener('click', () => fetchPlatformOne('icloud'));

  if (els.syncAllBtn) {
    els.syncAllBtn.addEventListener('click', () => fetchAllSequential());
  }
  if (els.syncInviteBtn && els.syncInvitePaste) {
    els.syncInviteBtn.addEventListener('click', async () => {
      await parseEmailText(els.syncInvitePaste.value);
      els.syncInvitePaste.value = '';
    });
  }

  els.listTabs.forEach((b) => b.addEventListener('click', () => setListTab(b.dataset.listTab)));
  function submitListItem() {
    const key = activeListKey[activeListTab];
    if (!key) return;
    if (addListItem(key, els.listNameInput.value, els.listNoteInput.value)) {
      els.listNameInput.value = '';
      els.listNoteInput.value = '';
      renderLists();
      els.listNameInput.focus();
    }
  }
  if (els.listAddBtn) {
    els.listAddBtn.addEventListener('click', submitListItem);
    [els.listNameInput, els.listNoteInput].forEach((inp) => inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitListItem(); }
    }));
  }
  if (els.listResetBtn) {
    els.listResetBtn.addEventListener('click', () => {
      const key = activeListKey[activeListTab];
      listItems(key).forEach((i) => { if (i.done) { i.done = false; i.updatedAt = Date.now(); } });
      saveState();
      renderLists();
      showToast('Unticked — ready for next time');
    });
  }
  if (els.groceryAddBtn && els.groceryInput) {
    const addGroc = () => {
      const val = els.groceryInput.value.trim();
      if (!val) return;
      if (!Array.isArray(state.groceries)) state.groceries = [];
      state.groceries.push({ id: 'g_' + Date.now(), name: val, done: false });
      els.groceryInput.value = '';
      saveState();
      renderGroceries();
    };
    els.groceryAddBtn.addEventListener('click', addGroc);
    els.groceryInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addGroc(); });
  }
  if (els.groceryClearBtn) {
    els.groceryClearBtn.addEventListener('click', () => {
      const now = Date.now();
      if (!state.deletedGroceryIds) state.deletedGroceryIds = {};
      state.groceries = (state.groceries || []).filter((g) => {
        if (g.done) {
          state.deletedGroceryIds[g.id] = now;
          return false;
        }
        return true;
      });
      saveState();
      renderGroceries();
    });
  }

  document.querySelectorAll('.stats-tab[data-period]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.stats-tab[data-period]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      activeStatsPeriod = tab.dataset.period || 'week';
      renderStatsModal();
    });
  });

  els.optVoice.addEventListener('change', (e) => {
    state.settings.voiceEnabled = e.target.checked;
    saveState();
  });
  els.optNudge.addEventListener('change', (e) => {
    state.settings.nudgeEnabled = e.target.checked;
    saveState();
  });
  els.optQuiet.addEventListener('change', (e) => {
    state.settings.quietHoursEnabled = e.target.checked;
    saveState();
    render();
  });
  if (els.optCalUrls) {
    els.optCalUrls.addEventListener('change', (e) => {
      state.calendarUrls = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      saveState();
    });
  }
  if (els.syncCalBtn) {
    els.syncCalBtn.addEventListener('click', () => {
      if (els.optCalUrls) {
        state.calendarUrls = els.optCalUrls.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        saveState();
      }
      syncCalendars(true);
    });
  }
  if (els.parseEmailBtn && els.optEmailPaste) {
    els.parseEmailBtn.addEventListener('click', async () => {
      await parseEmailText(els.optEmailPaste.value);
      els.optEmailPaste.value = '';
    });
  }

  if (els.saveSyncCodeBtn && els.optSyncCode) {
    els.saveSyncCodeBtn.addEventListener('click', async () => {
      const next = normalizeSyncCode(els.optSyncCode.value);
      if (!next) {
        showToast('Enter a valid sync code (6+ letters/numbers)');
        return;
      }
      cloudSyncCode = next;
      localStorage.setItem(SYNC_CODE_KEY, cloudSyncCode);
      await pullCloudState(true);
      showToast(`Paired with ${cloudSyncCode}`);
    });
  }
  if (els.copyLaptopUrlBtn) {
    els.copyLaptopUrlBtn.addEventListener('click', async () => {
      const url = `${window.location.origin}/laptop?sync=${encodeURIComponent(cloudSyncCode || '')}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Copied Laptop Dashboard link');
      } catch {
        showToast(url);
      }
    });
  }

  if (els.optGeminiKey) {
    els.optGeminiKey.addEventListener('change', (e) => {
      state.settings.geminiKey = e.target.value.trim();
      saveState();
      showToast('AI Agent key saved');
    });
  }

  els.resetTodayBtn.addEventListener('click', () => {
    const now = Date.now();
    if (!state.unmarkedAt) state.unmarkedAt = {};
    for (const id of Object.keys(state.completions || {})) {
      state.unmarkedAt[id] = now;
    }
    for (const id of Object.keys(state.skips || {})) {
      state.unmarkedAt[id] = now;
    }
    state.completions = {};
    state.skips = {};
    state.snoozedUntil = {};
    state.alertedForCycle = {};
    state.nudgedForCycle = {};
    state.lowEnergyDay = null;
    state.eveningRecapDay = null;
    saveState();
    render();
    showToast('Today reset');
  });

  // Pre-warm iOS Safari speechSynthesis voices list
  if ('speechSynthesis' in window && typeof window.speechSynthesis.addEventListener === 'function') {
    window.speechSynthesis.addEventListener('voiceschanged', () => pickFemaleVoice());
    pickFemaleVoice();
  }

  els.resetAllBtn.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    state = loadState();
    render();
    showView('home');
    showToast('Factory reset complete');
  });

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Mount real-time 3D WebGL diorama reel (module script may finish after app.js)
  function mountMotionWhenReady() {
    if (window.TaskMotion) {
      window.TaskMotion.mount(document.getElementById('task-scene-canvas'));
      const focus = pickFocusTask(new Date());
      window.TaskMotion.setScene(focus ? focus.id : 'all_done');
    } else {
      setTimeout(mountMotionWhenReady, 60);
    }
  }
  mountMotionWhenReady();

  // Tick every 5 seconds and run the smooth RAF marquee. Check the laptop dashboard for changes
  // every 60 seconds while the screen is visible (each check is one Blob read on the free plan);
  // changes made here are pushed straight away, and returning to the app checks at once.
  const CLOUD_PULL_MS = 60 * 1000;
  render();
  pullCloudState(true);
  syncCalendars(false);
  requestAnimationFrame(tickMarquee);
  setInterval(() => {
    const now = new Date();
    render();
    checkAlerts(now);
  }, 5000);
  setInterval(() => {
    if (document.visibilityState === 'visible') pullCloudState(false);
  }, CLOUD_PULL_MS);
  setInterval(() => syncCalendars(false), 10 * 60 * 1000);
})();
