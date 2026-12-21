#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "PierBlendMode.generated.h"

class UAnimSequence;
class UPoseableMeshComponent;
class USkeletalMesh;
class ACameraActor;
class UStaticMeshComponent;
class UPointLightComponent;
class UProceduralMeshComponent;

// Local, single-player motion lab. Play the same timed input as the web demo
// or take control with WASD, Shift and the two action keys.
UCLASS()
class PIERBLEND_API APierBlendMode : public AGameModeBase
{
    GENERATED_BODY()

public:
    APierBlendMode();
    virtual void StartPlay() override;
    virtual void Tick(float DeltaSeconds) override;

private:
    UPROPERTY() TObjectPtr<UPoseableMeshComponent> Rig;
    UPROPERTY() TObjectPtr<USkeletalMesh> Mesh;
    UPROPERTY() TObjectPtr<ACameraActor> Camera;
    UPROPERTY() TArray<TObjectPtr<UAnimSequence>> Clips;
    UPROPERTY() TArray<TObjectPtr<UStaticMeshComponent>> Shapes;
    UPROPERTY() TObjectPtr<UPointLightComponent> Glow;
    TArray<float> UpperMask;
    TArray<int32> Tracks;
    UPROPERTY() TObjectPtr<UProceduralMeshComponent> Ribbon;
    struct FArcMotion {
        TArray<FVector> Axes;
        FVector2D Preference;
        float Start=0, End=0, Handoff=0;
    };
    TMap<int32,FArcMotion> Variations;
    int32 LastArc=-1, OlderArc=-1, Outgoing=-1;
    float LastArcAt=-10, OutgoingTime=0, Share=1, SettleTime=.5f;
    bool bSword=false;
    bool bQueued=false;
    int32 ChooseArc() const;
    struct FRibbonSample { FVector Inner, Outer; float Seconds; };
    TArray<FRibbonSample> Trail;
    FVector2D Intent = FVector2D::ZeroVector, Velocity = FVector2D::ZeroVector;
    FVector Location = FVector::ZeroVector, BurstOrigin = FVector::ZeroVector;
    float WalkLength=165.739f, RunLength=268.577f, SideLength=109.665f;
    float Time=0, Phase=0, ActionTime=0, Orbit=-.73f, LookAhead=0;
    float TrailOn=.47f, TrailOff=.91f, Release=.84f, Fade=1.32f;
    int32 Action=-1, Cue=0;
    bool bDemo=true, bLive=false, bBurstStarted=false;
    void ResetDemo();
    void BeginAction(int32 Index);
    void UpdateEffects(float Weight);
};
