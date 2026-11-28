/** Shared, opt-in presentation audio. Never schedules or dispatches game commands. */
type Note = {
  hz: number;
  at?: number;
  duration?: number;
  wave?: OscillatorType;
  level?: number;
  to?: number;
};
export const soundMap = {
  press: [{ hz: 580, duration: 0.045, level: 0.35 }],
  select: [
    { hz: 620, duration: 0.055 },
    { hz: 830, at: 0.045, duration: 0.07 },
  ],
  navigate: [
    { hz: 480, duration: 0.06 },
    { hz: 720, at: 0.035, duration: 0.09 },
  ],
  confirm: [
    { hz: 660, duration: 0.07 },
    { hz: 990, at: 0.055, duration: 0.1 },
  ],
  acquired: [{ hz: 660 }, { hz: 880, at: 0.06 }, { hz: 1100, at: 0.12 }],
  used: [{ hz: 440, to: 660, duration: 0.12 }],
  blackout: [{ hz: 260, to: 100, wave: "triangle", duration: 0.2 }],
  shuffle: [
    { hz: 720, to: 420, duration: 0.07 },
    { hz: 560, to: 900, at: 0.065, duration: 0.09 },
  ],
  shield: [
    { hz: 440, duration: 0.14 },
    { hz: 880, at: 0.035, duration: 0.17, level: 0.45 },
  ],
  reflect: [
    { hz: 420, to: 1000, duration: 0.16 },
    { hz: 840, at: 0.12, duration: 0.1 },
  ],
  fifty_fifty: [
    { hz: 700, duration: 0.065 },
    { hz: 1050, at: 0.08, duration: 0.1 },
  ],
  blocked: [
    { hz: 220, wave: "triangle", duration: 0.08 },
    { hz: 440, at: 0.04, duration: 0.15 },
  ],
  reflected: [{ hz: 880 }, { hz: 660, at: 0.06 }, { hz: 1100, at: 0.12 }],
  correct: [
    { hz: 740, duration: 0.09 },
    { hz: 1110, at: 0.065, duration: 0.16 },
  ],
  incorrect: [
    { hz: 240, to: 170, wave: "triangle", duration: 0.22, level: 0.7 },
  ],
  lead: [{ hz: 520 }, { hz: 780, at: 0.07 }],
  final: [
    { hz: 330, duration: 0.08 },
    { hz: 330, at: 0.14, duration: 0.08 },
    { hz: 660, at: 0.28, duration: 0.14 },
  ],
  victory: [
    { hz: 523.25, wave: "sawtooth", duration: 0.16, level: 0.45 },
    { hz: 659.25, wave: "sawtooth", at: 0.13, duration: 0.16, level: 0.45 },
    { hz: 783.99, wave: "sawtooth", at: 0.26, duration: 0.2, level: 0.45 },
    { hz: 1046.5, wave: "sawtooth", at: 0.43, duration: 0.32, level: 0.4 },
    { hz: 659.25, wave: "triangle", at: 0.43, duration: 0.32, level: 0.3 },
  ],
  defeat: [
    { hz: 392, wave: "triangle", duration: 0.2 },
    { hz: 329.63, wave: "triangle", at: 0.16, duration: 0.22 },
    { hz: 261.63, wave: "triangle", at: 0.34, duration: 0.28 },
  ],
  draw: [
    { hz: 440, duration: 0.14 },
    { hz: 554.37, at: 0.1, duration: 0.2, level: 0.5 },
  ],
} satisfies Record<string, Note[]>;
export type ProductSound = keyof typeof soundMap;
export type SoundSettings = Readonly<{ enabled: boolean; volume: number }>;
export const silentSettings: SoundSettings = { enabled: false, volume: 0.3 };
const preferenceKey = "calculus-arena:sound:v1";
const resultKey = "calculus-arena:heard-results:v1";
const maximumGain = 0.4;
type Environment = {
  createContext: () => AudioContext;
  visible: () => boolean;
  now: () => number;
  storage: () => Storage | undefined;
  session: () => Storage | undefined;
};
export function createSoundManager(overrides: Partial<Environment> = {}) {
  const environment: Environment = {
    createContext: () => new AudioContext(),
    visible: () =>
      typeof document !== "undefined" && document.visibilityState === "visible",
    now: () => Date.now(),
    storage: () =>
      typeof window === "undefined" ? undefined : window.localStorage,
    session: () =>
      typeof window === "undefined" ? undefined : window.sessionStorage,
    ...overrides,
  };
  let settings = silentSettings;
  let initialized = false;
  let context: AudioContext | undefined;
  let master: GainNode | undefined;
  let resuming: Promise<boolean> | undefined;
  let lastAt = -Infinity;
  let lastPriority = -1;
  let epoch = 0;
  const listeners = new Set<() => void>();
  const voices = new Set<{
    oscillator: OscillatorNode;
    gain: GainNode;
    filter: BiquadFilterNode;
  }>();
  const heard = new Set<string>();
  const publish = () => listeners.forEach((listener) => listener());
  const persist = () => {
    try {
      environment.storage()?.setItem(preferenceKey, JSON.stringify(settings));
    } catch {
      /* Storage is optional. */
    }
  };
  const initialize = () => {
    if (initialized) return;
    initialized = true;
    try {
      const saved = JSON.parse(
        environment.storage()?.getItem(preferenceKey) ?? "null",
      );
      if (
        saved &&
        typeof saved.enabled === "boolean" &&
        Number.isFinite(saved.volume)
      ) {
        settings = {
          enabled: saved.enabled,
          volume: Math.max(0, Math.min(1, saved.volume)),
        };
      }
      const savedResults = JSON.parse(
        environment.session()?.getItem(resultKey) ?? "[]",
      );
      if (Array.isArray(savedResults))
        savedResults
          .filter((id): id is string => typeof id === "string")
          .slice(-128)
          .forEach((id) => heard.add(id));
    } catch {
      /* Private browsing must not affect controls. */
    }
    publish();
  };
  const stop = () => {
    epoch++;
    for (const voice of [...voices]) {
      try {
        voice.oscillator.stop();
      } catch {
        /* Already ended. */
      }
      voice.oscillator.disconnect();
      voice.gain.disconnect();
      voice.filter.disconnect();
    }
    voices.clear();
  };
  /** Call only from a trusted user gesture. No audio/context is created on mount. */
  const unlock = (): Promise<boolean> => {
    if (!settings.enabled || !environment.visible())
      return Promise.resolve(false);
    if (resuming) return resuming;
    resuming = (async () => {
      try {
        if (!context || context.state === "closed") {
          context = environment.createContext();
          master = context.createGain();
          const limiter = context.createDynamicsCompressor();
          limiter.threshold.value = -12;
          limiter.knee.value = 6;
          limiter.ratio.value = 16;
          limiter.attack.value = 0.002;
          limiter.release.value = 0.12;
          master.gain.value = settings.volume * maximumGain;
          master.connect(limiter);
          limiter.connect(context.destination);
        }
        if (context.state !== "running") await context.resume();
        return context.state === "running" && settings.enabled;
      } catch {
        return false;
      }
    })();
    const attempt = resuming;
    void attempt.then(() => {
      if (resuming === attempt) resuming = undefined;
    });
    return attempt;
  };
  const setEnabled = async (enabled: boolean) => {
    initialize();
    settings = {
      ...settings,
      enabled,
      volume:
        enabled && settings.volume === 0
          ? silentSettings.volume
          : settings.volume,
    };
    if (master && context)
      master.gain.setTargetAtTime(
        settings.volume * maximumGain,
        context.currentTime,
        0.015,
      );
    persist();
    publish();
    if (!enabled) {
      stop();
      return;
    }
    if (!(await unlock())) {
      settings = { ...settings, enabled: false };
      persist();
      publish();
    }
  };
  const setVolume = (value: number) => {
    if (!Number.isFinite(value)) return;
    settings = { ...settings, volume: Math.max(0, Math.min(1, value)) };
    if (master && context)
      master.gain.setTargetAtTime(
        settings.volume * maximumGain,
        context.currentTime,
        0.015,
      );
    if (!settings.volume) stop();
    persist();
    publish();
  };
  const play = (name: ProductSound, priority = 0) => {
    if (
      !settings.enabled ||
      !settings.volume ||
      !environment.visible() ||
      !context ||
      !master
    )
      return false;
    if (context.state !== "running") {
      // A result/answer can arrive while a trusted gesture is resuming audio.
      // Wait for that gesture only; never create or resume audio autonomously.
      if (!resuming) return false;
      const version = epoch,
        requestedAt = environment.now();
      void resuming.then((ready) => {
        if (
          ready &&
          version === epoch &&
          environment.now() - requestedAt < 1000
        )
          play(name, priority);
      });
      return true;
    }
    const now = environment.now();
    // Higher-priority server feedback replaces a click; event bursts never stack loudly.
    if (now - lastAt < 75 && priority <= lastPriority) return false;
    if (priority > lastPriority && now - lastAt < 250) stop();
    if (voices.size + soundMap[name].length > 12) return false;
    lastAt = now;
    lastPriority = priority;
    try {
      for (const note of soundMap[name] as Note[]) {
        const oscillator = context.createOscillator(),
          gain = context.createGain(),
          filter = context.createBiquadFilter();
        const start = context.currentTime + (note.at ?? 0),
          duration = note.duration ?? 0.1;
        const peak = (note.level ?? 0.65) * 0.5;
        oscillator.type = note.wave ?? "sine";
        oscillator.frequency.setValueAtTime(note.hz, start);
        if (note.to)
          oscillator.frequency.exponentialRampToValueAtTime(
            note.to,
            start + duration,
          );
        filter.type = "lowpass";
        filter.frequency.value = note.wave === "sawtooth" ? 1800 : 3200;
        filter.Q.value = 0.6;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.012);
        gain.gain.linearRampToValueAtTime(peak * 0.7, start + duration * 0.55);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.connect(filter);
        filter.connect(gain);
        gain.connect(master);
        const voice = { oscillator, gain, filter };
        voices.add(voice);
        oscillator.onended = () => {
          voices.delete(voice);
          oscillator.disconnect();
          filter.disconnect();
          gain.disconnect();
        };
        oscillator.start(start);
        oscillator.stop(start + duration + 0.015);
      }
      return true;
    } catch {
      stop();
      return false;
    }
  };
  const gesture = async (name?: ProductSound) => {
    initialize();
    const version = epoch;
    if ((await unlock()) && version === epoch && name) play(name);
  };
  const playResult = (id: string, name: "victory" | "defeat" | "draw") => {
    initialize();
    if (heard.has(id)) return false;
    heard.add(id);
    while (heard.size > 128) heard.delete(heard.values().next().value!);
    try {
      environment.session()?.setItem(resultKey, JSON.stringify([...heard]));
    } catch {
      /* Optional. */
    }
    return play(name, 10);
  };
  return {
    initialize,
    setEnabled,
    setVolume,
    unlock,
    gesture,
    play,
    playResult,
    stop,
    getSnapshot: () => settings,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export const productSound = createSoundManager();
