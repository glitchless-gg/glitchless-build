# One motion profile, two runtimes

Copy the linked files into game source if needed. The JavaScript module takes the project's Three namespace. The C++ driver uses the standard library. Names in the snippets such as sampleClips and sweepArc are hooks supplied by the game.

## Authoring

Start with a short JSON file. Omitted fields take the module defaults. Validate with profile() before saving. Change one feature per take.

```json
{
  "stride": 1,
  "cadence": 1,
  "armSwing": 1.15,
  "lean": 6,
  "bank": 9,
  "load": 0.065,
  "plant": 0.95,
  "turnRate": 7,
  "maxHurdle": 0.3,
  "clearance": 0.09
}
```

Stride multiplies metres per complete stride cycle. Cadence multiplies desired cycles per second. Multiply desired movement speed by speedScale once before collision if the game permits speed changes. At locked gameplay speeds, respect the actual displacement and leave cadence at 1. Stride also needs matching stride warping or a suitable clip. Foot locking can only hide small residual errors.

Lean and bank are degrees, turnRate is radians per second. armSwing scales the existing gesture. load is maximum pelvis compression in metres. plant weights the contact solve from 0 to 1. maxHurdle and clearance are metres. Keep measurements like sole height with each rig, separate from style. Use tune(patch, seconds) for transitions and avoid resetting phase at clip changes.

## Three.js

Use a unit-scale parent whose local Y points up and +Z points forward. Orient the imported model inside it. Bind once. The defaults cover Humanoit and Mazat raw joint names. Overrides accept exact node names or objects for hips, spine, head, lThigh, lKnee, lFoot, lArm, lWrist and matching r names. Check for duplicate names. The solver expects upright hips parent axes and an articulated leg.

```js
import { controller, bindMotion, hurdle } from "./character-motion.mjs";
const drive = controller(settings);
const rig = bindMotion(THREE, actor, boneOverrides);
function tick(frame) {
  rig.restore();
  // dt in seconds, speed in horizontal m/s, heading in radians from +Z toward +X.
  // cycle is metres per full cycle. run, air and landing are envelopes in [0,1].
  const s = drive.update(frame);
  actor.rotation.y = s.yaw;
  sampleClips(s.phase, s.run, frame); // write the unmodified pose, including jump
  actor.updateMatrixWorld(true);
  rig.apply(s, {
    groundAt: floorHeight,
    sole: ankleHeight,
    arms: !attacking,
    torso: !aiming && !attacking,
  });
  solveGripAndCloth(frame.dt);
}
```

Use accepted displacement divided by dt. Supply facing separately from velocity when strafing. Use the game simulation's fixed step and interpolate presentation. Drive air toward 1 at the apex and back to 0 on landing. Peak landing just after touchdown and decay over about 0.15 s. Return a world-space floor Y from floorHeight(x,z) or NaN for missing ground. Set lift only for an additional pelvis offset in metres. Apply it once. On discontinuities call rig.restore(), rig.release() and drive.reset(heading). On disposal restore before switching mixers.

For automatic low hurdles, probe the next face along travel at each fixed tick until an action starts. The hit contains distance to leading face, height, depth along travel and signed landing floor difference in metres. Pass [takeoffSeconds, touchdownSeconds] measured from the jump clip start. The candidate gives those two times, total travel distance to contact and required apex in metres. Reject if the animated feet or capsule would intersect. The host sweep must also check headroom, approach angle and walkable landing. A null result never authorizes traversal.

```js
if (grounded && !busy && !manualJump && movingIntoFace) {
  const plan = hurdle(drive.settings, hit, speed, flight, sweepArc);
  if (plan) {
    rig.release();
    beginJumpOnce(plan);
  }
}
```

## Unreal Engine 5.9 live

Generate Config.h from the same JSON during asset preparation. Use one profile header per build or give additional profiles unique constant names.

```js
import fs from "node:fs";
import { profileHeader } from "./character-motion.mjs";
fs.writeFileSync("Config.h", profileHeader(JSON.parse(fs.readFileSync("motion.json", "utf8"))));
```

Keep CharacterMotion.h alongside Config.h. Store a CharacterMotion::Driver per pawn. Call Driver.Tune(CharacterMotion::Configured, 0) at initialization. For a transition, copy Driver.Settings(), change fields and call Tune with a positive blend duration. Handle a false return. Use the actual capsule velocity and the desired facing. For an ordinary +X forward pawn use the following conversion.

```cpp
CharacterMotion::Input Step{Dt, Velocity.Size2D() * .01,
    FMath::DegreesToRadians(90.0 - DesiredYawDegrees), CycleMetres,
    RunWeight, AirWeight, LandingPulse};
if (Driver.Update(Step)) {
    const auto& S = Driver.Sample();
    const auto& P = Driver.Settings();
    FacingDegrees = 90.0 - FMath::RadiansToDegrees(S.yaw);
    CyclePhase = S.phase;
    PelvisDropCm = 100.0 * P.load * S.compression * (1.0 - S.air);
    BankDegrees = P.bank * S.turn;
}
```

Expose these outputs to the animation instance. Feed normalized phase to synchronized sequence evaluators, lean into the turn using the rig's axes and adjust pelvis before two-bone IK. Weight planted goals by foot contact curves times plant, release on lift or when unreachable, preserve foot orientation and provide a forward knee pole. Keep grips above locomotion. For obstacles call CharacterMotion::Hurdle with the settings, Hit, speed, takeoff, touchdown, a bool sweep callback and an output Plan. Movement owns the capsule. The driver supplies signals and leaves animation graph wiring to the host.

## Cross-engine comparison

For fixed takes record every imported skin joint in local space after all pose work. Use unique bone names and a separate unscaled, yaw-only travel group. Use the identical named hierarchy imported via Interchange with the Y and Z axis exchange in CharacterTake.h. Check rest pose, bone rolls and units first. Verify against a neutral sample before recording an entire course.

```js
import { recorder } from "./character-motion.mjs";
const take = recorder(skinJoints, 30);
for (const frame of fixedFrames) {
  tick(frame);
  take.capture(actor);
}
const { bones, data } = take.finish();
// Write on the local tool side. Transfer bytes from a browser if necessary.
fs.writeFileSync(stem + ".bones", bones);
fs.writeFileSync(stem + ".bin", new Uint8Array(data.buffer));
```

Load trusted local pairs with FCharacterTake::Load(Stem, Rig) on a UPoseableMeshComponent using the same mesh. Abort on false. Call Apply(Rig, seconds) on the game thread, or pass false as the third argument to skip travel. The reader clamps at the ends. Samples use little-endian float32, four travel values then seven per joint for translation and quaternion. Rebind after changing meshes. This path omits facial morphs, scale animation, cloth simulation and player input. Never report replay as a test of live collision or responsiveness.
