#pragma once
#include "CoreMinimal.h"
#include "Components/CapsuleComponent.h"
#include "Components/PoseableMeshComponent.h"
#include "Engine/World.h"
#include "Engine/SkeletalMesh.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "ReferenceSkeleton.h"

// Game-thread helpers for upright characters. Distances in cm. No ownership of input or root motion.
namespace CharacterMotion
{
inline FVector FeetOrigin(const ACharacter& Pawn)
{
    const auto* Move=Pawn.GetCharacterMovement();
    double Offset=Pawn.GetCapsuleComponent()->GetScaledCapsuleHalfHeight();
    if (Move->IsMovingOnGround() && Move->CurrentFloor.IsWalkableFloor())
        Offset+=Move->CurrentFloor.GetDistanceToFloor();
    return Pawn.GetActorLocation()-FVector::UpVector*Offset;
}

// Optional low-hurdle assist. Probe only static, level landings with constant gravity.
// The actual jump, sliding, stepping and blocking still run through CharacterMovement.
inline bool ClearHurdle(ACharacter& Pawn, double MaxHeight=36, double Margin=6)
{
    auto* M=Pawn.GetCharacterMovement();
    const auto* Cap=Pawn.GetCapsuleComponent();
    const double G=-M->GetGravityZ(), V=M->JumpZVelocity, Speed=M->Velocity.Size2D();
    if (!M->IsMovingOnGround() || !Pawn.CanJump() || G<=0 || V<=0 || Speed<75 ||
        !M->CurrentFloor.IsWalkableFloor() || !(MaxHeight>M->MaxStepHeight) || Margin<0) return false;
    const FVector Dir=M->Velocity.GetSafeNormal2D(), Up=FVector::UpVector;
    const double Flight=2*V/G, Range=Speed*Flight;
    auto* W=Pawn.GetWorld();
    FCollisionQueryParams Q(SCENE_QUERY_STAT(StrideSweep),false,&Pawn);
    const ECollisionChannel Channel=Cap->GetCollisionObjectType();
    const FVector Base=FeetOrigin(Pawn), Start=Base+Up*(M->MaxStepHeight+1);
    FHitResult Front,Top,Floor;
    const auto Trace=[&](FHitResult& H,FVector A,FVector B){
        return W->LineTraceSingleByChannel(H,A,B,Channel,Q) && !H.bStartPenetrating;
    };
    if (!Trace(Front,Start,Start+Dir*Range*.5) || Front.ImpactNormal.Dot(Dir)>-.85 ||
        Front.Distance<Range*.5-30 || Front.GetComponent()->Mobility==EComponentMobility::Movable) return false;
    const FVector Edge=Base+Dir*(Front.Distance+2);
    if (!Trace(Top,Edge+Up*(MaxHeight+5),Edge-Up*3) || Top.GetComponent()!=Front.GetComponent()) return false;
    const double Height=Top.ImpactPoint.Z-Base.Z;
    if (Height<=M->MaxStepHeight || Height>MaxHeight || Height+Margin>V*V/(2*G)) return false;
    const double R=Cap->GetScaledCapsuleRadius(), H=Cap->GetScaledCapsuleHalfHeight();
    const FVector End=Base+Dir*Range, Side=Up.Cross(Dir);
    for (const FVector& Offset : {FVector::ZeroVector,Dir*R,-Dir*R,Side*R,-Side*R})
    {
        if (!Trace(Floor,End+Offset+Up*(MaxHeight+6),End+Offset-Up*8) || !M->IsWalkable(Floor)
            || Floor.GetComponent()->Mobility==EComponentMobility::Movable ||
            FMath::Abs(Floor.ImpactPoint.Z-Base.Z)>4) return false;
    }
    const FCollisionShape Shape=FCollisionShape::MakeCapsule(R,H);
    FVector Last=Pawn.GetActorLocation();
    for (int32 I=1;I<=16;++I)
    {
        const double T=Flight*I/16.;
        const FVector Next=Pawn.GetActorLocation()+Dir*(Speed*T)+Up*(V*T-.5*G*T*T);
        if (W->SweepTestByChannel(Last,Next,FQuat::Identity,Channel,Shape,Q)) return false;
        Last=Next;
    }
    return true;
}

struct TerrainLeg
{
    int32 Thigh=-1, Shin=-1, Foot=-1;
    FVector Anchor=FVector::ZeroVector, Normal=FVector::UpVector;
    bool Locked=false, Valid=false, Released=false;
    FVector LockAxis=FVector::ZeroVector;
    FQuat LockHeading=FQuat::Identity, Flat=FQuat::Identity;
    double Error=0, RawError=0, Weight=0, Height=0;
};
class TerrainIK
{
    TWeakObjectPtr<UPoseableMeshComponent> Bound;
    TWeakObjectPtr<USkinnedAsset> Asset;
    TArray<int32> Parents;
    int32 Hips=-1;
    double Balance=0, SupportBias=0, Bank=0, Twist=0, LastHeight=0;
    bool HasSample=false;
    FVector LastPosition=FVector::ZeroVector, PreviousAxis=FVector::ZeroVector;
    FVector HipShift=FVector::ZeroVector;
    double Sole=0, Pelvis=0, Toe=0, Heel=0, HalfWidth=0, Lead=0;
    FTransform World(const UPoseableMeshComponent& Rig,int32 Id) const
    {
        FTransform Out=FTransform::Identity;
        for (;Id!=INDEX_NONE;Id=Parents[Id]) Out=Out*Rig.BoneSpaceTransforms[Id];
        return Out*Rig.GetComponentTransform();
    }
    void Rotate(UPoseableMeshComponent& Rig,int32 Id,const FQuat& Desired) const
    {
        const FQuat Parent=World(Rig,Parents[Id]).GetRotation();
        Rig.BoneSpaceTransforms[Id].SetRotation((Parent.Inverse()*Desired).GetNormalized());
    }
    void Aim(UPoseableMeshComponent& Rig,int32 A,int32 B,FVector Target) const
    {
        const FTransform Root=World(Rig,A);
        const FVector Dir=World(Rig,B).GetLocation()-Root.GetLocation();
        const FVector Want=Target-Root.GetLocation();
        if (!Dir.IsNearlyZero() && !Want.IsNearlyZero())
            Rotate(Rig,A,FQuat::FindBetweenNormals(Dir.GetSafeNormal(),Want.GetSafeNormal())*Root.GetRotation());
    }
    void Pin(UPoseableMeshComponent& Rig,TerrainLeg& L,FVector Goal,FVector Forward,FQuat FootRot)
    {
        const FVector A=World(Rig,L.Thigh).GetLocation(), B=World(Rig,L.Shin).GetLocation();
        const FVector C=World(Rig,L.Foot).GetLocation();
        const double U=(B-A).Size(), V=(C-B).Size();
        if (U<1 || V<1 || Goal.Equals(A)) return;
        const FVector Axis=(Goal-A).GetSafeNormal();
        const double D=FMath::Clamp((Goal-A).Size(),FMath::Abs(U-V)+.1,U+V-.03);
        const double X=(U*U-V*V+D*D)/(2*D);
        const FVector Bend=FVector::VectorPlaneProject(B-A,Axis);
        const FVector Front=FVector::VectorPlaneProject(Forward,Axis).GetSafeNormal();
        FVector Pole=(Bend+Front*5.).GetSafeNormal();
        if (Pole.Dot(Front)<.15) Pole=Front;
        if (Pole.IsNearlyZero()) return;
        Aim(Rig,L.Thigh,L.Shin,A+Axis*X+Pole*FMath::Sqrt(FMath::Max(0.,U*U-X*X)));
        Aim(Rig,L.Shin,L.Foot,A+Axis*D);
        Rotate(Rig,L.Foot,FootRot);
    }
public:
    TerrainLeg Legs[2];
    void Release()
    {
        SupportBias=Bank=Twist=0; HasSample=false;
        Pelvis=0; HipShift=FVector::ZeroVector;
        for (auto& L:Legs) { L.Released=L.Valid=L.Locked=false; L.Normal=FVector::UpVector; L.Weight=L.Error=L.RawError=0; }
    }
    // Bone names are exact raw joints, left then right. Supports direct thigh-shin-foot chains.
    bool Bind(UPoseableMeshComponent& Rig,double AnkleHeight,FName Hip,
              FName LT,FName LS,FName LF,FName RT,FName RS,FName RF)
    {
        Release(); Balance=0; Toe=0; Bound.Reset(); Asset.Reset();
        if (!Rig.GetSkinnedAsset() || !(AnkleHeight>0 && AnkleHeight<45)) return false;
        const auto& Ref=Rig.GetSkinnedAsset()->GetRefSkeleton();
        if (Ref.GetNum()!=Rig.BoneSpaceTransforms.Num()) return false;
        Parents.SetNum(Ref.GetNum());
        for (int32 I=0;I<Parents.Num();++I) Parents[I]=Ref.GetParentIndex(I);
        Hips=Rig.GetBoneIndex(Hip);
        Legs[0].Thigh=Rig.GetBoneIndex(LT); Legs[0].Shin=Rig.GetBoneIndex(LS); Legs[0].Foot=Rig.GetBoneIndex(LF);
        Legs[1].Thigh=Rig.GetBoneIndex(RT); Legs[1].Shin=Rig.GetBoneIndex(RS); Legs[1].Foot=Rig.GetBoneIndex(RF);
        if (Hips<0 || Legs[0].Thigh==Legs[1].Thigh) return false;
        for (const auto& L:Legs)
        {
            if (L.Thigh<0 || L.Shin<0 || L.Foot<0 || Parents[L.Foot]!=L.Shin || Parents[L.Shin]!=L.Thigh) return false;
            int32 Ancestor=Parents[L.Thigh];
            while (Ancestor!=INDEX_NONE && Ancestor!=Hips) Ancestor=Parents[Ancestor];
            if (Ancestor!=Hips) return false;
        }
        Bound=&Rig; Asset=Rig.GetSkinnedAsset(); Sole=AnkleHeight;
        return true;
    }
    // Optional after Bind. Distances in cm, stride lead in seconds. Flat rotations
    // map the ankle joint into component space with the character facing +Y.
    bool ConfigureShoe(double Front,double Back,double WidthRadius,double Seconds,
                       FQuat LeftNeutral,FQuat RightNeutral)
    {
        if (!Bound.IsValid() || !(Front>0 && Back>0 && WidthRadius>0) ||
            !FMath::IsFinite(Front+Back+WidthRadius) || !(FMath::Abs(Seconds)<=.12) ||
            LeftNeutral.ContainsNaN() || RightNeutral.ContainsNaN() ||
            LeftNeutral.SizeSquared()<.81 || RightNeutral.SizeSquared()<.81) return false;
        Release();
        Toe=Front; Heel=Back; HalfWidth=WidthRadius; Lead=Seconds;
        Legs[0].Flat=LeftNeutral.GetNormalized(); Legs[1].Flat=RightNeutral.GetNormalized();
        return true;
    }
    // Optional after Bind. Set once per actor, not every tick.
    bool SetBalance(double Amount)
    {
        if (!Bound.IsValid() || !(Amount>=0 && Amount<=1)) return false;
        if (Balance!=Amount) { Release(); Balance=Amount; }
        return true;
    }
    // Call on a freshly sampled pose with an upright, unit-scale component.
    // Forward is the world-space knee pole. Load is additional pelvis compression in cm.
    bool Solve(ACharacter& Pawn,FVector Forward,double Dt,double Plant=1,double Load=0,
               ECollisionChannel Channel=ECC_Visibility)
    {
        auto* Mesh=Bound.Get();
        if (!Mesh || !Asset.IsValid() || Mesh->GetSkinnedAsset()!=Asset.Get() ||
            Mesh->BoneSpaceTransforms.Num()!=Parents.Num() || !(Dt>0) || !FMath::IsFinite(Dt) ||
            !FMath::IsFinite(Load) || !FMath::IsFinite(Plant) || Forward.ContainsNaN()) return false;
        auto& Rig=*Mesh;
        auto* M=Pawn.GetCharacterMovement();
        Plant=FMath::Clamp(Plant,0.,1.);
        if (!M->IsMovingOnGround() || !M->CurrentFloor.IsWalkableFloor() || Plant==0)
        {
            Release(); Rig.RefreshBoneTransforms(); return true;
        }
        const FVector Up=FVector::UpVector;
        const double FloorZ=FeetOrigin(Pawn).Z;
        FCollisionQueryParams Params(SCENE_QUERY_STAT(StrideFeet),false,&Pawn);
        Params.AddIgnoredActor(Rig.GetOwner());
        FVector Goals[2], Thighs[2];
        double Lengths[2];
        FQuat Rotations[2];
        const auto At=[&](FVector Point,FHitResult& Hit){
            Point.Z=FloorZ;
            return Pawn.GetWorld()->LineTraceSingleByChannel(Hit,Point+Up*29,Point-Up*40,Channel,Params)
                && !Hit.bStartPenetrating && M->IsWalkable(Hit);
        };
        const auto ShoeFloor=[&](int32 I,const FVector& Location,double Height){
            const FQuat ShoeFrame=Rotations[I]*Legs[I].Flat.Inverse();
            for (double Y : {-Heel-.8,0.,Toe*.52,Toe*.73,Toe*.85,Toe+1.2})
            {
                for (double X : {-HalfWidth,HalfWidth})
                {
                    const FVector Offset=ShoeFrame.RotateVector(FVector(X,Y,-Sole));
                    FHitResult G;
                    if (At(Location+Offset,G)) Height=FMath::Max(Height,G.ImpactPoint.Z-Offset.Z+.2);
                }
            }
            return Height;
        };
        double Drop=0, ReachLimit=0;
        const double Blend=1-FMath::Exp(-23*Dt);
        for (int32 I=0;I<2;++I)
        {
            auto& L=Legs[I];
            const auto Foot=World(Rig,L.Foot);
            const FVector Base=Foot.GetLocation();
            Goals[I]=Base; Rotations[I]=Foot.GetRotation();
            L.Error=L.RawError=0;
            const double Lift=Base.Z-Rig.GetComponentLocation().Z-Sole;
            if (Toe>0)
            {
                const FQuat Heading=Rig.GetComponentQuat();
                const FVector Axis=Heading.RotateVector(FVector::RightVector);
                L.Weight=Plant*(1-FMath::SmoothStep(4.7,12.8,Lift));
                if (L.Locked && (Lift>12 || FVector::Dist2D(Base,L.Anchor)>FMath::Min(36.,18.+Toe)+(Balance>0?9.:0.)
                    || L.LockAxis.Dot(Axis)<(Balance>0?-.1:.58)))
                {
                    L.Locked=false; L.Released=true;
                }
                const double Speed=M->Velocity.Size2D();
                if (Lift>12 || Speed<4) L.Released=false;
                // Ease into a nearby tread during approach. Keep the anchor and
                // heading through stance, then taper the influence on toe-off.
                // A long forward stance needs more reach while climbing.
                // Start the approach earlier and reserve reach before locking.
                const double Reserve=FMath::SmoothStep(5.,15.,Speed*Lead);
                const double StartLift=24.5+9.5*Reserve;
                double Bias=FMath::Clamp(Speed*Lead,-21.,21.);
                if (!L.Locked && !L.Released && Reserve>0 && Lift<StartLift)
                {
                    FHitResult Grade;
                    if (At(Base+Axis*Bias,Grade))
                        Bias+=Reserve*FMath::Min(11.5,Bias*.71)*FMath::SmoothStep(.035,.225,-Grade.ImpactNormal.Dot(Axis));
                }
                FVector Landing=Base;
                bool Found=false;
                if (!L.Locked && !L.Released && Lift<12.8 && Plant>.25)
                {
                    const FVector Preferred=Base+Axis*Bias;
                    double Best=1e9;
                    for (double D : {0.,4.,-4.,8.,-8.,12.,-12.,16.,-16.,20.,-20.,24.,-24.})
                    {
                        if (Balance==0 && D>16) break;
                        const FVector Pivot=Preferred+Axis*D;
                        FHitResult G;
                        if (!At(Pivot,G)) continue;
                        double Cost=FMath::Abs(D)+.15*FMath::Abs(G.ImpactPoint.Z-FloorZ);
                        // Account for the heel moving back as the sole tilts downhill.
                        const double Pad=Balance>0?Sole*FMath::Max(0.,G.ImpactNormal.Dot(Axis)):0.;
                        for (double Edge : {Toe+1.2,-Heel-1.2-Pad})
                        {
                            FHitResult F;
                            if (!At(Pivot+Axis*Edge,F)) Cost+=40;
                            else if (FMath::Abs((F.ImpactPoint-G.ImpactPoint).Dot(G.ImpactNormal))>2.4) Cost+=(Balance>0?35.:24.);
                            else if (G.ImpactNormal.Dot(F.ImpactNormal)<.98) Cost+=(Balance>0 && G.ImpactNormal.Dot(Axis)>.05?12.:7.5);
                        }
                        if (Cost<Best) { Best=Cost; Landing=Pivot; Found=true; }
                        if (Cost<4) break;
                    }
                    if (Found && Lift<4.6)
                    {
                        L.Locked=true; L.Anchor=Landing; L.LockAxis=Axis; L.LockHeading=Heading;
                    }
                }
                Goals[I]=FMath::Lerp(Base,L.Locked?L.Anchor:Landing,L.Weight);
                if (!L.Locked && !L.Released && (Base-Rig.GetComponentLocation()).Dot(Axis)>-10-20*Reserve)
                {
                    const double Approach=Plant*(1-FMath::SmoothStep(4.7,StartLift,Lift));
                    Goals[I]+=Axis*(Bias*(Approach-L.Weight));
                }
                FHitResult Center;
                L.Valid=At(Goals[I],Center);
                if (!L.Valid) { L.Locked=false; L.Weight=0; continue; }
                L.Normal=Center.ImpactNormal;
                const FQuat Target=FQuat::FindBetweenNormals(Up,L.Normal)*(L.Locked?L.LockHeading:Heading)*L.Flat;
                Rotations[I]=FQuat::Slerp(Rotations[I],Target,L.Weight);
                L.Height=ShoeFloor(I,Goals[I],Center.ImpactPoint.Z+Sole);
                L.RawError=Base.Z-L.Height;
                Goals[I].Z=FMath::Lerp(Base.Z,L.Height,L.Height>Base.Z?Plant:L.Weight);
            }
            else
            {
                L.Weight=Plant*(1-FMath::SmoothStep(2.,12.,Lift));
                if (L.Locked && (Lift>6 || FVector::Dist2D(Base,L.Anchor)>16)) L.Locked=false;
                const FVector Sample=L.Locked?FMath::Lerp(Base,L.Anchor,L.Weight):Base;
                FVector Center(Sample.X,Sample.Y,FloorZ);
                FHitResult Hit;
                L.Valid=Pawn.GetWorld()->LineTraceSingleByChannel(Hit,Center+Up*27,Center-Up*34,Channel,Params)
                     && !Hit.bStartPenetrating && M->IsWalkable(Hit);
                if (!L.Valid) { L.Locked=false; L.Weight=0; L.Normal=Up; continue; }
                L.Normal=FMath::Lerp(L.Normal,Hit.ImpactNormal,Blend).GetSafeNormal();
                L.Height=Hit.ImpactPoint.Z+Sole;
                L.RawError=Base.Z-L.Height;
                if (!L.Locked && Lift<3.2 && L.Weight>.25) { L.Locked=true; L.Anchor=Base; }
                Rotations[I]=FQuat::Slerp(FQuat::Identity,FQuat::FindBetweenNormals(Up,L.Normal),L.Weight)*Rotations[I];
                Goals[I]=Sample;
                Goals[I].Z=FMath::Lerp(Base.Z,L.Height,L.Weight);
                // Clear the rising step during swing without snapping a high foot down.
                if (L.Height>Base.Z) Goals[I].Z=FMath::Lerp(Base.Z,L.Height,Plant);
            }
            // Predict how far a planted leg can reach without stretching.
            const FVector A=World(Rig,L.Thigh).GetLocation(), B=World(Rig,L.Shin).GetLocation();
            const double Reach=(B-A).Size()+(Base-B).Size()-.08;
            Thighs[I]=A; Lengths[I]=Reach;
            const double Vertical=FMath::Sqrt(FMath::Max(0.,Reach*Reach-FVector::DistSquared2D(A,Goals[I])));
            ReachLimit=FMath::Min(ReachLimit,(Goals[I].Z+Vertical-A.Z)*L.Weight);
            Drop=FMath::Min(Drop,(Goals[I].Z-Base.Z)*L.Weight);
        }
        // Preserve the original world targets. Apply load transfer to the
        // visual pelvis before allocating reach and solving either leg.
        FVector Lateral=FVector::ZeroVector;
        double Anticipate=0;
        const double Strength=Balance*Plant;
        const FTransform Root=World(Rig,Hips);
        const FVector Origin=Root.GetLocation();
        if (Balance>0)
        {
            const FVector Axis=Rig.GetComponentQuat().RotateVector(FVector::RightVector);
            const FVector Side(Axis.Y,-Axis.X,0);
            const FVector Position=Rig.GetComponentLocation();
            FVector Travel=HasSample?Position-LastPosition:FVector::ZeroVector;
            Travel.Z=0;
            const double Speed=Travel.Size()/Dt, Moving=FMath::SmoothStep(8.,160.,Speed);
            if (Speed>15)
            {
                FHitResult Ahead;
                if (At(Position+Travel.GetSafeNormal()*FMath::Min(52.,Speed*.18),Ahead))
                    Anticipate=FMath::Clamp(Position.Z-Ahead.ImpactPoint.Z,0.,15.)*.87*Moving;
            }
            const double Angle=HasSample?FMath::Atan2(-PreviousAxis.Dot(Side),PreviousAxis.Dot(Axis)):0.;
            LastPosition=Position; PreviousAxis=Axis;
            double Support=0, Split=0;
            for (int32 I=0;I<2;++I)
            {
                if (!Legs[I].Valid) continue;
                const double Sign=FMath::Sign((Thighs[I]-Origin).Dot(Side));
                Support+=Sign*Legs[I].Weight;
                Split+=Sign*(Goals[I]-Origin).Dot(Axis);
            }
            const double W=1-FMath::Exp(-16*Dt);
            SupportBias+=W*(FMath::Clamp(Support,-1.,1.)*Moving-SupportBias);
            Bank+=W*(FMath::Clamp(Angle*Speed/(Dt*1300.),-1.,1.)*Moving-Bank);
            Twist+=W*(FMath::Clamp(Split/65.,-1.,1.)*Moving-Twist);
            Lateral=Side*((3.1*SupportBias+8*Bank)*Strength);
            const FQuat Roll(Axis,(.08*Bank-.05*SupportBias)*Strength);
            const FQuat Yaw(Up,.067*Twist*Strength);
            Rotate(Rig,Hips,Yaw*Roll*Root.GetRotation());
            ReachLimit=0;
            for (int32 I=0;I<2;++I)
            {
                if (!Legs[I].Valid) continue;
                Thighs[I]=World(Rig,Legs[I].Thigh).GetLocation()+Lateral;
                const FVector Offset=Goals[I]-Thighs[I];
                const double Reach=Lengths[I];
                const double Planar=FMath::Max(0.,Offset.Size2D()-(Toe>0?Reach*.071*Strength:0.));
                const double Vertical=FMath::Sqrt(FMath::Max(0.,Reach*Reach-Planar*Planar));
                ReachLimit=FMath::Min(ReachLimit,(Offset.Z+Vertical)*Legs[I].Weight);
            }
        }
        const double TargetDrop=FMath::Min(Drop*.82,-Anticipate*Strength)-FMath::Clamp(Load,0.,13.);
        Pelvis+=Blend*(FMath::Clamp(TargetDrop,-19.,0.)-Pelvis);
        if (Balance>0 && HasSample)
        {
            const double RawHeight=Origin.Z+Pelvis;
            const double Filtered=FMath::Lerp(LastHeight,RawHeight,1-FMath::Exp(-13*Dt));
            Pelvis+=Strength*FMath::Clamp(Filtered-RawHeight,-13.,6.);
            Pelvis=FMath::Clamp(FMath::Min(Pelvis,-Anticipate*Strength*.82),-21.,3.5);
        }
        Pelvis=FMath::Min(Pelvis,FMath::Max(Toe>0?-21.:-17.,ReachLimit));
        LastHeight=Origin.Z+Pelvis; HasSample=Balance>0;
        // Project the hip onto each planted leg's reachable disc. Keep the
        // gameplay capsule independent, and ease back once support changes.
        if (Toe>0)
        {
            HipShift*=1-Blend;
            for (int32 I=0;I<2;++I)
            {
                const auto& Leg=Legs[I];
                if (!Leg.Valid || Leg.Weight<=.25) continue;
                FVector Delta=Goals[I]-Thighs[I];
                const double Vertical=Delta.Z-Pelvis, Reach=Lengths[I];
                const double Allowed=FMath::Sqrt(FMath::Max(0.,Reach*Reach-Vertical*Vertical));
                Delta.Z=0;
                Delta-=HipShift;
                const double Distance=Delta.Size();
                if (Distance>Allowed)
                    HipShift=(HipShift+Delta*(Leg.Weight*(Distance-Allowed)/Distance)).GetClampedToMaxSize(Reach*.09);
            }
        }
        const auto HipParent=World(Rig,Parents[Hips]);
        Rig.BoneSpaceTransforms[Hips].AddToTranslation(HipParent.InverseTransformVector(Up*Pelvis+HipShift+Lateral));
        for (int32 I=0;I<2;++I)
        {
            auto& L=Legs[I];
            if (!L.Valid) continue;
            Pin(Rig,L,Goals[I],Forward,Rotations[I]);
            // Full extension can pull the foot across a riser after goal selection.
            FVector Actual=World(Rig,L.Foot).GetLocation();
            if (Toe>0 && FVector::Dist2D(Actual,Goals[I])>.2)
            {
                const double Floor=ShoeFloor(I,Actual,Actual.Z);
                if (Floor>Actual.Z+.1)
                {
                    Actual.Z=FMath::Lerp(Actual.Z,Floor,Plant);
                    Pin(Rig,L,Actual,Forward,Rotations[I]);
                    Actual=World(Rig,L.Foot).GetLocation();
                }
            }
            L.Error=Actual.Z-L.Height;
        }
        Rig.RefreshBoneTransforms();
        return true;
    }
};
}
