# Motion controls for Glitchless Anime

## Play in both engines

Each `make` or Build live save writes a complete preview folder. The original VRM remains editable through its project. Keep the export together. In the examples below `Hero` is the export folder.

- **Three.js** opens offline in `Hero/play.html`. For portrait and expression checks, open `Hero/index.html`.
- **Unreal Engine 5.9** uses `node Hero/UE/launch.mjs`. On macOS double-click `UE/Play.command`. On Windows use `UE/Play.cmd`. The first run builds a C++ editor module, imports the mesh and materials, then launches the game. Later runs reuse the build and assets. Use `--prepare` to stop after import. Open `UE/MotionStage.uproject` and press Play for editor work. The empty Entry map spawns the set at play time.
- Use Node 22.12+, a local UE 5.9 editor and its matching C++ toolchain. Set `UE_ROOT` to the installation containing Engine if discovery fails. Python runs inside Unreal. Allow time for the first shader build. The browser preview works independently.
- Walk with WASD or arrows, hold Shift to run, press Space to jump, J or primary click to attack and K for the alternate ground attack. Hold to repeat. Three.js also supports touch. Steering stays live in the air and while attacking. The bounded practice stage has no opponents, damage or terrain collision.

## Sword combat in Unreal 5.9

Use a fresh export with UE/SourceArt/sword.bin. For an older project use make with source Hero/character.avatar.json, motion Hero/motion/profile.json and a new out folder. Preserve any custom C++ or stage files separately. Retune updates existing banks and the web module. It leaves the Unreal template, prop and imported assets intact.

```sh
node Hero/UE/launch.mjs --sword --test --all-frames
node Hero/UE/launch.mjs --sword
```

Double-click UE/Sword.command on macOS or UE/Sword.cmd on Windows to play with the trail. J or primary click cuts down. K parries up. Hold to repeat. WASD, Shift, Space and R still work. Omit --sword for unarmed controls. To use the armed setup in the editor, start it with -SwordMode. This is a practice stage. The game owns enemies, collision, scoring and damage.

Edit sword in Hero/motion/profile.json, then retune using that file and restart Play. A partial profile also works on make.

```json
{
  "sword": {
    "spacing": 0.125,
    "roll": -0.45,
    "slash": { "windup": 0.24, "cut": 0.16 },
    "parry": { "hold": 0.12, "recover": 0.39 }
  }
}
```

The shared guard and per-move draw, hit and finish arrays use [blade yaw, elevation, torso turn, sink, side, lift, reach]. Angles use radians. Sink, stance and stagger scale with leg length. Side, lift and reach scale with arm length. Adjust grip and spacing in metres. Time windup, cut, hold, follow and recover in seconds. Both moves share a guard for smooth repeats. The Three.js preview exports swordSettings and uses those defaults in swordRig and swordAction. Explicit game overrides win.

The exporter solves the two arms, hips, ankles and fingers against this VRM at 120 Hz. Unreal interpolates local bone rotations and the right-hand socket from the same samples. Keep that layer above the spine at full strength during movement. Let the legs walk and jump. Use sword.clips in UE/SourceArt/motion.json to time game events. Detect crossing contact on the gameplay clock, hold through release, then follow through. Don't replace the pose with a punch track or move the sword independently.

Keep the practice sword or replace UE/SourceArt/Sword.glb with one trusted static mesh in metres. Bake its transforms, place the leading palm at the origin and point the blade along +Y. Leave space behind the origin for the support hand. Use vertex colors or add one matching Sword.png or Sword.jpg base-color map alongside a UV-mapped mesh. Use --import after changing the prop. Check both palms and the blade tip on the actual mesh. Bad pivots can pass a socket check.

