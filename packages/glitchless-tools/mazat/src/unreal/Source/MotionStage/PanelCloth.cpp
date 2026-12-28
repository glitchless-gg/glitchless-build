#include "PanelCloth.h"
#include "Components/SkeletalMeshComponent.h"
#include "ProceduralMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Dom/JsonValue.h"

void FClothSweep::Update(FVector Start,FVector End){
    const double Distance=FMath::Max((Start-PrevA).Size(),(End-PrevB).Size());
    Count=Count && Distance<150.?FMath::Clamp(FMath::CeilToInt(Distance/Radius),1,12):1;
    for(int32 I=0;I<Count;I++){
        const double T=double(I+1)/Count;
        A[I]=FMath::Lerp(PrevA,Start,T);
        B[I]=FMath::Lerp(PrevB,End,T);
    }
    PrevA=Start;PrevB=End;
}

UProceduralMeshComponent* FPanelCloth::Create(USkeletalMeshComponent* Rig,const TArray<FTransform>& Rest,
    const TArray<int32>& Remap,const TSharedPtr<FJsonObject>& Spec,double Height,bool Structured){
    Garment=Spec->HasField(TEXT("slot"));
    Skirt=Garment && Spec->GetStringField(TEXT("part")).TrimStartAndEnd().Equals(TEXT("Skirt"),ESearchCase::IgnoreCase);
    const int32 Part=Garment?Spec->GetIntegerField(TEXT("slot")):-1;
    const FName Paint=Garment?FName(*FString::Printf(TEXT("Paint%d"),Part)):FName(TEXT("Hybrid_silk"));
    const int32 Slot=Rig->GetMaterialIndex(Paint);
    const int32 Edge=Garment?Rig->GetMaterialIndex(FName(*FString::Printf(TEXT("Ink%d"),Part))):-1;
    if(Slot<0 || !Rig->GetMaterial(Slot))return nullptr;
    Scale=Height/1.34;
    Flex=Structured?.52:1.;
    for(int32 Side=0;Side<2;Side++){
        const FString Prefix=Side?TEXT("right"):TEXT("left");
        int32 J=0;
        for(auto Key:{TEXT("UpperLeg"),TEXT("LowerLeg"),TEXT("Foot")}){
            const int32 Id=Rig->GetBoneIndex(FName(*(Prefix+Key)));
            if(!Rest.IsValidIndex(Id))return nullptr;
            Legs[Side][J++]=Id;
        }
        J=0;
        for(auto Key:{TEXT("UpperArm"),TEXT("LowerArm"),TEXT("Hand")}){
            const int32 Id=Rig->GetBoneIndex(FName(*(Prefix+Key)));
            if(!Rest.IsValidIndex(Id))return nullptr;
            Arms[Side][J++]=Id;
        }
    }
    const int32 W=Garment?0:Spec->GetIntegerField(TEXT("columns"));
    const auto& Data=Spec->GetArrayField(TEXT("vertices"));
    // Bind coordinates, UVs, four joint indices and four normalized weights.
    if(Data.Num()>13*12000||Data.Num()%13)return nullptr;
    if(!Garment && (W<2 || W>64 || Data.Num()%(26*W) || Data.Num()<52*W))return nullptr;
    const auto* Weights=Garment?&Spec->GetArrayField(TEXT("free")):nullptr;
    if(Weights && Weights->Num()!=Data.Num()/13)return nullptr;
    const int32 Count=Data.Num()/13;
    auto V=[&](int32 I){return Data[I]->AsNumber();};
    for(int32 I=0;I<Count;I++){
        const int32 K=I*13;
        FParticle& P=Points.AddDefaulted_GetRef();
        P.X=FVector(V(K),V(K+2),V(K+1))*100.;
        UV.Emplace(V(K+3),V(K+4));
        const double Value=Garment?(*Weights)[I]->AsNumber():UV.Last().Y;
        P.Arm=Value<0;
        P.Free=FMath::Abs(Value);
        if(P.Free>1.)return nullptr;
        for(int32 J=0;J<4;J++){
            const int32 Id=int32(V(K+5+J));
            if(!Remap.IsValidIndex(Id))return nullptr;
            P.Bone[J]=Remap[Id];
            P.Local[J]=Rest[P.Bone[J]].InverseTransformPosition(P.X);
            P.Weight[J]=V(K+9+J);
        }
        if(Garment)continue;
        const int32 X=I%W,Y=(I%(Count/2))/W;
        auto Tie=[&](int32 B,double Strength){
            Links.Add({I,B,(P.X-Points[B].X).Size(),Strength});
        };
        if(X)Tie(I-1,.81);
        if(Y)Tie(I-W,.88);
        if(X&&Y)Tie(I-W-1,.38);
        if(X+1<W&&Y)Tie(I-W+1,.38);
        if(X>1)Tie(I-2,.24);
        if(Y>1)Tie(I-2*W,.32);
    }
    if(Garment){
        const auto& Edges=Spec->GetArrayField(TEXT("edges"));
        if(Edges.Num()%3)return nullptr;
        for(int32 K=0;K<Edges.Num();K+=3){
            const int32 A=int32(Edges[K]->AsNumber()),B=int32(Edges[K+1]->AsNumber());
            if(!Points.IsValidIndex(A)||!Points.IsValidIndex(B))return nullptr;
            Links.Add({A,B,(Points[A].X-Points[B].X).Size(),Edges[K+2]->AsNumber()});
        }
    }
    for(const auto& Item:Spec->GetArrayField(TEXT("indices"))){
        const int32 Id=int32(Item->AsNumber());
        if(!Points.IsValidIndex(Id))return nullptr;
        Indices.Add(Id);
    }
    if(!Indices.Num()||Indices.Num()%3)return nullptr;
    Vertices.SetNum(Count);
    Normals.SetNum(Count);
    auto* Mesh=NewObject<UProceduralMeshComponent>(Rig->GetOwner());
    Mesh->SetAbsolute(true,true,true);
    Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Mesh->SetCastShadow(false);
    Mesh->RegisterComponent();
    Mesh->SetMaterial(0,Rig->GetMaterial(Slot));
    Rig->ShowMaterialSection(Slot,Slot,false,0);
    if(Edge>=0 && Rig->GetMaterial(Edge)){
        Ink=Spec->GetNumberField(TEXT("ink"))*100.;
        Outline.SetNum(Count);
        Back=Indices;
        for(int32 K=0;K<Back.Num();K+=3)Swap(Back[K],Back[K+1]);
        Mesh->SetMaterial(1,Rig->GetMaterial(Edge));
        Rig->ShowMaterialSection(Edge,Edge,false,0);
    }
    return Mesh;
}

