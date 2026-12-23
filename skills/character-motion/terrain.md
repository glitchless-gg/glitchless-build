# Live terrain in Unreal Engine 5.9

Use a live character for collision, even for a deterministic capture. Keep the playable project's input, default pawn, camera and combat if already present. Do this in a test level or a copy first. Use character-owned in-place clips with root motion extraction disabled in this example.

## Movement owns position

Start with ACharacter, its blocking capsule and UCharacterMovementComponent. Size the capsule to body width and standing height. Set MaxStepHeight below the first jump obstacle. Use a walkable slope limit appropriate to the game. Block Pawn and the foot trace channel on solid surfaces. Give decorative trim no collision. Disable collision on the presentation mesh. Never teleport along the test path or overwrite the capsule's vertical trajectory with an animation curve.

Supply AddMovementInput from actual controls or from repeatable directional input before movement. Keep a separate facing vector for aim and strafe. For a camera looking down negative Y, D moves along positive X, W along negative Y. Use Jump and StopJumping on the normal input edges. Put auto traversal behind a gameplay setting. Call the helper only when approaching a low obstacle, grounded and free to jump. Do not retrigger while jumping or during a manual jump.

```cpp
if (bAssist && !bManualJump && !bBusy && Move->IsMovingOnGround()
    && Direction.Dot(Move->Velocity) > 150
    && CharacterMotion::ClearHurdle(*Pawn, 36, 7))
{
    Pawn->Jump();
    bAssisted = true;
}
// Release an assisted request when falling starts. Keep held manual input separate.
if (bAssisted && Move->IsFalling()) {
    Pawn->StopJumping();
    bAssisted = false;
}
```

ClearHurdle probes a face above step height, its top, five landing points, and 16 capsule segments for headroom. The dimensions above are cm. It assumes a straight approach, standard world Z gravity, a static obstacle and a nearly level landing. It uses the capsule's object channel and normal blocking responses. Match custom collision profiles if needed. It cannot guarantee success with changing velocity, moving platforms, jump hold boosts, network corrections or altered gravity. Keep CharacterMovement authoritative. Use the game's path planner for drops, slopes across a gap or moving supports.

## Bind and solve

Copy TerrainMotion.h and CharacterMotion.h into the game module. Include them before any generated header. Keep a CharacterMotion::TerrainIK and a CharacterMotion::Driver per actor. Bind a registered UPoseableMeshComponent after its skeletal mesh is assigned. Supply actual joint names and the foot pivot height at rest above the ground in the final shoes. Example bindings from two rigs follow. Inspect the skeleton each time.

```cpp
bool ok = Feet.Bind(*Rig, 7.551, TEXT("root"),
    TEXT("l_upleg"), TEXT("l_lowleg"), TEXT("l_foot"),
    TEXT("r_upleg"), TEXT("r_lowleg"), TEXT("r_foot"));
// Alternate VRM example
bool vrmOk = OtherFeet.Bind(*OtherRig, 13.12, TEXT("J_Bip_C_Hips"),
    TEXT("J_Bip_L_UpperLeg"), TEXT("J_Bip_L_LowerLeg"), TEXT("J_Bip_L_Foot"),
    TEXT("J_Bip_R_UpperLeg"), TEXT("J_Bip_R_LowerLeg"), TEXT("J_Bip_R_Foot"));
```

Check the return value. Direct thigh, shin and foot chains are required. Use unit scale and upright axes. Rebind on mesh changes. On teleport call Release and reset the driver and previous origin. Solve on the game thread after movement, for example TG_PostPhysics with the movement component as a tick prerequisite. Do not edit a parallel AnimInstance's bones. If a production AnimBP already owns the skeleton, use the same per-foot query and reach logic to feed pelvis offset, foot normals, knee targets and effector positions to Control Rig or Two Bone IK on that graph. The supplied solver directly supports the poseable component path.

