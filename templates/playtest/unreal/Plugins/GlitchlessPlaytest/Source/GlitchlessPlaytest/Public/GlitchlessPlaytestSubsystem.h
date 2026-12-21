#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include <atomic>
#include "GlitchlessPlaytestSubsystem.generated.h"

DECLARE_DYNAMIC_DELEGATE_OneParam(FGlitchlessSliderChange, float, Value);

// Cooked Blueprints can reference the type. Only editor play sessions create an instance.
UCLASS(BlueprintType)
class GLITCHLESSPLAYTEST_API UGlitchlessPlaytestSubsystem : public UTickableWorldSubsystem
{
    GENERATED_BODY()

public:
    /** One HUD action. Local editor feedback stays in Build. Packaged games use the enabled SDK. */
    UFUNCTION(BlueprintCallable, Category="Glitchless", meta=(WorldContext="WorldContextObject"))
    static void OpenFeedback(const UObject* WorldContextObject);

    /** Register an actual gameplay setting. Reusing the label replaces its callback on respawn. */
    UFUNCTION(BlueprintCallable, Category="Glitchless", meta=(DevelopmentOnly))
    bool AddSlider(const FString& Label, float Minimum, float Maximum, float DefaultValue,
                   FGlitchlessSliderChange Apply);

    /** Optional alternative to Shift + F8 for games with their own menu. */
    UFUNCTION(BlueprintCallable, Category="Glitchless", meta=(DevelopmentOnly))
    void ShowPlaytest();

    /** Record a fixed gameplay milestone, with no attributes or player data. */
    UFUNCTION(BlueprintCallable, Category="Glitchless", meta=(DevelopmentOnly))
    void Track(const FString& EventName);

    virtual void Tick(float DeltaTime) override;
    virtual TStatId GetStatId() const override
    {
        RETURN_QUICK_DECLARE_CYCLE_STAT(UGlitchlessPlaytestSubsystem, STATGROUP_Tickables);
    }

    virtual void OnWorldBeginPlay(UWorld& World) override;
    virtual void OnWorldEndPlay(UWorld& World) override;

protected:
    virtual bool DoesSupportWorldType(EWorldType::Type Type) const override;

private:
#if WITH_EDITOR
    double Started = 0, PreviousFrame = 0, NextSample = 0;
    bool bDirty = false, bPartial = false;
    TSharedPtr<std::atomic<bool>> CancelSample;
    FString SampleBody(double Now) const;
    int32 FrameIndex = 0;
    TArray<int32> FrameTimes;
    TArray<TPair<FString, int32>> Milestones;
#endif
    TSharedPtr<class SGlitchlessPlaytest> Panel;
};
