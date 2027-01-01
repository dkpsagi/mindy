(() => {
  // Mindy sound engine (Web Audio, no files).
  // - 30-second task soundscapes built from small synthesized instruments (water, sizzle, birds, plucks…)
  // - UI sounds (done, celebrate, alert, home, skip, tap) that replace the old sine chimes
  // - Reverberant 15-minute clock reminder (tick-tock + bell)
  // Built for iPhone Safari: playback audioSession, gesture unlock, compressor bus, iOS resume.
  let ctx = null;
  let busNode = null;   // everything dry connects here
  let fxSend = null;    // shared reverb send
  let activeStopFn = null;
  let stopTimer = null;
  let noiseBuffer = null;

  function setPlaybackAudioSession() {
    // On iOS 17+, Safari mutes Web Audio in Silent Mode unless audioSession.type === 'playback'
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
  }

  // A small room: early reflections plus a soft, darkening tail
  function buildImpulse(seconds = 2.6) {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    const early = [0.011, 0.019, 0.027, 0.041, 0.053, 0.067];
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / rate;
        const white = Math.random() * 2 - 1;
        const cutoff = 0.55 - 0.45 * Math.min(1, t / seconds); // darker over time
        lp += (white - lp) * cutoff;
        d[i] = lp * Math.pow(1 - i / len, 3.2) * 0.6;
      }
      early.forEach((e, k) => {
        const idx = Math.floor((e + ch * 0.0031) * rate);
        if (idx < len) d[idx] += (k % 2 ? -1 : 1) * (0.5 - k * 0.06);
      });
    }
    return buf;
  }

  function ensureContext(externalCtx) {
    setPlaybackAudioSession();
    if (externalCtx && externalCtx !== ctx) {
      ctx = externalCtx;
      busNode = null;
      fxSend = null;
      noiseBuffer = null;
    }
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (!ctx) return null;
    if (!busNode) {
      try {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.knee.value = 20;
        comp.ratio.value = 3;
        comp.attack.value = 0.005;
        comp.release.value = 0.2;
        const out = ctx.createGain();
        out.gain.value = 1.1;
        comp.connect(out);
        out.connect(ctx.destination);

        const input = ctx.createGain();
        input.connect(comp);

        const verb = ctx.createConvolver();
        verb.buffer = buildImpulse();
        const verbLow = ctx.createBiquadFilter();
        verbLow.type = 'highpass';
        verbLow.frequency.value = 180;
        const wet = ctx.createGain();
        wet.gain.value = 0.55;
        const send = ctx.createGain();
        send.gain.value = 1;
        send.connect(verbLow);
        verbLow.connect(verb);
        verb.connect(wet);
        wet.connect(comp);

        busNode = input;
        fxSend = send;
      } catch {
        busNode = ctx.destination;
        fxSend = null;
      }
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlockAudio(externalCtx = null) {
    const c = ensureContext(externalCtx);
    if (!c) return false;
    try {
      // A tiny silent buffer played inside the user gesture guarantees the iOS unlock
      const buf = c.createBuffer(1, 1, c.sampleRate);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      src.start(0);
    } catch {}
    if (c.state !== 'running') c.resume().catch(() => {});
    return true;
  }

  function getNoiseBuffer() {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffer = buf;
    return buf;
  }

  // ── Building blocks ─────────────────────────────────────────
  const rand = (a, b) => a + Math.random() * (b - a);

  // Output strip: optional pan, dry to `out`, some to the reverb `send`
  function strip(out, send, { pan = 0, wet = 0.2 } = {}) {
    const g = ctx.createGain();
    let head = g;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      head = p;
    }
    head.connect(out);
    if (send && wet > 0) {
      const w = ctx.createGain();
      w.gain.value = wet;
      head.connect(w);
      w.connect(send);
    }
    return g;
  }

  function env(param, t, peak, attack, decay, floor = 0.0001) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(floor, t);
    param.linearRampToValueAtTime(peak, t + attack);
    param.exponentialRampToValueAtTime(floor, t + attack + decay);
  }

  function partials(out, send, t, freq, spec, opts = {}) {
    const { gain = 0.2, decay = 1.2, pan = 0, wet = 0.25, attack = 0.004 } = opts;
    const s = strip(out, send, { pan, wet });
    spec.forEach(([ratio, amp, decMul]) => {
      const f = freq * ratio;
      if (f > ctx.sampleRate / 2.2) return;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * (1 + rand(-0.0015, 0.0015)), t);
      const g = ctx.createGain();
      env(g.gain, t, gain * amp, attack, decay * decMul);
      o.connect(g);
      g.connect(s);
      o.start(t);
      o.stop(t + attack + decay * decMul + 0.05);
    });
  }

  // Wooden marimba: strong fundamental, 4th and ~10th partials, soft mallet click
  function marimba(out, send, t, freq, opts = {}) {
    partials(out, send, t, freq, [[1, 1, 1], [3.93, 0.22, 0.35], [9.8, 0.05, 0.15]], { decay: 0.7, ...opts });
    noiseHit(out, send, t, { type: 'bandpass', freq: 2600, q: 1.4, dur: 0.012, gain: (opts.gain || 0.2) * 0.35, pan: opts.pan || 0, wet: 0 });
  }

  // Bell: inharmonic partials with long shimmer
  function bell(out, send, t, freq, opts = {}) {
    partials(out, send, t, freq, [[1, 1, 1], [2.0, 0.42, 0.8], [2.76, 0.3, 0.6], [5.4, 0.14, 0.35], [8.93, 0.06, 0.2]], { decay: 2.2, wet: 0.45, ...opts });
  }

  // Warm plucked string: bright attack that mellows quickly
  function pluck(out, send, t, freq, opts = {}) {
    const { gain = 0.16, decay = 1.4, pan = 0, wet = 0.28 } = opts;
    const s = strip(out, send, { pan, wet });
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(Math.min(9000, freq * 9), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.5), t + decay * 0.6);
    lp.connect(s);
    [['triangle', 1, 1], ['sawtooth', 1.003, 0.35]].forEach(([type, det, amp]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq * det, t);
      const g = ctx.createGain();
      env(g.gain, t, gain * amp, 0.003, decay);
      o.connect(g);
      g.connect(lp);
      o.start(t);
      o.stop(t + decay + 0.05);
    });
  }

  function noiseHit(out, send, t, opts = {}) {
    const { type = 'bandpass', freq = 1200, toFreq = null, q = 1, dur = 0.1, attack = 0.002, gain = 0.2, pan = 0, wet = 0.15 } = opts;
    const s = strip(out, send, { pan, wet });
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (toFreq) f.frequency.exponentialRampToValueAtTime(toFreq, t + attack + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    env(g.gain, t, gain, attack, dur);
    src.connect(f);
    f.connect(g);
    g.connect(s);
    const offset = Math.random() * 2;
    src.start(t, offset);
    src.stop(t + attack + dur + 0.05);
  }

  // Water droplet: a fast upward pitch glide
  function droplet(out, send, t, opts = {}) {
    const { gain = 0.12, pan = rand(-0.7, 0.7) } = opts;
    const s = strip(out, send, { pan, wet: 0.35 });
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = rand(500, 900);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * rand(2.2, 3.2), t + 0.045);
    const g = ctx.createGain();
    env(g.gain, t, gain, 0.002, 0.07);
    o.connect(g);
    g.connect(s);
    o.start(t);
    o.stop(t + 0.1);
  }

  // Soft simmer bubble
  function bubble(out, send, t, opts = {}) {
    const { gain = 0.1, pan = rand(-0.4, 0.4) } = opts;
    const s = strip(out, send, { pan, wet: 0.2 });
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = rand(120, 220);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 2.4, t + 0.09);
    const g = ctx.createGain();
    env(g.gain, t, gain, 0.01, 0.1);
    o.connect(g);
    g.connect(s);
    o.start(t);
    o.stop(t + 0.14);
  }

  // Small bird: 2–5 quick frequency-modulated syllables
  function chirp(out, send, t, opts = {}) {
    const { gain = 0.06, pan = rand(-0.8, 0.8) } = opts;
    const s = strip(out, send, { pan, wet: 0.45 });
    const n = 2 + Math.floor(Math.random() * 4);
    const base = rand(2800, 4200);
    for (let i = 0; i < n; i++) {
      const st = t + i * rand(0.07, 0.11);
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base * rand(0.9, 1.05), st);
      o.frequency.exponentialRampToValueAtTime(base * rand(1.2, 1.45), st + 0.035);
      o.frequency.exponentialRampToValueAtTime(base * rand(0.85, 1.0), st + 0.06);
      const fm = ctx.createOscillator();
      fm.frequency.value = rand(35, 60);
      const fmg = ctx.createGain();
      fmg.gain.value = base * 0.04;
      fm.connect(fmg);
      fmg.connect(o.frequency);
      const g = ctx.createGain();
      env(g.gain, st, gain, 0.006, 0.055);
      o.connect(g);
      g.connect(s);
      o.start(st);
      fm.start(st);
      o.stop(st + 0.08);
      fm.stop(st + 0.08);
    }
  }

  // Looping noise bed through a filter; returns nodes for modulation
  function noiseBed(out, send, t, { type = 'bandpass', freq = 1000, q = 0.7, gain = 0.2, pan = 0, wet = 0.15 } = {}) {
    const s = strip(out, send, { pan, wet });
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer();
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    src.connect(f);
    f.connect(g);
    g.connect(s);
    src.start(t, Math.random() * 2);
    return { src, f, g };
  }

  // Look-ahead scheduler: steady timing even when timers jitter
  function scheduler() {
    const jobs = [];
    const id = setInterval(() => {
      if (!ctx) return;
      const horizon = ctx.currentTime + 0.3;
      for (const j of jobs) {
        while (j.next < horizon && j.next < j.end) {
          try { j.fn(j.next); } catch {}
          j.next += j.gap();
        }
      }
    }, 80);
    return {
      add(fn, gap, start, end) { jobs.push({ fn, gap, next: start, end }); },
      stop() { clearInterval(id); }
    };
  }

  const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12); // MIDI → Hz

  // ── Task soundscapes ───────────────────────────────────────
  function stopTaskSound() {
    clearTimeout(stopTimer);
    stopTimer = null;
    if (activeStopFn) {
      const fn = activeStopFn;
      activeStopFn = null;
      try { fn(); } catch {}
    }
  }

  function playTaskSound(taskId, durationSec = 30, externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    stopTaskSound();

    const now = ctx.currentTime + 0.05;
    const end = now + durationSec;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.75, now + 1.4);
    master.gain.setValueAtTime(0.75, Math.max(now + 1.5, end - 1.8));
    master.gain.exponentialRampToValueAtTime(0.0001, end);
    master.connect(busNode || ctx.destination);
    // Reverb for this soundscape goes through its own wet bus so it fades with the dry sound
    const wetBus = ctx.createGain();
    wetBus.gain.setValueAtTime(0.0001, now);
    wetBus.gain.exponentialRampToValueAtTime(1, now + 1.4);
    wetBus.gain.setValueAtTime(1, Math.max(now + 1.5, end - 1.8));
    wetBus.gain.exponentialRampToValueAtTime(0.0001, end);
    if (fxSend) wetBus.connect(fxSend);

    const beds = [];
    const sched = scheduler();
    const out = master;
    const fx = wetBus;

    if (taskId === 'bath') {
      // Shower spray (left + right layers that breathe) and droplets
      const spray = noiseBed(out, fx, now, { type: 'bandpass', freq: 2600, q: 0.45, gain: 0.22, pan: -0.35, wet: 0.2 });
      const body = noiseBed(out, fx, now, { type: 'bandpass', freq: 850, q: 0.55, gain: 0.2, pan: 0.35, wet: 0.2 });
      beds.push(spray, body);
      sched.add((t) => {
        spray.g.gain.setTargetAtTime(rand(0.15, 0.27), t, 0.25);
        body.g.gain.setTargetAtTime(rand(0.14, 0.24), t, 0.3);
        spray.f.frequency.setTargetAtTime(rand(2200, 3100), t, 0.4);
      }, () => rand(0.4, 0.8), now, end);
      sched.add((t) => droplet(out, fx, t, { gain: rand(0.05, 0.11) }), () => rand(0.12, 0.55), now + 0.6, end - 1);
    } else if (taskId === 'cook') {
      // Pan sizzle with crackles, a low simmer and bubbles
      const sizzle = noiseBed(out, fx, now, { type: 'highpass', freq: 3200, q: 0.6, gain: 0.08, wet: 0.08 });
      const simmer = noiseBed(out, fx, now, { type: 'lowpass', freq: 320, q: 0.8, gain: 0.14, wet: 0.05 });
      beds.push(sizzle, simmer);
      sched.add((t) => noiseHit(out, fx, t, { type: 'highpass', freq: rand(3500, 6500), q: 0.8, dur: rand(0.004, 0.012), gain: rand(0.08, 0.22), pan: rand(-0.6, 0.6), wet: 0.05 }), () => rand(0.02, 0.07), now + 0.3, end - 0.5);
      sched.add((t) => sizzle.g.gain.setTargetAtTime(rand(0.05, 0.11), t, 0.2), () => rand(0.3, 0.7), now, end);
      sched.add((t) => bubble(out, fx, t), () => rand(0.25, 0.8), now + 1, end - 1);
    } else if (taskId === 'laundry') {
      // Tumbling drum: slosh with swing, motor hum and soft thumps
      const slosh = noiseBed(out, fx, now, { type: 'bandpass', freq: 520, q: 1.1, gain: 0.2, wet: 0.12 });
      beds.push(slosh);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.85;
      const lfoF = ctx.createGain();
      lfoF.gain.value = 260;
      const lfoA = ctx.createGain();
      lfoA.gain.value = 0.09;
      lfo.connect(lfoF);
      lfoF.connect(slosh.f.frequency);
      lfo.connect(lfoA);
      lfoA.connect(slosh.g.gain);
      lfo.start(now);
      beds.push({ src: lfo });
      const humLp = ctx.createBiquadFilter();
      humLp.type = 'lowpass';
      humLp.frequency.value = 260;
      humLp.connect(strip(out, fx, { wet: 0 }));
      [98, 98.7].forEach((f) => {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = 0.05;
        o.connect(g);
        g.connect(humLp);
        o.start(now);
        beds.push({ src: o });
      });
      sched.add((t) => {
        const s = strip(out, fx, { pan: rand(-0.3, 0.3), wet: 0.1 });
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(rand(70, 90), t);
        o.frequency.exponentialRampToValueAtTime(42, t + 0.22);
        const g = ctx.createGain();
        env(g.gain, t, rand(0.12, 0.2), 0.01, 0.24);
        o.connect(g);
        g.connect(s);
        o.start(t);
        o.stop(t + 0.3);
      }, () => rand(0.9, 1.4), now + 0.8, end - 1);
    } else if (taskId === 'dishes') {
      // Running tap and gentle ceramic clinks
      const tap = noiseBed(out, fx, now, { type: 'bandpass', freq: 1900, q: 0.7, gain: 0.18, pan: -0.15, wet: 0.2 });
      const sink = noiseBed(out, fx, now, { type: 'lowpass', freq: 650, q: 0.6, gain: 0.1, pan: 0.15, wet: 0.2 });
      beds.push(tap, sink);
      sched.add((t) => tap.g.gain.setTargetAtTime(rand(0.13, 0.21), t, 0.3), () => rand(0.5, 1), now, end);
      sched.add((t) => bell(out, fx, t, rand(1700, 3100), { gain: rand(0.04, 0.07), decay: 0.45, pan: rand(-0.6, 0.6), wet: 0.35 }), () => rand(0.7, 2.2), now + 1, end - 1);
    } else if (taskId === 'plants') {
      // Watering-can pour that gurgles a little, with birds outside
      const pour = noiseBed(out, fx, now, { type: 'bandpass', freq: 1100, q: 1.3, gain: 0.16, wet: 0.2 });
      beds.push(pour);
      sched.add((t) => pour.f.frequency.setTargetAtTime(rand(900, 1350), t, 0.08), () => rand(0.12, 0.3), now, end);
      sched.add((t) => chirp(out, fx, t), () => rand(1.4, 3.8), now + 1.2, end - 1);
      sched.add((t) => droplet(out, fx, t, { gain: 0.05 }), () => rand(0.6, 1.6), now + 2, end - 1);
    } else if (taskId === 'clean_home') {
      // Broom strokes, alternating sides
      let side = 1;
      sched.add((t) => {
        side = -side;
        noiseHit(out, fx, t, { type: 'bandpass', freq: 1700, toFreq: 800, q: 0.9, dur: rand(0.32, 0.46), attack: 0.1, gain: rand(0.2, 0.28), pan: side * 0.45, wet: 0.15 });
      }, () => rand(0.85, 1.25), now + 0.4, end - 0.8);
    } else if (taskId === 'parents') {
      // Warm, unhurried picked guitar: C – Am – F – G
      const chords = [[60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67]];
      const pattern = [0, 2, 1, 3, 2, 1];
      let step = 0;
      sched.add((t) => {
        const chord = chords[Math.floor(step / pattern.length) % chords.length];
        const idx = pattern[step % pattern.length];
        pluck(out, fx, t, NOTE(chord[idx]), { gain: idx === 0 ? 0.13 : 0.1, decay: 1.6, pan: (idx - 1.5) * 0.25 });
        if (step % pattern.length === 0) pluck(out, fx, t, NOTE(chord[0] - 12), { gain: 0.1, decay: 2.2 });
        step++;
      }, () => 0.36, now + 0.2, end - 1.2);
    } else {
      // Calm focus melody on a soft pentatonic, a note every so often
      const scale = [57, 60, 62, 64, 67, 69, 72, 74];
      let last = 3;
      sched.add((t) => {
        last = Math.max(0, Math.min(scale.length - 1, last + Math.round(rand(-2, 2))));
        marimba(out, fx, t, NOTE(scale[last]), { gain: 0.11, decay: 1.1, pan: rand(-0.3, 0.3), wet: 0.4 });
        if (Math.random() < 0.25) pluck(out, fx, t, NOTE(scale[last] - 12), { gain: 0.07, decay: 2 });
      }, () => rand(0.55, 1.1), now + 0.3, end - 1.5);
    }

    activeStopFn = () => {
      sched.stop();
      const t = ctx ? ctx.currentTime : 0;
      try {
        master.gain.cancelScheduledValues(t);
        master.gain.setTargetAtTime(0.0001, t, 0.18);
        wetBus.gain.cancelScheduledValues(t);
        wetBus.gain.setTargetAtTime(0.0001, t, 0.3);
      } catch {}
      setTimeout(() => {
        beds.forEach((b) => { try { b.src.stop(); } catch {} });
        try { master.disconnect(); wetBus.disconnect(); } catch {}
      }, 1400);
    };

    stopTimer = setTimeout(stopTaskSound, durationSec * 1000 + 200);
  }

  // ── UI sounds ──────────────────────────────────────────────
  function playUiSound(kind = 'success', externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    const t = ctx.currentTime + 0.02;
    const out = busNode || ctx.destination;
    const fx = fxSend;
    if (kind === 'success') {
      [76, 79, 84].forEach((n, i) => marimba(out, fx, t + i * 0.085, NOTE(n), { gain: 0.2 - i * 0.02, pan: -0.2 + i * 0.2, wet: 0.3 }));
    } else if (kind === 'celebrate') {
      [72, 76, 79, 84, 88].forEach((n, i) => marimba(out, fx, t + i * 0.09, NOTE(n), { gain: 0.19, pan: -0.4 + i * 0.2, wet: 0.35 }));
      bell(out, fx, t + 0.5, NOTE(96), { gain: 0.05, decay: 2.6, wet: 0.6 });
      noiseHit(out, fx, t + 0.35, { type: 'highpass', freq: 7000, q: 0.5, dur: 0.7, attack: 0.3, gain: 0.03, wet: 0.5 });
    } else if (kind === 'alert') {
      bell(out, fx, t, NOTE(79), { gain: 0.14, decay: 1.8 });
      bell(out, fx, t + 0.32, NOTE(84), { gain: 0.12, decay: 2.2 });
    } else if (kind === 'home') {
      [48, 60, 64, 67, 72].forEach((n, i) => pluck(out, fx, t + i * 0.045, NOTE(n), { gain: i ? 0.11 : 0.12, decay: 2.2, pan: -0.3 + i * 0.15 }));
      bell(out, fx, t + 0.28, NOTE(88), { gain: 0.045, decay: 2.4, wet: 0.55 });
    } else if (kind === 'skip') {
      marimba(out, fx, t, NOTE(79), { gain: 0.1, decay: 0.5 });
      marimba(out, fx, t + 0.1, NOTE(74), { gain: 0.09, decay: 0.7 });
    } else if (kind === 'tap') {
      noiseHit(out, fx, t, { type: 'bandpass', freq: 3200, q: 2.5, dur: 0.008, gain: 0.05, wet: 0 });
    }
  }

  // ── 15-minute clock reminder: tick-tock, then a bell ─────────
  function playReverbClockReminder(externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    const t0 = ctx.currentTime + 0.05;
    const out = busNode || ctx.destination;
    for (let i = 0; i < 6; i++) {
      const t = t0 + i * 0.5;
      const tick = i % 2 === 0;
      noiseHit(out, fxSend, t, { type: 'bandpass', freq: tick ? 3400 : 2400, q: 6, dur: 0.018, gain: 0.35, pan: tick ? -0.15 : 0.15, wet: 0.45 });
      partials(out, fxSend, t, tick ? 1650 : 1180, [[1, 1, 1], [2.3, 0.4, 0.6]], { gain: 0.06, decay: 0.06, pan: tick ? -0.15 : 0.15, wet: 0.45 });
    }
    bell(out, fxSend, t0 + 3.1, NOTE(81), { gain: 0.16, decay: 3.2, wet: 0.6 });
    bell(out, fxSend, t0 + 3.1, NOTE(88), { gain: 0.07, decay: 2.6, wet: 0.6 });
  }

  window.TaskSoundscape = {
    unlockAudio,
    playTaskSound,
    stopTaskSound,
    playUiSound,
    playReverbClockReminder,
    getState: () => ({ state: ctx ? ctx.state : 'uninitialized' })
  };
})();
