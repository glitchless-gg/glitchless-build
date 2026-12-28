import { applyHybrid } from "./hybrid.mjs";
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { applyMazatStyle, studioLights } from "mazat-style";
import { pilot, simulate, mixer } from "./movement.mjs";
import { lightIrises } from "./performance.mjs";

export function decode(str) {
  const data = atob(str.trim()),
    bytes = new Uint8Array(data.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i);
  return bytes.buffer;
}

function motionState(p, state) {
  if (p.air >= 0) return "jump";
  if (p.strike >= 0) {
    if (p.action === "kick") return "alternate";
    return state.stride > 0.12 ? "movingAttack" : "attack";
  }
  return state.dash > 0.45 ? "run" : state.stride > 0.12 ? "walk" : "idle";
}

// The offline page and the embeddable player use the same model and pose order.
export async function createHero(model, config, bank, track) {
  const gltf = await new GLTFLoader().register((p) => new VRMLoaderPlugin(p)).parseAsync(model, "");
  const vrm = gltf.userData.vrm;
  applyMazatStyle(vrm, gltf.parser.json);
  vrm.userData?.setPS2Light?.(config.light);
  const trim = config.hybrid ? applyHybrid(T, vrm, config) : undefined;
  if (!config.hybrid && config.style === "Anime" && !config.imported)
    lightIrises(vrm, config.eyeColor);
  const hero = new T.Group();
  hero.add(vrm.scene);
  vrm.update(0);
  hero.updateMatrixWorld(true);
  const raw = await Promise.all(
    config.rig.nodes.map((id) => gltf.parser.getDependency("node", id)),
  );
  const pose = mixer(T, vrm, raw, bank, config.motion, config.tailor === true);
  const player = pilot(config.motion);
  let lastMotion;
  function advance(input, dt, deferTrim = false) {
    const state = simulate(player, input, dt);
    hero.position.set(player.x, 0.019 - 0.018 * state.stride * (1 - state.leap), player.z);
    hero.rotation.y = player.yaw;
    state.offsets = pose(player, state, dt);
    if (!deferTrim) trim?.(dt, state.dash);
    if (track) {
      const motion = motionState(player, state);
      if (motion !== lastMotion) document.documentElement.dataset.mazatMotion = motion;
      lastMotion = motion;
    }
    return state;
  }
  return {
    hero,
    vrm,
    raw,
    player,
    advance,
    trim,
    cloth: trim?.cloth,
    lights: studioLights(config.light),
    config,
  };
}