// Called once per 60 Hz simulation tick, including intermediate catch-up ticks.
void FPanelCloth::Step(const TArray<FTransform>& Pose,const FVector& Hip,double FloorZ,const FClothSweep& Blade){
    Contacts=0;
    const bool Reset=!Started || (Hip-LastHip).Size()>65.*Scale;
    const FVector Travel=Reset?FVector::ZeroVector:Hip-LastHip;
    LastHip=Hip;
    const double Speed=FMath::Min(1.,Travel.Size2D()/(4.*Scale));
    for(auto& P:Points){
        P.Touched=false;
        P.Goal=FVector::ZeroVector;
        for(int32 J=0;J<4;J++)if(P.Weight[J]>0)
            P.Goal+=Pose[P.Bone[J]].TransformPosition(P.Local[J])*P.Weight[J];
        P.Out=(P.Goal-Hip).GetSafeNormal2D();
        if(Reset||P.Free==0.)P.Before=P.X=P.Goal;
        else{
            const double F=P.Free, D=.86+.075*Flex;
            const FVector Delta=P.X-P.Before;
            P.Before=P.X;
            // Inertia in world space, bias back toward the moving fitted surface.
            const double Lift=(.13*Speed+.055*FMath::Min(1.,FMath::Abs(Travel.Z)/5.))*F*F;
            P.X+=D*Delta+.076*(P.Goal-P.LastGoal)+(.035/Flex+.065*(1.-F))*(P.Goal-P.X)
                +Scale*F*(P.Out*(.095+Lift)+FVector(0.,0.,Lift-.086));
        }
        P.LastGoal=P.Goal;
    }
    Peak=0.;
    for(int32 Pass=0;Pass<3&&!Reset;Pass++){
        for(const auto& L:Links){
            auto& A=Points[L.A];auto& B=Points[L.B];
            const double Mass=A.Free+B.Free;
            if(Mass<=0.)continue;
            const FVector AB=B.X-A.X;
            const double Len=AB.Size();
            if(Len<1.e-6)continue;
            const double Blend=Garment?.19:.76;
            const double Rest=L.Strength==1.?0.:Blend*L.Length+(1.-Blend)*(B.Goal-A.Goal).Size();
            const FVector Move=AB*((Len-Rest)*L.Strength/(Len*Mass));
            A.X+=Move*A.Free;B.X-=Move*B.Free;
        }
        for(auto& P:Points)if(P.Free>0.){
            FVector D=P.X-P.Goal;
            if(!P.Arm)D+=P.Out*FMath::Max(0.,.44*Scale*P.Free-FVector::DotProduct(D,P.Out));
            D.Z=FMath::Min(D.Z,7.1*Scale*Flex*P.Free);
            P.X=P.Goal+D.GetClampedToMaxSize(Scale*Flex*P.Free*(7.2+9.3*P.Free));
            for(int32 Side=0;Side<2;Side++)for(int32 J=0;J<2;J++){
                const auto* Leg=P.Arm?Arms[Side]:Legs[Side];
                const auto Closest=FMath::ClosestPointOnSegment(P.X,Pose[Leg[J]].GetLocation(),Pose[Leg[J+1]].GetLocation());
                const FVector Away=P.X-Closest;
                const double Radius=Scale*(P.Arm?(J?3.7:4.7):(J?6.5:9.2));
                if(Away.SizeSquared()<Radius*Radius)
                    P.X=Closest+Radius*Away.GetSafeNormal(1.e-8,P.Out);
            }
            if(Blade.Count && P.Free>.055){
                const double R=Blade.Radius*FMath::Min(1.,P.Free*5.);
                for(int32 I=Pass==0?0:Blade.Count-1;I<Blade.Count;I++){
                    const auto Closest=FMath::ClosestPointOnSegment(P.X,Blade.A[I],Blade.B[I]);
                    const auto Away=P.X-Closest;
                    if(Away.SizeSquared()<R*R){
                        P.X=Closest+R*Away.GetSafeNormal(1.e-8,P.Out);
                        if(!P.Touched){P.Touched=true;++Contacts;}
                    }
                }
                if(Pass==2 && P.Touched)P.Before=FMath::Lerp(P.Before,P.X,.44);
            }
            P.X.Z=FMath::Max(P.X.Z,FloorZ+.8);
            if(Pass==2)Peak=FMath::Max(Peak,(P.X-P.Goal).Size());
        }
    }
}

