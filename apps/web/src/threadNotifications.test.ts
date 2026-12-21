import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const SOUND_SECONDS = 0.6;

const audio = { currentTime: 0, started: 0, stopped: 0, levels: [] as number[] };
const settings =
  (notificationVolume = 40) =>
  () => ({ notificationVolume, notificationMuted: false, notificationMode: "sound" as const });

class FakeAudioContext {
  state = "running";
  destination = {};
  get currentTime() {
    return audio.currentTime;
  }
  resume() {
    return Promise.resolve();
  }
  decodeAudioData() {
    return Promise.resolve({ duration: SOUND_SECONDS });
  }
  createGain() {
    const gain = { value: 1 };
    const destination = this.destination;
    return {
      gain,
      connect(target: unknown) {
        if (target === destination) audio.levels.push(gain.value);
      },
    };
  }
  createBufferSource() {
    return {
      buffer: null,
      connect(node: { gain?: unknown }) {
        if (!node.gain) throw Error("Audio bypassed the volume control");
      },
      start() {
        audio.started += 1;
      },
      stop() {
        audio.stopped += 1;
      },
    };
  }
}

async function loadUnlocked() {
  const notifications = await import("./threadNotifications");
  notifications.unlockNotificationAudio();
  return notifications;
}

beforeEach(() => {
  vi.resetModules();
  audio.currentTime = 0;
  audio.started = 0;
  audio.stopped = 0;
  audio.levels = [];
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(0) })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("playNotificationSound", () => {
  it("preloads both sounds on unlock and reuses them for playback", async () => {
    const { unlockNotificationAudio, playNotificationSound } = await loadUnlocked();
    expect(fetch).toHaveBeenCalledTimes(2);
    unlockNotificationAudio();
    await playNotificationSound("completion", settings());
    await playNotificationSound("input", settings());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(audio.started).toBe(2);
    expect(audio.levels).toEqual([0.4, 0.4]);
  });

  it("reads the latest volume on decode and coalesces bursts without losing an input sound", async () => {
    const { playNotificationSound } = await loadUnlocked();
    let current = 75;
    const first = playNotificationSound("completion", () => settings(current)());
    current = 12;
    await first;
    await playNotificationSound("completion", settings(1));
    await playNotificationSound("input", settings(22));
    expect(audio.levels).toEqual([0.12, 0.22]);
    audio.currentTime += SOUND_SECONDS;
    await playNotificationSound("completion", settings(101));
    expect(audio.levels).toEqual([0.12, 0.22, 1]);
  });

  it("stays silent at zero, when disabled mid-decode, or with an invalid value", async () => {
    const { playNotificationSound, previewNotificationSound } = await loadUnlocked();
    for (const level of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await playNotificationSound("completion", settings(level));
    }
    const off = () => ({
      notificationMode: "off" as const,
      notificationMuted: false,
      notificationVolume: 18,
    });
    const muted = () => ({ ...settings(17)(), notificationMuted: true });
    await playNotificationSound("input", muted);
    expect(await previewNotificationSound(muted)).toBe(false);
    let enabled = true;
    const first = playNotificationSound("input", () => (enabled ? settings(100)() : off()));
    enabled = false;
    await first;
    expect(audio.started).toBe(0);
    await previewNotificationSound(off);
    expect(audio.levels).toEqual([0.18]);
    await playNotificationSound("input", off);
    expect(audio.started).toBe(1);
  });

  it("stops active alerts and drops pending decodes without muting later notifications", async () => {
    const { playNotificationSound, previewNotificationSound, stopNotificationSounds } =
      await loadUnlocked();
    const { setBroadcastMode } = await import("./broadcast/broadcastMode");
    await playNotificationSound("completion", settings());
    const pending = playNotificationSound("input", settings());
    setBroadcastMode(true);
    stopNotificationSounds();
    expect(audio.stopped).toBe(1);
    setBroadcastMode(false);
    expect(await pending).toBe(false);
    setBroadcastMode(true);
    try {
      expect(await playNotificationSound("input", settings())).toBe(false);
      expect(await previewNotificationSound(settings())).toBe(false);
      expect(audio.started).toBe(1);
    } finally {
      setBroadcastMode(false);
    }
    expect(await playNotificationSound("completion", settings())).toBe(true);
    expect(audio.started).toBe(2);
  });

  it("reports an unavailable preview without affecting the app", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const { previewNotificationSound } = await import("./threadNotifications");
    expect(await previewNotificationSound(settings())).toBe(false);
  });
});
