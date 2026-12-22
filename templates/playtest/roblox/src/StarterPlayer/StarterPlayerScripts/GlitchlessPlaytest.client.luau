local RunService = game:GetService("RunService")
if not RunService:IsStudio() then return end

local Players = game:GetService("Players")
local Input = game:GetService("UserInputService")
local remote = game:GetService("ReplicatedStorage"):WaitForChild("GlitchlessPlaytest", 30)
if not remote or not remote:IsA("RemoteEvent") then return end

-- Render timing comes from the solo player, not server heartbeat. The client
-- never receives the pairing or selects event names or a destination.
local frames, cursor, nextSample = {}, 1, os.clock() + 1
RunService.RenderStepped:Connect(function(delta)
	frames[cursor] = math.clamp(math.round(delta * 1000), 1, 60000)
	cursor = cursor % 120 + 1
	if os.clock() < nextSample then return end
	nextSample = os.clock() + 2
	if #Players:GetPlayers() == 1 then remote:FireServer("frames", frames) end
end)

local mint = Color3.fromRGB(74, 230, 177)
local ink = Color3.fromRGB(13, 22, 38)
local surface = Color3.fromRGB(34, 49, 72)
local light = Color3.fromRGB(241, 246, 252)
local muted = Color3.fromRGB(177, 197, 220)
local function make(kind, parent, props, radius)
	local item = Instance.new(kind)
	for key, value in props do item[key] = value end
	if radius then
		local corner = Instance.new("UICorner")
		corner.CornerRadius = UDim.new(0, radius)
		corner.Parent = item
	end
	item.Parent = parent
	return item
end

local function text(kind, parent, label, width, height, color)
	return make(kind, parent, {
		Size = UDim2.new(width, 0, 0, height),
		BackgroundColor3 = color or surface,
		BackgroundTransparency = color and 0 or 1,
		TextColor3 = color == mint and ink or light,
		TextSize = 15,
		Font = Enum.Font.GothamMedium,
		Text = label,
	}, color and 8)
end

local gui = make("ScreenGui", Players.LocalPlayer:WaitForChild("PlayerGui"), {
	Name = "GlitchlessPlaytest", ResetOnSpawn = false, DisplayOrder = 100,
})
-- The default player list intercepts top-right clicks.
local toggle = text("TextButton", gui, "F8  •  Feedback", 0, 38, ink)
toggle.AnchorPoint = Vector2.new(0.5, 0)
toggle.Position = UDim2.new(0.5, 0, 0, 10)
toggle.Size = UDim2.fromOffset(124, 38)
toggle.TextColor3 = mint
local panel = make("ScrollingFrame", gui, {
	Visible = false, AnchorPoint = Vector2.new(0.5, 0), Position = UDim2.new(0.5, 0, 0, 54),
	Size = UDim2.new(1, -24, 1, -66), BackgroundColor3 = ink, BorderSizePixel = 0,
	CanvasSize = UDim2.new(), AutomaticCanvasSize = Enum.AutomaticSize.Y,
	ScrollingDirection = Enum.ScrollingDirection.Y, ScrollBarThickness = 3,
}, 12)
local bounds = make("UISizeConstraint", panel, {})
local pad = UDim.new(0, 12)
make("UIPadding", panel, { PaddingLeft = pad, PaddingRight = pad, PaddingTop = pad, PaddingBottom = pad })
make("UIListLayout", panel, { Padding = UDim.new(0, 8), SortOrder = Enum.SortOrder.LayoutOrder })
local function row(order, height)
	return make("Frame", panel, {
		LayoutOrder = order, Size = UDim2.new(1, 0, 0, height), BackgroundTransparency = 1,
	})
end
local header = row(0, 34)
local title = text("TextLabel", header, "Live controls", 0.65, 34)
title.TextXAlignment = Enum.TextXAlignment.Left
local reset = text("TextButton", header, "Reset", 0.32, 34, surface)
reset.Position = UDim2.fromScale(0.68, 0)
reset.Modal = true
reset.Activated:Connect(function() remote:FireServer("reset") end)

local function field(order, hint, height)
	local box = text("TextBox", panel, "", 1, height, surface)
	box.LayoutOrder = order
	box.PlaceholderText = hint
	box.PlaceholderColor3 = muted
	box.ClearTextOnFocus = false
	box.TextXAlignment = Enum.TextXAlignment.Left
	make("UIPadding", box, { PaddingLeft = pad, PaddingRight = pad })
	return box
end
local note = field(5, "What would you change?", 66)
note.TextWrapped, note.MultiLine, note.ClipsDescendants = true, true, true
local buttons = row(6, 40)
local review = text("TextButton", buttons, "Message Glitchy", 0.57, 40, mint)
local selectText = text("TextButton", buttons, "Select text", 0.40, 40, surface)
selectText.Position = UDim2.fromScale(0.60, 0)
local status = text("TextLabel", panel, "Changes last for this playtest.", 1, 40)
status.LayoutOrder, status.TextColor3, status.TextWrapped = 7, muted, true

