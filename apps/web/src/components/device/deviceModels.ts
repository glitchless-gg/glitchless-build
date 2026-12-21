import {
  resolveDeviceModelId,
  type DeviceAccessorySource,
  type DeviceModelSource,
} from "@t3tools/client-runtime/device/model";
import type { DevicePlatform } from "@t3tools/contracts";

// The upstream Apple models have no established redistribution license.
// Use the viewer's procedural device unless the distributor supplies its own models.
const meshes = import.meta.glob<string>("./licensed-models/*.glb", {
  query: "?url",
  import: "default",
  eager: true,
});

function source(id: DeviceModelSource["id"]): DeviceModelSource | null {
  const url = meshes[`./licensed-models/${id}.glb`];
  return url ? { id, url } : null;
}

const models = {
  "iphone-duo": source("iphone-duo"),
  "iphone-18-pro": source("iphone-18-pro"),
  "iphone-18-pro-max": source("iphone-18-pro-max"),
  "ipad-pro-13-m5": source("ipad-pro-13-m5"),
};

export function deviceModel(platform: DevicePlatform, name: string): DeviceModelSource | null {
  const id = resolveDeviceModelId(platform, name);
  return id ? models[id] : null;
}

const keyboardUrl = meshes["./licensed-models/ipad-pro-13-m5-magic-keyboard.glb"];
const keyboard: DeviceAccessorySource | null = keyboardUrl
  ? { id: "ipad-pro-13-m5-magic-keyboard", modelId: "ipad-pro-13-m5", url: keyboardUrl }
  : null;

export function deviceKeyboard(
  platform: DevicePlatform,
  name: string,
): DeviceAccessorySource | null {
  return keyboard && deviceModel(platform, name)?.id === keyboard.modelId ? keyboard : null;
}
