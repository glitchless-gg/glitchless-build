#include "PierBlendMode.h"
#include "SwordSocket.h"
#include "Algo/Count.h"
#include "Animation/AnimSequence.h"
#include "Animation/Skeleton.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/PoseableMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInterface.h"
#include "InputKeyEventArgs.h"
#include "ProceduralMeshComponent.h"
#include "Misc/App.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "UnrealClient.h"
#include "Serialization/JsonSerializer.h"

namespace
{
enum ETake { Idle, Walk, Run, Left, Right, Arc, Pulse, Drive, Cross, Return, Rise, Sweep };
constexpr float Cues[] = {.65f,1.18f,2.03f,3.68f,4.22f,4.63f,6.60f,7.14f,9.30f,9.94f};
const TCHAR* const Names[] = {TEXT("Idle"),TEXT("Walk"),TEXT("Run"),TEXT("StrafeLeft"),
    TEXT("StrafeRight"),TEXT("Arc"),TEXT("Pulse"),TEXT("ArcDrive"),TEXT("ArcCross"),
    TEXT("ArcReturn"),TEXT("ArcRise"),TEXT("ArcSweep")};
float Ease(float A, float B, float T) { return FMath::SmoothStep(A,B,T); }
float Wrap(float T) { return T-FMath::FloorToFloat(T); }
FTransform Mix(const FTransform& A, const FTransform& B, float T)
{
    FTransform Out;
    Out.Blend(A,B,T);
    return Out;
}
}

APierBlendMode::APierBlendMode()
{
    PrimaryActorTick.bCanEverTick=true;
    PrimaryActorTick.bStartWithTickEnabled=true;
    DefaultPawnClass=nullptr;
}