local drag
local function stopDrag()
	drag = nil
	panel.ScrollingEnabled = true
end
local function open()
	stopDrag()
	panel.Visible = not panel.Visible
	toggle.Text = panel.Visible and "F8  •  Close" or "F8  •  Feedback"
	if not panel.Visible then
		note:ReleaseFocus()
	end
end
toggle.Activated:Connect(open)
Input.InputBegan:Connect(function(input, processed)
	if not processed and input.KeyCode == Enum.KeyCode.F8 and not Input:GetFocusedTextBox() then open() end
end)
Input.InputChanged:Connect(function(input)
	if drag and (input == drag.input or (drag.mouse and input.UserInputType == Enum.UserInputType.MouseMovement)) then
		drag.move(input.Position.X)
	end
end)
Input.InputEnded:Connect(function(input)
	if drag and (input == drag.input or (drag.mouse and input.UserInputType == Enum.UserInputType.MouseButton1)) then
		stopDrag()
	end
end)
Input.WindowFocusReleased:Connect(stopDrag)

local controls = {}
local function add(control)
	if not control:IsA("NumberValue") then return end
	local order = control:GetAttribute("Order")
	if not order or controls[order] then return end
	controls[order] = control
	local low, high = control:GetAttribute("Min"), control:GetAttribute("Max")
	local item = row(order, 50)
	local label = text("TextLabel", item, control.Name, 0.74, 21)
	label.TextXAlignment, label.TextTruncate = Enum.TextXAlignment.Left, Enum.TextTruncate.AtEnd
	local amount = text("TextLabel", item, "", 0.26, 21)
	amount.Position, amount.TextColor3 = UDim2.fromScale(0.74, 0), mint
	amount.TextXAlignment = Enum.TextXAlignment.Right
	local hit = text("TextButton", item, "", 1, 30)
	hit.Position = UDim2.fromOffset(0, 20)
	local track = make("Frame", hit, {
		Position = UDim2.fromOffset(9, 11), Size = UDim2.new(1, -18, 0, 8), BackgroundColor3 = surface,
	}, 4)
	local fill = make("Frame", track, { BackgroundColor3 = mint }, 4)
	make("Frame", fill, {
		Position = UDim2.fromScale(1, 0.5), AnchorPoint = Vector2.new(0.5, 0.5),
		Size = UDim2.fromOffset(18, 18), BackgroundColor3 = light,
	}, 9)
	local function refresh()
		amount.Text = string.format("%.5g", control.Value)
		fill.Size = UDim2.fromScale((control.Value - low) / (high - low), 1)
	end
	control.Changed:Connect(refresh)
	refresh()
	hit.InputBegan:Connect(function(input)
		local mouse = input.UserInputType == Enum.UserInputType.MouseButton1
		if drag or (not mouse and input.UserInputType ~= Enum.UserInputType.Touch) then return end
		local function move(x)
			local t = math.clamp((x - track.AbsolutePosition.X) / math.max(1, track.AbsoluteSize.X), 0, 1)
			remote:FireServer("tune", order, low + t * (high - low))
		end
		drag = { input = input, mouse = mouse, move = move }
		panel.ScrollingEnabled = false
		move(input.Position.X)
	end)
	bounds.MaxSize = Vector2.new(340, 236 + #remote:GetChildren() * 58)
end
bounds.MaxSize = Vector2.new(340, 236)
remote.ChildAdded:Connect(add)
for _, control in remote:GetChildren() do add(control) end

local original
local function selectNote()
	if original then return end
	local lines = { "Roblox Studio playtest", note.Text }
	for _, control in controls do
		table.insert(lines, string.format("%s = %.6g", control.Name, control.Value))
	end
	original = note.Text
	note.Text = table.concat(lines, "\n")
	note:CaptureFocus()
	note.CursorPosition, note.SelectionStart = #note.Text + 1, 1
end
note.FocusLost:Connect(function()
	if original then
		note.Text = original
		original = nil
	end
end)
selectText.Activated:Connect(selectNote)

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

local sending
review.Activated:Connect(function()
	if sending or original then return end
	if #Players:GetPlayers() ~= 1 then status.Text = "Use solo Play or select the text to copy." return end
	if not validNote(note.Text) then
		status.Text = "Use up to 16,000 characters. Shorten or split your note."
		return
	end
	sending = note.Text
	status.Text = "Opening message…"
	remote:FireServer("review", note.Text)
end)
remote.OnClientEvent:Connect(function(result)
	if result == "ready" and sending == note.Text and not original then
		note.Text = ""
		if panel.Visible then open() end
	end
	sending = nil
	status.Text = ({
		ready = "",
		noPlugin = "Start with Play game in Build or select the text to copy.",
		pending = "Send or dismiss your open message first. You can reopen it above chat in Build.",
		busy = "Try again in a moment.",
		invalid = "Check your note.",
		solo = "Use solo Play or select the text to copy.",
	})[result] or "Build unavailable. Select text to copy instead."
end)
