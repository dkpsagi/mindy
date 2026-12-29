(() => {
  // Web Audio Continuous Ambient Background Soundscape + 30s Task Soundscape + Reverberant Clock Reminder
  let ctx = null;
  let activeStopFn = null;
  let stopTimer = null;
  let noiseBuffer = null;
  let brownBuffer = null;
  let reverbBuffer = null;

  // Continuous background ambient bed state
  let bgPreset = 'off';
  let bgVolume = 0.35;
  let bgDuckFactor = 1.0;
  let bgDuckTimer = null;
  let bgMasterGain = null;
  let bgStopFn = null;

  function ensureContext(externalCtx) {
    if (externalCtx) ctx = externalCtx;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function getNoiseBuffer() {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Soft pink-ish noise for natural rain / water / air / sizzle
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.12) * 0.45;
    }
    noiseBuffer = buf;
    return buf;
  }

  function getBrownBuffer() {
    if (brownBuffer && brownBuffer.sampleRate === ctx.sampleRate) return brownBuffer;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = lastOut * 2.8;
    }
    // Gentle linear crossfade across loop boundary to prevent seam clicks
    const fadeLen = Math.floor(ctx.sampleRate * 0.12);
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      data[i] = data[i] * t + data[len - fadeLen + i] * (1 - t);
    }
    brownBuffer = buf;
    return buf;
  }

  function getReverbBuffer(seconds = 2.2) {
    if (reverbBuffer && reverbBuffer.sampleRate === ctx.sampleRate) return reverbBuffer;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.6);
        data[i] = (Math.random() * 2 - 1) * decay;
      }
    }
    reverbBuffer = buf;
    return buf;
  }

  function computeBgGain() {
    return Math.max(0.0001, Math.min(1, bgVolume) * 0.28 * bgDuckFactor);
  }

  function applyBgGain(rampSec = 0.25) {
    if (!bgMasterGain || !ctx) return;
    const now = ctx.currentTime;
    try {
      bgMasterGain.gain.cancelScheduledValues(now);
      bgMasterGain.gain.setValueAtTime(Math.max(0.0001, bgMasterGain.gain.value), now);
      bgMasterGain.gain.exponentialRampToValueAtTime(computeBgGain(), now + rampSec);
    } catch {}
  }

  function setBackgroundDuck(ducked, restoreAfterMs = 0) {
    clearTimeout(bgDuckTimer);
    bgDuckTimer = null;
    bgDuckFactor = ducked ? 0.22 : 1.0;
    applyBgGain(ducked ? 0.35 : 0.9);
    if (ducked && restoreAfterMs > 0) {
      bgDuckTimer = setTimeout(() => {
        bgDuckFactor = 1.0;
        applyBgGain(0.9);
      }, restoreAfterMs);
    }
  }

  function stopBackgroundSound() {
    clearTimeout(bgDuckTimer);
    bgDuckTimer = null;
    bgDuckFactor = 1.0;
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
    applyBgGain(0.12);
  }

  function setBackgroundSound(preset, volume = bgVolume, externalCtx = null) {
    const cleanPreset = ['rain', 'brown', 'ocean', 'pad'].includes(preset) ? preset : 'off';
    bgVolume = Math.max(0, Math.min(1, Number(volume)));

    if (cleanPreset === 'off') {
      stopBackgroundSound();
      return;
    }

    if (!ensureContext(externalCtx)) return;

    // If same preset is already playing, smoothly update volume without restarting
    if (cleanPreset === bgPreset && bgStopFn && bgMasterGain) {
      applyBgGain(0.18);
      return;
    }

    stopBackgroundSound();
    bgPreset = cleanPreset;

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(computeBgGain(), now + 1.4);
    master.connect(ctx.destination);
    bgMasterGain = master;

    const nodes = [];
    let dropTimer = null;
    let alive = true;

    const makeLoopNoise = (buffer, filterType, freq, q = 0.8, gainVal = 0.6) => {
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
      // Soft window rain bed + warm low body + organic sporadic droplet plinks
      makeLoopNoise(getNoiseBuffer(), 'bandpass', 1180, 0.45, 0.92);
      makeLoopNoise(getNoiseBuffer(), 'lowpass', 380, 0.65, 0.52);

      const scheduleDrop = () => {
        if (!alive || !ctx) return;
        const delay = 520 + Math.random() * 880;
        dropTimer = setTimeout(() => {
          if (!alive || !ctx) return;
          const t = ctx.currentTime;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          const base = 760 + Math.random() * 640;
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.exponentialRampToValueAtTime(base * 1.45, t + 0.065);
          g.gain.setValueAtTime(0.024, t);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
          osc.connect(g);
          g.connect(master);
          osc.start(t);
          osc.stop(t + 0.1);
          scheduleDrop();
        }, delay);
      };
      scheduleDrop();
    } else if (cleanPreset === 'brown') {
      // Deep soothing Brownian noise ideal for ADHD focus & masking room noise
      makeLoopNoise(getBrownBuffer(), 'lowpass', 420, 0.5, 1.15);
      makeLoopNoise(getNoiseBuffer(), 'lowpass', 180, 0.7, 0.35);
    } else if (cleanPreset === 'ocean') {
      // Slow breathing coastal surf (~9s wave cycle)
      const body = makeLoopNoise(getNoiseBuffer(), 'lowpass', 480, 0.55, 0.85);
      const foam = makeLoopNoise(getNoiseBuffer(), 'bandpass', 1350, 0.6, 0.28);

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.11, now);
      const lfoBody = ctx.createGain();
      lfoBody.gain.setValueAtTime(300, now);
      const lfoFoam = ctx.createGain();
      lfoFoam.gain.setValueAtTime(520, now);
      lfo.connect(lfoBody);
      lfo.connect(lfoFoam);
      lfoBody.connect(body.filter.frequency);
      lfoFoam.connect(foam.filter.frequency);
      lfo.start(now);
      nodes.push(lfo);
    } else if (cleanPreset === 'pad') {
      // Warm breathing Fmaj7 lo-fi harmonic drone
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(620, now);
      lp.Q.setValueAtTime(0.7, now);
      lp.connect(master);

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(0.08, now);
      lfoGain.gain.setValueAtTime(210, now);
      lfo.connect(lfoGain);
      lfoGain.connect(lp.frequency);
      lfo.start(now);
      nodes.push(lfo);

      [
        { f: 174.61, type: 'sine', g: 0.22 },     // F3
        { f: 220.00, type: 'triangle', g: 0.11 }, // A3
        { f: 261.63, type: 'sine', g: 0.16 },     // C4
        { f: 329.63, type: 'sine', g: 0.10 },     // E4
        { f: 175.10, type: 'sine', g: 0.12 }      // subtle warm detune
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
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
        master.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      } catch {}
      setTimeout(() => {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
      }, 520);
    };
  }

  function stopTaskSound() {
    clearTimeout(stopTimer);
    stopTimer = null;
    if (activeStopFn) {
      try { activeStopFn(); } catch {}
      activeStopFn = null;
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
    master.gain.exponentialRampToValueAtTime(0.24, now + 1.2);
    master.gain.setValueAtTime(0.24, now + Math.max(2, durationSec - 2));
    master.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    master.connect(ctx.destination);

    const nodes = [];
    const intervals = [];

    const makeNoise = (filterType, freq, q = 1.0, gainVal = 0.6) => {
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
      // Flowing shower water + soft droplet plinks
      makeNoise('bandpass', 1400, 0.55, 0.95);
      makeNoise('lowpass', 520, 0.7, 0.45);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(650 + Math.random() * 550, t);
        osc.frequency.exponentialRampToValueAtTime(1200, t + 0.08);
        g.gain.setValueAtTime(0.05, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.12);
      }, 420));
    } else if (taskId === 'laundry') {
      // Rotating working washing machine: rhythmic drum slosh + low motor hum
      const swish = makeNoise('bandpass', 420, 1.4, 0.75);
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(1.15, now); // ~70 RPM rhythmic rotation
      lfoGain.gain.setValueAtTime(240, now);
      lfo.connect(lfoGain);
      lfoGain.connect(swish.filter.frequency);
      lfo.start(now);

      const hum = ctx.createOscillator();
      const humGain = ctx.createGain();
      hum.type = 'triangle';
      hum.frequency.setValueAtTime(98, now);
      humGain.gain.setValueAtTime(0.16, now);
      hum.connect(humGain);
      humGain.connect(master);
      hum.start(now);
      nodes.push(lfo, hum);
    } else if (taskId === 'cook') {
      // Cozy pan sizzle + warm simmering pot
      makeNoise('highpass', 2400, 0.8, 0.45);
      makeNoise('lowpass', 260, 0.9, 0.35);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(180 + Math.random() * 140, t);
        g.gain.setValueAtTime(0.06, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.1);
      }, 280));
    } else if (taskId === 'dishes') {
      // Bright tap rinse + gentle ceramic sparkle clinks
      makeNoise('bandpass', 1850, 0.7, 0.75);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1400 + Math.random() * 900, t);
        g.gain.setValueAtTime(0.04, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.19);
      }, 950));
    } else if (taskId === 'plants') {
      // Gentle watering pour + soft garden bird chirps
      makeNoise('bandpass', 950, 0.8, 0.55);
      intervals.push(setInterval(() => {
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const f = 1900 + Math.random() * 700;
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.28, t + 0.09);
        g.gain.setValueAtTime(0.045, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.15);
      }, 1700));
    } else if (taskId === 'clean_home') {
      // Rhythmic sweeping whoosh
      const sweep = makeNoise('bandpass', 720, 1.1, 0.65);
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(0.75, now);
      lfoGain.gain.setValueAtTime(420, now);
      lfo.connect(lfoGain);
      lfoGain.connect(sweep.filter.frequency);
      lfo.start(now);
      nodes.push(lfo);
    } else if (taskId === 'parents') {
      // Warm gentle acoustic pad + soft pulse
      [261.63, 329.63, 392.0].forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.11, now);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        nodes.push(osc);
      });
    } else {
      // Focus / Meeting / Custom calm warm chord
      [220, 277.18, 329.63].forEach((freq) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.09, now);
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        nodes.push(osc);
      });
    }

    activeStopFn = () => {
      intervals.forEach((id) => clearInterval(id));
      const t = ctx ? ctx.currentTime : 0;
      try {
        master.gain.cancelScheduledValues(t);
        master.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      } catch {}
      setTimeout(() => {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
      }, 400);
    };

    stopTimer = setTimeout(stopTaskSound, durationSec * 1000);
  }

  // Reverberant Clock Sound ("tick-tock + hall-reverb clock chime") for unpicked tasks
  function playReverbClockReminder(externalCtx = null) {
    if (!ensureContext(externalCtx)) return;
    setBackgroundDuck(true, 4600);
    const now = ctx.currentTime;

    const convolver = ctx.createConvolver();
    convolver.buffer = getReverbBuffer(2.4);

    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.gain.setValueAtTime(0.45, now);
    wet.gain.setValueAtTime(0.85, now);
    dry.connect(ctx.destination);
    convolver.connect(wet);
    wet.connect(ctx.destination);

    // 4 crisp tick-tock wood clicks (0s, 0.55s, 1.1s, 1.65s)
    [0, 0.55, 1.1, 1.65].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i % 2 === 0 ? 1150 : 860, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.045);
      g.gain.setValueAtTime(0.28, now + offset);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.06);
      osc.connect(g);
      g.connect(dry);
      g.connect(convolver);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });

    // Reverberant brass clock bell strike at 2.1s
    [440, 880, 1318.5].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + 2.05);
      g.gain.setValueAtTime(0.22 / (idx + 1), now + 2.05);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 4.3);
      osc.connect(g);
      g.connect(dry);
      g.connect(convolver);
      osc.start(now + 2.05);
      osc.stop(now + 4.4);
    });
  }

  window.TaskSoundscape = {
    playTaskSound,
    stopTaskSound,
    playReverbClockReminder,
    setBackgroundSound,
    stopBackgroundSound,
    updateBackgroundVolume,
    getBackgroundPreset: () => bgPreset
  };
})();
