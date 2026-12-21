// One animation tick per offscreen frame. Hold each key briefly and leave
// room to observe the return to guard even after the user retimes a clip.
export function drill({ clips }) {
  const input = [],
    windows = [];
  let frame = 0;
  function press(n, right = 0, jump = 0, j = 0, k = 0) {
    input.push([n, right, 0, 0, jump, j, k]);
    frame += n;
  }
  function strike(name, moving = false) {
    const start = frame;
    const right = Number(moving);
    press(2, right, right, Number(name === "slash"), Number(name === "parry"));
    press(Math.ceil(clips[name].seconds * 60), right);
    windows.push({ name, moving, start, end: frame });
    press(24);
  }
  press(28);
  strike("slash");
  strike("parry");
  press(15, 1);
  strike("slash", true);
  return { input, windows, frames: frame };
}

function angle(a, b) {
  const d = a.reduce((sum, v, i) => sum + v * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

export function checkSword(text, sequence, baseline = false) {
  const rows = [...text.matchAll(/SwordSample (\d+) (\w+) ([^\r\n]+)/g)].map(
    ([, id, name, rest], i) => {
      const numbers = rest.trim().split(/\s+/).map(Number);
      const [time, grip, ...p] = numbers;
      const dir = p.slice(0, 3),
        [x, z, air] = p.slice(3, 6),
        feet = p.slice(6);
      if (
        +id !== i ||
        !numbers.every(Number.isFinite) ||
        grip < 0 ||
        Math.abs(Math.hypot(...dir) - 1) > 0.001 ||
        feet.length < 6 ||
        feet.length % 3
      )
        throw Error("Malformed sword sample at frame " + i);
      return { name, time, grip, dir, x, z, air, feet };
    },
  );
  if (rows.length !== sequence.frames) throw Error("Incomplete sword check. Rebuild with --build.");
  return sequence.windows.map(({ name, moving, start, end }) => {
    const base = rows[start - 1];
    let foot = 0,
      grip = 0,
      arc = 0,
      step = 0,
      samples = 0;
    for (let i = start; i <= end; i++) {
      const row = rows[i];
      if (row.feet.length !== base.feet.length) throw Error("Missing boot sample.");
      if (!moving)
        for (let j = 0; j < base.feet.length; j += 3) {
          const delta = base.feet.slice(j, j + 3).map((v, k) => v - row.feet[j + k]);
          foot = Math.max(foot, Math.hypot(...delta));
        }
      grip = Math.max(grip, row.grip);
      const change = angle(rows[i - 1].dir, row.dir);
      arc += change;
      step = Math.max(step, change);
      if (change > 0.1) samples++;
    }
    const jump = moving && rows.slice(start, end).some((r) => r.air > 0);
    const travel = Math.hypot(rows[end].x - base.x, rows[end].z - base.z);
    const result = {
      name: rows[start].name,
      moving,
      start,
      end,
      travel,
      jump,
      footMm: moving ? null : foot * 10,
      gripMm: grip * 10,
      samples,
      arcDegrees: arc,
      stepDegrees: step,
    };
    if (
      !baseline &&
      (rows[start].name !== name ||
        rows[start].time !== 0 ||
        rows[end].time >= 0 ||
        (moving && (!jump || travel < 0.005)) ||
        foot > 2 ||
        grip > 2.5 ||
        samples < 5 ||
        arc < 90 ||
        step > 75)
    )
      throw Error("Sword check failed: " + JSON.stringify(result));
    return result;
  });
}
