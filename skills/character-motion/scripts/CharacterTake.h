#pragma once
#include "CoreMinimal.h"
#include "Components/PoseableMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Misc/FileHelper.h"

// Portable local-space takes from character-motion.mjs, sampled in seconds.
// For a Y-up glTF imported using Unreal Interchange. Apply to its original mesh.
struct FCharacterTake
{
    TArray<float> Samples;
    TArray<int32> BoneIds;
    TArray<FName> Names;
    int32 Width=0, Count=0;
    float Rate=0;
    static FVector Point(const float* P) { return FVector(P[0],P[2],P[1])*100.; }
    static FQuat Rotation(const float* Q) { return FQuat(-Q[0],-Q[2],-Q[1],Q[3]).GetNormalized(); }

    bool Load(const FString& Stem, UPoseableMeshComponent& Rig)
    {
        *this=FCharacterTake();
        TArray<FString> Lines;
        TArray<uint8> Bytes;
        if (!FFileHelper::LoadFileToStringArray(Lines,*(Stem+TEXT(".bones"))) || Lines.Num()<2 ||
            !FFileHelper::LoadFileToArray(Bytes,*(Stem+TEXT(".bin")))) return false;
        if (!Lines[0].StartsWith(TEXT("CM1 "))) return false;
        Rate=FCString::Atof(*Lines[0].Mid(4));
        if (!(Rate>0 && Rate<=240) || Lines.Num()>2049) return false;
        for (int32 I=1; I<Lines.Num(); ++I)
        {
            const FName Name(*Lines[I]);
            const int32 Id=Rig.GetBoneIndex(Name);
            if (!Rig.BoneSpaceTransforms.IsValidIndex(Id) || BoneIds.Contains(Id))
            {
                UE_LOG(LogTemp, Error, TEXT("Missing or duplicate motion joint %s"),*Lines[I]);
                return false;
            }
            BoneIds.Add(Id);
            Names.Add(Name);
        }
        Width=4+7*BoneIds.Num();
        if (Bytes.IsEmpty() || Bytes.Num()%(Width*sizeof(float))) return false;
        Samples.SetNumUninitialized(Bytes.Num()/sizeof(float));
        FMemory::Memcpy(Samples.GetData(),Bytes.GetData(),Bytes.Num());
        for(float V:Samples) if(!FMath::IsFinite(V)) return false;
        Count=Samples.Num()/Width;
        return true;
    }

    // Pass false if movement/collision already owns the component transform.
    bool Apply(UPoseableMeshComponent& Rig,double Seconds,bool bTravel=true) const
    {
        if (!Count || !FMath::IsFinite(Seconds)) return false;
        const double F=FMath::Clamp(Seconds*Rate,0.,double(Count-1));
        const int32 I=FMath::FloorToInt(F);
        const double W=F-I;
        const float* A=Samples.GetData()+I*Width;
        const float* B=Samples.GetData()+FMath::Min(I+1,Count-1)*Width;
        if (bTravel)
        {
            const double Yaw=A[3]+W*FMath::FindDeltaAngleRadians(double(A[3]),double(B[3]));
            Rig.SetRelativeLocationAndRotation(FMath::Lerp(Point(A),Point(B),W),FRotator(0,-FMath::RadiansToDegrees(Yaw),0));
        }
        for(int32 J=0;J<BoneIds.Num();++J)
        {
            const float* L=A+4+7*J;
            const float* R=B+4+7*J;
            auto& Bone=Rig.BoneSpaceTransforms[BoneIds[J]];
            Bone.SetTranslation(FMath::Lerp(Point(L),Point(R),W));
            Bone.SetRotation(FQuat::Slerp(Rotation(L+3),Rotation(R+3),W));
        }
        Rig.RefreshBoneTransforms();
        return true;
    }
};
