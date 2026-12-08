const SOUND_KEY = 'tabletop_sound_v1';

let audioCtx = null;
let soundEnabled = localStorage.getItem(SOUND_KEY) !== 'off';

function getCtx() {
  if (!soundEnabled) return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundEnabled() {
  return soundEnabled;
}

export function toggleSound() {
  soundEnabled = !soundEnabled;
  try {
    localStorage.setItem(SOUND_KEY, soundEnabled ? 'on' : 'off');
  } catch (_) {}
  return soundEnabled;
}

export function playTone(freq, duration = 0.1, type = 'sine', vol = 0.08, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration);
}

export const sfx = {
  playTone,
  click() {
    playTone(540, 0.04, 'triangle', 0.045);
  },
  roll() {
    for (let i = 0; i < 5; i++) {
      playTone(220 + Math.random() * 240, 0.055, 'triangle', 0.045, i * 0.042);
    }
  },
  rattle() {
    playTone(190 + Math.random() * 220, 0.035, 'triangle', 0.04);
  },
  select() {
    playTone(580, 0.07, 'sine', 0.07);
    playTone(840, 0.09, 'sine', 0.06, 0.055);
  },
  take() {
    playTone(523, 0.1, 'triangle', 0.08);
    playTone(659, 0.12, 'triangle', 0.08, 0.08);
    playTone(784, 0.18, 'triangle', 0.09, 0.16);
  },
  steal() {
    playTone(440, 0.09, 'sawtooth', 0.06);
    playTone(587, 0.1, 'sawtooth', 0.06, 0.07);
    playTone(880, 0.2, 'triangle', 0.09, 0.15);
  },
  bust() {
    playTone(320, 0.14, 'sawtooth', 0.07);
    playTone(240, 0.16, 'sawtooth', 0.07, 0.12);
    playTone(165, 0.28, 'sawtooth', 0.08, 0.25);
  },
  bid() {
    playTone(460, 0.07, 'triangle', 0.07);
    playTone(620, 0.09, 'triangle', 0.06, 0.05);
  },
  liar() {
    playTone(260, 0.12, 'sawtooth', 0.07);
    playTone(195, 0.24, 'sawtooth', 0.08, 0.11);
  },
  exact() {
    playTone(523, 0.09, 'sine', 0.08);
    playTone(784, 0.12, 'sine', 0.08, 0.08);
    playTone(1046, 0.2, 'sine', 0.09, 0.16);
  },
  emote() {
    playTone(680, 0.06, 'sine', 0.05);
    playTone(920, 0.08, 'sine', 0.05, 0.05);
  },
  win() {
    [523, 659, 784, 1046].forEach((f, i) => {
      playTone(f, 0.22, 'triangle', 0.09, i * 0.11);
    });
  }
};
