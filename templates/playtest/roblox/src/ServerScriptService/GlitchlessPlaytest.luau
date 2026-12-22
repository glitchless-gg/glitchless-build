-- Require once from gameplay code in a local Studio playtest.
local RunService = game:GetService("RunService")
if not RunService:IsStudio() or not RunService:IsServer() then
	return { slider = function() end, track = function() end }
end

local ServerStorage = game:GetService("ServerStorage")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local channel = "GLITCHLESS_PLAYTEST_CHANNEL"
local remote = Instance.new("RemoteEvent")
remote.Name = "GlitchlessPlaytest"
local controls = {}
local sending = false
local nextPost = 0

local function finite(value)
	return type(value) == "number" and math.abs(value) <= 1e6
end

local function slider(label, min, max, default, step, apply)
	assert(#controls < 3 and type(label) == "string" and label:match("%S") and not label:match("%c")
		and (utf8.len(label) or math.huge) <= 32 and not remote:FindFirstChild(label), "Use 1–3 unique, short labels")
	assert(finite(min) and finite(max) and min < max and finite(default) and default >= min and default <= max
		and finite(step) and step > 0 and step <= max - min and type(apply) == "function", "Invalid slider")
	local control = Instance.new("NumberValue")
	control.Name = label
	control.Value = default
	control:SetAttribute("Min", min)
	control:SetAttribute("Max", max)
	control:SetAttribute("Default", default)
	control:SetAttribute("Step", step)
	control:SetAttribute("Order", #controls + 1)
	apply(default)
	control.Changed:Connect(apply)
	table.insert(controls, control)
	control.Parent = remote
end

local request = Instance.new("BindableFunction")
request.Name = "GlitchlessBuildReview"

-- Build counts UTF-16 units. Each unit occupies at most three UTF-8 bytes.
local function validNote(text)
	if type(text) ~= "string" or #text > 48000 or not utf8.len(text) then return false end
	local units = 0
	for _, point in utf8.codes(text) do
		units += if point > 0xFFFF then 2 else 1
		if units > 16000 then return false end
	end
	return true
end

local function review(player, note)
	if not validNote(note) then return "invalid" end
	local includeValues = note:match("%S") ~= nil
	if not includeValues then
		for _, control in controls do
			if control.Value ~= control:GetAttribute("Default") then
				includeValues = true
				break
			end
		end
	end
	if not request:GetAttribute("Ready") then return "noPlugin" end
	if sending or os.clock() < nextPost then return "busy" end

	-- Only the play server supplies the pairing and the live control values.
	local values = {}
	for _, control in controls do
		if not includeValues then break end
		table.insert(values, { label = control.Name, value = control.Value })
	end
	sending = true
	nextPost = os.clock() + 2
	local ok, result = pcall(function()
		return request:Invoke(player, channel, note, values)
	end)
	sending = false
	if ok then return result end
	return "offline"
end

local started, events, partial = os.clock(), {}, false
local dirty, lastPlayer, lastFrames = false, nil, nil
local function elapsed()
	return math.round((os.clock() - started) * 1000)
end

local function track(name)
	if type(name) ~= "string" or #name > 40 or not name:match("^[a-zA-Z][a-zA-Z0-9_]*$") then return end
	if #events == 96 then table.remove(events, 1) partial = true end
	table.insert(events, { name = name, atMs = elapsed() })
	dirty = true
end
track("play_started")

local sampling, nextSample = false, 0
local function sample(player, input, final)
	if sampling or (not final and os.clock() < nextSample) or not request:GetAttribute("Samples") then return end
	if type(input) ~= "table" or #input == 0 or #input > 120 then return end
	nextSample = os.clock() + 1
	local frames = {}
	for i = 1, #input do
		local ms = input[i]
		if not finite(ms) or ms % 1 ~= 0 or ms < 1 or ms > 60000 then return end
		frames[i] = ms
	end
	sampling, dirty, lastPlayer, lastFrames = true, false, player, frames
	local ok, result = pcall(function()
		return request:Invoke(player, channel, nil, nil, {
			elapsedMs = elapsed(), frames = frames, events = table.clone(events), partial = partial,
			final = final == true,
		})
	end)
	if not ok or result ~= "ready" then
		dirty = true
		nextSample = os.clock() + 10
	end
	sampling = false
end

-- A solo player may stop immediately after the outcome, before the next
-- RenderStepped report. Reuse only that player's last real frame timings.
local function finish(player)
	if not dirty or not lastFrames or player ~= lastPlayer then return end
	local players = Players:GetPlayers()
	if #players == 1 and players[1] == player then sample(player, lastFrames, true) end
end
Players.PlayerRemoving:Connect(finish)
game:BindToClose(function()
	local deadline = os.clock() + 0.12
	while sampling and os.clock() < deadline do task.wait(0.01) end
	if os.clock() < deadline then task.spawn(function() finish(lastPlayer) end) end
	while sampling and os.clock() < deadline do task.wait(0.01) end
end)

remote.OnServerEvent:Connect(function(player, action, key, input)
	local players = Players:GetPlayers()
	if #players ~= 1 or player ~= players[1] then
		if action == "review" then remote:FireClient(player, "solo") end
		return
	end
	if action == "frames" then
		sample(player, key)
	elseif action == "review" then
		local status = review(player, key)
		if player.Parent == Players then remote:FireClient(player, status) end
	elseif action == "reset" then
		for _, control in controls do
			control.Value = control:GetAttribute("Default")
		end
	elseif action == "tune" and finite(key) and controls[key] and finite(input) then
		local control = controls[key]
		local low, high, step = control:GetAttribute("Min"), control:GetAttribute("Max"), control:GetAttribute("Step")
		local value = math.clamp(input, low, high)
		control.Value = value == high and high or math.clamp(low + math.round((value - low) / step) * step, low, high)
	end
end)
remote.Parent = ReplicatedStorage
request.Parent = ServerStorage
return { slider = slider, track = track }
