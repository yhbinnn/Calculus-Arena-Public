import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createSoundManager,
  soundMap,
} from "../src/components/audio/sound-manager";
function harness() {
  let time = 1000,
    visible = true,
    created = 0;
  const notes: { hz: number; wave: string; stop: boolean }[] = [];
  const outputs: number[] = [];
  const saved = new Map<string, string>();
  let finishResume: (() => void) | undefined;
  let deferResume = false;
  const storage: Storage = {
    get length() {
      return saved.size;
    },
    clear: () => saved.clear(),
    key: (index) => [...saved.keys()][index] ?? null,
    removeItem: (key) => {
      saved.delete(key);
    },
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
  };
  const context = {
    state: "suspended",
    currentTime: 1,
    destination: {},
    resume: async () => {
      if (deferResume)
        await new Promise<void>((resolve) => {
          finishResume = resolve;
        });
      context.state = "running";
    },
    createGain: () => ({
      gain: {
        set value(value: number) {
          outputs.push(value);
        },
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
        setTargetAtTime(value: number) {
          outputs.push(value);
        },
      },
      connect() {},
      disconnect() {},
    }),
    createBiquadFilter: () => ({
      frequency: { value: 0 },
      Q: { value: 0 },
      type: "",
      connect() {},
      disconnect() {},
    }),
    createDynamicsCompressor: () => ({
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
      connect() {},
    }),
    createOscillator: () => {
      const record = { hz: 0, wave: "", stop: false };
      notes.push(record);
      return {
        set type(value: string) {
          record.wave = value;
        },
        frequency: {
          setValueAtTime(value: number) {
            record.hz = value;
          },
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        disconnect() {},
        start() {},
        stop() {
          record.stop = true;
        },
        onended: null,
      };
    },
  };
  const environment = {
    createContext: () => {
      created++;
      return context as unknown as AudioContext;
    },
    visible: () => visible,
    now: () => time,
    storage: () => storage,
    session: () => storage,
  };
  return {
    create: () => createSoundManager(environment),
    notes,
    outputs,
    saved,
    get created() {
      return created;
    },
    advance: () => {
      time += 1000;
    },
    hide: () => {
      visible = false;
    },
    suspend: () => {
      context.state = "suspended";
      deferResume = true;
    },
    resume: () => {
      deferResume = false;
      finishResume?.();
    },
  };
}
test("audio stays opt-in, respects mute/visibility and bounds master volume", async () => {
  const h = harness(),
    manager = h.create();
  manager.initialize();
  assert.equal(manager.play("victory"), false);
  assert.equal(h.created, 0);
  await manager.setEnabled(true);
  assert.equal(h.created, 1);
  assert.equal(manager.play("correct", 2), true);
  assert.deepEqual(
    h.notes.map((n) => n.hz),
    [740, 1110],
  );
  manager.setVolume(99);
  assert.equal(manager.getSnapshot().volume, 1);
  assert.equal(Math.max(...h.outputs), 0.4);
  manager.setVolume(Number.NaN);
  assert.equal(manager.getSnapshot().volume, 1);
  await manager.setEnabled(false);
  assert.equal(manager.play("incorrect"), false);
  await manager.setEnabled(true);
  h.hide();
  h.advance();
  assert.equal(manager.play("victory"), false);
});
test("restoring an enabled preference does not create audio or bypass autoplay", async () => {
  const h = harness(),
    first = h.create();
  await first.setEnabled(true);
  first.setVolume(0.2);
  const count = h.created,
    restored = h.create();
  restored.initialize();
  assert.deepEqual(restored.getSnapshot(), { enabled: true, volume: 0.2 });
  assert.equal(h.created, count);
  assert.equal(restored.play("press"), false);
  await restored.gesture("press");
  assert.equal(h.created, count + 1);
  assert.equal(h.notes.at(-1)?.hz, 580);
});
test("a result is heard at most once across remounts and restored browser sessions", async () => {
  const h = harness(),
    manager = h.create();
  await manager.setEnabled(true);
  assert.equal(manager.playResult("match-a", "victory"), true);
  h.advance();
  assert.equal(manager.playResult("match-a", "victory"), false);
  const restored = h.create();
  restored.initialize();
  await restored.unlock();
  assert.equal(restored.playResult("match-a", "victory"), false);
  assert.equal(restored.playResult("match-b", "defeat"), true);
});
test("event bursts prioritize game feedback without stacking navigation clicks", async () => {
  const h = harness(),
    manager = h.create();
  await manager.setEnabled(true);
  assert.equal(manager.play("press"), true);
  assert.equal(manager.play("press"), false);
  assert.equal(manager.play("incorrect", 2), true);
  assert.equal(manager.play("navigate"), false);
  manager.setVolume(0);
  h.advance();
  assert.equal(manager.play("victory", 10), false);
});
test("blocked audio and unavailable preference storage cannot interrupt UI", async () => {
  const manager = createSoundManager({
    createContext: () => {
      throw new Error("blocked");
    },
    visible: () => true,
    storage: () => {
      throw new Error("blocked");
    },
    session: () => undefined,
  });
  manager.initialize();
  await manager.setEnabled(true);
  assert.equal(manager.getSnapshot().enabled, false);
  assert.equal(manager.play("correct"), false);
});
test("short UI, item and result cues have distinct identities and finite envelopes", () => {
  assert.notDeepEqual(soundMap.correct, soundMap.incorrect);
  assert.notDeepEqual(soundMap.victory, soundMap.defeat);
  const items = [
    soundMap.blackout,
    soundMap.shuffle,
    soundMap.shield,
    soundMap.reflect,
    soundMap.fifty_fifty,
  ];
  assert.equal(new Set(items.map((c) => JSON.stringify(c))).size, 5);
  assert.ok(soundMap.victory.some((n) => n.wave === "sawtooth"));
  for (const notes of Object.values(soundMap))
    for (const note of notes) {
      assert.ok(note.hz >= 100 && note.hz <= 1200);
      assert.ok(
        (("at" in note ? note.at : 0) ?? 0) +
          (("duration" in note ? note.duration : 0.1) ?? 0.1) <
          0.9,
      );
    }
});

test("explicit unmute restores an audible volume after the slider was set to zero", async () => {
  const h = harness(),
    manager = h.create();
  await manager.setEnabled(true);
  manager.setVolume(0);
  assert.equal(manager.play("confirm"), false);
  await manager.setEnabled(true);
  assert.deepEqual(manager.getSnapshot(), { enabled: true, volume: 0.3 });
  assert.equal(manager.play("confirm"), true);
});

test("a result waits for a gesture's pending audio resume instead of disappearing", async () => {
  const h = harness(),
    manager = h.create();
  await manager.setEnabled(true);
  h.suspend();
  const pending = manager.gesture();
  assert.equal(manager.play("victory", 10), true);
  assert.equal(h.notes.length, 0);
  h.resume();
  await pending;
  await Promise.resolve();
  assert.equal(h.notes.length, soundMap.victory.length);
});

test("muting during audio resume cancels any queued effect", async () => {
  const h = harness(),
    manager = h.create();
  await manager.setEnabled(true);
  h.suspend();
  const pending = manager.gesture();
  manager.play("correct", 2);
  await manager.setEnabled(false);
  h.resume();
  await pending;
  await Promise.resolve();
  assert.equal(h.notes.length, 0);
  assert.equal(manager.getSnapshot().enabled, false);
});
