// The standalone arena shares this key set with touch controls.
export function keyboard(keys = new Set()) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const clear = () => keys.clear();
  const allowed = new Set([
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Space",
    "ShiftLeft",
    "ShiftRight",
    "KeyJ",
    "KeyK",
  ]);
  addEventListener(
    "keydown",
    (event) => {
      if (!allowed.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      keys.add(event.code);
    },
    options,
  );
  addEventListener("keyup", (event) => keys.delete(event.code), options);
  addEventListener("blur", clear, options);
  document.addEventListener("visibilitychange", clear, options);
  const has = (a, b) => keys.has(a) || keys.has(b);
  const read = () => ({
    x: Number(has("KeyD", "ArrowRight")) - Number(has("KeyA", "ArrowLeft")),
    z: Number(has("KeyS", "ArrowDown")) - Number(has("KeyW", "ArrowUp")),
    run: has("ShiftLeft", "ShiftRight"),
    jump: keys.has("Space"),
    attack: keys.has("KeyJ"),
    kick: keys.has("KeyK"),
  });
  read.dispose = () => {
    controller.abort();
    clear();
  };
  return read;
}
