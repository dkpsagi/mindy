(() => {
  const STORAGE_KEY = 'adhd_home_anchor_v1';

  const DEFAULT_TASKS = [
    // Default Daily & Home Anchors
    { id: 'bath', name: 'Take a bath', emoji: '🚿', type: 'daily', time: '08:00', hasTimer: false, important: true },
    { id: 'plants', name: 'Water plants', emoji: '🪴', type: 'daily', time: '08:30', hasTimer: false },
    { id: 'laundry', name: 'Clean laundry', emoji: '🧺', type: 'daily', time: '10:00', hasTimer: false },
    { id: 'cook', name: 'Cook food', emoji: '🍳', type: 'daily', time: '13:00', hasTimer: false, important: true },
    { id: 'dishes', name: 'Clean dishes', emoji: '🍽️', type: 'daily', time: '20:30', hasTimer: false },
    { id: 'parents', name: 'Call parents', emoji: '📞', type: 'daily', time: '21:15', hasTimer: false, important: true },
    { id: 'clean_home', name: 'Clean home', emoji: '🧹', type: 'daily', time: '11:00', hasTimer: true }
  ];

  const DEFAULT_STATE = {
    tasks: DEFAULT_TASKS,
    completions: {}, // { [taskId]: "YYYY-MM-DD" (anchor day, resets at 4 AM) }
    skipped: {},     // { [taskId]: "YYYY-MM-DD" (skipped for today, not logged in history) }
    lastDoneTs: {},  // { [taskId]: timestamp_ms }
    historyLog: [],  // [{ date: "YYYY-MM-DD", taskId: string, ts: number }]
    snoozedUntil: {}, // { [taskId]: timestamp_ms }
    alertedForCycle: {}, // { [taskId]: "YYYY-MM-DD" }
    nudgedForCycle: {},  // { [taskId]: "YYYY-MM-DD" }
    brainDump: [],       // [{ text: string, ts: number }]
    groceries: [],       // [{ id: string, name: string, done: boolean }]
    calendarUrls: [],    // ["https://.../basic.ics"]
    connections: {
      gmailIcs: '',
      outlookIcs: '',
      zoomIcs: '',
      icloudIcs: ''
    },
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
  let focusTimerInterval = null;
  let focusTimerRemaining = 0;
  let ambientNodes = null;
  let recognition = null;
  let isRecognizing = false;
  let voiceListening = false;
  let suppressVoiceUntil = 0;
  let voiceDebounceTimer = null;
  let lastHandledCmd = { text: '', ts: 0 };
  let agentHistory = [];
  let showCompleted = false;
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
    settingsBtn: document.getElementById('settings-btn'),
    statsBtn: document.getElementById('stats-btn'),
    syncHubBtn: document.getElementById('sync-hub-btn'),
    syncModal: document.getElementById('sync-modal'),
    closeSyncBtn: document.getElementById('close-sync-btn'),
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
    listsBtn: document.getElementById('lists-btn'),
    listsModal: document.getElementById('lists-modal'),
    closeListsBtn: document.getElementById('close-lists-btn'),
    groceryInput: document.getElementById('grocery-input'),
    groceryAddBtn: document.getElementById('grocery-add-btn'),
    groceryList: document.getElementById('grocery-list'),
    groceryClearBtn: document.getElementById('grocery-clear-btn'),
    statsModal: document.getElementById('stats-modal'),
    closeStatsBtn: document.getElementById('close-stats-btn'),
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
    nowSkipBtn: document.getElementById('now-skip-btn'),
    nowSnoozeBtn: document.getElementById('now-snooze-btn'),
    nowTimerBtn: document.getElementById('now-timer-btn'),
    focusTimerBar: document.getElementById('focus-timer-bar'),
    focusTimerDisplay: document.getElementById('focus-timer-display'),
    focusTimerStop: document.getElementById('focus-timer-stop'),
    timeDrainFill: document.getElementById('time-drain-fill'),
    progressCount: document.getElementById('progress-count'),
    progressRingFg: document.getElementById('progress-ring-fg'),
    listPending: document.getElementById('list-pending'),
    listCompleted: document.getElementById('list-completed'),
    pendingPill: document.getElementById('pending-pill'),
    completedToggle: document.getElementById('completed-toggle'),
    completedToggleLabel: document.getElementById('completed-toggle-label'),
    completedChevron: document.getElementById('completed-chevron'),
    settingsModal: document.getElementById('settings-modal'),
    closeSettingsBtn: document.getElementById('close-settings-btn'),
    optVoice: document.getElementById('opt-voice'),
    optNudge: document.getElementById('opt-nudge'),
    optQuiet: document.getElementById('opt-quiet'),
    optGeminiKey: document.getElementById('opt-gemini-key'),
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
        skipped: parsed.skipped && typeof parsed.skipped === 'object' ? parsed.skipped : {},
        lastDoneTs: parsed.lastDoneTs && typeof parsed.lastDoneTs === 'object' ? parsed.lastDoneTs : {},
        snoozedUntil: parsed.snoozedUntil && typeof parsed.snoozedUntil === 'object' ? parsed.snoozedUntil : {},
        alertedForCycle: parsed.alertedForCycle && typeof parsed.alertedForCycle === 'object' ? parsed.alertedForCycle : {},
        nudgedForCycle: parsed.nudgedForCycle && typeof parsed.nudgedForCycle === 'object' ? parsed.nudgedForCycle : {},
        historyLog: Array.isArray(parsed.historyLog) ? parsed.historyLog : [],
        brainDump: Array.isArray(parsed.brainDump) ? parsed.brainDump : [],
        groceries: Array.isArray(parsed.groceries) ? parsed.groceries : [],
        calendarUrls: Array.isArray(parsed.calendarUrls) ? parsed.calendarUrls : [],
        connections: { ...DEFAULT_STATE.connections, ...(parsed.connections || {}) },
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
      };
      // Sync default task list once to the 7 confirmed defaults while keeping custom tasks & history
      if (merged.defaultsVersion !== 2) {
        const customTasks = (merged.tasks || []).filter((t) => t.type === 'oneoff');
        merged.tasks = [...structuredClone(DEFAULT_TASKS), ...customTasks];
        merged.defaultsVersion = 2;
      }
      return merged;
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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

  function isTaskSkippedToday(task) {
    return state.skipped && state.skipped[task.id] === getAnchorDay();
  }

  function isTaskDueToday(task) {
    const today = getAnchorDay();
    if (isTaskSkippedToday(task)) return false;
    if (isLowEnergyToday() && task.type === 'daily' && !MINIMUM_DAY_IDS.has(task.id)) {
      return false;
    }
    if (task.type === 'oneoff') {
      // Unfinished one-off tasks carry over to the next day until completed
      if (!state.completions[task.id]) return true;
      return state.completions[task.id] === today;
    }
    if (task.type === 'daily') return true;
    const days = daysSinceDone(task);
    return days >= (task.intervalDays || 1);
  }

  function isTaskDoneForCycle(task) {
    const today = getAnchorDay();
    if (task.type === 'daily' || task.type === 'oneoff') {
      return state.completions[task.id] === today;
    }
    // For rotating/weekly, done if completed recently within interval
    return !isTaskDueToday(task);
  }

  function getTaskStatus(task, now = new Date()) {
    if (isTaskDoneForCycle(task)) return 'done';
    if (!isTaskDueToday(task)) return 'upcoming-cycle';

    const snoozeTs = state.snoozedUntil[task.id] || 0;
    if (snoozeTs > now.getTime()) return 'snoozed';

    const dueDate = parseTimeToday(task.time);
    const diffMin = Math.round((now.getTime() - dueDate.getTime()) / 60000);

    if (diffMin >= 15) return 'overdue';
    if (diffMin >= 0) return 'due';
    return 'upcoming';
  }

  // Web Audio Gentle Marimba Chime (No external MP3 required)
  function armAudio() {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioContext();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    soundArmed = true;
    els.armOverlay.classList.add('hidden');
    requestWakeLock();
    playChime('success');
    const focus = pickFocusTask(new Date());
    if (focus && window.TaskSoundscape) {
      window.TaskSoundscape.playTaskSound(focus.id, 30, audioCtx);
    }
    render();
  }

  function playChime(kind = 'alert') {
    if (!soundArmed || !audioCtx) return;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    if (kind !== 'success' && isQuietHours()) return;

    const now = audioCtx.currentTime;
    const notes = kind === 'celebrate'
      ? [523.25, 659.25, 783.99, 1046.5] // C5, E5, G5, C6 festive fanfare
      : kind === 'success'
        ? [523.25, 659.25, 783.99]       // C5, E5, G5 (dopamine chime)
        : [440, 554.37, 659.25];         // A4, C#5, E5 (warm gentle chime)

    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.65);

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
      } else if (act.type === 'skip' && act.taskId) {
        skipTask(act.taskId);
      } else if (act.type === 'uncheck' && act.taskId) {
        unmarkTaskDone(act.taskId);
      } else if (act.type === 'snooze' && act.taskId) {
        snoozeTask(act.taskId, Number(act.minutes) || 15);
      } else if (act.type === 'add_task' && act.name) {
        const now = new Date();
        const fallbackTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        state.tasks.push({
          id: 'custom_' + Date.now(),
          name: act.name,
          emoji: '📌',
          type: 'oneoff',
          onlyDate: getAnchorDay(now),
          time: act.time || fallbackTime,
          hasTimer: false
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
        'Allowed actions: {"type":"mark_done","taskId":"..."}, {"type":"skip","taskId":"..."}, {"type":"uncheck","taskId":"..."}, {"type":"snooze","taskId":"...","minutes":15}, {"type":"add_task","name":"...","time":"HH:MM","type":"oneoff"}, {"type":"reschedule","taskId":"...","time":"HH:MM"}, {"type":"start_timer","minutes":3}, {"type":"stop_timer"}, {"type":"set_low_energy","enabled":true}, {"type":"save_note","text":"..."}, {"type":"clear_notes"}.',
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
        voiceRespond(`${step} I started a gentle three minute timer with background sound.`);
      } else {
        voiceRespond('Nothing pending right now — you are all clear.');
      }
      return;
    }

    // 0d. Important tasks ("important tasks", "priorities", "what matters most")
    if (cmd.includes('important') || cmd.includes('priorit')) {
      if (matchedTask && (cmd.includes('mark') || cmd.includes('make') || cmd.includes('set'))) {
        matchedTask.important = true;
        saveState();
        render();
        voiceRespond(`Marked ${matchedTask.name} as an important task.`);
        return;
      }
      const imp = state.tasks.filter((t) => (t.important || MINIMUM_DAY_IDS.has(t.id)) && !isTaskDoneForCycle(t));
      if (imp.length === 0) {
        voiceRespond('All of your important tasks are already done today!');
      } else {
        voiceRespond(`Your important tasks left are ${imp.map((t) => t.name).join(', ')}.`);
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

    // 3. Skip for today ("skip", "skip laundry", "not today")
    if (cmd.includes('skip') || cmd.includes('not today')) {
      const target = matchedTask || pickFocusTask();
      if (target) {
        skipTask(target.id);
        voiceRespond(`Okay, skipped ${target.name} for today.`);
      } else {
        voiceRespond('No pending task to skip right now.');
      }
      return;
    }

    // 4. Snooze (supports custom minutes like "snooze 30 minutes" or default 15)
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
    if (!soundArmed || isQuietHours() || !window.TaskSoundscape) return;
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
    if (state.skipped) delete state.skipped[taskId];
    clearTimeout(nextTaskSoundTimer);
    if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
    saveState();
    const allCleared = pickFocusTask(new Date()) === null;
    playChime(allCleared ? 'celebrate' : 'success');
    if (els.nowCard) {
      els.nowCard.classList.remove('is-celebrating');
      void els.nowCard.offsetWidth;
      els.nowCard.classList.add('is-celebrating');
      setTimeout(() => els.nowCard.classList.remove('is-celebrating'), 700);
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

  function unmarkTaskDone(taskId) {
    const prevFocus = pickFocusTask(new Date());
    const today = getAnchorDay();
    delete state.completions[taskId];
    delete state.lastDoneTs[taskId];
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

  function skipTask(taskId) {
    const today = getAnchorDay();
    if (!state.skipped) state.skipped = {};
    state.skipped[taskId] = today;
    delete state.snoozedUntil[taskId];
    clearTimeout(nextTaskSoundTimer);
    if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
    saveState();
    const task = state.tasks.find((t) => t.id === taskId);
    if (task) showToast(`Skipped ${task.name} for today`);
    render();
    scheduleNextTaskSound(250);
  }

  function toggleTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (isTaskSkippedToday(task)) {
      const prevFocus = pickFocusTask(new Date());
      delete state.skipped[taskId];
      saveState();
      showToast(`Restored ${task.name}`);
      render();
      const nextFocus = pickFocusTask(new Date());
      if (nextFocus && (!prevFocus || nextFocus.id !== prevFocus.id)) {
        scheduleNextTaskSound(250);
      }
      return;
    }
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

  function startAmbientSound() {
    stopAmbientSound();
    if (!soundArmed || !audioCtx || isQuietHours()) return;
    try {
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.035, audioCtx.currentTime + 1.5);
      gain.connect(audioCtx.destination);

      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(174.61, audioCtx.currentTime); // warm F3
      osc2.frequency.setValueAtTime(261.63, audioCtx.currentTime); // soft C4 fifth
      osc1.connect(gain);
      osc2.connect(gain);
      osc1.start();
      osc2.start();
      ambientNodes = { osc1, osc2, gain };
    } catch {
      ambientNodes = null;
    }
  }

  function stopAmbientSound() {
    if (!ambientNodes) return;
    try {
      const now = audioCtx ? audioCtx.currentTime : 0;
      ambientNodes.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      ambientNodes.osc1.stop(now + 0.45);
      ambientNodes.osc2.stop(now + 0.45);
    } catch {}
    ambientNodes = null;
  }

  function startFocusTimer(minutes = 3) {
    clearInterval(focusTimerInterval);
    focusTimerRemaining = minutes * 60;
    els.focusTimerBar.classList.remove('hidden');
    updateTimerDisplay();
    playChime('alert');
    startAmbientSound();
    focusTimerInterval = setInterval(() => {
      focusTimerRemaining--;
      updateTimerDisplay();
      if (focusTimerRemaining <= 0) {
        clearInterval(focusTimerInterval);
        stopAmbientSound();
        els.focusTimerBar.classList.add('hidden');
        playChime('success');
        speakReminder('Timer complete! Great job getting started.');
        showToast('Timer complete!');
      }
    }, 1000);
  }

  function stopFocusTimer() {
    clearInterval(focusTimerInterval);
    stopAmbientSound();
    els.focusTimerBar.classList.add('hidden');
  }

  function updateTimerDisplay() {
    const m = String(Math.floor(focusTimerRemaining / 60)).padStart(2, '0');
    const s = String(focusTimerRemaining % 60).padStart(2, '0');
    els.focusTimerDisplay.textContent = `${m}:${s}`;
  }

  function checkAlerts(now = new Date()) {
    if (!soundArmed || isQuietHours(now)) return;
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

    // Prioritize overdue -> due -> upcoming -> snoozed, then important -> scheduled time
    const priority = { overdue: 0, due: 1, upcoming: 2, snoozed: 3 };
    pending.sort((a, b) => {
      const sa = priority[getTaskStatus(a, now)];
      const sb = priority[getTaskStatus(b, now)];
      if (sa !== sb) return sa - sb;
      const ia = a.important || MINIMUM_DAY_IDS.has(a.id) ? 0 : 1;
      const ib = b.important || MINIMUM_DAY_IDS.has(b.id) ? 0 : 1;
      if (ia !== ib) return ia - ib;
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

    // Sound & Voice pills
    els.soundPill.className = 'icon-btn ' + (quiet ? 'is-quiet' : soundArmed ? '' : 'is-muted');
    els.soundPill.textContent = quiet ? '🌙' : soundArmed ? '🔊' : '🔇';
    if (els.voicePill) {
      els.voicePill.className = 'pill ' + (voiceListening ? 'pill-listening' : 'pill-muted');
      els.voiceLabel.textContent = voiceListening ? '🎤 Listening' : '🎤 Off';
    }
    if (els.voiceConsole) {
      els.voiceConsole.classList.toggle('hidden', !voiceListening);
    }
    document.body.classList.toggle('voice-first', voiceListening);

    // Focus Hero Card & Running Marquee Banner
    const focus = pickFocusTask(now);
    els.nowCard.classList.remove('state-calm', 'state-due', 'state-overdue', 'state-all-done');
    els.marqueeBanner.classList.remove('state-calm', 'state-due', 'state-overdue', 'state-all-done');

    if (!focus) {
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
      if (els.nowSkipBtn) els.nowSkipBtn.classList.add('hidden');
      els.nowSnoozeBtn.classList.add('hidden');
      els.nowTimerBtn.classList.add('hidden');
    } else {
      const status = getTaskStatus(focus, now);
      const stateClass = status === 'overdue' ? 'state-overdue' : status === 'due' ? 'state-due' : 'state-calm';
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
      const todayKey = getAnchorDay(now);
      const typeLabel = focus.type === 'daily'
        ? 'Daily Anchor'
        : focus.type === 'oneoff'
          ? (focus.onlyDate && focus.onlyDate < todayKey ? `Carried over from ${focus.onlyDate}` : 'Today only')
          : focus.type === 'rotating'
            ? `Every ${focus.intervalDays} days`
            : 'Weekly';
      els.nowSubtitle.textContent = `${typeLabel} • ${focus.time}`;

      els.nowDoneBtn.classList.remove('hidden');
      if (els.nowSkipBtn) els.nowSkipBtn.classList.remove('hidden');
      els.nowSnoozeBtn.classList.remove('hidden');
      els.nowTimerBtn.classList.toggle('hidden', !focus.hasTimer);

      els.nowDoneBtn.onclick = () => markTaskDone(focus.id);
      if (els.nowSkipBtn) els.nowSkipBtn.onclick = () => skipTask(focus.id);
      els.nowSnoozeBtn.onclick = () => snoozeTask(focus.id, 15);
      els.nowTimerBtn.onclick = () => startFocusTimer(25);
    }

    // Daily Progress Ring
    const dailies = state.tasks.filter((t) => t.type === 'daily');
    const dailyDone = dailies.filter((t) => isTaskDoneForCycle(t)).length;
    const pct = dailies.length ? Math.round((dailyDone / dailies.length) * 100) : 0;
    els.progressCount.textContent = `${dailyDone}/${dailies.length}`;
    if (els.progressRingFg) {
      const circumference = 113.1;
      els.progressRingFg.style.strokeDashoffset = circumference - (pct / 100) * circumference;
    }

    // Horizontal Up Next Bar: exclude active focus task (no duplicate!), sorted by scheduled start time
    const focusId = focus ? focus.id : null;
    const pendingTasks = state.tasks
      .filter((t) => !isTaskDoneForCycle(t) && isTaskDueToday(t) && t.id !== focusId)
      .sort((a, b) => a.time.localeCompare(b.time));
    const completedTasks = state.tasks.filter((t) => isTaskDoneForCycle(t) || !isTaskDueToday(t));

    els.pendingPill.textContent = `${pendingTasks.length} next`;
    renderHorizontalBar(els.listPending, pendingTasks, now);

    if (completedTasks.length > 0) {
      els.completedToggle.classList.remove('hidden');
      els.completedToggleLabel.textContent = `Completed / Resting (${completedTasks.length})`;
      els.completedChevron.textContent = showCompleted ? '▴' : '▾';
      els.listCompleted.classList.toggle('hidden', !showCompleted);
      if (showCompleted) renderList(els.listCompleted, completedTasks, now);
    } else {
      els.completedToggle.classList.add('hidden');
      els.listCompleted.classList.add('hidden');
    }
  }

  function renderHorizontalBar(container, tasks, now) {
    container.innerHTML = '';
    if (tasks.length === 0) {
      container.innerHTML = '<div class="setting-desc">No more tasks waiting after this.</div>';
      return;
    }
    for (const task of tasks) {
      const status = getTaskStatus(task, now);
      const chip = document.createElement('div');
      chip.className = 'task-chip' +
        (status === 'due' ? ' is-due' : '') +
        (status === 'overdue' ? ' is-overdue' : '');
      chip.innerHTML = `
        <span class="task-chip-emoji">${escapeHtml(task.emoji)}</span>
        <div class="task-chip-info">
          <div class="task-chip-name">${task.important || MINIMUM_DAY_IDS.has(task.id) ? '★ ' : ''}${escapeHtml(task.name)}</div>
          <div class="task-chip-time">${escapeHtml(task.time)}</div>
        </div>
      `;
      chip.addEventListener('click', () => toggleTask(task.id));
      container.appendChild(chip);
    }
  }

  function renderList(container, tasks, now, activeFocusId = null) {
    container.innerHTML = '';
    for (const task of tasks) {
      const done = isTaskDoneForCycle(task);
      const skipped = isTaskSkippedToday(task);
      const status = getTaskStatus(task, now);
      const isActive = activeFocusId !== null && task.id === activeFocusId;
      const isDimmed = activeFocusId !== null && !isActive && !done && !skipped;
      const item = document.createElement('div');
      item.className = 'task-item' +
        (isActive ? ' is-active' : '') +
        (isDimmed ? ' is-dimmed' : '') +
        (done || skipped ? ' is-done' : '') +
        (status === 'due' ? ' is-due' : '') +
        (status === 'overdue' ? ' is-overdue' : '');

      let meta = `Scheduled ${task.time}`;
      let tag = task.time;

      if (skipped) {
        meta = 'Skipped for today — tap to restore';
        tag = 'Skipped';
      } else if (task.type === 'oneoff') {
        const today = getAnchorDay(now);
        if (done) {
          meta = 'Done today';
          tag = 'Done';
        } else if (task.onlyDate && task.onlyDate < today) {
          meta = `Carried over from ${task.onlyDate}`;
          tag = 'Carry-over';
        } else {
          meta = `Today • ${task.time}`;
        }
      } else if (task.type !== 'daily') {
        const days = daysSinceDone(task);
        if (done) {
          meta = days === 0 ? 'Done today' : `Done ${days}d ago`;
          tag = 'Done';
        } else if (days === Infinity) {
          meta = `Every ${task.intervalDays} days • Never logged`;
          tag = 'Due';
        } else {
          meta = `Last done ${days}d ago (every ${task.intervalDays}d)`;
          tag = 'Due';
        }
      } else if (done) {
        tag = 'Done';
      } else if (status === 'overdue') {
        tag = 'Overdue';
      } else if (status === 'due') {
        tag = 'Now';
      }

      item.innerHTML = `
        <div class="task-check">${done ? '✓' : skipped ? '–' : ''}</div>
        <div class="task-emoji">${escapeHtml(task.emoji)}</div>
        <div class="task-info">
          <div class="task-name">${task.important || MINIMUM_DAY_IDS.has(task.id) ? '★ ' : ''}${escapeHtml(task.name)}</div>
          <div class="task-meta">${escapeHtml(meta)}</div>
        </div>
        <div class="task-tag">${escapeHtml(tag)}</div>
      `;
      item.addEventListener('click', () => toggleTask(task.id));
      container.appendChild(item);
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
      els.statsBreakdown.innerHTML = '<div class="setting-desc">No completed tasks logged for this period yet.</div>';
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'stat-row';
      row.innerHTML = `
        <div class="stat-row-left"><span>${escapeHtml(item.emoji)}</span><span>${escapeHtml(item.name)}</span></div>
        <div class="stat-row-count">${item.count}×</div>
      `;
      els.statsBreakdown.appendChild(row);
    }
  }

  function renderGroceries() {
    if (!els.groceryList) return;
    const list = Array.isArray(state.groceries) ? state.groceries : [];
    els.groceryList.innerHTML = '';
    if (list.length === 0) {
      els.groceryList.innerHTML = '<div class="setting-desc">No items yet — add groceries or say "Add milk to grocery list".</div>';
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
        saveState();
        renderGroceries();
      });
      els.groceryList.appendChild(row);
    }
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
              important: Boolean(ev.important),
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
            important: Boolean(ev.important),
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
          important: true,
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

  function openSettings() {
    els.optVoice.checked = state.settings.voiceEnabled;
    els.optNudge.checked = state.settings.nudgeEnabled;
    els.optQuiet.checked = state.settings.quietHoursEnabled;
    if (els.optGeminiKey) els.optGeminiKey.value = state.settings.geminiKey || '';
    if (els.optCalUrls) els.optCalUrls.value = (state.calendarUrls || []).join('\n');

    els.scheduleEditor.innerHTML = '';
    for (const task of state.tasks) {
      const row = document.createElement('div');
      row.className = 'sched-row';
      row.innerHTML = `
        <label>${escapeHtml(task.emoji)} ${escapeHtml(task.name)}</label>
        <input type="time" value="${escapeHtml(task.time)}" data-id="${escapeHtml(task.id)}" />
      `;
      row.querySelector('input').addEventListener('change', (e) => {
        task.time = e.target.value;
        delete state.alertedForCycle[task.id];
        delete state.nudgedForCycle[task.id];
        saveState();
        render();
      });
      els.scheduleEditor.appendChild(row);
    }
    els.settingsModal.classList.remove('hidden');
  }

  // Event Listeners
  els.armBtn.addEventListener('click', armAudio);
  if (els.completedToggle) {
    els.completedToggle.addEventListener('click', () => {
      showCompleted = !showCompleted;
      render();
    });
  }
  if (els.voicePill) {
    els.voicePill.addEventListener('click', toggleVoiceListening);
  }
  els.soundPill.addEventListener('click', () => {
    if (!soundArmed) {
      armAudio();
    } else {
      soundArmed = false;
      if (window.TaskSoundscape) window.TaskSoundscape.stopTaskSound();
      render();
    }
  });
  els.testSoundBtn.addEventListener('click', () => {
    if (!soundArmed) armAudio();
    const focus = pickFocusTask(new Date());
    if (window.TaskSoundscape) {
      window.TaskSoundscape.playReverbClockReminder(audioCtx);
      setTimeout(() => {
        window.TaskSoundscape.playTaskSound(focus ? focus.id : 'bath', 30, audioCtx);
      }, 2600);
    }
    speakReminder('Testing reverb clock reminder and thirty second task soundscape.');
  });
  els.focusTimerStop.addEventListener('click', stopFocusTimer);
  els.settingsBtn.addEventListener('click', openSettings);
  els.closeSettingsBtn.addEventListener('click', () => els.settingsModal.classList.add('hidden'));

  if (els.syncHubBtn) {
    els.syncHubBtn.addEventListener('click', () => {
      renderSyncModal();
      els.syncModal.classList.remove('hidden');
    });
  }
  if (els.closeSyncBtn) {
    els.closeSyncBtn.addEventListener('click', () => els.syncModal.classList.add('hidden'));
  }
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

  if (els.listsBtn) {
    els.listsBtn.addEventListener('click', () => {
      renderGroceries();
      els.listsModal.classList.remove('hidden');
    });
  }
  if (els.closeListsBtn) {
    els.closeListsBtn.addEventListener('click', () => els.listsModal.classList.add('hidden'));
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
      state.groceries = (state.groceries || []).filter((g) => !g.done);
      saveState();
      renderGroceries();
    });
  }

  if (els.statsBtn) {
    els.statsBtn.addEventListener('click', () => {
      renderStatsModal();
      els.statsModal.classList.remove('hidden');
    });
  }
  if (els.closeStatsBtn) {
    els.closeStatsBtn.addEventListener('click', () => els.statsModal.classList.add('hidden'));
  }
  document.querySelectorAll('.stats-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.stats-tab').forEach((t) => t.classList.remove('active'));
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

  if (els.optGeminiKey) {
    els.optGeminiKey.addEventListener('change', (e) => {
      state.settings.geminiKey = e.target.value.trim();
      saveState();
      showToast('AI Agent key saved');
    });
  }

  els.resetTodayBtn.addEventListener('click', () => {
    state.completions = {};
    state.skipped = {};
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
    els.settingsModal.classList.add('hidden');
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

  // Tick every 5 seconds, run smooth RAF marquee, & auto-sync calendars every 10 min
  render();
  syncCalendars(false);
  requestAnimationFrame(tickMarquee);
  setInterval(() => {
    const now = new Date();
    render();
    checkAlerts(now);
  }, 5000);
  setInterval(() => syncCalendars(false), 10 * 60 * 1000);
})();
