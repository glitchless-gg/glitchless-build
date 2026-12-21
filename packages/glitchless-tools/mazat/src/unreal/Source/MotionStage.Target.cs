using UnrealBuildTool;

public class MotionStageTarget : TargetRules
{
    public MotionStageTarget(TargetInfo target) : base(target)
    {
        Type = TargetType.Game;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("MotionStage");
    }
}
