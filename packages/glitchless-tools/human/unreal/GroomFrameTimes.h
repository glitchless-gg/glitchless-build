#pragma once

#include "CoreMinimal.h"
#include "Misc/App.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

// One instance per measured route. Call Sample once at the end of every game tick.
// Each elapsed interval belongs to the camera that rendered the preceding frame.
class FGroomFrameTimes
{
    struct FFrame { double Milliseconds; bool bClose; bool bSettled; };
    TArray<FFrame> Frames;
    double Last = 0.;
    double Entered = 0.;
    bool bLastClose = false;
public:
    FGroomFrameTimes() { Frames.Reserve(12000); }
    void Sample(bool bDialogue)
    {
        const double Now = FPlatformTime::Seconds();
        if (Last > 0.)
            Frames.Add(FFrame{(Now-Last)*1000., bLastClose, Last-Entered>=.35});
        if (Last==0. || bDialogue!=bLastClose) Entered=Now;
        Last=Now;
        bLastClose=bDialogue;
    }

    // All I/O happens after the last timed frame. Never invent FPS from DeltaSeconds.
    bool Save() const
    {
        if (FApp::IsBenchmarking() || FApp::UseFixedTimeStep() || !FApp::CanEverRender() || Frames.IsEmpty())
        {
            UE_LOG(LogTemp,Error,TEXT("Groom timings need a live, rendered game without a fixed time step."));
            return false;
        }
        FString Data(TEXT("frame,view,settled,ms\n"));
        Data.Reserve(Frames.Num()*32);
        int32 Index=0;
        for (const auto& F : Frames)
            Data.Appendf(TEXT("%d,%s,%d,%.6f\n"), ++Index, F.bClose ? TEXT("dialogue") : TEXT("play"), int32(F.bSettled), F.Milliseconds);
        const FString Folder=FPaths::ProjectSavedDir()/TEXT("GroomTimings");
        if (!IFileManager::Get().MakeDirectory(*Folder,true)) return false;
        const FString Name=FPaths::ConvertRelativePathToFull(Folder/FGuid::NewGuid().ToString())+TEXT(".csv");
        if (!FFileHelper::SaveStringToFile(Data,*Name,FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM)) return false;
        UE_LOG(LogTemp,Display,TEXT("GROOM_TIMINGS %s"),*Name);
        return true;
    }
};
