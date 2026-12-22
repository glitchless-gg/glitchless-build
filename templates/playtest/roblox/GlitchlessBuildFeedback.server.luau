-- Installed by Build, outside the place. Only the Studio play server can use it.
local run = game:GetService("RunService")
if not run:IsStudio() or not run:IsServer() or run:IsEdit() then return end

local players = game:GetService("Players")
local storage = game:GetService("ServerStorage")
local http = game:GetService("HttpService")
local name = "GlitchlessBuildReview"
local busy, nextPost = false, 0

local function discover(id)
	local host, pending = nil, 7
	local deadline = os.clock() + 2
	for port = 5393, 5399 do
		task.spawn(function()
			local base = "http://localhost:" .. port
			local ok, response = pcall(function()
				return http:RequestAsync({
					Url = base .. "/ready", Method = "GET", Headers = { ["Cache-Control"] = "no-cache" },
				})
			end)
			if ok and response.StatusCode == 200 and response.Body == "glitchless:" .. id then host = base end
			pending -= 1
		end)
	end
	while pending > 0 and not host and os.clock() < deadline do task.wait(0.05) end
	return host
end

local function solo(player)
	local list = players:GetPlayers()
	return #list == 1 and list[1] == player
end

-- A place cannot use the plugin to forward arbitrary game data.
local function integer(n, min, max)
	return type(n) == "number" and n % 1 == 0 and n >= min and n <= max
end

local function cleanSample(data)
	if type(data) ~= "table" or not integer(data.elapsedMs, 0, 999999000)
		or type(data.frames) ~= "table" or #data.frames < 1 or #data.frames > 120
		or type(data.events) ~= "table" or #data.events < 1 or #data.events > 96 then return nil end
	local frames, events, last = {}, {}, 0
	for i = 1, #data.frames do
		if not integer(data.frames[i], 1, 60000) then return nil end
		frames[i] = data.frames[i]
	end
	for i = 1, #data.events do
		local v = data.events[i]
		if type(v) ~= "table" or type(v.name) ~= "string" or #v.name > 40
			or not v.name:match("^[a-zA-Z][a-zA-Z0-9_]*$") or not integer(v.atMs, last, data.elapsedMs) then return nil end
		events[i] = { name = v.name, atMs = v.atMs }
		last = v.atMs
	end
	return { elapsedMs = data.elapsedMs, frames = frames, events = events, partial = data.partial == true }
end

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

local function cleanFeedback(note, values)
	if not validNote(note) or type(values) ~= "table" or #values > 3 then return nil end
	local controls = {}
	for i = 1, #values do
		local v = values[i]
		if type(v) ~= "table" or type(v.label) ~= "string" or #v.label > 128
			or (utf8.len(v.label) or math.huge) > 32 or type(v.value) ~= "number"
			or not (math.abs(v.value) <= 1e6) then return nil end
		controls[i] = { label = v.label, value = v.value }
	end
	return { note = note, controls = #controls > 0 and controls or nil }
end

local sampling, nextSample, flushed = false, 0, false
local function review(player, channel, note, values, sample)
	if not solo(player) then return "solo" end
	if type(channel) ~= "string" or #channel ~= 49 then return "offline" end
	local id, token = channel:match("^([0-9a-f]+)%-([0-9a-f]+)$")
	if not id or #id ~= 24 or #token ~= 24 then return "offline" end
	local payload
	if sample ~= nil then
		-- One extra validated sample per Studio run can carry the final
		-- outcome. This flag is never forwarded to the receiver.
		local final = type(sample) == "table" and sample.final == true
		if sampling or (final and flushed) or (not final and os.clock() < nextSample) then return "busy" end
		payload = cleanSample(sample)
		if not payload then return "invalid" end
		if final then flushed = true end
		sampling, nextSample = true, os.clock() + 1
	else
		if busy or os.clock() < nextPost then return "busy" end
		payload = cleanFeedback(note, values)
		if not payload then return "invalid" end
		busy, nextPost = true, os.clock() + 2
	end
	local ok, response = pcall(function()
		local host = discover(id)
		if not host or not solo(player) then return nil end
		return http:RequestAsync({
			Url = host .. (sample and "/playtest" or "/feedback/compose"),
			Method = "POST",
			Headers = { ["Content-Type"] = "application/json", ["X-Glitchless-Pair"] = token },
			Body = http:JSONEncode(payload),
		})
	end)
	if sample then sampling = false else busy = false end
	if ok and response and response.StatusCode == 200 then return "ready" end
	if ok and response and response.StatusCode == 409 then return "pending" end
	return "offline"
end

local function attach(request)
	if request.Name ~= name or not request:IsA("BindableFunction") or request:GetAttribute("Ready") then return end
	local remote = game:GetService("ReplicatedStorage"):FindFirstChild("GlitchlessPlaytest")
	if not remote or not remote:IsA("RemoteEvent") then return end
	request.OnInvoke = review
	request:SetAttribute("Samples", true)
	request:SetAttribute("Ready", true)
end

storage.ChildAdded:Connect(attach)
local existing = storage:FindFirstChild(name)
if existing then attach(existing) end
