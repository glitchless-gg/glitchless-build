using UnrealBuildTool;

public class GlitchlessPlaytest : ModuleRules
{
    public GlitchlessPlaytest(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine" });
        if (Target.bBuildEditor)
            PrivateDependencyModuleNames.AddRange(new[] { "ApplicationCore", "ImageWrapper", "InputCore", "Json", "Slate", "SlateCore", "Sockets" });
    }
}
