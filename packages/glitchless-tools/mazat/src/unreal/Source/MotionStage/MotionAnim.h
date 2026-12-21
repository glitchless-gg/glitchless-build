#pragma once
#include "CoreMinimal.h"
#include "Animation/AnimInstance.h"
#include "MotionAnim.generated.h"

UCLASS(Transient)
class MOTIONSTAGE_API UMotionAnim : public UAnimInstance {
    GENERATED_BODY()
public:
    virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override;
    virtual void DestroyAnimInstanceProxy(FAnimInstanceProxy* P) override;
    void SupplyPose(const TArray<FTransform>& Local);
};
struct FCuffDynamics {
    bool Warm=false;
    FVector Previous=FVector::ZeroVector,Velocity=FVector::ZeroVector,Offset=FVector::ZeroVector,Spring=FVector::ZeroVector;
    FVector Advance(FVector Point,FQuat InverseChange,double Dt);
};
