#include "PracticeMode.h"
#include "ProceduralMeshComponent.h"
#if WITH_EDITOR
#include "AssetCompilingManager.h"
#include "ShaderCompiler.h"
#endif
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Animation/SkeletalMeshActor.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInterface.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"
#include "InputCoreTypes.h"
#include "Serialization/JsonSerializer.h"

namespace {
constexpr int32 TrailSteps=7;
FString File(const TCHAR* Name){return FPaths::ProjectDir()/TEXT("SourceArt")/Name;}
void Require(bool Ok,const TCHAR* Detail){
    if(!Ok) UE_LOG(LogTemp,Fatal,TEXT("MotionStage: %s. Re-export the character and run launch.mjs --prepare."),Detail);
}
TSharedPtr<FJsonObject> ReadJson(const TCHAR* FileName,bool Saved=false){
    FString Text;
    TSharedPtr<FJsonObject> Data;
    const FString Path=Saved?(FPaths::ProjectSavedDir()/FileName):File(FileName);
    Require(FFileHelper::LoadFileToString(Text,*Path) &&
        FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text),Data) && Data.IsValid(), FileName);
    return Data;
}
double Smooth(double A,double B,double X){
    const double U=FMath::Clamp((X-A)/(B-A),0.,1.);
    return U*U*(3.-2.*U);
}
double Pulse(double T,double A,double B,double C,double D){return Smooth(A,B,T)*(1.-Smooth(C,D,T));}
FVector Translation(const float* V){return FVector(V[0],V[2],V[1])*100.;}
FQuat Rotation(const float* Q){return FQuat(-Q[0],-Q[2],-Q[1],Q[3]).GetNormalized();}
}

APracticeMode::APracticeMode(){
    DefaultPawnClass=nullptr; HUDClass=nullptr;
    PrimaryActorTick.bCanEverTick=true;
    PrimaryActorTick.bStartWithTickEnabled=true;
    PrimaryActorTick.TickGroup=TG_PrePhysics;
}

