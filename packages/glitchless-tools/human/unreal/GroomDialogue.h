#pragma once
#include "CoreMinimal.h"
#include "Misc/ScopedCVar.h"

// Only for one standalone game viewport using TAA. Hold this object for the shot,
// not for each frame. Reset it when the shot ends and in EndPlay.
struct FGroomDialogue
{
    struct FOptions
    {
        float Resolution = 125.f;
        float History = 145.f;
        int32 Samples = 16;
        float Filter = .94f;
        int32 Velocity = 4;
        float Sharpen = .78f;
        float Weight = .032f;
    };
    static float Read(const TCHAR* Name)
    {
        const auto* CVar=IConsoleManager::Get().FindConsoleVariable(Name);
        return CVar ? CVar->GetFloat() : -1.f;
    }
    static bool Supported()
    {
        if(Read(TEXT("r.AntiAliasingMethod"))!=2.f) return false;
        for (const TCHAR* Name : {TEXT("r.ScreenPercentage"), TEXT("r.TemporalAA.HistoryScreenPercentage"),
            TEXT("r.TemporalAASamples"), TEXT("r.TemporalAAFilterSize"), TEXT("r.HairStrands.VelocityThreshold"),
            TEXT("r.TemporalAA.R11G11B10History"), TEXT("r.Tonemapper.Sharpen"), TEXT("r.TemporalAACurrentFrameWeight")})
            if(!IConsoleManager::Get().FindConsoleVariable(Name)) return false;
        return true;
    }
    explicit FGroomDialogue(const FOptions& O)
      : Resolution(TEXT("r.ScreenPercentage"), FMath::Max(Read(TEXT("r.ScreenPercentage")), FMath::Clamp(O.Resolution,100.f,200.f)), TEXT("GroomClose")),
        History(TEXT("r.TemporalAA.HistoryScreenPercentage"), FMath::Clamp(O.History,100.f,200.f), TEXT("GroomClose")),
        Samples(TEXT("r.TemporalAASamples"), O.Samples, TEXT("GroomClose")),
        Kernel(TEXT("r.TemporalAAFilterSize"), O.Filter, TEXT("GroomClose")),
        Motion(TEXT("r.HairStrands.VelocityThreshold"), O.Velocity, TEXT("GroomClose")),
        Precision(TEXT("r.TemporalAA.R11G11B10History"), 0, TEXT("GroomClose")),
        Sharpen(TEXT("r.Tonemapper.Sharpen"), O.Sharpen, TEXT("GroomClose")),
        Weight(TEXT("r.TemporalAACurrentFrameWeight"), O.Weight, TEXT("GroomClose")) {}
    static void Report(bool bInDialogue)
    {
        UE_LOG(LogTemp,Display,TEXT("GROOM quality %d scale=%.1f history=%.1f samples=%.0f filter=%.2f sharpen=%.2f weight=%.3f"),
            int32(bInDialogue),Read(TEXT("r.ScreenPercentage")),Read(TEXT("r.TemporalAA.HistoryScreenPercentage")),
            Read(TEXT("r.TemporalAASamples")),Read(TEXT("r.TemporalAAFilterSize")),Read(TEXT("r.Tonemapper.Sharpen")),
            Read(TEXT("r.TemporalAACurrentFrameWeight")));
    }
private:
    FScopedCVar<float> Resolution, History;
    FScopedCVar<int32> Samples;
    FScopedCVar<float> Kernel;
    FScopedCVar<int32> Motion, Precision;
    FScopedCVar<float> Sharpen, Weight;
};
