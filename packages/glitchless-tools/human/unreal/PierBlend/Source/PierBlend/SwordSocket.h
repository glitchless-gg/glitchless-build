#pragma once
#include "Components/PoseableMeshComponent.h"

// Interchange maps glTF Y/Z to Z/Y. The reflected basis reverses the cross
// product. Rebuild this from final joint positions after RefreshBoneTransforms.
inline FTransform SwordSocket(const UPoseableMeshComponent& Rig)
{
    const FVector Wrist = Rig.GetBoneLocation(TEXT("r_wrist"));
    const FVector Index = Rig.GetBoneLocation(TEXT("r_index1"));
    const FVector Pinky = Rig.GetBoneLocation(TEXT("r_pinky1"));
    const FVector Middle = (Index + Pinky) * 0.5;
    const FVector Along = (Middle - Wrist).GetSafeNormal();
    const double Scale = (Middle - Wrist).Size() / 7.7;
    const FVector Blade = ((Index - Pinky).GetSafeNormal() + Along * 0.34).GetSafeNormal();
    const FVector Into = FVector::CrossProduct(Along, Blade).GetSafeNormal();
    const FVector Edge = FVector::CrossProduct(Blade, Into).GetSafeNormal();
    return FTransform(FRotationMatrix::MakeFromYZ(Blade, Edge).ToQuat(),
        Middle + (Into * 2.4 - Edge * 0.9) * Scale);
}