void APierBlendMode::StartPlay()
{
    Super::StartPlay();
    UWorld* World=GetWorld();
    APlayerController* PC=World->GetFirstPlayerController();
    const FString Path=TEXT("/Game/Ren/character/SkeletalMeshes/character");
    Mesh=LoadObject<USkeletalMesh>(nullptr,*Path);
    if(!PC || !Mesh) { UE_LOG(LogTemp, Error, TEXT("Import Ren before playing PierBlend")); return; }
    for(const TCHAR* Name: Names)
    {
        UAnimSequence* Seq=LoadObject<UAnimSequence>(nullptr,*(Path+Name));
        if(!Seq || Seq->GetSkeleton()!=Mesh->GetSkeleton())
        {
            UE_LOG(LogTemp,Error,TEXT("Missing action or mismatched skeleton: %s"),Name);
            return;
        }
        Clips.Add(Seq);
    }
    FString Data;
    TSharedPtr<FJsonObject> Report;
    if(FFileHelper::LoadFileToString(Data,*(FPaths::ProjectDir()/TEXT("SourceArt/motion.json"))) &&
       FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Data),Report) && Report.IsValid())
    {
        bSword=Report->GetObjectField(TEXT("ArcDrive"))->HasField(TEXT("weapon"));
        auto Metric=[&](int32 Index)
        { return 100.f*Report->GetObjectField(Names[Index])->GetNumberField(TEXT("distanceM")); };
        WalkLength=Metric(Walk);
        RunLength=Metric(Run);
        SideLength=Metric(Left);
        for(int32 I=Drive; I<UE_ARRAY_COUNT(Names); ++I)
        {
            const auto& Info=Report->GetObjectField(Names[I]);
            const auto& Events=Info->GetObjectField(TEXT("events"));
            const auto& Preference=Info->GetArrayField(TEXT("preferredVelocity"));
            if(Preference.Num()!=2)continue;
            FArcMotion Take;
            Take.Preference=FVector2D(Preference[0]->AsNumber(),Preference[1]->AsNumber());
            Take.Start=Events->GetNumberField(TEXT("trailOn"));
            Take.End=Events->GetNumberField(TEXT("trailOff"));
            Take.Handoff=Events->GetNumberField(TEXT("chainAt"));
            for(const auto& Value: Info->GetArrayField(TEXT("ribbon")))
            {
                const auto& XYZ=Value->AsArray();
                if(XYZ.Num()==3)Take.Axes.Emplace(XYZ[0]->AsNumber(),XYZ[2]->AsNumber(),XYZ[1]->AsNumber());
            }
            if(Take.Axes.Num()>1)Variations.Add(I,MoveTemp(Take));
        }
        const auto& PulseEvents=Report->GetObjectField(TEXT("Pulse"))->GetObjectField(TEXT("events"));
        Release=PulseEvents->GetNumberField(TEXT("release"));
        Fade=PulseEvents->GetNumberField(TEXT("fade"));
    }
    AActor* Actor=World->SpawnActor<AActor>();
    Rig=NewObject<UPoseableMeshComponent>(Actor,TEXT("Runner"));
    Actor->SetRootComponent(Rig);
    Rig->SetSkinnedAssetAndUpdate(Mesh);
    Rig->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Rig->SetBoundsScale(1.5f);
    Rig->RegisterComponent();
    const auto& Bones=Mesh->GetRefSkeleton();
    const auto& Skeleton=Mesh->GetSkeleton()->GetReferenceSkeleton();
    const int32 Branch=Bones.FindBoneIndex(TEXT("c_spine0"));
    if(Branch==INDEX_NONE || Rig->BoneSpaceTransforms.Num()!=Bones.GetNum())
    { UE_LOG(LogTemp,Error,TEXT("Expected the generated Momentum hierarchy")); return; }
    for(int32 I=0; I<Bones.GetNum(); ++I)
    {
        const int32 Parent=Bones.GetParentIndex(I);
        UpperMask.Add(I==Branch?1.f:(Parent==INDEX_NONE?0.f:UpperMask[Parent]));
        Tracks.Add(Skeleton.FindBoneIndex(Bones.GetBoneName(I)));
    }
    Camera=World->SpawnActor<ACameraActor>();
    Camera->GetCameraComponent()->SetFieldOfView(58);
    Camera->GetCameraComponent()->bConstrainAspectRatio=false;
    PC->bAutoManageActiveCameraTarget=false;
    PC->SetViewTarget(Camera);
    // Small emissive primitives show where the animation markers fire.
    auto AddShape=[&](const FString& Geometry,const FString& Finish)
    {
        auto* Item=NewObject<UStaticMeshComponent>(Actor);
        Item->SetStaticMesh(LoadObject<UStaticMesh>(nullptr,*(TEXT("/Engine/BasicShapes/")+Geometry)));
        Item->SetMaterial(0,LoadObject<UMaterialInterface>(nullptr,*(TEXT("/Game/Studio/M_")+Finish)));
        Item->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Item->SetCastShadow(false);
        Item->SetVisibility(false);
        Item->RegisterComponent();
        Shapes.Add(Item);
    };
    AddShape(TEXT("Cylinder"),TEXT("Solar"));
    AddShape(TEXT("Cylinder"),TEXT("Dark"));
    AddShape(TEXT("Sphere"),TEXT("Plasma"));
    AddShape(TEXT("Sphere"),TEXT("Pearl"));
    for(int32 I=0;I<16;++I)AddShape(TEXT("Cylinder"),I%2?TEXT("Plasma"):TEXT("Ice"));
    // One short, time-based translucent ribbon, independent of frame rate.
    Ribbon=NewObject<UProceduralMeshComponent>(Actor);
    Ribbon->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Ribbon->SetCastShadow(false);
    UMaterialInterface* RibbonMaterial=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/Studio/M_Ribbon"));
    if(!RibbonMaterial || Variations.Num()!=UE_ARRAY_COUNT(Names)-Drive)
    {
        UE_LOG(LogTemp,Error,TEXT("Build Concourse and export an in-place Arc using kit 0.8.0 or later"));
        return;
    }
    // Wait once in the editor sample. Never block the animation tick.
#if WITH_EDITOR
    if(FApp::CanEverRender())RibbonMaterial->EnsureIsComplete();