The silent --sword --test drill captures a planted slash, a rising parry and a traveling jump attack at 60 Hz. Inspect UE/Saved/MotionCheck/sword.json and the PNGs. Require less than or equal to 20 mm drift at the ankles and available toes during planted strikes and 25 mm error at the palms for all strikes. Require at least five moving samples and 90 degrees of total blade travel, with each step at most 75 degrees. Confirm recovery to guard. Moving attacks allow foot travel. Inspect the grip, planted soles, clothing and collision clearance at full and reduced speed. The drill uses scripted inputs. Check live keys separately.

For comparisons add --baseline to --sword --test for the old jab and kick with a rigid sword attachment. This mode records observations without enforcing two-handed limits. Save each take outside Saved/MotionCheck before the next run. Match the camera, prop, keys, resolution and frame rate. For a clean comparison leave --trail off. For an effects pass, add --trail to sweep a tapered ribbon along the outer blade during the cut. Use --side for a three-quarter view, --hd for 1440 square and --all-frames for every frame.

## Change the motion

Search by name or ID with `glitchless-anime motions --query kick`. The complete installed list is in `Hero/motion/available.json`. The names in `motion/profile.json` are input roles. Assign any compatible clip to a role. The library is pinned, so verify IDs locally.

Edit the profile and save. A minimal profile can contain just these changes. Omitted settings inherit the kit defaults.

```json
{
  "version": 1,
  "walkSpeed": 1.04,
  "slots": {
    "walk": { "clip": "studio-215", "rate": 1.2 },
    "run": "studio-208",
    "jab": { "clip": "studio-229", "rate": 1.23 },
    "movingJab": { "clip": "studio-229", "rate": 1.38, "movingLegs": 0.02 },
    "airAttack": { "clip": "studio-229", "rate": 1.55 },
    "kick": { "clip": "studio-225", "rate": 1.14 }
  }
}
```

Apply it with the following command from the parent of Hero. Substitute `node bin/glitchless-anime` with the correct path if the CLI is not on PATH.

```sh
glitchless-anime retune --source Hero/motion/profile.json
```

Reload the browser and restart Play or relaunch Unreal. Retune rewrites the web preview, selected clip data, Unreal timing and pose samples. It preserves the VRM, rig, compiled module and imported assets. For an alternate take or an older export, make a new folder.

```sh
glitchless-anime make --source Hero/character.avatar.json --motion Hero/motion/profile.json --out HeroB
```

In Build use `glitchless_anime` with these arguments. The motion field on make or live save also accepts a profile object.

```json
{"action":"motions","query":"run"}
{"action":"make","recipe":{"template":"ren","name":"Hero"},"motion":{"slots":{"kick":"studio-203"}},"out":"Hero"}
{"action":"retune","source":"Hero/motion/profile.json"}
```

| Setting                      | What to change                                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| idle, walk, run              | Loop clips. Keep matching foot contact at the cuts. Walk and run share stride phase.                                                                                                           |
| jump                         | Full body. Choose a clip with hip motion. Set lift to scale vertical travel.                                                                                                                   |
| jab, kick                    | Primary and alternate grounded attacks. Names stay the same even when swapping the animation.                                                                                                  |
| movingJab, airAttack         | Optional overrides for a moving primary attack and either air attack. Both fall back to jab. The controller chooses at strike start.                                                           |
| walkSpeed, runSpeed          | World speed in metres per second. Run must be faster. Tune cycle rate separately if feet slide.                                                                                                |
| rate, start, end             | Rate is a multiplier from 0.1 to 5. Start and end are fractions of the source take. A 2 s clip from 0.25 to 1 at rate 1.5 plays for 1 s.                                                       |
| fadeIn, fadeOut              | Fractions of a jump or strike. Use positive values totaling at most one. Shorten the attack fade for faster contact.                                                                           |
| legs, movingLegs             | Lower-body contribution from 0 to 1 while still or moving. For a running punch set movingLegs to 0. Full jump weight protects the airborne pose.                                               |
| armSpread, relaxLegs, ground | Optional pose corrections. Use radians for shoulder clearance and 0 to 1 for leg relaxation. Ground corrects the lowest recognized shoe during planted actions. Disable it for airborne kicks. |

