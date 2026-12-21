using UnrealBuildTool;

public class PierBlendTarget : TargetRules
{
    public PierBlendTarget(TargetInfo target) : base(target)
    {
        Type = TargetType.Game;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("PierBlend");
    }
}