```cpp
const FVector Origin = CharacterMotion::FeetOrigin(*Pawn);
const double SpeedMps = FVector::Dist2D(Origin, Previous) * .01 / Dt;
Previous = Origin;
const bool Air = Move->IsFalling();
if (!Driver.Update({Dt, SpeedMps, Heading, CycleMetres, RunWeight, Air ? 1. : 0., LandPulse})) return;
const auto& S = Driver.Sample();
const FVector Forward(FMath::Sin(S.yaw), FMath::Cos(S.yaw), 0);
// Imported local +Y forward. For +X forward add 90 degrees to the yaw below.
Rig->SetWorldLocationAndRotation(Origin, FRotator(0, -FMath::RadiansToDegrees(S.yaw), 0));
SampleFreshLocalPose(S.phase, SpeedMps, Air, Move->Velocity.Z);
const auto& P = Driver.Settings();
if (!Feet.Solve(*Pawn, Forward, Dt, P.plant, 100 * P.load * S.compression))
    HandleInvalidRig();
```

SampleFreshLocalPose and HandleInvalidRig are host hooks. Initialize Previous at spawn, require Dt above zero and use metres for cycle distance. Supply Heading in radians from +Y toward +X. Blend idle, walk and run with actual speed. For jumps use the airborne clip segment matched to vertical velocity and anticipated contact. Remove authored world lift, keep the bent knees, blend out to the current gait on contact and decay LandPulse over roughly 0.2 seconds. Rewrite the original hip and leg locals every frame before solving. The solver refreshes the pose for rendering. Exclude a second pelvis offset or another foot solver.

## Shoe setup for stairs and slopes

After a successful Bind, call the following once per rig for a close character. Check for false. Skipping this call leaves the inexpensive single ankle trace. Reconfigure after rebinding.

```cpp
const bool bReady = IK.ConfigureShoe(ToeCm, HeelCm, HalfWidthCm, LeadSeconds,
                                     LeftFootFlat, RightFootFlat);
```

Use positive distances from the foot pivot to the toe, heel and outer side of the actual shoe. Bind takes pivot height above the sole in cm. Use each foot's flat component-space FQuat with the actor facing +Y, Z up. Measure from the posed skeleton with the final shoes on level ground. A joint-local rotation can turn the sole sideways. Start LeadSeconds at zero. For forward motion divide persistent touchdown shortfall in cm by speed in cm/s. Tune in 0.01 s steps within ±0.12 s, with a 21 cm base offset cap. Leave zero for strafing or backing up.

The solver searches adjacent tread positions as the leg approaches contact, plants heading and position and tests both sides of the rotated shoe from heel to toe. Set Plant to 1 for full correction. Test turns and loss of ground. Limit the extra traces to nearby actors after profiling. Use static surfaces. Recheck animated toe joints and thin edges separately. Finite reach can still leave a gap or clip a lip.

Mark contact intervals from the uncorrected animation. Compare horizontal travel of a fixed forefoot point over identical consecutive stance samples. Measure toe and heel points after IK against walkable collision on every frame, including swing. Report counts deeper than 0.5 cm, largest gap and peak drift, then inspect close video uphill and downhill. The ankle checker alone cannot certify these measurements.

### Hip movement and weight transfer

After a successful Bind and shoe setup, check `IK.SetBalance(0.6)` once per actor. The component must follow the accepted feet origin and face local +Y. The solver reads component heading and travel, rotates the visual pelvis in world space and then solves both legs. SetBalance clears contacts when changed. Reapply it after a rebind.

The range is 0 to 1. Zero preserves the old solve. Start around 0.5 and raise it on rigid clips. In one hillside test we used 0.9 on a realistic rig with existing sway and 1 on a stylized rig with little lateral motion. Lower it if the clip already banks, the shoulders lean twice or the knees cross. Add upper-body aim or weapon constraints after balance. Keep capsule movement, animation distance and camera tracking independent of the pelvis.

During a run the hips load the supporting leg, roll with the step and twist with the fore-aft foot separation. Turn lean uses signed heading change and accepted speed, so stationary camera turns add no lean. A walkable probe up to 52 cm ahead helps the hips settle before a drop. Recovery follows world height. Nonzero balance also widens the footwear search near a riser and holds a pivot longer. Use measured shoes for the reach correction. Release on teleport, rig swap or respawn.

Record a straight climb and a running U-turn on the slope in both directions. Compare matched clips, capsule paths, stance marks and camera framing at 30 and 60 Hz. Watch the hips from the front and the feet from the side. Excessive lateral movement can be as distracting as none. Compare the maximum single-frame vertical change at the same tick rate, and inspect knee bends, gaps and toe clearance before accepting the motion.