void FPanelCloth::Publish(UProceduralMeshComponent* Mesh,const FClothSweep& Blade,bool Separate){
    if(Separate){
        Peak=0.;
        for(auto& P:Points)if(P.Free>0.){
            // Limit fitted sleeve travel near the elbow while letting loose cuffs follow through.
            if(P.Arm){
                const double Limit=Scale*(.8+2.2*FMath::Square(FMath::Max(0.,(P.Free-.42)/.07)));
                const FVector Offset=P.X-P.Goal;
                if(Offset.SizeSquared()>Limit*Limit){
                    const FVector Shift=Offset.GetClampedToMaxSize(Limit)-Offset;
                    P.X+=Shift;
                    P.Before+=Shift*.89;
                }
            }
            // Maintain blade clearance after cloth-on-cloth corrections.
            if(Blade.Count && P.Free>.055){
                const int32 K=Blade.Count-1;
                const FVector Q=FMath::ClosestPointOnSegment(P.X,Blade.A[K],Blade.B[K]);
                const FVector D=P.X-Q;
                const double R=Blade.Radius*FMath::Min(1.,P.Free*5.);
                if(D.SizeSquared()<R*R){
                    P.X=Q+R*D.GetSafeNormal(1.e-8,P.Out);
                    P.Before=FMath::Lerp(P.Before,P.X,.3);
                }
            }
            P.X.Z=FMath::Max(P.X.Z,.8*Scale);
            Peak=FMath::Max(Peak,(P.X-P.Goal).Size());
        }
    }
    // Render in character space to keep the material gradient stable during travel.
    const FTransform Root=Mesh->GetOwner()->GetActorTransform();
    Mesh->SetWorldTransform(Root);
    for(int32 I=0;I<Points.Num();I++){
        Vertices[I]=Root.InverseTransformPosition(Points[I].X);
        Normals[I]=FVector::ZeroVector;
    }
    for(int32 I=0;I<Indices.Num();I+=3){
        const int32 A=Indices[I],B=Indices[I+1],C=Indices[I+2];
        const FVector N=FVector::CrossProduct(Vertices[C]-Vertices[A],Vertices[B]-Vertices[A]);
        Normals[A]+=N;Normals[B]+=N;Normals[C]+=N;
    }
    for(auto& N:Normals)N.Normalize();
    if(!Started) Mesh->CreateMeshSection(0,Vertices,Indices,Normals,UV,{}, {},false);
    else Mesh->UpdateMeshSection(0,Vertices,Normals,UV,{},{});
    if(Outline.Num()){
        for(int32 I=0;I<Points.Num();I++)Outline[I]=Vertices[I]+Ink*Normals[I];
        if(!Started)Mesh->CreateMeshSection(1,Outline,Back,Normals,UV,{},{},false);
        else Mesh->UpdateMeshSection(1,Outline,Normals,UV,{},{});
    }
    Started=true;
}


