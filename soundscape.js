(() => {
  // Web Audio Engine: Continuous Ambient Bed + 30s Task Soundscape + Reverb Clock Reminder
  // Built for iPhone Safari reliability: playback audioSession, gesture unlock, DynamicsCompressor bus, click-free setTargetAtTime.
  let ctx = null;
  let busNode = null;
  let activeStopFn = null;
  let stopTimer = null;
  let noiseBuffer = null;
  let brownBuffer = null;
  let reverbBuffer = null;

  // Continuous background sound state
  let bgPreset = 'off';
  let bgVolume = 0.55;
  let bgDuckFactor = 1.0;
  let bgDuckTimer = null;
  let bgMasterGain = null;
  let bgStopFn = null;
  let lastBgTarget = -1;

  const PRESET_TRIM = {
    rain: 0.72,
    brown: 0.85,
    ocean: 0.80,
    pad: 0.36
  };

  function setPlaybackAudioSession() {
    // On iOS 17+, Safari mutes Web Audio in Silent Mode unless audioSession.type === 'playback'
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {}
  }

  function ensureContext(externalCtx) {
    setPlaybackAudioSession();
    if (externalCtx && externalCtx !== ctx) {
      ctx = externalCtx;
      busNode = null;
      noiseBuffer = null;
      brownBuffer = null;
      reverbBuffer = null;
    }
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (!ctx) return null;
    if (!busNode) {
      try {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.knee.value = 18;
        comp.ratio.value = 3.5;
        comp.attack.value = 0.006;
        comp.release.value = 0.16;
        const out = ctx.createGain();
        out.gain.value = 1.15;
        comp.connect(out);
        out.connect(ctx.destination);
        busNode = comp;
      } catch {
        busNode = ctx.destination;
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
      // Play a tiny silent buffer synchronously inside the user gesture to guarantee iOS unlock
      const buf = c.createBuffer(1, 1, c.sampleRate);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      src.start(0);
    } catch {}
    if (c.state !== 'running') {
      c.resume().catch(() => {});
    }
    return true;
  }

  function normalizeBuffer(buf, targetPeak = 0.88) {
    const data = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    if (peak > 0.0001) {
      const scale = targetPeak / peak;
      for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
    return buf;
  }

  function getNoiseBuffer() {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = b0 + b1 + b2 + white * 0.14;
    }
    // Gentle loop crossfade to avoid clicks
    const fadeLen = Math.floor(ctx.sampleRate * 0.08);
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      data[i] = data[i] * t + data[len - fadeLen + i] * (1 - t);
    }
    noiseBuffer = normalizeBuffer(buf, 0.9);
    return noiseBuffer;
  }

  function getBrownBuffer() {
    if (brownBuffer && brownBuffer.sampleRate === ctx.sampleRate) return brownBuffer;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.025 * white) / 1.025;
      data[i] = lastOut;
    }
    const fadeLen = Math.floor(ctx.sampleRate * 0.12);
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      data[i] = data[i] * t + data[len - fadeLen + i] * (1 - t);
    }
    brownBuffer = normalizeBuffer(buf, 0.9);
    return brownBuffer;
  }

  function getReverbBuffer(seconds = 2.0) {
    if (reverbBuffer && reverbBuffer.sampleRate === ctx.sampleRate) return reverbBuffer;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
      }
    }
    reverbBuffer = buf;
    return buf;
  }

  function computeBgGain() {
    const trim = PRESET_TRIM[bgPreset] || 0.72;
    return Math.max(0, Math.min(1, bgVolume) * trim * bgDuckFactor);
  }

  function applyBgGain(timeConstant = 0.22, force = false) {
    if (!bgMasterGain || !ctx) return;
    const target = computeBgGain();
    if (!force && Math.abs(target - lastBgTarget) < 0.002) return;
    lastBgTarget = target;
    try {
      bgMasterGain.gain.setTargetAtTime(target, ctx.currentTime, timeConstant);
    } catch {
      try { bgMasterGain.gain.value = target; } catch {}
    }
  }

  function setBackgroundDuck(ducked, restoreAfterMs = 0) {
    clearTimeout(bgDuckTimer);
    bgDuckTimer = null;
    bgDuckFactor = ducked ? 0.42 : 1.0;
    applyBgGain(ducked ? 0.18 : 0.45);
    if (ducked && restoreAfterMs > 0) {
      bgDuckTimer = setTimeout(() => {
        bgDuckFactor = 1.0;
        applyBgGain(0.45);
      }, restoreAfterMs);
    }
  }

  function stopBackgroundSound() {
    clearTimeout(bgDuckTimer);
    bgDuckTimer = null;
    bgDuckFactor = 1.0;
    lastBgTarget = -1;
    if (bgStopFn) {
      const fn = bgStopFn;
      bgStopFn = null;
      bgMasterGain = null;
      bgPreset = 'off';
      try { fn(); } catch {}
    } else {
      bgPreset = 'off';
    }
  }

  function updateBackgroundVolume(volume) {
    bgVolume = Math.max(0, Math.min(1, Number(volume)));
    applyBgGain(0.06, true);
  }

  function setBackgroundSound(preset, volume = bgVolume, externalCtx = null) {
    const cleanPreset = ['rain', 'brown', 'ocean', 'pad'].includes(preset) ? preset : 'off';
    bgVolume = Math.max(0, Math.min(1, Number(volume)));

    if (cleanPreset === 'off') {
      stopBackgroundSound();
      return;
    }
    if (!ensureContext(externalCtx)) return;

    // Keep active preset running without resetting its ramp every 5s
    if (cleanPreset === bgPreset && bgStopFn && bgMasterGain) {
      applyBgGain(0.18);
      return;
    }

    stopBackgroundSound();
    bgPreset = cleanPreset;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.connect(busNode || ctx.destination);
    bgMasterGain = master;
    lastBgTarget = -1;
    applyBgGain(0.32, true);

    const nodes = [];
    let dropTimer = null;
    let alive = true;

    const makeLoopNoise = (buffer, filterType, freq, q = 0.7, gainVal = 0.7) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(freq, now);
      filter.Q.setValueAtTime(q, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gainVal, now);
      src.connect(filter);
      filter.connect(g);
      g.connect(master);
      src.start(now);
      nodes.push(src);
      return { src, filter, g };
    };

    if (cleanPreset === 'rain') {
      // Full, cozy rain bed + soft warmth + sporadic gentle droplets
      makeLoopNoise(getNoiseBuffer(), 'bandpass', 1250, 0.42, 0.95);
      makeLoopNoise(getNoiseBuffer(), 'lowpass', 420, 0.65, 0.55);

      const scheduleDrop = () => {
        if (!alive || !ctx) return;
        dropTimer = setTimeout(() => {
          if (!alive || !ctx) return;
          const t = ctx.currentTime;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          const base = 780 + Math.random() * 620;
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.exponentialRampToValueAtTime(base * 1.4, t + 0.06);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.055, t + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
          osc.connect(g);
          g.connect(master);
          osc.start(t);
          osc.stop(t + 0.1);
          scheduleDrop();
        }, 480 + Math.random() * 820);
      };
      scheduleDrop();
    } else if (cleanPreset === 'brown') {
      // Deep warm Brownian noise for calm focus
      makeLoopNoise(getBrownBuffer(), 'lowpass', 460, 0.5, 1.0);
      makeLoopNoise(getNoiseBuffer(), 'lowpass', 220, 0.7, 0.35);
    } else if (cleanPreset === 'ocean') {
      // Slow breathing coastal surf (~9s wave cycle)
      const body = makeLoopNoise(getNoiseBuffer(), 'lowpass', 540, 0.55, 0.9);
      const foam = makeLoopNoise(getNoiseBuffer(), 'bandpass', 1450, 0.6, 0.32);
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.11, now);
      const lfoBody = ctx.createGain();
      lfoBody.gain.setValueAtTime(340, now);
      const lfoFoam = ctx.createGain();
      lfoFoam.gain.setValueAtTime(580, now);
      lfo.connect(lfoBody);
      lfo.connect(lfoFoam);
      lfoBody.connect(body.filter.frequency);
      lfoFoam.connect(foam.filter.frequency);
      lfo.start(now);
      nodes.push(lfo);
    } else if (cleanPreset === 'pad') {
      // Warm breathing Fmaj7 lo-fi ambient pad
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, now);
      lp.Q.setValueAtTime(0.7, now);
      lp.connect(master);

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(0.08, now);
      lfoGain.gain.setValueAtTime(220, now);
      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);
      lfo.start(now);
      nodes.push(lfo);

      [
        { f: 174.61, type: 'sine', g: 0.28 },
        { f: 220.00, type: 'triangle', g: 0.14 },
        { f: 261.63, type: 'sine', g: 0.20 },
        { f: 329.63, type: 'sine', g: 0.14 },
        { f: 175.15, type: 'sine', g: 0.15 }
      ].forEach((voice) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = voice.type;
        osc.frequency.setValueAtTime(voice.f, now);
        g.gain.setValueAtTime(voice.g, now);
        osc.connect(g);
        g.connect(lp);
        osc.start(now);
        nodes.push(osc);
      });
    }

    bgStopFn = () => {
      alive = false;
      clearTimeout(dropTimer);
      const t = ctx ? ctx.currentTime : 0;
      try {
        master.gain.setTargetAtTime(0, t, 0.12);
      } catch {}
      setTimeout(() => {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
        try { master.disconnect(); } catch {}
      }, 460);
    };
  }

  function stopTaskSound() {
    clearTimeout(stopTimer);
    stopTimer = null;
    if (activeStopFn) {
      const fn = activeStopFn;
      activeStopFn = null;
      try { fn(); } catch {}
    }
    setBackgroundDuck(false);
  }

  function playTaskSound(taskId, durationSec = 30, externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    stopTaskSound();
    setBackgroundDuck(true);

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.setTargetAtTime(0.55, now, 0.35);
    master.connect(busNode || ctx.destination);

    const nodes = [];
    const intervals = [];

    const makeNoise = (filterType, freq, q = 0.8, gainVal = 0.7) => {
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer();
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(freq, now);
      filter.Q.setValueAtTime(q, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gainVal, now);
      src.connect(filter);
      filter.connect(g);
      g.connect(master);
      src.start(now);
      nodes.push(src);
      return { src, filter, g };
    };

    if (taskId === 'bath') {
      makeNoise('bandpass', 1400, 0.52, 0.95);
      makeNoise('lowpass', 520, 0.7, 0.5);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(650 + Math.random() * 550, t);
        osc.frequency.exponentialRampToValueAtTime(1200, t + 0.08);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.12);
      }, 420));
    } else if (taskId === 'laundry') {
      const swish = makeNoise('bandpass', 420, 1.35, 0.85);
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(1.15, now);
      lfoGain.gain.setValueAtTime(240, now);
      lfo.connect(lfoGain);
      lfoGain.connect(swish.filter.frequency);
      lfo.start(now);

      const hum = ctx.createOscillator();
      const humGain = ctx.createGain();
      hum.type = 'triangle';
      hum.frequency.setValueAtTime(98, now);
      humGain.gain.setValueAtTime(0.20, now);
      hum.connect(humGain);
      humGain.connect(master);
      hum.start(now);
      nodes.push(lfo, hum);
    } else if (taskId === 'cook') {
      makeNoise('highpass', 2400, 0.75, 0.55);
      makeNoise('lowpass', 280, 0.85, 0.4);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(180 + Math.random() * 140, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.1);
      }, 280));
    } else if (taskId === 'dishes') {
      makeNoise('bandpass', 1850, 0.68, 0.82);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1400 + Math.random() * 900, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.075, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.19);
      }, 950));
    } else if (taskId === 'plants') {
      makeNoise('bandpass', 950, 0.78, 0.65);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const f = 1900 + Math.random() * 700;
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.28, t + 0.09);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.07, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.15);
      }, 1700));
    } else if (taskId === 'clean_home') {
      const sweep = makeNoise('bandpass', 720, 1.05, 0.78);
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(0.75, now);
      lfoGain.gain.setValueAtTime(420, now);
      lfo.connect(lfoGain);
      lfoGain.connect(sweep.filter.frequency);
      lfo.start(now);
      nodes.push(lfo);
    } else if (taskId === 'parents') {
      [261.63, 329.63, 392.0].forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.14, now);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        nodes.push(osc);
      });
    } else {
      [220, 277.18, 329.63].forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.12, now);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        nodes.push(osc);
      });
    }

    activeStopFn = () => {
      intervals.forEach((id) => clearInterval(id));
      const t = ctx ? ctx.currentTime : 0;
      try { master.gain.setTargetAtTime(0, t, 0.12); } catch {}
      setTimeout(() => {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
        try { master.disconnect(); } catch {}
      }, 420);
    };

    stopTimer = setTimeout(stopTaskSound, durationSec * 1000);
  }

  function playReverbClockReminder(externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    setBackgroundDuck(true, 4600);
    const now = ctx.currentTime;
    const dest = busNode || ctx.destination;

    const convolver = ctx.createConvolver();
    convolver.buffer = getReverbBuffer(2.0);
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.gain.setValueAtTime(0.65, now);
    wet.gain.setValueAtTime(0.85, now);
    dry.connect(dest);
    convolver.connect(wet);
    wet.connect(dest);

    [0, 0.55, 1.1, 1.65].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i % 2 === 0 ? 1150 : 860, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.045);
      g.gain.setValueAtTime(0.36, now + offset);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.06);
      osc.connect(g);
      g.connect(dry);
      g.connect(convolver);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });

    [440, 880, 1318.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + 2.05);
      g.gain.setValueAtTime(0.28 / (idx + 1), now + 2.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.2);
      osc.connect(g);
      g.connect(dry);
      g.connect(convolver);
      osc.start(now + 2.05);
      osc.stop(now + 4.3);
    });
  }

  window.TaskSoundscape = {
    unlockAudio,
    playTaskSound,
    stopTaskSound,
    playReverbClockReminder,
    setBackgroundSound,
    stopBackgroundSound,
    updateBackgroundVolume,
    getBackgroundPreset: () => bgPreset,
    getState: () => ({
      state: ctx ? ctx.state : 'uninitialized',
      preset: bgPreset,
      volume: bgVolume
    })
  };
})();
