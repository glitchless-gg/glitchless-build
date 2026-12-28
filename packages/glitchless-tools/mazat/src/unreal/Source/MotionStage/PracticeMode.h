#pragma once
#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "MotionAnim.h"
#include "PanelCloth.h"
#include "PracticeMode.generated.h"

class ACameraActor;
class ASkeletalMeshActor;
class AStaticMeshActor;
class UMaterialInstanceDynamic;
class UProceduralMeshComponent;

struct FStageClip {
    int32 Count=0, Start=0;
    double Seconds=0, In=0, Out=0, Legs=0, MovingLegs=0;
    double Windup=0, Contact=0, Release=0;
    bool Sword=false;
};
struct FStagePilot {
    TArray<float> Samples;
    TArray<int32> Joint;
    TArray<uint8> Upper;
    TArray<FTransform> Local,World;
    TMap<FString,FStageClip> Clips;
    TSet<FName> Shapes;
    int32 Hips=-1, Eyes[2]={-1,-1}, Hands[2]={-1,-1}, Arms[2]={-1,-1};
    FCuffDynamics Cuffs[2];
    FQuat Bind[2];
    FString Attack=TEXT("jab");
    double WalkSpeed=0,RunSpeed=0,Height=0;
    double X=0,Z=0,VX=0,VZ=0,Yaw=0,Time=0,Phase=0,Air=-1,Strike=-1,JumpQueue=0,HitQueue=0,Carry=0;
    bool LastJump=false, LastHit=false, Kicks=false;
};

UCLASS()
class MOTIONSTAGE_API APracticeMode : public AGameModeBase {
    GENERATED_BODY()
public:
    APracticeMode();
    virtual void StartPlay() override;
    virtual void Tick(float DeltaSeconds) override;
private:
    UPROPERTY() TObjectPtr<ACameraActor> Camera;
    UPROPERTY() TObjectPtr<ASkeletalMeshActor> Actor;
    UPROPERTY() TObjectPtr<AStaticMeshActor> Floor;
    UPROPERTY() TObjectPtr<AStaticMeshActor> Sword;
    UPROPERTY() TObjectPtr<UMaterialInstanceDynamic> Contacts;
    UPROPERTY() TObjectPtr<UProceduralMeshComponent> Trail;
    TArray<FVector> Edge,Base;
    double Tip=0.;
    FVector Palms[2];
    TArray<int32> Feet;
    int32 Ankles[2]={-1,-1}, Tips[2]={-1,-1};
    double Grip=0, Spacing=0, PlantHeight=.019;
    bool Baseline=false, SideView=false;
    int32 Head=-1, Drop=-1;
    double SpeedDrop=0.,TiltDrop=0.,PrevRoll=0.;
    UPROPERTY() TObjectPtr<UProceduralMeshComponent> Silk;
    FPanelCloth Panels;
    FClothSeparation Separation;
    bool SelfCollision=false;
    TArray<FPanelCloth> Fabrics;
    UPROPERTY() TArray<TObjectPtr<UProceduralMeshComponent>> Garments;
    FClothSweep Sweep;
    double BladeBase=0.,BladeTip=0.,GarmentPeak=0.;
    int32 ClothHits=0,GarmentHits=0;
    bool PanelsOnly=false;
    FStagePilot P;
    TArray<TArray<float>> Check;
    int32 Frame=-64;
    void Configure();
    void EquipSword();
    void TraceBlade(const FStageClip& Clip);
    void MeasureSword(int32 Index);
    void Advance(double Dt,const float* Input);
    void Face(double Dt,double Leap,double Hit);
    void SetShape(FName Name,float Weight);
};