void FClothSeparation::Bind(FPanelCloth* Shell,TArray<FPanelCloth>& Layers){
    Nodes.Reset();Pairs.Reset();
    auto Add=[&](FPanelCloth& Layer){
        Scale=Layer.Scale;
        for(auto& P:Layer.Points)if(P.Free>.035)Nodes.Add({&P,P.X});
    };
    if(Shell)Add(*Shell);
    const int32 Count=Nodes.Num();
    for(auto& Layer:Layers)Add(Layer);
    for(int32 I=Count;I<Nodes.Num();I++){
        const auto& N=Nodes[I];
        if(N.P->Arm)continue;
        double Best=FMath::Square(6.2*Scale);
        FPoint* Outer=nullptr;
        for(int32 J=0;J<Count;J++){
            const auto& O=Nodes[J];
            const double D=(O.Bind-N.Bind).SizeSquared();
            if(D<Best && O.Bind.Size2D()-N.Bind.Size2D()>=.3*Scale){
                Best=D;Outer=O.P;
            }
        }
        if(Outer)Pairs.Add({N.P,Outer});
    }
    Pads.Reset();
    for(auto& Layer:Layers)if(Layer.Skirt){
        for(int32 I=0;I<Count;I++){
            FPad Pad{};
            const FVector BindPoint=Nodes[I].Bind;
            double Best=FMath::Square(5.5*Scale);
            for(int32 J=0;J<Layer.Indices.Num();J+=3){
                auto& A=Layer.Points[Layer.Indices[J]];
                auto& B=Layer.Points[Layer.Indices[J+1]];
                auto& C=Layer.Points[Layer.Indices[J+2]];
                if(A.Free+B.Free+C.Free<=0.)continue;
                if(FVector::CrossProduct(B.X-A.X,C.X-A.X).SizeSquared()<4.e-8)continue;
                const FVector V=FMath::ClosestPointOnTriangleToPoint(BindPoint,A.X,B.X,C.X);
                const double D=(V-BindPoint).SizeSquared();
                if(D>=Best)continue;
                Best=D;
                Pad={Nodes[I].P,&A,&B,&C,FMath::ComputeBaryCentric2D(V,A.X,B.X,C.X)};
            }
            if(Pad.P)Pads.Add(Pad);
        }
    }
    Heads.SetNumUninitialized(32768);
    Next.SetNumUninitialized(Nodes.Num());
}