### Fixing a late slide or floating heel

Check the last loaded frame before toe-off. If the trailing leg straightens and the shoe leaves its anchor, inspect reach and the planned landing before increasing plant weight. With measured shoes the solver starts long forward strides earlier, adds up to 11.5 cm of lead on uphill ground and prefers one consistent supporting plane. This keeps reach available through the end of stance. When a planted target still exceeds reach, the hips can shift horizontally by up to 9% of leg length. The correction eases out and clears on release. Keep this offset on the visual rig. Do not apply it to the gameplay capsule or root motion.

Compare the same source stance samples before and after at both 30 and 60 Hz. Check the maximum drift, gap, swing speed and hip motion around the worst step. Inspect both sides of the slope transition. Watch for a rushed swing if lead is too high. If both legs cannot reach, shorten the stride or retime the source contact. Keep the stance mask fixed for the comparison.

## Regression course

Use a climb, several risers below the step limit, a low hurdle, a descent, a running turn and a return. Change direction from actual position. Compare 30 and 60 simulation Hz. Repeat with a low ceiling or absent landing. Confirm the capsule stops at the front face minus radius. Keep a run with assistance off. Check toe and heel geometry, pelvis pops at risers, knee direction, grip and clothing in real time. The single ankle probe does not measure the whole shoe. World-space contact anchors assume static ground.

Log numeric CSV rows after Solve. The checker accepts extra numeric columns. Use consecutive Frame values and increasing Time in seconds. X is capsule center in cm on the test axis, Air is binary, Blocked is the count of stopped frames despite input. For Left and Right log Legs[0] and Legs[1] Weight, RawError as Raw and Error in cm. The signed errors measure the ankle above its trace target before and after the solve. Missing ground and flight must have zero weight.

```
Frame,Time,X,Air,Blocked,LeftWeight,LeftRaw,LeftError,RightWeight,RightRaw,RightError
```

Run `node check-terrain.mjs course.csv --jumps 2 --max-p95 2` on a round trip. For a positive-X blocked test with the obstacle face at 910 cm and radius 30 cm use `node check-terrain.mjs ceiling.csv --blocked-x 880`. Change the counts and tolerance to the test. The checker pairs contact samples above 0.88 weight and rejects missing rows, airborne locks, incomplete landings and out-of-tolerance stops. By default it measures vertical ankle error. To also measure sliding and penetration, add all ten columns formed from Left and Right plus Stance, ForeX, ForeY, ToeGap and HeelGap. Use a binary stance mask from the original clip. ForeX and ForeY are the horizontal world coordinates of a fixed forefoot point in cm. Supply the minimum signed vertical clearance in cm for each end of the shoe, negative inside the ground. For Three.js use world X and Z times 100 for the horizontal pair. Use the same valid ground regions and frame rate in both takes. For separate stretches, check each contiguous trace independently. Compare shoes.forefootCmPerFrame and the counts of foot-frames deeper than 5 mm. No adjacent stance samples produces null drift. Review the worst frames visually, as rigid probes can miss toe deformation.

For hover checks add both LeftSoleGap and RightSoleGap alongside the ten footwear columns. At each tick, sample points over the whole sole after IK. Write the minimum signed vertical clearance in cm, including the midsole. Use the skinned shoe if the toes deform independently. The checker returns shoes.stanceGapCm and shoes.stanceOver5mm for positive gaps during marked stance. Penetration is checked separately. A null result means there were no marked samples. Report peak values as well as the average. A few millimetres of clearance are intentional.

For a balance trace, optionally add HipSide and HipHeight together. HipSide is the signed offset from the accepted capsule center to the pelvis along the actor's transverse axis in cm. Use the horizontal unit vector (forward Y, negative forward X) in Unreal and (forward Z, negative forward X) on the XZ plane in Three.js. HipHeight is the absolute world height of the pelvis in cm. The checker reports peak-to-peak side travel and the largest vertical change between adjacent grounded ticks. Use uninterrupted sections for comparison. Do not include jump height or measure screen pixels.
