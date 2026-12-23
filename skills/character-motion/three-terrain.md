# Live terrain in Three.js

Use terrain-three.mjs with character-motion.mjs and the game's Three.js install. Tested with Three.js r180. The module takes the same THREE namespace, Capsule class and Octree as the loader. There is no physics service or server. Keep dynamic mesh animation and physics separate.

## Integrate

Set up one static collision group per world. Use simple closed meshes with outward winding, world transforms applied and consistent metre scale. Include solid steps, blockers, ramps, walls and ceilings. Leave out characters, foliage and decorative trim. Rebuild the tree after changing colliders. For instanced visuals supply explicit collider proxies. The sample motor uses an upright capsule on static terrain. Keep an existing character controller for games with dynamic rigid bodies, network prediction or moving supports. Supply its accepted position, speed and grounded state to the pose layer instead of double-moving the actor.

```js
import * as THREE from "three";
import { Capsule } from "three/addons/math/Capsule.js";
import { Octree } from "three/addons/math/Octree.js";
import { controller, bindMotion } from "./character-motion.mjs";
import { staticTerrain, capsuleMotor, terrainLegs } from "./terrain-three.mjs";

solids.updateWorldMatrix(true, true);
const world = staticTerrain(THREE, Capsule, new Octree().fromGraphNode(solids));
const motor = capsuleMotor(THREE, world, spawnFeet, {
  radius: 0.3,
  height: 1.84,
  stepHeight: 0.17,
  speed: 3.55,
  gravity: 13.23,
  jumpSpeed: 4.38,
  maxHurdle: 0.36,
  margin: 0.07,
});
const drive = controller(settings);
const rig = bindMotion(THREE, actor, boneOverrides);
const legs = terrainLegs(THREE, rig, world, { sole: ankleHeight });
let heading = initialYaw,
  landing = 0;
function tick(dt, input) {
  const m = motor.step(dt, input);
  if (input.x || input.z) heading = Math.atan2(input.x, input.z);
  landing = m.landed ? 1 : Math.max(0, landing - dt * 4.4);
  const s = drive.update({
    dt,
    speed: m.speed,
    heading,
    cycle: cycleMetres,
    run: runWeight(m.speed),
    air: +!m.grounded,
    landing,
  });
  rig.restore();
  actor.position.copy(m.position);
  actor.rotation.y = s.yaw;
  sampleFreshLocalClips(s.phase, s.run, m.grounded, m.vy, dt);
  rig.savePose();
  applyUpperBody(s);
  actor.updateMatrixWorld(true);
  const contacts = legs.solve({ ...m, dt }, s);
  solveGripAndCloth(dt);
  return { m, contacts };
}
```

The actor is a direct child of an identity scene, upright with unit scale, Y up, +Z forward. Keep imported rest rotation inside that parent. Use a Vector3 at the capsule bottom for spawnFeet. Place it clear of solids and within 5 cm of the floor to start grounded. Use actual body height and ankle pivot above the sole, in metres. Example pairs from testing were 1.84 and 0.07551 for boots, 1.74 and 0.1312 for sandals. Measure every new rig. Supply the profile, heading in radians, metres per full stride cycle, binding overrides and clip, upper body and grip hooks from the host. Use the controller's facing when strafing. Match idle, walk and run to accepted speed. Remove world travel and vertical lift from jump clips. Let gravity move the capsule. Sample airborne poses from takeoff to contact, then blend to the current gait.

Call tick from a fixed-step accumulator at 60 or 30 Hz. Never pass a whole stalled frame. Use normalized x and z in the horizontal plane. jump is a held boolean with a rising edge, assist is opt-in. Keep jump available while assistance is off. Clear held inputs on blur. On respawn call motor.reset(spawnFeet), rig.restore(), legs.release() and drive.reset(heading). Clear the landing pulse and reacquire the ground. Never combine the legacy rig.apply foot solve with legs.solve in one frame.

## Shoe setup for stairs and slopes

Pass a shoe to terrainLegs for the close character. Omitting it keeps the single ankle ray. Measure the shod mesh on flat ground, with the actor facing +Z. Measure sole vertically from the foot joint to the floor, toe and heel horizontally forward and back from that joint, and halfWidth laterally to the outer edge. Use positive metres. Capture ankle world quaternions in this flat pose with the actor parent unrotated, in rig.legs order. Measure again when footwear or rest pose changes.

```js
const rest = rig.legs.map(({ foot }) => foot.getWorldQuaternion(new THREE.Quaternion()).toArray());
const shoe = { toe, heel, halfWidth, rest, lead: 0 };
const legs = terrainLegs(THREE, rig, world, { sole: ankleHeight, shoe });
```