FIntPoint FClothSeparation::Visit(bool Solve){
    FIntPoint Report(0,0);
    if(!Nodes.Num())return Report;
    auto Resolve=[](FPoint& A,FPoint& B,FVector D){
        D/=A.Free+B.Free;
        A.X-=D*A.Free;
        B.X+=D*B.Free;
        // Follow the projection in the previous positions to avoid adding energy.
        A.Before-=D*(.89*A.Free);
        B.Before+=D*(.89*B.Free);
    };
    for(const auto& Link:Pairs){
        auto& A=*Link.Inner;auto& B=*Link.Outer;
        const double Gap=FMath::Clamp(FVector::DotProduct(B.Goal-A.Goal,B.Out),0.,1.2*Scale);
        if(Gap<=0.)continue;
        const double Depth=Gap-FVector::DotProduct(B.X-A.X,B.Out);
        if(Depth>1.2*Scale)++Report.Y;
        if(Solve && Depth>0.)Resolve(A,B,B.Out*FMath::Min(1.7*Scale,.63*Depth));
    }
    for(const auto& Pad:Pads){
        auto& P=*Pad.P;
        const FVector V=P.X-Pad.A->X*Pad.W.X-Pad.B->X*Pad.W.Y-Pad.C->X*Pad.W.Z;
        const double Depth=1.4*Scale*FMath::Min(1.,P.Free*4.)-FVector::DotProduct(V,P.Out);
        if(Depth>1.2*Scale)++Report.Y;
        if(Solve && Depth>0.){
            const auto D=P.Out*FMath::Min(1.8*Scale,.78*Depth)*FMath::Min(1.,P.Free*5.);
            P.X+=D;P.Before+=D*.89;
        }
    }
    FMemory::Memset(Heads.GetData(),0xff,Heads.Num()*sizeof(int32));
    auto Hash=[](int32 X,int32 Y,int32 Z){
        return (uint32(X)*73856093u ^ uint32(Y)*19349663u ^ uint32(Z)*83492791u)&32767u;
    };
    const double Gap=1.3*Scale,Inv=.5/Gap,Local=FMath::Square(2.5*Scale);
    for(int32 I=0;I<Nodes.Num();I++){
        auto& A=*Nodes[I].P;
        const FVector V=A.X*Inv;
        const int32 X=FMath::FloorToInt(V.X-.5),Y=FMath::FloorToInt(V.Y-.5),Z=FMath::FloorToInt(V.Z-.5);
        for(int32 U=X;U<=X+1;U++)for(int32 W=Y;W<=Y+1;W++)for(int32 H=Z;H<=Z+1;H++){
            for(int32 J=Heads[Hash(U,W,H)];J>=0;J=Next[J]){
                auto& B=*Nodes[J].P;
                const FVector Axis=B.X-A.X;
                const double D2=Axis.SizeSquared();
                if(D2>=Gap*Gap||(Nodes[I].Bind-Nodes[J].Bind).SizeSquared()<Local)continue;
                const double D=FMath::Sqrt(D2);
                if(D<Gap*.72)++Report.X;
                if(Solve){
                    const FVector Dir=D>1.e-5?Axis/D:(B.Goal-A.Goal).GetSafeNormal(1.e-10,B.Out);
                    Resolve(A,B,Dir*(.91*(Gap-D)));
                }
            }
        }
        const auto Key=Hash(FMath::FloorToInt(V.X),FMath::FloorToInt(V.Y),FMath::FloorToInt(V.Z));
        Next[I]=Heads[Key];Heads[Key]=I;
    }
    return Report;
}
