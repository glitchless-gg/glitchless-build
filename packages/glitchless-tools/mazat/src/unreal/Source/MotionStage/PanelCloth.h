#pragma once
#include "CoreMinimal.h"

class UProceduralMeshComponent;
class USkeletalMeshComponent;

// All positions in this solver use Unreal world centimetres. The skeletal
// section remains available as the original, zero simulation cost fallback.
struct FClothSweep {
    FVector PrevA=FVector::ZeroVector,PrevB=FVector::ZeroVector;
    FVector A[12],B[12];
    int32 Count=0;
    double Radius=4.2;
    void Update(FVector Start,FVector End);
};

struct FPanelCloth {
    struct FParticle {
        FVector X, Before, Goal, LastGoal, Out;
        FVector Local[4];
        int32 Bone[4];
        double Weight[4], Free;
        bool Arm=false, Touched=false;
    };
    struct FLink { int32 A,B; double Length,Strength; };
    TArray<FParticle> Points;
    TArray<FLink> Links;
    TArray<int32> Indices;
    TArray<FVector2D> UV;
    TArray<FVector> Vertices,Normals;
    int32 Legs[2][3],Arms[2][3];
    int32 Contacts=0;
    bool Garment=false, Skirt=false;
    double Ink=0.;
    TArray<FVector> Outline;
    TArray<int32> Back;
    double Scale=1., Flex=1., Peak=0.;
    bool Started=false;
    FVector LastHip=FVector::ZeroVector;
    UProceduralMeshComponent* Create(USkeletalMeshComponent* Rig,const TArray<FTransform>& Rest,
        const TArray<int32>& Remap,const TSharedPtr<FJsonObject>& Spec,double Height, bool Structured);
    void Publish(UProceduralMeshComponent* Mesh,const FClothSweep& Blade,bool Separate);
    void Step(const TArray<FTransform>& Pose,const FVector& Hip,double FloorZ,const FClothSweep& Blade);
};

// Non-owning references are built after all garment sections have been bound.
// Rebuild when swapping any section. Distances are centimetres.
struct FClothSeparation {
    using FPoint=FPanelCloth::FParticle;
    struct FNode {FPoint* P; FVector Bind;};
    struct FPair {FPoint *Inner,*Outer;};
    TArray<FNode> Nodes;
    struct FPad {FPoint *P,*A,*B,*C; FVector W;};
    TArray<FPad> Pads;
    TArray<FPair> Pairs;
    TArray<int32> Heads,Next;
    double Scale=1.;
    void Bind(FPanelCloth* Shell,TArray<FPanelCloth>& Layers);
    FIntPoint Visit(bool Solve);
};
