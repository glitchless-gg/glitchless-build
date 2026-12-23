import * as NodeDgram from "node:dgram";

import type { DesktopNearbyComputer, DesktopServerExposureMode } from "@t3tools/contracts";
import { isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as DesktopNetworkInterfaces from "./DesktopNetworkInterfaces.ts";

const NEARBY_PORT = 37731;
const MAX_MESSAGE_BYTES = 512;
const MAX_NAME_LENGTH = 64;
const MAX_NEARBY_COMPUTERS = 8;

const Id = Schema.String.check(Schema.isPattern(/^[\da-f-]{36}$/));
const Query = Schema.fromJsonString(Schema.Struct({ glitchlessBuild: Schema.Literal(1), ask: Id }));
const Reply = Schema.fromJsonString(
  Schema.Struct({
    glitchlessBuild: Schema.Literal(1),
    answer: Id,
    name: Schema.String,
    port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  }),
);
const encodeQuery = Schema.encodeSync(Query);
const encodeReply = Schema.encodeSync(Reply);
const decodeQuery = Schema.decodeUnknownOption(Query);
const decodeReply = Schema.decodeUnknownOption(Reply);

// Invisible and direction-changing characters would let one computer pass for another.
const cleanName = (name: string) =>
  name
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH);

export const nearbyQuery = (id: string): string => encodeQuery({ glitchlessBuild: 1, ask: id });

/** What this computer says to a query, or null when it must stay silent. */
export function answerNearbyQuery(
  message: Buffer,
  sender: string,
  self: {
    readonly mode: DesktopServerExposureMode;
    readonly hostname: string;
    readonly port: number;
  },
): string | null {
  if (
    self.mode !== "network-accessible" ||
    message.byteLength > MAX_MESSAGE_BYTES ||
    !isPrivateNetworkHost(sender)
  )
    return null;
  return Option.match(decodeQuery(message.toString("utf8")), {
    onNone: () => null,
    onSome: ({ ask }) =>
      encodeReply({
        glitchlessBuild: 1,
        answer: ask,
        name: cleanName(self.hostname.split(".")[0] ?? ""),
        port: self.port,
      }),
  });
}

/** Anything on the network can reply, so the address is the packet's sender, never its text. */
export function readNearbyReply(
  message: Buffer,
  sender: string,
  id: string,
): DesktopNearbyComputer | null {
  if (message.byteLength > MAX_MESSAGE_BYTES || !isPrivateNetworkHost(sender)) return null;
  const reply = Option.getOrNull(decodeReply(message.toString("utf8")));
  if (reply === null || reply.answer !== id) return null;
  const name = cleanName(reply.name);
  return name === "" ? null : { name, address: `http://${sender}:${reply.port}` };
}

const ipv4Bytes = (address: string) => address.split(".").map(Number);

const lanAddresses = (interfaces: DesktopNetworkInterfaces.NetworkInterfaces) =>
  Object.values(interfaces)
    .flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal);

export function broadcastAddresses(
  interfaces: DesktopNetworkInterfaces.NetworkInterfaces,
): readonly string[] {
  const targets = lanAddresses(interfaces).flatMap(({ address, netmask }) => {
    // A tunnel to a single address has no network to ask.
    if (netmask === undefined || netmask === "255.255.255.255") return [];
    const mask = ipv4Bytes(netmask);
    return [
      ipv4Bytes(address)
        .map((byte, index) => byte | (~mask[index]! & 255))
        .join("."),
    ];
  });
  return [...new Set(targets)];
}

/** Null when the port is taken or the network refuses, which only means nothing nearby is found. */
const openSocket = (
  port: number,
  onMessage: (socket: NodeDgram.Socket, message: Buffer, sender: NodeDgram.RemoteInfo) => void,
) =>
  Effect.acquireRelease(
    Effect.callback<NodeDgram.Socket | null>((resume) => {
      const socket = NodeDgram.createSocket("udp4");
      let bound = false;
      socket.on("error", () => {
        if (bound) return;
        bound = true;
        socket.close();
        resume(Effect.succeed(null));
      });
      socket.on("message", (message, sender) => onMessage(socket, message, sender));
      socket.bind(port, () => {
        bound = true;
        resume(Effect.succeed(socket));
      });
    }),
    (socket) => Effect.sync(() => socket?.close()),
  );

/** Tells nearby computers this one's name and port until its scope closes. */
export const answerNearbyComputers = Effect.fn("desktop.nearbyComputers.answer")(function* (input: {
  readonly mode: DesktopServerExposureMode;
  readonly port: number;
}) {
  if (input.mode !== "network-accessible") return;
  const self = { ...input, hostname: yield* HostProcess.Hostname };
  yield* openSocket(NEARBY_PORT, (socket, message, sender) => {
    const answer = answerNearbyQuery(message, sender.address, self);
    if (answer !== null) socket.send(answer, sender.port, sender.address, () => {});
  });
});

/** Asks the local network once and collects answers for three seconds. */
export const findNearbyComputers = Effect.gen(function* () {
  const interfaces = yield* (yield* DesktopNetworkInterfaces.DesktopNetworkInterfaces).read;
  const own = new Set(lanAddresses(interfaces).map(({ address }) => address));
  const id = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const found = new Map<string, DesktopNearbyComputer>();
  const socket = yield* openSocket(0, (_socket, message, sender) => {
    if (own.has(sender.address) || found.size >= MAX_NEARBY_COMPUTERS) return;
    const computer = readNearbyReply(message, sender.address, id);
    if (computer !== null) found.set(sender.address, computer);
  });
  if (socket === null) return [];
  socket.setBroadcast(true);
  const query = nearbyQuery(id);
  for (const address of broadcastAddresses(interfaces))
    socket.send(query, NEARBY_PORT, address, () => {});
  yield* Effect.sleep("3 seconds");
  return [...found.values()];
}).pipe(Effect.scoped, Effect.withSpan("desktop.nearbyComputers.find"));
