#include "MotionAnim.h"
#include "Animation/AnimInstanceProxy.h"
#include "Animation/AnimNodeBase.h"

struct FRiverProxy final : FAnimInstanceProxy {
    TArray<FTransform> Local;
    explicit FRiverProxy(UAnimInstance* Owner) : FAnimInstanceProxy(Owner) {}
    virtual bool Evaluate(FPoseContext& Output) override {
        Output.ResetToRefPose();
        for(auto Bone:Output.Pose.ForEachBoneIndex()){
            const int32 Id=Output.Pose.GetBoneContainer().MakeMeshPoseIndex(Bone).GetInt();
            if(Local.IsValidIndex(Id)) Output.Pose[Bone]=Local[Id];
        }
        return true;
    }
};
FAnimInstanceProxy* UMotionAnim::CreateAnimInstanceProxy(){return new FRiverProxy(this);}
void UMotionAnim::DestroyAnimInstanceProxy(FAnimInstanceProxy* P){delete static_cast<FRiverProxy*>(P);}
void UMotionAnim::SupplyPose(const TArray<FTransform>& Local){GetProxyOnGameThread<FRiverProxy>().Local=Local;}

FVector FCuffDynamics::Advance(FVector Point,FQuat InverseChange,double Dt){
    if(!Warm||Dt>.12||FVector::Distance(Point,Previous)>.95){
        Warm=true; Previous=Point; Velocity=FVector::ZeroVector; Offset=FVector(0,0,-.028); Spring=FVector::ZeroVector;
    }
    if(Dt>0&&Dt<=.12){
        const FVector V=(Point-Previous)/Dt;
        const FVector Target=((V-Velocity)*(-.00155/Dt)+FVector(0,0,-.034)).GetClampedToMaxSize(.079);
        const int32 N=FMath::CeilToInt(Dt*120.);
        const double H=Dt/N;
        for(int32 i=0;i<N;++i){
            Spring=(Spring+(Target-Offset)*(305.*H))*FMath::Exp(-14.5*H);
            Offset=(Offset+Spring*H).GetClampedToMaxSize(.079);
        }
        Velocity=V; Previous=Point;
    }
    const FVector Out=InverseChange.RotateVector(Offset);
    return FVector(.29*Out.X,Out.Z,Out.Y)/.08;
}