void APracticeMode::StartPlay(){
    Super::StartPlay();
    UWorld* W=GetWorld();
    const auto Imported=ReadJson(TEXT("import.json"));
    const FString Asset=Imported->GetStringField(TEXT("mesh"));
    Require(Asset.StartsWith(TEXT("/Game/MotionAvatar/")),TEXT("unexpected import path"));
    auto* Body=LoadObject<USkeletalMesh>(nullptr,*Asset);
    Require(Body!=nullptr,TEXT("missing skeletal mesh"));
    Actor=W->SpawnActor<ASkeletalMeshActor>();
    auto* Rig=Actor->GetSkeletalMeshComponent();
    Rig->SetMobility(EComponentMobility::Movable);
    Rig->SetSkeletalMesh(Body);
    Rig->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Rig->SetForcedLOD(1);
    Rig->bEnableUpdateRateOptimizations=false;
    Rig->VisibilityBasedAnimTickOption=EVisibilityBasedAnimTickOption::AlwaysTickPoseAndRefreshBones;
    Rig->SetAnimInstanceClass(UMotionAnim::StaticClass());
    Rig->AddTickPrerequisiteActor(this);
    for(const auto& Field:Imported->GetArrayField(TEXT("morphs"))) P.Shapes.Add(FName(*Field->AsString()));
    Camera=W->SpawnActor<ACameraActor>();
    auto* Lens=Camera->GetCameraComponent();
    Lens->SetAspectRatio(1.f);
    Lens->bConstrainAspectRatio=true;
    Lens->SetFieldOfView(33);
    auto& PP=Lens->PostProcessSettings;
    PP.bOverride_AutoExposureMethod=true;PP.AutoExposureMethod=AEM_Manual;
    PP.bOverride_AutoExposureApplyPhysicalCameraExposure=true;PP.AutoExposureApplyPhysicalCameraExposure=false;
    PP.bOverride_AutoExposureBias=true;PP.AutoExposureBias=0.f;
    PP.bOverride_ToneCurveAmount=true;PP.ToneCurveAmount=0;
    PP.bOverride_ExpandGamut=true;PP.ExpandGamut=0;
    PP.bOverride_BlueCorrection=true;PP.BlueCorrection=0;
    PP.bOverride_VignetteIntensity=true;PP.VignetteIntensity=0;
    auto* PC=W->GetFirstPlayerController();
    PC->bAutoManageActiveCameraTarget=false;PC->SetViewTarget(Camera);
    auto Surface=[&](const TCHAR* Name,FVector Location=FVector::ZeroVector,FRotator Rot=FRotator::ZeroRotator){
        auto* A=W->SpawnActor<AStaticMeshActor>();
        auto* C=A->GetStaticMeshComponent();
        C->SetMobility(EComponentMobility::Movable);
        C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        C->SetStaticMesh(LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Plane.Plane")));
        C->SetMaterial(0,LoadObject<UMaterialInterface>(nullptr,Name));
        A->SetActorScale3D(FVector(60.));
        A->SetActorLocationAndRotation(Location,Rot);
        return A;
    };
    const bool Armed=FParse::Param(FCommandLine::Get(),TEXT("SwordMode"));
    Floor=Surface(Armed?TEXT("/Game/MotionAvatar/Materials/M_TrainingFloor.M_TrainingFloor"):
        TEXT("/Game/MotionAvatar/Materials/M_Floor.M_Floor"));
    if(Armed)Contacts=Floor->GetStaticMeshComponent()->CreateDynamicMaterialInstance(0);
    Surface(Armed?TEXT("/Game/MotionAvatar/Materials/M_TrainingBack.M_TrainingBack"):
        TEXT("/Game/MotionAvatar/Materials/M_Back.M_Back"),
        FVector(0,-1800,0),FRotator(0,0,90));
    Configure();
    const float Neutral[6]={};
    Advance(0,Neutral);
}

void APracticeMode::Configure(){
    const auto Data=ReadJson(TEXT("motion.json"));
    const auto Rig=Data->GetObjectField(TEXT("rig"));
    const auto Options=Data->GetObjectField(TEXT("runtime"));
    P.Height=Rig->GetNumberField(TEXT("height"));
    P.WalkSpeed=Options->GetNumberField(TEXT("walkSpeed"));
    P.RunSpeed=Options->GetNumberField(TEXT("runSpeed"));
    const auto& Skeleton=Actor->GetSkeletalMeshComponent()->GetSkeletalMeshAsset()->GetRefSkeleton();
    for(const auto& Item:Rig->GetArrayField(TEXT("ids"))){
        const FString Name=Item->AsString();
        const int32 Id=Skeleton.FindBoneIndex(FName(*Name));
        Require(Id!=INDEX_NONE,*FString::Printf(TEXT("missing imported joint %s"),*Name));
        P.Joint.Add(Id);
    }
    const auto Map=Rig->GetObjectField(TEXT("roles"));
    auto Bone=[&](const TCHAR* Key){
        int32 K=INDEX_NONE;
        if(!Map->TryGetNumberField(Key,K)||!P.Joint.IsValidIndex(K))return int32(INDEX_NONE);
        return P.Joint[K];
    };
    Head=Bone(TEXT("head"));
    Drop=Skeleton.FindBoneIndex(TEXT("TrimPivot"));
    P.Hips=Bone(TEXT("hips"));
    const int32 Spine=Bone(TEXT("spine"));
    Require(P.Hips>=0&&Spine>=0,TEXT("missing hips or spine"));
    P.Local=Skeleton.GetRefBonePose(); P.World=P.Local;
    P.Upper.SetNumZeroed(P.Local.Num());
    for(int32 I=0;I<P.Local.Num();++I){
        const int32 Prev=Skeleton.GetParentIndex(I);
        if(Prev>=0){P.World[I]*=P.World[Prev]; P.Upper[I]=P.Upper[Prev];}
        if(I==Spine)P.Upper[I]=1;
    }
    for(int32 I=0;I<2;I++){
        const FString Prefix=I?TEXT("right"):TEXT("left");
        P.Eyes[I]=Bone(*(Prefix+TEXT("Eye")));
        P.Arms[I]=Bone(*(Prefix+TEXT("LowerArm")));
        P.Hands[I]=Bone(*(Prefix+TEXT("Hand")));
        Ankles[I]=Bone(*(Prefix+TEXT("Foot")));
        Tips[I]=Bone(*(Prefix+TEXT("Toes")));
        for(int32 Id:{Ankles[I],Tips[I]})if(Id>=0)Feet.Add(Id);
        if(P.Arms[I]>=0)P.Bind[I]=P.World[P.Arms[I]].GetRotation();
    }
    if(FPaths::FileExists(File(TEXT("cloth.json"))) && !FParse::Param(FCommandLine::Get(),TEXT("NoPanelCloth"))){
        const auto Spec=ReadJson(TEXT("cloth.json"));
        const bool Structured=Spec->GetStringField(TEXT("mode"))==TEXT("structured");
        PanelsOnly=FParse::Param(FCommandLine::Get(),TEXT("PanelsOnly"));
        if(Spec->HasField(TEXT("columns"))){
            Silk=Panels.Create(Actor->GetSkeletalMeshComponent(),P.World,P.Joint,Spec,P.Height,Structured);
            if(!Silk) UE_LOG(LogTemp,Warning,TEXT("Panel cloth unavailable. Using original skin weights."));
        }
        if(!PanelsOnly && Spec->HasField(TEXT("layers"))){
            for(const auto& Entry:Spec->GetArrayField(TEXT("layers"))){
                FPanelCloth Layer;
                if(auto* Mesh=Layer.Create(Actor->GetSkeletalMeshComponent(),P.World,P.Joint,Entry->AsObject(),P.Height,Structured)){
                    Garments.Add(Mesh);
                    Fabrics.Add(MoveTemp(Layer));
                }else UE_LOG(LogTemp,Warning,TEXT("Garment layer unavailable. Keeping skin weights."));
            }
        }
        bool Enabled=false;
        Spec->TryGetBoolField(TEXT("selfCollision"),Enabled);
        SelfCollision=Enabled && !PanelsOnly && !FParse::Param(FCommandLine::Get(),TEXT("NoSelfCollision"));
        Separation.Bind(Silk?&Panels:nullptr,Fabrics);
        UE_LOG(LogTemp,Display,TEXT("Cloth layers %d panels %d"),Fabrics.Num(),Silk?1:0);
    }
    TArray<uint8> Bytes;
    Require(FFileHelper::LoadFileToArray(Bytes,*File(TEXT("motion.bin"))) && Bytes.Num()%4==0,TEXT("invalid motion data"));
    P.Samples.SetNumUninitialized(Bytes.Num()/4);
    FMemory::Memcpy(P.Samples.GetData(),Bytes.GetData(),Bytes.Num());
    for(const auto& Entry:Options->GetObjectField(TEXT("slots"))->Values){
        const auto Slot=Entry.Value->AsObject();
        FStageClip C;
        C.Count=Slot->GetIntegerField(TEXT("count"));
        C.Start=Slot->GetIntegerField(TEXT("startFloat"));
        C.Seconds=Slot->GetNumberField(TEXT("seconds"));
        Slot->TryGetNumberField(TEXT("fadeIn"),C.In);
        Slot->TryGetNumberField(TEXT("fadeOut"),C.Out);
        Slot->TryGetNumberField(TEXT("legs"),C.Legs);
        Slot->TryGetNumberField(TEXT("movingLegs"),C.MovingLegs);
        Require(C.Seconds>0 && C.Start>=1 && C.Count>=2 &&
            C.Start+int64(C.Count)*(4*P.Joint.Num()+3)<=P.Samples.Num() && P.Samples[C.Start-1]==C.Count,TEXT("clip data mismatch"));
        P.Clips.Add(FString(*Entry.Key),C);
        UE_LOG(LogTemp,Display,TEXT("MotionStage %s %s %.4fs"),*Entry.Key,*Slot->GetStringField(TEXT("clip")),C.Seconds);
    }
    for(const auto* Key:{TEXT("idle"),TEXT("walk"),TEXT("run"),TEXT("jump"),TEXT("jab"),TEXT("kick")})
        Require(P.Clips.Contains(Key),TEXT("missing movement role"));
    if(FParse::Param(FCommandLine::Get(),TEXT("SwordMode")))EquipSword();
    if(FParse::Param(FCommandLine::Get(),TEXT("MotionCheck"))){
        const auto Test=Sword?ReadJson(TEXT("SwordInput.json"),true):ReadJson(TEXT("check.json"));
        for(const auto& Row:Test->GetArrayField(TEXT("input"))){
            TArray<float> Keys;
            for(const auto& Cell:Row->AsArray())Keys.Add(Cell->AsNumber());
            Require(Keys.Num()==7 && Keys[0]>=1,TEXT("bad check input"));
            for(int32 N=0;N<Keys[0];++N)Check.Add(Keys);
        }
        IFileManager::Get().MakeDirectory(*(FPaths::ProjectSavedDir()/TEXT("MotionCheck")),true);
    }
    UE_LOG(LogTemp,Display,TEXT("MotionStage ready: %d joints, %d shapes, %d check frames"),P.Joint.Num(),P.Shapes.Num(),Check.Num());
}

void APracticeMode::Tick(float DeltaSeconds){
    Super::Tick(DeltaSeconds);
    if(!Actor || !Camera)return;
    if(Check.Num()){
        // Read the previous completed animation tick, including the actual
        // socket attachment. The pose we submit below isn't evaluated yet.
        if(Sword && Check.IsValidIndex(Frame-1))MeasureSword(Frame-1);
#if WITH_EDITOR
        // Offscreen frames can advance faster than a fresh material compile.
        if(Frame==-36){
            FAssetCompilingManager::Get().FinishAllCompilation();
            if(GShaderCompilingManager)GShaderCompilingManager->FinishAllCompilation();
        }
#endif
        if(Check.IsValidIndex(Frame)){
            const float* Keys=Check[Frame].GetData()+1;
            for(int32 I=0;I<(Sword?1:2);++I) Advance(1./60.,Keys);
            if(Frame%3==0||Frame==Check.Num()-1||FParse::Param(FCommandLine::Get(),TEXT("AllFrames"))){
                FString Output=FPaths::ProjectSavedDir()/TEXT("MotionCheck")/FString::Printf(TEXT("Pose_%04d.png"),Frame);
                FScreenshotRequest::RequestScreenshot(FPaths::ConvertRelativePathToFull(Output),false,false);
                const FIntPoint Gaps=Separation.Visit(false);
                UE_LOG(LogTemp,Display,TEXT("PoseCheck %d %.5f %.5f %.5f %.5f %s clothCm=%.4f garmentCm=%.4f contacts=%d overlaps=%d crossings=%d"),Frame,P.X,P.Z,P.Air,P.Strike,*P.Attack,Panels.Peak,GarmentPeak,ClothHits,Gaps.X,Gaps.Y);
            }
        }else if(Frame>=Check.Num()+4)FPlatformMisc::RequestExit(false);
        ++Frame;
        return;
    }
    auto* PC=GetWorld()->GetFirstPlayerController();
    auto Key=[&](FKey K){return PC->IsInputKeyDown(K)||PC->WasInputKeyJustPressed(K);};
    float Keys[]={float(int(Key(EKeys::D)||Key(EKeys::Right))-int(Key(EKeys::A)||Key(EKeys::Left))),
                float(int(Key(EKeys::S)||Key(EKeys::Down))-int(Key(EKeys::W)||Key(EKeys::Up))),
                float(Key(EKeys::LeftShift)||Key(EKeys::RightShift)),float(Key(EKeys::SpaceBar)),
                float(Key(EKeys::J)||Key(EKeys::LeftMouseButton)),float(Key(EKeys::K))};
    if(Key(EKeys::R)){P.X=P.Z=P.Yaw=P.VX=P.VZ=0;P.Air=P.Strike=-1;}
    if(Keys[3]&&!P.LastJump)P.JumpQueue=.17;
    if((Keys[4]||Keys[5])&&!P.LastHit){P.HitQueue=.18; P.Kicks=Keys[5]!=0;}
    P.Carry+=FMath::Min(DeltaSeconds,.1f);
    while(P.Carry>=1./60.){Advance(1./60.,Keys);P.Carry-=1./60.;}
}

void APracticeMode::Advance(double Dt,const float* Keys){
    const double Len=FMath::Sqrt(Keys[0]*Keys[0]+Keys[1]*Keys[1]),Norm=FMath::Max(1.,Len);
    const double Speed=Keys[2]>0?P.RunSpeed:P.WalkSpeed;
    const double Friction=1.-FMath::Exp(-Dt*(P.Air>=0?8.5:16.));
    P.VX+=(Speed*Keys[0]/Norm-P.VX)*Friction;
    P.VZ+=(Speed*Keys[1]/Norm-P.VZ)*Friction;
    P.X=FMath::Clamp(P.X+P.VX*Dt,-2.84,2.84);P.Z=FMath::Clamp(P.Z+P.VZ*Dt,-2.08,2.);
    if(Len>.03){
        const double D=FMath::Atan2(double(Keys[0]),double(Keys[1]))-P.Yaw;
        P.Yaw+=FMath::Atan2(FMath::Sin(D),FMath::Cos(D))*(1.-FMath::Exp(-14.*Dt));
    }
    if(Keys[3]&&!P.LastJump)P.JumpQueue=.17;
    const bool Strike=Keys[4]||Keys[5];
    if(Strike&&!P.LastHit){P.HitQueue=.18;P.Kicks=Keys[5]!=0;}
    P.LastJump=Keys[3]!=0;P.LastHit=Strike;
    const auto& JumpClip=P.Clips.FindChecked(TEXT("jump"));
    if(P.Air>=0&&(P.Air+=Dt)>=JumpClip.Seconds)P.Air=-1;
    if(P.Strike>=0&&(P.Strike+=Dt)>=P.Clips.FindChecked(P.Attack).Seconds)P.Strike=-1;
    if(P.JumpQueue>0&&P.Air<0){P.Air=0;P.JumpQueue=0;}
    if((P.HitQueue>0||Strike)&&P.Strike<0){
        P.Strike=0;
        P.Attack=TEXT("jab");
        if(Sword && !Baseline)P.Attack=(P.HitQueue>0?P.Kicks:(Keys[5]!=0))?TEXT("parry"):TEXT("slash");
        else if(P.Air>=0){if(P.Clips.Contains(TEXT("airAttack")))P.Attack=TEXT("airAttack");}
        else if(P.HitQueue>0?P.Kicks:(Keys[5]!=0))P.Attack=TEXT("kick");
        else if(Len>.03&&P.Clips.Contains(TEXT("movingJab")))P.Attack=TEXT("movingJab");
        P.HitQueue=0;
    }
    P.JumpQueue-=Dt;P.HitQueue-=Dt;P.Time+=Dt;
    const double V=FMath::Sqrt(P.VX*P.VX+P.VZ*P.VZ);
    const double Walk=Smooth(.02,P.WalkSpeed*.92,V),Dash=Smooth(P.WalkSpeed,P.RunSpeed,V);
    const double Cadence=(1.-Dash)/P.Clips.FindChecked(TEXT("walk")).Seconds+Dash/P.Clips.FindChecked(TEXT("run")).Seconds;
    P.Phase=FMath::Fmod(P.Phase+Dt*Walk*Cadence,1.);
    const auto& HitClip=P.Clips.FindChecked(P.Attack);
    const double Jump=FMath::Max(0.,P.Air/JumpClip.Seconds),Attack=FMath::Max(0.,P.Strike/HitClip.Seconds);
    const double Leap=Pulse(Jump,0,JumpClip.In,1-JumpClip.Out,1),Hit=Pulse(Attack,0,HitClip.In,1-HitClip.Out,1);
    const double Low=Hit*(1.-Leap)*FMath::Lerp(HitClip.Legs,HitClip.MovingLegs,Walk);
    auto Layer=[&](const FString& Key,double T,double High,double Lower){
        if(High<=0&&Lower<=0)return;
        const FStageClip& Clip=P.Clips.FindChecked(Key);
        const int32 HipOffset=4*P.Joint.Num();
        const int32 Step=HipOffset+(Clip.Sword?7:3);
        const double Time=FMath::Clamp(T,0.,1.)*(Clip.Count-1);
        const int32 N=FMath::FloorToInt(Time); const double U=Time-N;
        const float* A=P.Samples.GetData()+Clip.Start+Step*N;
        const float* B=N+1<Clip.Count?A+Step:A;
        for(int32 J=0;J<P.Joint.Num();++J){
            int32 Id=P.Joint[J];
            const double W=P.Upper[Id]?High:Lower;
            if(W<=0)continue;
            FQuat R=FQuat::Slerp(Rotation(A+4*J),Rotation(B+4*J),U);
            P.Local[Id].SetRotation(W>=1.?R:FQuat::Slerp(P.Local[Id].GetRotation(),R,W));
        }
        auto& Hip=P.Local[P.Hips];
        Hip.SetTranslation(FMath::Lerp(Hip.GetTranslation(),FMath::Lerp(Translation(A+HipOffset),Translation(B+HipOffset),U),Lower));
        if(Clip.Sword){
            const FQuat Q=FQuat::Slerp(Rotation(A+Step-4),Rotation(B+Step-4),U);
            Sword->SetActorRelativeTransform(FTransform(Q,Palms[0]-Q.RotateVector(FVector(0,0,Grip))));
        }
    };
    Layer(TEXT("idle"),FMath::Fmod(P.Time/P.Clips.FindChecked(TEXT("idle")).Seconds,1.),1,1);
    Layer(TEXT("walk"),P.Phase,Walk,Walk); Layer(TEXT("run"),P.Phase,Dash,Dash);
    Layer(TEXT("jump"),Jump,Leap,Leap);
    if(Sword && !Baseline){
        // Both hands share the spine. Always apply them at full weight while
        // returning the hips and legs to locomotion on the move or in air.
        Layer(P.Attack,Attack,1.,(1.-Walk)*(1.-Leap));
    }else Layer(P.Attack,Attack,Hit,Low);
    const double Y=.019-.018*Walk*(1.-Leap)+(Sword && !Baseline?(PlantHeight-.019)*(1.-Walk)*(1.-Leap):0.);
    Actor->SetActorLocationAndRotation(FVector(P.X,P.Z,Y)*100,FRotator(0,-FMath::RadiansToDegrees(P.Yaw),0));
    Face(Dt,Leap,Hit);
    if(Sword && !PanelsOnly && (Silk||Fabrics.Num())){
        const auto Transform=Sword->GetRootComponent()->GetRelativeTransform()*P.World[P.Hands[1]];
        Sweep.Update(Transform.TransformPosition(FVector(0,0,BladeBase)),Transform.TransformPosition(FVector(0,0,BladeTip)));
    }else Sweep.Count=0;
    GarmentHits=0;
    GarmentPeak=0.;
    for(int32 I=0;I<Fabrics.Num();I++){
        Fabrics[I].Step(P.World,P.World[P.Hips].GetLocation(),0.,Sweep);
        GarmentHits+=Fabrics[I].Contacts;

    }
    if(Silk)Panels.Step(P.World,P.World[P.Hips].GetLocation(),0.,Sweep);
    if(SelfCollision)Separation.Visit(true);
    for(int32 I=0;I<Fabrics.Num();I++){
        Fabrics[I].Publish(Garments[I],Sweep,SelfCollision);
        GarmentPeak=FMath::Max(GarmentPeak,Fabrics[I].Peak);
    }
    if(Silk)Panels.Publish(Silk,Sweep,SelfCollision);
    ClothHits=GarmentHits+Panels.Contacts;
    if(Trail)TraceBlade(HitClip);
    if(Contacts){
        for(int32 I=0;I<2;++I){
            if(Ankles[I]<0)continue;
            const FVector Heel=P.World[Ankles[I]].GetLocation();
            const FVector Center=Tips[I]<0?Heel:FMath::Lerp(Heel,P.World[Tips[I]].GetLocation(),.54);
            Contacts->SetVectorParameterValue(I?TEXT("BootB"):TEXT("BootA"),FLinearColor(Center.X,Center.Y,Center.Z,1.));
        }
    }
    FVector Eye(P.X*.88,P.Z+FMath::Max(3.26,P.Height*3.22),1.36+.18*Leap);
    FVector Target(P.X*.94,P.Z,FMath::Min(.89,.67*P.Height)+.29*FMath::Square(FMath::Sin(PI*Jump)));
    if(Sword){
        Target=FVector(P.X,P.Z+.15,P.Height*.62+.26*Leap);
        Eye=Target+(SideView?FVector(-3.96,4.04,2.33):FVector(.38,6.4,1.08));
    }
    Camera->SetActorLocationAndRotation(Eye*100.,(Target-Eye).Rotation());
    Floor->SetActorLocation(FVector(P.X*100.,P.Z*100.,0));
}

void APracticeMode::SetShape(FName Name,float Weight){
    if(P.Shapes.Contains(Name)) Actor->GetSkeletalMeshComponent()->SetMorphTarget(Name,Weight,false);
}
void APracticeMode::Face(double Dt,double Leap,double Hit){
    double Phase=FMath::Fmod(P.Time,8.1);
    const double Blink=FMath::Max3(Pulse(Phase,1.07,1.137,1.181,1.302),Pulse(Phase,4.48,4.544,4.575,4.73),Pulse(Phase,6.37,6.437,6.49,6.61));
    const double Micro=Pulse(Phase,1.81,1.89,2.92,3.02)-Pulse(Phase,5.16,5.23,5.72,5.82);
    const double Look=.035*FMath::Sin(P.Yaw)+Micro*.043+.006*FMath::Sin(4.31*P.Time);
    const double Tilt=-.032*Leap+.009*FMath::Sin(P.Time*2.67)+.04*Blink;
    for(int32 J:P.Eyes)if(J>=0){
        auto& Eye=P.Local[J];
        Eye.SetRotation(FQuat(FVector::ForwardVector,-Tilt)*FQuat(FVector::UpVector,-Look)*Eye.GetRotation());
    }
    auto* Rig=Actor->GetSkeletalMeshComponent();
    const auto& Skel=Rig->GetSkeletalMeshAsset()->GetRefSkeleton();
    for(int32 Id=0;Id<P.Local.Num();++Id){
        const int32 Prev=Skel.GetParentIndex(Id);
        P.World[Id]=P.Local[Id]*(Prev>=0?P.World[Prev]:Actor->GetActorTransform());
    }
    if(Head>=0 && Drop>=0){
        const FVector Up=P.World[Head].GetRotation().UnrotateVector(FVector::UpVector);
        const double Roll=FMath::Atan2(-Up.X,Up.Z);
        SpeedDrop+=(122.*(Roll-TiltDrop)-10.*SpeedDrop)*Dt-3.*(Roll-PrevRoll);
        PrevRoll=Roll;
        TiltDrop=FMath::Clamp(TiltDrop+SpeedDrop*Dt,-.18,.50);
        const double Lean=.14+.44*Smooth(P.WalkSpeed,P.RunSpeed,FMath::Sqrt(P.VX*P.VX+P.VZ*P.VZ));
        P.Local[Drop].SetRotation(FQuat(FVector(1,0,0),-Lean)*FQuat(FVector(0,1,0),-TiltDrop));
    }
    CastChecked<UMotionAnim>(Rig->GetAnimInstance())->SupplyPose(P.Local);
    SetShape(TEXT("Fcl_MTH_A"),Hit*.53); SetShape(TEXT("Fcl_MTH_Up"),.29*(1.-Hit));
    SetShape(TEXT("Fcl_BRW_Surprised"),Leap*.32); SetShape(TEXT("Fcl_EYE_Close"),Blink);
    SetShape(TEXT("Fcl_EYE_Surprised"),.32*Leap*(1.-Blink)); SetShape(TEXT("Fcl_EYE_Angry"),.48*FMath::Min(.85,Hit)*(1.-Blink));
    SetShape(TEXT("Fcl_BRW_Angry"),.85*Hit);
    for(int32 I=0;I<2;I++){
        if(P.Arms[I]<0||P.Hands[I]<0)continue;
        const FVector Hand=P.World[P.Hands[I]].GetLocation()*.01;
        const FQuat Inv=P.Bind[I]*P.World[P.Arms[I]].GetRotation().Inverse();
        const FVector C=P.Cuffs[I].Advance(Hand,Inv,Dt);
        for(int32 J=0;J<3;++J)SetShape(FName(*FString::Printf(TEXT("Cuff_%c_%c"),I?'R':'L','X'+J)),C[J]);
    }
}


void APracticeMode::EquipSword(){
    const auto Data=ReadJson(TEXT("motion.json"))->GetObjectField(TEXT("sword"));
    Require(Data->GetIntegerField(TEXT("version"))==1 && P.Hands[0]>=0 && P.Hands[1]>=0 && Feet.Num()>=2,
            TEXT("incompatible sword rig"));
    const auto& Offsets=Data->GetArrayField(TEXT("palms"));
    Require(Offsets.Num()==2,TEXT("missing palm sockets"));
    for(int32 I=0;I<2;++I){
        const auto& V=Offsets[I]->AsArray();
        Require(V.Num()==3,TEXT("invalid palm socket"));
        Palms[I]=FVector(V[0]->AsNumber(),V[2]->AsNumber(),V[1]->AsNumber())*100.;
    }
    Grip=Data->GetNumberField(TEXT("grip"))*100.;
    Data->TryGetNumberField(TEXT("lift"),PlantHeight);
    Spacing=Data->GetNumberField(TEXT("spacing"))*100.;
    Require(Spacing>0 && Spacing<=32,TEXT("invalid palm spacing"));
    TArray<uint8> Bytes;
    Require(FFileHelper::LoadFileToArray(Bytes,*File(TEXT("sword.bin"))) && Bytes.Num()%4==0,
            TEXT("invalid sword bank"));
    const int32 Start=P.Samples.AddUninitialized(Bytes.Num()/4);
    FMemory::Memcpy(P.Samples.GetData()+Start,Bytes.GetData(),Bytes.Num());
    const int32 Stride=P.Joint.Num()*4+7;
    for(const auto* Name:{TEXT("slash"),TEXT("parry")}){
        const auto Slot=Data->GetObjectField(TEXT("clips"))->GetObjectField(Name);
        FStageClip Clip;
        const int32 Offset=Slot->GetIntegerField(TEXT("startFloat"));
        Clip.Count=Slot->GetIntegerField(TEXT("count"));
        Clip.Seconds=Slot->GetNumberField(TEXT("seconds"));
        Slot->TryGetNumberField(TEXT("windup"),Clip.Windup);
        Clip.Contact=Slot->GetNumberField(TEXT("contact"));
        Clip.Release=Slot->GetNumberField(TEXT("release"));
        Require(Offset>=0 && Clip.Count>=2 && int64(Offset)+int64(Stride)*Clip.Count<=Bytes.Num()/4 &&
            Clip.Contact>0 && Clip.Release>=Clip.Contact && Clip.Seconds>Clip.Release,TEXT("invalid sword clip"));
        Clip.Sword=true;
        Clip.Start=Start+Offset;
        Clip.In=Clip.Contact/Clip.Seconds;
        Clip.Out=1.-Clip.Release/Clip.Seconds;
        P.Clips.Add(Name,Clip);
    }
    Baseline=FParse::Param(FCommandLine::Get(),TEXT("SwordBaseline")) &&
        FParse::Param(FCommandLine::Get(),TEXT("MotionCheck"));
    SideView=FParse::Param(FCommandLine::Get(),TEXT("SwordSide"));
    const FString Asset=ReadJson(TEXT("import.json"))->GetStringField(TEXT("sword"));
    Require(Asset.StartsWith(TEXT("/Game/MotionAvatar/Blade_")),TEXT("weapon import missing"));
    auto* Blade=LoadObject<UStaticMesh>(nullptr,*Asset);
    auto* Finish=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/MotionAvatar/Materials/M_Sword.M_Sword"));
    Require(Blade && Finish,TEXT("missing sword mesh or material"));
    Sword=GetWorld()->SpawnActor<AStaticMeshActor>();
    auto* Component=Sword->GetStaticMeshComponent();
    Component->SetMobility(EComponentMobility::Movable);
    Component->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Component->SetStaticMesh(Blade);
    const FBox Bounds=Blade->GetBoundingBox();
    BladeBase=FMath::Max(0.,Bounds.Min.Z);
    BladeTip=Bounds.Max.Z;
    Sweep.Radius=FMath::Clamp(FMath::Max(Bounds.GetExtent().X,Bounds.GetExtent().Y)*.32,2.5,5.);
    for(int32 I=0;I<Component->GetNumMaterials();++I)Component->SetMaterial(I,Finish);
    auto* Body=Actor->GetSkeletalMeshComponent();
    Require(Sword->AttachToComponent(Body,FAttachmentTransformRules::KeepRelativeTransform,Body->GetBoneName(P.Hands[1])),
        TEXT("right hand attachment failed"));
    // The comparison keeps the unmodified jab/kick and the same fixed grip.
    const auto& Guard=P.Clips.FindChecked(TEXT("slash"));
    const FQuat Q=Rotation(P.Samples.GetData()+Guard.Start+Stride-4);
    Sword->SetActorRelativeTransform(FTransform(Q,Palms[0]-Q.RotateVector(FVector(0,0,Grip))));
    if(!Baseline)P.Attack=TEXT("slash");
    if(!Baseline && FParse::Param(FCommandLine::Get(),TEXT("SwordTrail"))){
        auto* Ribbon=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/MotionAvatar/Materials/M_Trail.M_Trail"));
        Require(Ribbon!=nullptr,TEXT("missing trail material"));
        Tip=Blade->GetBoundingBox().Max.Z;
        Trail=NewObject<UProceduralMeshComponent>(Sword);
        Trail->SetAbsolute(true,true,true);
        Trail->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Trail->SetCastShadow(false);
        Trail->RegisterComponent();
        Trail->SetMaterial(0,Ribbon);
        // Allocate once at equip, before the first swing. Colour ramps
        // and topology are fixed, only world positions change each step.
        TArray<FVector> Points;
        TArray<FColor> Colors;
        TArray<int32> Indices;
        for(int32 I=0;I<TrailSteps;++I){
            const double T=double(I)/(TrailSteps-1);
            Points.Add(FVector(0,I,-2));
            Points.Add(FVector(0,I,-3));
            Colors.Add(FColor(255,92,119,uint8(178*(1.-T))));
            Colors.Add(FColor(250,34,78,uint8(28*(1.-T))));
            const int32 N=I*2;
            if(I)Indices.Append({N-2,N-1,N,N,N-1,N+1});
        }
        Trail->CreateMeshSection(0,Points,Indices,{},{},Colors,{},false);
    }
}

void APracticeMode::MeasureSword(int32 Index){
    auto* Body=Actor->GetSkeletalMeshComponent();
    const FTransform Blade=Sword->GetActorTransform();
    const FVector Dir=Blade.GetUnitAxis(EAxis::Z);
    double Error=0.;
    for(int32 I=0;I<2;++I){
        const FVector Hand=Body->GetBoneTransform(P.Hands[1-I]).TransformPosition(Palms[I]);
        const FVector Handle=Blade.TransformPosition(FVector(0,0,Grip-I*Spacing));
        Error=FMath::Max(Error,FVector::Distance(Hand,Handle));
    }
    FString Boots;
    for(int32 Id:Feet){
        const FVector V=Body->GetBoneTransform(Id).GetTranslation();
        Boots+=FString::Printf(TEXT(" %.5f %.5f %.5f"),V.X,V.Y,V.Z);
    }
    UE_LOG(LogTemp,Display,TEXT("SwordSample %d %s %.6f %.6f %.7f %.7f %.7f %.6f %.6f %.6f%s"),
        Index,*P.Attack,P.Strike,Error,Dir.X,Dir.Y,Dir.Z,P.X,P.Z,P.Air,*Boots);
}


// Sweep only the cutting portion. Vertices are world points from successive
// 60 Hz skeletal poses, so turning and jumping carry the same taper.
void APracticeMode::TraceBlade(const FStageClip& Clip){
    if(P.Strike<Clip.Windup || P.Strike>Clip.Contact+.025){
        if(Edge.Num()){Edge.Reset();Base.Reset();Trail->SetVisibility(false);}
        return;
    }
    const FTransform Transform=Sword->GetRootComponent()->GetRelativeTransform()*P.World[P.Hands[1]];
    Edge.Insert(Transform.TransformPosition(FVector(0,0,Tip*.995)),0);
    Base.Insert(Transform.TransformPosition(FVector(0,0,Grip+.29*(Tip-Grip))),0);
    if(Edge.Num()>TrailSteps){Edge.Pop();Base.Pop();}
    if(Edge.Num()<2)return;
    TArray<FVector> Points;
    for(int32 I=0;I<TrailSteps;++I){
        const int32 J=FMath::Min(I,Edge.Num()-1);
        const double T=double(I)/(TrailSteps-1);
        Points.Add(Edge[J]);
        Points.Add(FMath::Lerp(Base[J],Edge[J],T*T));
    }
    Trail->UpdateMeshSection(0,Points,{},{},{},{});
    Trail->SetVisibility(true);
}
