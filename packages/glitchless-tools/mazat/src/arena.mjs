import * as T from "three";
import { createHero, decode } from "./hero.mjs";
import { keyboard } from "./keyboard.mjs";
const $ = (id) => document.getElementById(id);
function read(id) {
  const result = decode($(id).textContent);
  $(id).remove();
  return result;
}
function controls() {
  const keys = new Set(),
    pad = $("pad");
  let x = 0,
    z = 0,
    touch = null;
  const read = keyboard(keys);
  const clear = () => {
    x = z = 0;
    touch = null;
    pad.firstElementChild.style.transform = "";
    document.querySelectorAll("button").forEach((b) => b.classList.remove("on"));
  };
  addEventListener("blur", clear);
  document.addEventListener("visibilitychange", clear);
  for (const el of [$("game"), ...document.querySelectorAll("button")]) {
    const code = el.dataset.key ?? "KeyJ";
    el.onpointerdown = (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      keys.add(code);
      el.classList.add("on");
    };
    el.onlostpointercapture = () => {
      keys.delete(code);
      el.classList.remove("on");
    };
  }
  pad.onpointerdown = (e) => {
    touch = e.pointerId;
    pad.setPointerCapture(touch);
    pad.onpointermove(e);
  };
  pad.onpointermove = (e) => {
    if (e.pointerId !== touch) return;
    const b = pad.getBoundingClientRect();
    const dx = e.clientX - b.x - b.width / 2,
      dy = e.clientY - b.y - b.height / 2;
    const d = Math.max(Math.hypot(dx, dy), 30);
    x = dx / d;
    z = dy / d;
    pad.firstElementChild.style.transform = "translate(" + x * 29 + "px," + z * 29 + "px)";
  };
  pad.onlostpointercapture = () => {
    touch = null;
    x = z = 0;
    pad.firstElementChild.style.transform = "";
  };
  return () => {
    const input = read();
    input.x += x;
    input.z += z;
    return input;
  };
}
function neutral({ scene }) {
  scene.background = new T.Color(0xf0e7dc);
  const grid = new T.GridHelper(32, 40, 0xcbbdbb, 0xded2cd);
  scene.add(grid);
  return () => {};
}
export async function play(setup = neutral, record = false) {
  const canvas = $("game");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: record });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 0.22, 80);
  const config = JSON.parse($("settings").textContent);
  const height = config.rig.height;
  const bank = new Float32Array(read("bank"));
  const {
    hero,
    vrm,
    raw,
    player: p,
    advance,
    lights,
  } = await createHero(read("model"), config, bank, !record);
  scene.add(hero, ...lights);
  const stage = await setup({ T, scene, read, model: vrm });
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1.08, 0.58),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        "varying vec2 p;void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "varying vec2 p;void main(){gl_FragColor=vec4(.105,.056,.13,.54*exp(-dot(p,p)*22.));}",
    }),
  );
  shadow.rotation.x = -Math.PI * 0.5;
  scene.add(shadow);
  const resize = () => {
    renderer.setPixelRatio(record ? 1 : Math.min(1.7, devicePixelRatio));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  resize();
  addEventListener("resize", resize);
  const readInput = controls();
  const tick = (input, dt) => {
    const state = advance(input, dt);
    shadow.position.set(p.x, 0.003, p.z);
    shadow.scale.setScalar(1 - state.leap * 0.24);
    const distance = Math.max(3.26, 3.22 * height, Math.min(3.35, height * 2.52) / camera.aspect);
    const focus = Math.min(0.89, 0.67 * height) + 0.29 * Math.sin(Math.PI * state.jump) ** 2;
    camera.position.set(p.x * 0.88, 1.36 + 0.18 * state.leap, p.z + distance);
    camera.lookAt(p.x * 0.94, focus, p.z);
    stage(p, state);
    if (record) {
      const { profile: _profile, ...status } = p;
      return { ...status, ...state };
    }
  };
  const draw = () => renderer.render(scene, camera);
  let last = performance.now(),
    carry = 0;
  const update = (now) => {
    carry += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (carry >= 1 / 60) {
      tick(readInput(), 1 / 60);
      carry -= 1 / 60;
    }
    draw();
  };
  tick(readInput(), 0);
  draw();
  $("status").hidden = true;
  $("hud").hidden = record;
  document.documentElement.dataset.ready = "true";
  if (record) return { bank, tick, draw, raw };
  renderer.setAnimationLoop(update);
}
