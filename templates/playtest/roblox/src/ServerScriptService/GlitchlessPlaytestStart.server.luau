-- Auto-start in Studio even if the game has no sliders yet.
if game:GetService("RunService"):IsStudio() then
	require(script.Parent.GlitchlessPlaytest)
end