#endif
    Ribbon->SetMaterial(0,RibbonMaterial);
    Ribbon->RegisterComponent();
    Glow=NewObject<UPointLightComponent>(Actor);
    Glow->SetMobility(EComponentMobility::Movable);
    Glow->SetAttenuationRadius(135.f);
    Glow->SetCastShadows(false);
    Glow->SetIntensity(0);
    Glow->RegisterComponent();
    UE_LOG(LogTemp,Display,TEXT("MOTION READY bones=%d branch=%d upper=%d"),Bones.GetNum(),Branch,
        int32(Algo::Count(UpperMask,1.f)));
    bLive=true;
    ResetDemo();
    Tick(0);
}

void APierBlendMode::ResetDemo()
{
    Time=Phase=ActionTime=LookAhead=0;
    Cue=0;
    bDemo=true;
    Action=LastArc=OlderArc=Outgoing=-1;
    LastArcAt=-10;
    SettleTime=.5f;
    bQueued=false;
    Orbit=-.73f;
    Location=FVector::ZeroVector;
    Intent=Velocity=FVector2D::ZeroVector;
    Trail.Reset();
}

int32 APierBlendMode::ChooseArc() const
{
    // Character-relative velocity measured in forward and lateral strides.
    const FVector2D V(Velocity.Y*Clips[Run]->GetPlayLength()/RunLength,
        Velocity.X*Clips[Left]->GetPlayLength()/SideLength);
    double Best=1e9;
    int32 Chosen=Drive;
    for(int32 I=Drive; I<UE_ARRAY_COUNT(Names); ++I)
    {
        const double Penalty=I==LastArc?100.:I==OlderArc?.85:0.;
        const double Score=(V-Variations.FindChecked(I).Preference).SizeSquared()+Penalty;
        if(Score<Best) { Best=Score; Chosen=I; }
    }
    return Chosen;
}

void APierBlendMode::BeginAction(int32 Index)
{
    if(Action>=0)
    {
        if(Index==Arc && Action>=Drive){
            bQueued=true;
            UE_LOG(LogTemp,Display,TEXT("MOTION queued at %.3f right %.2f forward %.2f"),Time,Velocity.X,Velocity.Y);
        }
        return;
    }
    if(Index==Arc)
    {
        if(Time-LastArcAt>2.4f)LastArc=OlderArc=-1;
        Index=ChooseArc();
        OlderArc=LastArc;
        LastArc=Index;
        const auto& Motion=Variations.FindChecked(Index);
        TrailOn=Motion.Start;
        TrailOff=Motion.End;
    }
    bQueued=false;
    Action=Index;
    ActionTime=0;
    bBurstStarted=false;
    Trail.Reset();
    UE_LOG(LogTemp,Display,TEXT("MOTION %s started at %.3f speed %.2f"),Names[Index],Time,Velocity.Size());
}

