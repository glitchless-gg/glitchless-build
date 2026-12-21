-- Studio can finish opening a local place before its edit-mode plugins settle.
local tests = game:GetService("StudioTestService")
task.wait(3.5)
if tests.EditModeActive then
    tests:ExecutePlayModeAsync("glitchless")
end
