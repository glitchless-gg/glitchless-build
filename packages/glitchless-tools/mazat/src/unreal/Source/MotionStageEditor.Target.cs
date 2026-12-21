using UnrealBuildTool;

public class MotionStageEditorTarget : TargetRules
{
    public MotionStageEditorTarget(TargetInfo target) : base(target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("MotionStage");
    }
}