void APierBlendMode::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    if(!bLive)return;
    APlayerController* PC=GetWorld()->GetFirstPlayerController();
    if(!PC)return;
    const float Dt=FMath::Clamp(DeltaSeconds,0.f,.075f);
    // Opt-in input smoke test. Exercise the same player controller as a keyboard.
    if(FParse::Param(FCommandLine::Get(),TEXT("BlendKeys")) && Dt>0)
    {
        auto Key=[&](FKey K,bool Down){
            PC->InputKey(FInputKeyEventArgs(nullptr,FInputDeviceId::CreateFromInternalId(0),K,
                Down?IE_Pressed:IE_Released,FPlatformTime::Cycles64()));
        };
        switch(FMath::RoundToInt(Time*60))
        {
            case 4: Key(EKeys::W,true); Key(EKeys::LeftShift,true); break;
            case 66: Key(EKeys::One,true); break;
            case 72: Key(EKeys::One,false); break;
            case 96: Key(EKeys::One,true); break;
            case 100: Key(EKeys::One,false); break;
            case 134: Key(EKeys::One,true); break;
            case 138: Key(EKeys::One,false); break;
            case 185: Key(EKeys::W,false); Key(EKeys::LeftShift,false); Key(EKeys::D,true); break;
            case 245: Key(EKeys::Two,true); break;
            case 250: Key(EKeys::Two,false); break;
            case 368: Key(EKeys::D,false); Key(EKeys::A,true); break;
            case 427: Key(EKeys::One,true); break;
            case 433: Key(EKeys::One,false); break;
            case 456: Key(EKeys::One,true); break;
            case 460: Key(EKeys::One,false); break;
            case 464: Key(EKeys::A,false); Key(EKeys::D,true); break;
            case 535: Key(EKeys::D,false); break;
            case 600: Key(EKeys::Two,true); break;
            case 605: Key(EKeys::Two,false); break;
        }
    }
    const auto Held=[&](const FKey& Key){return PC->IsInputKeyDown(Key)?1.f:0.f;};
    const auto Pressed=[&](const FKey& Key){return PC->WasInputKeyJustPressed(Key);};
    FVector2D Axes(Held(EKeys::D)-Held(EKeys::A),Held(EKeys::W)-Held(EKeys::S));
    bool bFast=Held(EKeys::LeftShift)||Held(EKeys::RightShift);
    const bool bArc=Pressed(EKeys::One), bPulse=Pressed(EKeys::Two);
    if(Pressed(EKeys::R))ResetDemo();
    if(!Axes.IsNearlyZero()||bArc||bPulse||Held(EKeys::Q)||Held(EKeys::E))bDemo=false;
    if(bDemo)
    {
        if(Time>=12.6f)ResetDemo();
        const float Clock=Time+.0001f;
        const auto During=[&](float Start,float End){return Clock>=Start && Clock<End;};
        bFast=During(.25f,2.02f)||During(8.49f,11.23f);
        if(During(.1f,3.12f)||During(8.49f,11.67f))Axes.Y=1;
        if(During(7.02f,8.32f))Axes.Y=-1;
        if(During(3.12f,4.71f))Axes.X=1;
        if(During(4.71f,6.96f)||During(8.49f,9.55f))Axes.X=-1;
        if(Cue<UE_ARRAY_COUNT(Cues) && Clock>=Cues[Cue])
        {
            if(!FParse::Param(FCommandLine::Get(),TEXT("NoOverlay")))BeginAction(Arc);
            ++Cue;
        }
        Orbit=-.73f+1.78f*Ease(0,4.25f,Time)+1.02f*Ease(4.15f,7.8f,Time)+.86f*Ease(7.85f,12.6f,Time);
    }
    else
    {
        Orbit+=(Held(EKeys::E)-Held(EKeys::Q))*Dt*1.95f;
        if(bArc)BeginAction(Arc);
        if(bPulse)BeginAction(Pulse);
    }
    if(Action>=0)
    {
        float Step=Dt;
        if(Action>=Drive)
        {
            LastArcAt=Time;
            if(bQueued)
            {
                const float Until=FMath::Max(0.f,Variations.FindChecked(Action).Handoff-ActionTime);
                if(Until<=Step+.00001f)
                {
                    Outgoing=Action;
                    OutgoingTime=ActionTime+Until;
                    Step=FMath::Max(0.f,Step-Until);
                    Action=-1;
                    BeginAction(Arc);
                }
            }
        }
        ActionTime+=Step;
        if(Outgoing>=0)
        {
            OutgoingTime+=Step;
            if(ActionTime>=.26f)Outgoing=-1;
        }
        if(ActionTime>=Clips[Action]->GetPlayLength())Action=Outgoing=-1;
    }
    const float WalkSpeed=WalkLength/Clips[Walk]->GetPlayLength();
    const float RunSpeed=RunLength/Clips[Run]->GetPlayLength();
    const float SideSpeed=SideLength/Clips[Left]->GetPlayLength();
    const float Ratio=FMath::Max(1.,Axes.Size());
    // Lateral input is in character space. The actor keeps facing +Y in the lab.
    const FVector2D Target(Axes.X*SideSpeed/Ratio, Axes.Y*(bFast&&Axes.Y>0?RunSpeed:WalkSpeed)/Ratio);
    Intent+=(Target-Intent)*(1.f-FMath::Exp(-12.f*Dt));
    Velocity+=(Intent-Velocity)*(1.f-FMath::Exp(-11.f*Dt));
    Location+=FVector(-Velocity.X,Velocity.Y,0)*Dt;
    if(FMath::Abs(Location.X)>605.){Location.X=FMath::Clamp(Location.X,-605.,605.);Velocity.X=Intent.X=0;}
    if(Location.Y< -870.||Location.Y>3430.){Location.Y=FMath::Clamp(Location.Y,-870.,3430.);Velocity.Y=Intent.Y=0;}
    Rig->SetWorldLocation(Location);
    const float Speed=Velocity.Size();
    const float Sprint=FMath::Clamp((float(Velocity.Y)-WalkSpeed)/(RunSpeed-WalkSpeed),0.f,1.f);
    const float Forward=FMath::Abs(Velocity.Y)/FMath::Lerp(WalkLength,RunLength,Sprint);
    const float Lateral=FMath::Abs(Velocity.X)/SideLength;
    const float Rate=Forward+Lateral;
    const float Side=Rate>.0001f?Lateral/Rate:0.f;
    Phase=Wrap(Phase+Dt*Rate);
    const float Move=Ease(0,WalkSpeed,Speed);
    Share=1;
    float Weight=0;
    if(Action>=Drive)
    {
        const float Now=Ease(0,.26f,ActionTime);
        const float Prior=Outgoing<0?0:(1-Now)*Ease(0,.26f,Clips[Outgoing]->GetPlayLength()-(OutgoingTime-ActionTime));
        Share=Now+Prior>0?Now/(Now+Prior):1;
        Weight=(Now+Prior)*Ease(0,.26f,Clips[Action]->GetPlayLength()-ActionTime);
    }
    else if(Action>=0)Weight=Ease(0,.28f,ActionTime)*Ease(0,.32f,Clips[Action]->GetPlayLength()-ActionTime);
    // A brief zero crossing on a strafe reversal is still a moving gesture.
    SettleTime=Speed>=.8f*WalkSpeed?0.f:FMath::Min(.5f,SettleTime+Dt);
    const float Plant=Ease(.30f,.50f,SettleTime)*(1-Ease(.05f*WalkSpeed,.80f*WalkSpeed,Speed));
    const float LowerWeight=bSword?0.f:Weight*Plant;
    const int32 Strafe=Velocity.X>0?Right:Left;
    const auto& Ref=Mesh->GetRefSkeleton().GetRefBonePose();
    const float Walking=Wrap(.19f+(Velocity.Y>=0?Phase:-Phase));
    // Sample the actual imported sequences in their shared skeleton space.
    // Each child keeps local bone lengths. Overlay weights are applied once.
    for(int32 I=0;I<Ref.Num();++I)
    {
        auto Pose=[&](int32 Index,double T)
        {
            FTransform Out=Ref[I];
            if(Tracks[I]!=INDEX_NONE)
                Clips[Index]->GetBoneTransform(Out,FSkeletonPoseBoneIndex(Tracks[I]),FAnimExtractContext(T),false);
            return Out;
        };
        auto Sample=[&](int32 Index,float Cycle){return Pose(Index,Cycle*Clips[Index]->GetPlayLength());};
        FTransform Base;
        if(Side<.99999f){
            if(Sprint>.99999f)Base=Sample(Run,Phase);
            else{
                Base=Sample(Walk,Walking);
                if(Sprint>0)Base=Mix(Base,Sample(Run,Phase),Sprint);
            }
        }
        if(Side>=.99999f) Base=Sample(Strafe,Phase);
        else if(Side>0) Base=Mix(Base,Sample(Strafe,Phase),Side);
        if(Move<1)Base=Mix(Pose(Idle,FMath::Fmod(Time,Clips[Idle]->GetPlayLength())),Base,Move);
        const float Mask=FMath::Lerp(LowerWeight,Weight,UpperMask[I]);
        if(Mask>0)
        {
            auto Gesture=Pose(Action,ActionTime);
            if(Outgoing>=0)Gesture=Mix(Pose(Outgoing,FMath::Min(OutgoingTime,Clips[Outgoing]->GetPlayLength())),Gesture,Share);
            Base=Mix(Base,Gesture,Mask);
        }
        Rig->BoneSpaceTransforms[I]=Base;
    }
    Rig->RefreshBoneTransforms();
    if (FParse::Param(FCommandLine::Get(),TEXT("BlendTrace")))
    {
        UE_LOG(LogTemp,Display,TEXT("STRIDE %.5f %.3f %.3f %.4f %.3f %.3f %.3f %.3f %d %.3f %.3f"),
            Time,Location.X,Location.Y,Phase,Velocity.X,Velocity.Y,
            Rig->GetBoneLocation(TEXT("l_ball")).Z,Rig->GetBoneLocation(TEXT("r_ball")).Z,
            Action,Weight,LowerWeight);
        UE_LOG(LogTemp,Display,TEXT("JOINTS %s %s %s %s"),
            *Rig->GetBoneLocation(TEXT("root")).ToString(),
            *Rig->GetBoneLocation(TEXT("l_ball")).ToString(),
            *Rig->GetBoneLocation(TEXT("r_ball")).ToString(),
            *Rig->GetBoneLocation(TEXT("r_wrist")).ToString());
    }
    UpdateEffects(Weight);
    LookAhead+=(Velocity.Y*.059f-LookAhead)*(1.f-FMath::Exp(-Dt*6));
    const FVector Focus=Location+FVector(0,LookAhead,96);
    const FVector Eye=Focus+FVector(439*FMath::Cos(Orbit),439*FMath::Sin(Orbit),47);
    Camera->SetActorLocationAndRotation(Eye,(Focus-Eye).Rotation());
    if(FParse::Param(FCommandLine::Get(),TEXT("BlendShots")) && Dt>0)
    {
        // Capture the same points in the demo for each imported character.
        constexpr float Shots[] = {1.08f, 2.71f, 4.11f, 5.75f, 7.84f, 10.54f, 12.35f};
        for (const float At : Shots)
        {
            if(Time<At && Time+Dt>=At)
            {
                const FString Name = FString::Printf(TEXT("Blend_%04d.png"), FMath::RoundToInt(At*100));
                FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir()/Name, false, false);
            }
        }
    }
    Time+=Dt;
    if(Time>12.59f && FParse::Param(FCommandLine::Get(),TEXT("BlendTest")))
        FPlatformMisc::RequestExit(false);
}