## Bring your own animation

Add a named entry to `custom` and select its ID like any other clip. This example makes the primary attack a brief nod so you can test a new track quickly.

```json
{
  "custom": {
    "local-nod": {
      "duration": 0.45,
      "tracks": {
        "head": [
          [0, 0, 0, 1],
          [0.13, 0, 0, 0.9915],
          [0, 0, 0, 1]
        ]
      }
    }
  },
  "slots": { "jab": { "clip": "local-nod", "legs": 0, "movingLegs": 0, "rate": 1 } }
}
```

Use IDs starting with `local-`. For mocap, retarget to normalized VRM humanoid local rotations relative to rest first. Sample all tracks uniformly across duration in seconds. Each sample is an XYZW quaternion. The identity is [0,0,0,1]. Use identical frame counts per track. Optional `hipsY` contains one vertical offset per frame in metres at the reference hip height of 0.877 m. The controller supplies horizontal travel. Unkeyed channels start from the idle reference. Include the full upper body for a custom strike. Raw FBX, video and camera-space joint positions require conversion. Respect motion and avatar rights.

## Verify and integrate

Run `node Hero/UE/launch.mjs --test` to capture a silent exercise into `UE/Saved/MotionCheck`. Add `--all-frames` to keep every 30 fps frame. Edit `UE/SourceArt/check.json` to change test inputs. Each row is [frames, right, forward on screen toward camera, run, jump, primary, alternate]. This file only drives the check. Inspect start, turns, foot contacts, jumps, moving strikes and landings. Use `--build` after changing native code and `--import` to refresh generated material setup. Use a fresh export for a different mesh.

Both players use the same retargeted bank. The exporter reads each skin and maps the rig by humanoid role. In Three.js use the supplied VRM loader and the motion modules. Resolve the node indices in `UE/SourceArt/motion.json` in the given order. Call `pilot(runtime)`, create `mixer(THREE, vrm, raw, bank, runtime, tailor)` once, and run `simulate` and the returned pose function at 60 Hz. The bank is a Float32Array of `UE/SourceArt/motion.bin`. Apply the parent position and yaw before evaluating the pose. A subsequent normalized VRM update can overwrite those raw rotations.

The Unreal editor project includes source, per-character skeletal mesh import, material setup and an animation instance. Existing games need to integrate their own pawn, collision, input and camera. Use a separate asset folder per character when migrating. Keep SourceArt beside Content for the editor. Cooking and staging runtime data for a distributable game are separate steps. Eye accents and damped sleeve response depend on the rig and garment. Sleeve motion does not simulate cloth collisions. Check custom imports for missing bones, texture support, outlines and morph channels.

## Hybrid garment cloth

UE 5.9 reads SourceArt/cloth.json beside motion.json and simulates fitted fabric after the final pose. Use --panels-only to compare against panel dynamics without weapon contact or --no-cloth for pure skinning. Both switches work with --test and --sword. Native flags are -PanelsOnly and -NoPanelCloth. PoseCheck reports centimetres and contact counts.

Use a low slash and inspect the waist, sleeves and hem in motion. The blade follows the hand socket along local +Z. Adjust BladeBase, BladeTip and Sweep.Radius in EquipSword for other prop bounds in centimetres. Contact pushes fabric only. Sparse vertices and layered clothing can clip. Arbitrary world collision is unsupported. Regenerate with hybrid.cloth set to structured for heavier fabric or off for a skinned export.

Fresh cloth exports enable self-collision by default. To compare with the same garments and blade contact run `node launch.mjs --sword --test --no-self-collision`, preserve the output, then repeat without --no-self-collision. The native flag is -NoSelfCollision. Set hybrid.selfCollision to false at export for a cheaper variant. PoseCheck reports close particle pairs as overlaps and backing clearance failures as crossings. These are diagnostic counts and include hidden fabric. Check the hem during a low slash. Profile in gameplay without --test.
