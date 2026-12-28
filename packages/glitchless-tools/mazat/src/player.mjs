import { applyHybrid } from "glitchless-hybrid";
import * as T from "three";
import { eyesAt, lightIrises } from "glitchless-performance";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { applyMazatStyle, studioLights } from "./src/integration/loader.mjs";

const $ = (id) => document.getElementById(id);
async function show() {
  const canvas = $("stage");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(27, 1, 0.08, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 0.28;
  controls.maxDistance = 12;
  controls.maxPolarAngle = 2.3;
  controls.minPolarAngle = 0.7;
  const settings = JSON.parse($("settings").textContent);
  const blob = await fetch("data:application/octet-stream;base64," + $("vrm").textContent);
  const gltf = await new GLTFLoader()
    .register((p) => new VRMLoaderPlugin(p))
    .parseAsync(await blob.arrayBuffer(), "");
  const model = gltf.userData.vrm;
  if (!model?.humanoid) throw Error("The model is missing its VRM humanoid.");
  applyMazatStyle(model, gltf.parser.json);
  model.userData?.setPS2Light?.(settings.light);
  const trim = settings.hybrid ? applyHybrid(T, model, settings) : undefined;
  if (!settings.hybrid && settings.style === "Anime" && !settings.imported)
    lightIrises(model, settings.eyeColor);
  const eyes = ["leftEye", "rightEye"]
    .map((n) => model.humanoid.getRawBoneNode(n))
    .filter(Boolean)
    .map((n) => [n, n.quaternion.clone()]);
  scene.add(model.scene, ...studioLights(settings.light));
  const bone = (name) => model.humanoid.getNormalizedBoneNode(name);
  const head = bone("head"),
    chest = bone("chest") ?? bone("spine");
  const rest = head.quaternion.clone();
  const chestRest = chest.quaternion.clone();
  const expr = model.expressionManager;
  const expressions = ["happy", "relaxed", "surprised", "angry", "sad"].filter((k) =>
    expr?.getExpression(k),
  );
  for (const k of expressions) $("expression").add(new Option(k[0].toUpperCase() + k.slice(1), k));
  if (!expressions.length) $("expression").hidden = true;
  for (const side of ["left", "right"]) {
    const sign = side === "left" ? -1 : 1;
    bone(side + "UpperArm").rotation.z = sign * 1.04;
    bone(side + "LowerArm").rotation.y = sign * -0.17;
  }
  model.update(0);
  model.scene.updateMatrixWorld(true);
  model.springBoneManager?.reset();
  const bounds = new T.Box3().setFromObject(model.scene, true);
  const size = bounds.getSize(new T.Vector3());
  const height = size.y;
  const hip = bone("hips").getWorldPosition(new T.Vector3());
  const pivot = head.getWorldPosition(new T.Vector3());
  const crown = bounds.max.y;
  const shadow = new T.Mesh(
    new T.PlaneGeometry(height * 0.88, height * 0.46),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        "varying vec2 p;void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "varying vec2 p;void main(){gl_FragColor=vec4(.08,.08,.17,.24*exp(-dot(p,p)*22.));}",
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(hip.x, bounds.min.y + 0.002, hip.z);
  scene.add(shadow);
  let frame = "full",
    time = 0,
    playing = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  function focus(type) {
    frame = type;
    const full = type === "full",
      face = type === "face";
    const span = full
      ? height * 1.19
      : face
        ? Math.max((crown - pivot.y) * 2.04, height * (settings.style === "Chibi" ? 0.54 : 0.263))
        : height * (settings.style === "Chibi" ? 0.84 : 0.565);
    const center = full ? bounds.min.y + height * 0.516 : crown - span * 0.427;
    const distance =
      Math.max(
        span,
        (full ? Math.min(size.x * 1.14, height * 0.87) : span * 0.88) / camera.aspect,
      ) /
      (2 * Math.tan((camera.fov * Math.PI) / 360));
    controls.target.set(pivot.x, center, 0);
    camera.position.set(pivot.x + 0.125 * distance, center + 0.025 * distance, 0.992 * distance);
    controls.update();
    for (const b of document.querySelectorAll("[data-frame]"))
      b.setAttribute("aria-pressed", String(type === b.dataset.frame));
  }
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    focus(frame);
  }
  window.addEventListener("resize", resize);
  for (const b of document.querySelectorAll("[data-frame]"))
    b.onclick = () => focus(b.dataset.frame);
  const update = () => {
    $("play").textContent = playing ? "Pause" : "Play";
    $("play").setAttribute("aria-pressed", String(playing));
  };
  $("play").onclick = () => {
    playing = !playing;
    update();
  };
  $("turn").onclick = () => {
    controls.autoRotate = !controls.autoRotate;
    $("turn").setAttribute("aria-pressed", String(controls.autoRotate));
  };
  $("name").textContent = settings.name;
  $("labels").textContent = settings.style + "   /   " + settings.shading;
  controls.autoRotateSpeed = 1.75;
  update();
  resize();
  const clock = new T.Clock();
  const q = new T.Quaternion(),
    angles = new T.Euler();
  let expression = null;
  function draw() {
    const dt = Math.min(0.05, clock.getDelta());
    if (playing) time += dt;
    chest.quaternion
      .copy(chestRest)
      .multiply(q.setFromEuler(angles.set(0.013 * Math.sin(time * 2), -0.07, 0)));
    head.quaternion
      .copy(rest)
      .multiply(
        q.setFromEuler(
          angles.set(
            0.025 * Math.cos(time * 1.5),
            0.155 + 0.055 * Math.sin(time * 0.95),
            -0.045 + 0.017 * Math.sin(time * 1.3),
          ),
        ),
      );
    const gaze = eyesAt(time, {
      look: -0.046 * Math.sin(time * 0.95),
      lift: 0.014 * Math.cos(time * 1.5),
    });
    if (expr) {
      if (expression) expr.setValue(expression, 0);
      expression = $("expression").value;
      if (expression) expr.setValue(expression, 0.81);
      if (expr.getExpression("blink")) expr.setValue("blink", gaze.blink);
    }
    model.update(playing ? dt : 0);
    trim?.(playing ? dt : 0);
    q.setFromEuler(angles.set(gaze.pitch, gaze.yaw, 0));
    for (const [eye, base] of eyes) eye.quaternion.copy(base).premultiply(q);
    controls.update(dt);
    renderer.render(scene, camera);
  }
  draw();
  $("status").hidden = true;
  document.documentElement.dataset.ready = "true";
  renderer.setAnimationLoop(draw);
}
show().catch((e) => {
  $("status").textContent = "Preview failed. " + e.message;
  console.error(e);
});
