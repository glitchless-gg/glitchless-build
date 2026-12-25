import { encodeSpeechWav } from "@t3tools/shared/speech";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { createBrowserPcmCapture } from "./browserPcmCapture";
import { requestMicrophone } from "./requestMicrophone";
import { createVoicePauseDetector } from "./voiceCommand";

it("captures a voice note through the real worklet and detects the pause without starting dictation", async () => {
  // Chromium grants audio playback to a document after a real gesture.
  const mic = document.body.appendChild(document.createElement("button"));
  try {
    await userEvent.click(mic);
  } finally {
    mic.remove();
  }
  // The oscillator only feeds the test stream. Nothing is played through the speakers.
  const source = new AudioContext();
  const destination = source.createMediaStreamDestination();
  const tone = source.createOscillator();
  tone.connect(destination);
  using microphone = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockResolvedValue(destination.stream);
  const detect = createVoicePauseDetector();
  const prepare = vi.fn(async () => ({ locale: "en", transcribe: async () => "" }));
  const onError = vi.fn();
  let active = 0;
  let decision: ReturnType<typeof detect>;
  const decided = Promise.withResolvers<typeof decision>();
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: () => "",
      onLevel: (level) => {
        if (level > 0.2 && ++active === 10) tone.stop();
        decision ??= detect(level);
        if (decision) decided.resolve(decision);
      },
      onError,
    },
    prepare,
  );
  try {
    await source.resume();
    await capture.recorder.prepareToRecordAsync(new AbortController().signal);
    capture.recorder.record();
    tone.start();
    expect(await decided.promise).toBe("send");
    await capture.recorder.stop();
    expect(microphone).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(destination.stream.getAudioTracks()[0]?.readyState).toBe("ended");
    const response = await fetch(capture.recorder.uri!);
    const wav = encodeSpeechWav(new Float32Array(await response.arrayBuffer()));
    const decoded = await source.decodeAudioData(wav.buffer);
    expect(decoded.numberOfChannels).toBe(1);
    expect(decoded.duration).toBeGreaterThan(1.5);
    expect(decoded.getChannelData(0).some((sample) => Math.abs(sample) > 0.2)).toBe(true);
  } finally {
    if (capture.recorder.uri) capture.deleteRecording(capture.recorder.uri);
    capture.cancelRecording();
    await source.close();
  }
});

it("records from the chosen microphone, cancels an unanswered prompt, and stops a late stream", async () => {
  let grantPermission!: (media: MediaStream) => void;
  const permission = new Promise<MediaStream>((resolve) => {
    grantPermission = resolve;
  });
  using microphone = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockReturnValue(permission);
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: async () => "blue-yeti",
      onLevel: vi.fn(),
      onError: vi.fn(),
    },
    async () => ({ locale: "en", transcribe: async () => "" }),
  );
  const abort = new AbortController();
  await capture.transcriber.prepare({ signal: abort.signal });
  const rejected = vi.fn();
  const preparing = capture.recorder.prepareToRecordAsync(abort.signal).catch(rejected);
  await vi.waitFor(() =>
    expect(microphone).toHaveBeenCalledExactlyOnceWith({
      audio: { deviceId: { exact: "blue-yeti" } },
    }),
  );
  abort.abort();
  const stop = vi.fn();
  try {
    await vi.waitFor(() => expect(rejected).toHaveBeenCalledWith(abort.signal.reason));
  } finally {
    grantPermission({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await preparing;
  }
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
});

it("falls back to the system default when the saved microphone is gone, and reports other failures", async () => {
  const media = {} as MediaStream;
  using microphone = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockRejectedValueOnce(new DOMException("gone", "OverconstrainedError"))
    .mockResolvedValueOnce(media);
  await expect(requestMicrophone("blue-yeti")).resolves.toBe(media);
  expect(microphone).toHaveBeenLastCalledWith({ audio: true });

  const denied = new DOMException("denied", "NotAllowedError");
  microphone.mockRejectedValueOnce(denied);
  await expect(requestMicrophone("blue-yeti")).rejects.toBe(denied);
  expect(microphone).toHaveBeenCalledTimes(3);
});
