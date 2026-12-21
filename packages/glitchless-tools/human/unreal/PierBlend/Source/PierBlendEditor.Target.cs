using UnrealBuildTool;

public class PierBlendEditorTarget : TargetRules
{
    public PierBlendEditorTarget(TargetInfo target) : base(target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("PierBlend");
    }
}
