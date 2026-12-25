import type { ServerSettings, ServerSettingsSaved, WS_METHODS } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import { RpcClient } from "effect/rpc";

import { WsRpcClientGroup } from "./clientGroup.ts";

export const makeWsRpcProtocolClient = RpcClient.make(WsRpcClientGroup);
type RpcClientFactory = typeof makeWsRpcProtocolClient;
type RawWsRpcProtocolClient =
  RpcClientFactory extends Effect.Effect<infer Client, any, any> ? Client : never;
type UpdateSettings = RawWsRpcProtocolClient[typeof WS_METHODS.serverUpdateSettings];

/** The session resolves a `ServerSettingsSaved` reply, so callers always get the saved settings. */
export type WsRpcProtocolClient = Omit<
  RawWsRpcProtocolClient,
  typeof WS_METHODS.serverUpdateSettings
> & {
  readonly [WS_METHODS.serverUpdateSettings]: (
    input: Parameters<UpdateSettings>[0],
  ) => ReturnType<UpdateSettings> extends Effect.Effect<infer Reply, infer Failure, infer Services>
    ? Effect.Effect<Exclude<Reply, ServerSettingsSaved> & ServerSettings, Failure, Services>
    : never;
};

// A server busy for a few seconds stops answering pings. Allow 15 seconds
// without any frame before dropping the socket.
export const PING_TIMEOUT = "15 seconds";