Start lead at zero. If a forward run consistently plants behind the body, divide the observed shortfall in metres by accepted speed in m/s. Try small changes in seconds, for example 0.01. The limit is ±0.12 seconds and the base offset is capped at 21 cm. Use zero for strafing and backwards travel. Check idle for repositioning on step edges.

The solver searches near touchdown for one tread, holds position and heading in stance, and probes both sides of the rotated sole from heel to toe during swing. A high lift, excessive reach, sharp pivot or loss of support releases the lock. Use plant 1 for full correction. The extra rays cost more, so profile crowds separately. Static supports only. Flexible toes, very thin edges and unreachable contacts can still penetrate or float.

For a repeatable comparison, mark stance from the uncorrected clip once. Compare horizontal world displacement of the same forefoot point between consecutive marked frames. Also transform toe and heel samples into world space after IK and compare each to collision height throughout the stride. Count penetrations deeper than 5 mm and review the worst contact gaps. Check both directions and inspect the rendered shoe, especially if the toe joint animates independently.

### Hip movement and weight transfer

Pass balance at construction, for example `terrainLegs(THREE, rig, world, {sole: ankleHeight, shoe, balance: 0.6})`. Supply an upright actor with yaw from the controller and the actual accepted world position. The helper updates rig.hips before the final pin. Call rig.restore() and rig.savePose() around fresh clip sampling on every tick, including repeated poses.

The range is 0 to 1. Zero preserves the old solve. Start around 0.5 and raise it on rigid clips. In one hillside test we used 0.9 on a realistic rig with existing sway and 1 on a stylized rig with little lateral motion. Lower it if the clip already banks, the shoulders lean twice or the knees cross. Add upper-body aim or weapon constraints after balance. Keep capsule movement, animation distance and camera tracking independent of the pelvis.

During a run the hips load the supporting leg, roll with the step and twist with the fore-aft foot separation. Turn lean uses signed heading change and accepted speed, so stationary camera turns add no lean. A walkable probe up to 52 cm ahead helps the hips settle before a drop. Recovery follows world height. Nonzero balance also widens the footwear search near a riser and holds a pivot longer. Use measured shoes for the reach correction. Release on teleport, rig swap or respawn.

Record a straight climb and a running U-turn on the slope in both directions. Compare matched clips, capsule paths, stance marks and camera framing at 30 and 60 Hz. Watch the hips from the front and the feet from the side. Excessive lateral movement can be as distracting as none. Compare the maximum single-frame vertical change at the same tick rate, and inspect knee bends, gaps and toe clearance before accepting the motion.

### Fixing a late slide or floating heel

Check the last loaded frame before toe-off. If the trailing leg straightens and the shoe leaves its anchor, inspect reach and the planned landing before increasing plant weight. With measured shoes the solver starts long forward strides earlier, adds up to 11.5 cm of lead on uphill ground and prefers one consistent supporting plane. This keeps reach available through the end of stance. When a planted target still exceeds reach, the hips can shift horizontally by up to 9% of leg length. The correction eases out and clears on release. Keep this offset on the visual rig. Do not apply it to the gameplay capsule or root motion.

Compare the same source stance samples before and after at both 30 and 60 Hz. Check the maximum drift, gap, swing speed and hip motion around the worst step. Inspect both sides of the slope transition. Watch for a rushed swing if lead is too high. If both legs cannot reach, shorten the stride or retime the source contact. Keep the stance mask fixed for the comparison.

## Collision and IK checks

The adapter uses short sampled capsule sweeps with first-hit refinement. Choose a step height smaller than jump obstacles. A rounded capsule can hit the edge of a stair before its center reaches the tread. Check the top surface, slope, ceiling and step height together. Auto traversal checks a forward obstacle, arc and five landing samples, assuming constant approach speed and level static ground. It rejects missing support or a low roof. It cannot anticipate a sudden reversal, thin moving obstacles or changes to gravity. Use the host's continuous physics queries for those games.

Test clear, low ceiling, missing landing, assist off and manual jump. Record rows after the leg solve using the same CSV fields as the [Unreal guide](terrain.md), including the optional shoe columns for drift and clipping plus LeftSoleGap and RightSoleGap for hover. For comparison with Unreal, use X = 100 times position.x, Y = 100 times position.z, Z = 100 times position.y. Air is 1 when airborne. Accumulate blocked ticks while driving into a wall. Log weight and 100 times raw and error from each contact immediately, since records are reused. Measure at the same fixed step. Compare takeoff, landing, stopping distance and vertical ankle error. Inspect knees, toe tips and heel slide visually too.

For the standalone package run `node --test test/*.test.mjs` with three available in the project and a C++17 compiler for the parity test. The browser runtime only needs JavaScript and Three.js.