void APierBlendMode::UpdateEffects(float Weight)
{
    for(auto& Item: Shapes) Item->SetVisibility(false);
    Glow->SetIntensity(0);
    Ribbon->SetVisibility(false);
    if(!bSword && (Weight<=0 || Action<0))return;
    const auto Point=[&](const FName& Name){return Rig->GetBoneLocation(Name);};
    const FVector Wrist=Point(TEXT("r_wrist"));
    const FVector Arm=(Wrist-Point(TEXT("r_lowarm"))).GetSafeNormal();
    const FTransform Grip=bSword?SwordSocket(*Rig):FTransform::Identity;
    const FVector Hand=bSword?Grip.GetLocation():Action>=Drive?Point(TEXT("r_middle1")):Wrist+Arm*9;
    auto Beam=[&](int32 I,FVector A,FVector B,double Width)
    {
        auto* Item=Shapes[I].Get();
        Item->SetWorldLocationAndRotation((A+B)*.5,FRotationMatrix::MakeFromZ(B-A).Rotator());
        Item->SetWorldScale3D(FVector(Width,Width,FVector::Dist(A,B))/100.);
        Item->SetVisibility(true);
    };
    auto Ball=[&](int32 I,FVector P,double Size)
    {
        Shapes[I]->SetWorldLocation(P);
        Shapes[I]->SetWorldScale3D(FVector(Size/100.));
        Shapes[I]->SetVisibility(true);
    };
    if(bSword)
    {
        const FVector Axis=Grip.GetUnitAxis(EAxis::Y);
        Beam(1,Hand-Axis*13,Hand+Axis*10,3);
        Beam(0,Hand+Axis*10,Hand+Axis*90,2.4);
        const FVector Edge=Grip.GetUnitAxis(EAxis::Z);
        Beam(2,Hand+Axis*10-Edge*11,Hand+Axis*10+Edge*11,2);
        if(Action<Drive || Weight<=0)return;
    }
    if(Action>=Drive)
    {
        const auto Axis=[&](int32 Take,float At)
        {
            const auto& Samples=Variations.FindChecked(Take).Axes;
            const float Index=FMath::Clamp(At/Clips[Take]->GetPlayLength(),0.f,1.f)*(Samples.Num()-1);
            const int32 K=FMath::Min(FMath::FloorToInt(Index),Samples.Num()-2);
            return FMath::Lerp(Samples[K],Samples[K+1],Index-K).GetSafeNormal();
        };
        FVector Dir=bSword?Grip.GetUnitAxis(EAxis::Y):Axis(Action,ActionTime);
        if(!bSword && Outgoing>=0)
        {
            const FVector Prior=Axis(Outgoing,OutgoingTime);
            Dir=FQuat::Slerp(FQuat::Identity,FQuat::FindBetweenNormals(Prior,Dir),Share).RotateVector(Prior);
        }
        const FVector Tip=Hand+Dir*(90*(bSword?1.f:Weight));
        if(!bSword)
        {
        Beam(1,Hand-Dir*10*Weight, Hand+Dir*11*Weight,5*Weight);
        Beam(0,Hand+Dir*10*Weight,Tip,3.5*Weight);
        }
        if(ActionTime>TrailOn-.12f && ActionTime<TrailOff+.18f)
        {
            constexpr float Lifetime=.118f;
            Trail.Add({Hand+Dir*(15*Weight),Tip,ActionTime});
            while(Trail.Num()>48 || ActionTime-Trail[0].Seconds>Lifetime)Trail.RemoveAt(0);
            if(Trail.Num()>1)
            {
                const float Strength=Ease(TrailOn-.12f,TrailOn,ActionTime)*(1-Ease(TrailOff,TrailOff+.18f,ActionTime));
                TArray<FVector> Vertices;
                TArray<int32> Indices;
                TArray<FLinearColor> Colors;
                for(int32 N=0; N<Trail.Num(); ++N)
                {
                    const auto& Sample=Trail[N];
                    const float F=Strength*FMath::Square(1-(ActionTime-Sample.Seconds)/Lifetime);
                    Vertices.Add(Sample.Inner);
                    Vertices.Add(Sample.Outer);
                    Colors.Add(FLinearColor(1.f,.26f,.03f,.05f*F));
                    Colors.Add(FLinearColor(1.f,.53f,.10f,.95f*F));
                    const int32 V=2*N;
                    if(N)Indices.Append({V-2,V-1,V+1, V+1,V,V-2});
                }
                Ribbon->CreateMeshSection_LinearColor(0,Vertices,Indices,{},{},Colors,{},false,false);
                Ribbon->SetVisibility(true);
            }
        }
        Glow->SetLightColor(FLinearColor(1,.32f,.07f));
        Glow->SetWorldLocation(Hand+Dir*32);
        Glow->SetIntensity(185*Weight);
    }
    if(Action==Pulse)
    {
        const float S=Ease(.22f,Release,ActionTime);
        const FVector Dir=FMath::Lerp(Arm,FVector::RightVector,S*.8).GetSafeNormal();
        Beam(1,Hand-Dir*5,Hand+Dir*11,17*Weight);
        Ball(2,Hand+Dir*16,(9+8*S)*Weight);
        Ball(3,Hand+Dir*20,11*Weight);
        Glow->SetLightColor(FLinearColor(.08f,.66f,1));
        Glow->SetWorldLocation(Hand+Dir*15);
        Glow->SetIntensity(225*Weight*(1-Ease(Release,Fade,ActionTime)));
        if(ActionTime>=Release && ActionTime<Fade){
            if(!bBurstStarted){BurstOrigin=Hand;bBurstStarted=true;}
            const float U=(ActionTime-Release)/(Fade-Release);
            const FVector Center=BurstOrigin+FVector(0,25+355*U,0);
            auto Rim=[&](int32 I){const double A=I*UE_TWO_PI/16.;
                return Center+FVector(FMath::Cos(A),0,FMath::Sin(A))*(16+U*45);};
            for(int32 I=0;I<16;++I)Beam(I+4,Rim(I),Rim(I+1),2.3*(1-U));
        }
    }
}
