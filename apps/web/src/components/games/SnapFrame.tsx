import { CameraIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

// A sandboxed game cannot give us its canvas. In browsers with Region Capture,
// ask for the current tab and crop at the source *before* consuming any pixels.
// A denied request, different tab or unsupported browser never falls back to a
// full screenshot. No image data is accepted from a game.
async function browserFrame(frame: HTMLIFrameElement, signal: AbortSignal) {
  const crop = (
    window as Window & { CropTarget?: { fromElement: (node: Element) => Promise<unknown> } }
  ).CropTarget;
  if (!crop || !navigator.mediaDevices?.getDisplayMedia || !frame.isConnected) return false;
  const options = {
    audio: false,
    video: { displaySurface: "browser" },
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    monitorTypeSurfaces: "exclude",
    surfaceSwitching: "exclude",
  };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  const video = document.createElement("video");
  try {
    signal.throwIfAborted();
    const track = stream.getVideoTracks()[0] as
      | (MediaStreamTrack & { cropTo?: (target: unknown) => Promise<void> })
      | undefined;
    if (!frame.isConnected || !track?.cropTo || track.getSettings().displaySurface !== "browser")
      return false;
    // Stop sharing even if the source stalls during negotiation or the game closes.
    const end = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const cancelled = new Promise<never>((_, reject) =>
      end.addEventListener("abort", () => reject(end.reason), { once: true }),
    );
    const target = await Promise.race([crop.fromElement(frame), cancelled]);
    await Promise.race([track.cropTo(target), cancelled]);
    if (!frame.isConnected) return false;
    video.muted = true;
    video.srcObject = stream;
    await Promise.race([video.play(), cancelled]);
    const { videoWidth: width, videoHeight: height } = video;
    const bounds = frame.getBoundingClientRect();
    if (
      !frame.isConnected ||
      !width ||
      !height ||
      !bounds.width ||
      !bounds.height ||
      // Region Capture can clip an occluded edge. Allow pixel rounding and
      // a different device scale, but never save a partial gameplay frame.
      Math.abs(width * bounds.height - height * bounds.width) >
        2 * (bounds.width + bounds.height) ||
      width * height > 33_177_600 ||
      track.readyState !== "live"
    )
      return false;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0);
    const png = await Promise.race([
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png")),
      cancelled,
    ]);
    if (!png || !frame.isConnected || end.aborted) return false;
    return png;
  } finally {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}

/** Both review attachments and comparisons use a local, game-only capture. */
export async function captureReviewFrame(frame: HTMLIFrameElement, signal: AbortSignal) {
  const view = frame.ownerDocument.defaultView;
  if (view !== window || !frame.isConnected) return null;
  if (!view.desktopBridge) return (await browserFrame(frame, signal)) || null;
  const bytes = await view.desktopBridge.captureGameFrame?.();
  if (!bytes || signal.aborted || !frame.isConnected) return null;
  return new Blob([Uint8Array.from(bytes)], { type: "image/png" });
}

async function downloadFrame(frame: HTMLIFrameElement, signal: AbortSignal) {
  const png = await browserFrame(frame, signal);
  if (!png) return false;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(png);
  link.download = "glitchless-frame.png";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return true;
}

export function SnapFrame({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the browser capture stream if the play stage closes before the frame arrives.
  useEffect(() => () => pending.current?.abort(), []);
  const snap = async () => {
    const current = frame.current;
    if (pending.current || !current) return;
    const capture = new AbortController();
    pending.current = capture;
    setBusy(true);
    const desktop = window.desktopBridge;
    try {
      const ok = desktop
        ? await desktop.copyGameFrame?.()
        : await downloadFrame(current, capture.signal);
      if (ok) {
        toastManager.add({
          type: "success",
          title: desktop ? gt`Frame copied as PNG` : gt`Frame downloaded as PNG`,
        });
        return;
      }
    } catch {
      // A cancelled capture leaves the game exactly as it was.
    } finally {
      pending.current = null;
      setBusy(false);
    }
    if (current.isConnected)
      toastManager.add({
        type: "info",
        title: gt`Couldn’t snap this frame. Use your device’s screenshot shortcut.`,
      });
  };
  const label = window.desktopBridge
    ? gt`Copy game frame as PNG`
    : gt`Choose this tab to save a PNG`;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      title={label}
      disabled={busy}
      onClick={() => void snap()}
    >
      <CameraIcon aria-hidden />
      {label}
    </Button>
  );
}
