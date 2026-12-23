import { DevinCloudRequest, DevinCloudResult, DevinCloudEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as DesktopCustomFrontend from "../../app/DesktopCustomFrontend.ts";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import * as DevinCloud from "../../app/DevinCloud.ts";
import { getDesktopUrl } from "../../electron/ElectronProtocol.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";
import { getHostEnvironmentId } from "./localEnvironment.ts";

const decode = Schema.decodeUnknownOption(DevinCloudRequest, { onExcessProperty: "error" });
const encode = Schema.encodeOption(DevinCloudResult);
const isEvent = Schema.is(DevinCloudEvent);
const unavailable = { ok: false, error: "unavailable" } as const;

export const installDevinCloud = Effect.fn("desktop.ipc.installDevinCloud")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const host = yield* DesktopEnvironment.DesktopEnvironment;
  const frontend = yield* DesktopCustomFrontend.DesktopCustomFrontend;
  const policy = yield* DesktopManagedPolicy.DesktopManagedPolicy;
  const desktopUrl = getDesktopUrl(host.isDevelopment);
  let receiver: Electron.WebFrameMain | undefined;
  const handle = yield* DevinCloud.make((event) => {
    try {
      if (
        receiver &&
        !receiver.detached &&
        !frontend.current() &&
        receiver.url.startsWith(desktopUrl) &&
        isEvent(event)
      ) {
        receiver.send(Channels.DEVIN_CLOUD_EVENT, event);
      }
    } catch {
      // A navigation can dispose the frame between checking it and sending.
      receiver = undefined;
    }
  });
  const allowed = policy.read.pipe(
    Effect.map(
      (found) =>
        found?.document.limits?.providers?.allowedDrivers?.some((id) => id === "devin") ?? true,
    ),
    Effect.orElseSucceed(() => false),
  );
  yield* ipc.handle({
    channel: Channels.DEVIN_CLOUD,
    handler: Effect.fn("desktop.ipc.devin")(
      function* (raw: unknown, event?: DesktopIpc.DesktopIpcInvokeEvent) {
        const frame = event?.senderFrame;
        if (
          host.branding.baseName !== "Glitchless Build" ||
          frontend.current() !== undefined ||
          !frame ||
          typeof frame !== "object" ||
          !("url" in frame) ||
          typeof frame.url !== "string" ||
          !frame.url.startsWith(desktopUrl)
        )
          return unavailable;

        // Parse failures may include the whole sign-in payload. Don't throw them into IPC or traces.
        const request = decode(raw);
        if (Option.isNone(request)) return { ok: false, error: "invalid" };
        if (request.value.type !== "disconnect" && !(yield* allowed))
          return { ok: false, error: "denied" };
        if (
          request.value.type === "preview" &&
          request.value.version &&
          (request.value.initialPath !== undefined ||
            request.value.version.environmentId !==
              (yield* getHostEnvironmentId.handler(undefined)))
        )
          return { ok: false, error: "files" };
        if (request.value.type === "watch" || request.value.type === "message") {
          receiver = frame as Electron.WebFrameMain;
        }
        const result = yield* handle(request.value);
        return Option.getOrElse(encode(result), () => unavailable);
      },
      Effect.catchCause(() => Effect.succeed(unavailable)),
    ),
  });
});
