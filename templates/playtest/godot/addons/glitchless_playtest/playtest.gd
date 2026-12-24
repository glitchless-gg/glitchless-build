extends CanvasLayer
## Add once to a local scene. Register the actual gameplay fields after add_child.
## The inspector is inert in release builds and web exports.
const CHANNEL := "GLITCHLESS_PLAYTEST_CHANNEL"
var _panel: PanelContainer
var _toggle: Button
var _rows: VBoxContainer
var _note: LineEdit
var _status: Label
var _review: Button
var _attach: Button
var _screenshot := ""
var _capturing := false
var _controls: Array[Dictionary] = []
var _prior_mouse: Input.MouseMode
var _sending := false
var _started := -1
var _previous := 0
var _next_sample := 0
var _sampling := false
var _frames: Array[int] = []
var _frame_index := 0
var _events: Array[Dictionary] = []
var _partial := false
var _dirty := false
var _last_port := 0

func track(event_name: String) -> void:
    if _started < 0 or event_name.is_empty() or event_name.length() > 40:
        return
    if not event_name.is_valid_ascii_identifier() or event_name.begins_with("_"):
        return
    if _events.size() == 96:
        _events.pop_front()
        _partial = true
    _events.append({"name": event_name, "atMs": Time.get_ticks_msec() - _started})
    _dirty = true

func _sample_json(now: int) -> String:
    var report := {"elapsedMs": now - _started, "frames": _frames, "events": _events, "partial": _partial}
    report["automated"] = DisplayServer.get_name() == "headless"
    return JSON.stringify(report)

func _process(_delta: float) -> void:
    var now := Time.get_ticks_msec()
    var ms := clampi(now - _previous, 1, 60000)
    _previous = now
    if _frames.size() < 120:
        _frames.append(ms)
    else:
        _frames[_frame_index] = ms
        _frame_index = (_frame_index + 1) % 120
    if _sampling or now < _next_sample:
        return
    _sampling = true
    _dirty = false
    var status := await _post(_sample_json(now), true)
    if status != 200:
        _dirty = true
    _next_sample = Time.get_ticks_msec() + (2000 if status == 200 else 10000)
    _sampling = false

func _ready() -> void:
    if not OS.is_debug_build() or OS.has_feature("web") or Engine.is_editor_hint():
        set_process_input(false)
        set_process(false)
        return
    _started = Time.get_ticks_msec()
    _previous = _started
    _next_sample = _started + 1000
    track("play_started")
    layer = 120
    process_mode = Node.PROCESS_MODE_ALWAYS
    _toggle = _button("Feedback   F3", toggle)
    add_child(_toggle)
    _toggle.set_anchors_preset(Control.PRESET_TOP_RIGHT)
    _toggle.offset_left = -120
    _toggle.offset_right = -12
    _toggle.offset_top = 12
    _toggle.offset_bottom = 48
    _panel = PanelContainer.new()
    add_child(_panel)
    var theme_box := StyleBoxFlat.new()
    theme_box.bg_color = Color("#101b31fa")
    theme_box.set_corner_radius_all(12)
    theme_box.set_content_margin_all(14)
    _panel.add_theme_stylebox_override("panel", theme_box)
    _panel.set_anchors_preset(Control.PRESET_TOP_RIGHT)
    _panel.offset_left = -342
    _panel.offset_right = -12
    _panel.offset_top = 56
    _panel.grow_horizontal = Control.GROW_DIRECTION_BEGIN
    _panel.hide()
    var scroll := ScrollContainer.new()
    scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
    _panel.add_child(scroll)
    var list := VBoxContainer.new()
    list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
    list.add_theme_constant_override("separation", 9)
    scroll.add_child(list)
    var title := Label.new()
    title.text = "Playtest"
    title.add_theme_color_override("font_color", Color("#54edba"))
    list.add_child(title)
    _rows = VBoxContainer.new()
    list.add_child(_rows)
    _note = LineEdit.new()
    _note.placeholder_text = "What would you change?"
    list.add_child(_note)
    if ResourceLoader.exists("res://addons/glitchless/bug_report.gd") and DisplayServer.get_name() != "headless":
        _attach = _button("Attach screenshot", _toggle_screenshot)
        list.add_child(_attach)
    var buttons := HBoxContainer.new()
    list.add_child(buttons)
    buttons.add_child(_button("Reset", reset))
    buttons.add_child(_button("Copy", _copy))
    _review = _button("Message Glitchy", _submit)
    buttons.add_child(_review)
    _status = Label.new()
    _status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
    _status.text = "Changes last for this run."
    list.add_child(_status)
    get_viewport().size_changed.connect(_fit)
    _fit()

func _fit() -> void:
    var size := get_viewport().get_visible_rect().size
    _panel.size = Vector2(minf(330, size.x - 24), minf(400, size.y - 68))
    _panel.position = Vector2(size.x - _panel.size.x - 12, 56)

func _button(caption: String, action: Callable) -> Button:
    var button := Button.new()
    button.text = caption
    button.focus_mode = Control.FOCUS_NONE
    button.pressed.connect(action)
    return button

func is_open() -> bool:
    return is_instance_valid(_panel) and _panel.visible

func open_feedback() -> void:
    if not OS.is_debug_build() or OS.has_feature("web"):
        var sdk := get_node_or_null("/root/Glitchless")
        if sdk and sdk.has_method("open_bug_report"):
            sdk.call("open_bug_report")
    elif not is_open():
        toggle()

func toggle() -> void:
    if not _panel:
        return
    if _panel.visible:
        _note.release_focus()
        _panel.hide()
        Input.mouse_mode = _prior_mouse
        _toggle.text = "Feedback   F3"
    else:
        _prior_mouse = Input.mouse_mode
        Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
        _panel.show()
        _toggle.text = "Close   F3"

func _exit_tree() -> void:
    if is_open():
        Input.mouse_mode = _prior_mouse
    if _started >= 0 and (_dirty or _sampling) and not _frames.is_empty():
        _flush_last_events()

# HTTPRequest children are already gone. Give an undelivered finish at most
# 120 ms on loopback, including a fresh identity check before sending the key.
func _flush_last_events() -> void:
    var parts := CHANNEL.split("-")
    if parts.size() != 2 or parts[0].length() != 24 or parts[1].length() != 24:
        return
    var deadline := Time.get_ticks_msec() + 120
    var ports := [_last_port] if _last_port else range(5393, 5400)
    for port in ports:
        var probe := _closing_request(port, deadline, "/ready", [], "")
        if probe == "glitchless:" + parts[0]:
            var headers := PackedStringArray(["Content-Type: application/json", "X-Glitchless-Pair: " + parts[1]])
            _closing_request(port, deadline, "/playtest", headers, _sample_json(Time.get_ticks_msec()))
            return

func _closing_request(port: int, deadline: int, path: String, headers: PackedStringArray, body: String) -> String:
    var client := HTTPClient.new()
    client.read_chunk_size = 256
    if client.connect_to_host("127.0.0.1", port) != OK:
        return ""
    var sent := false
    var reply := PackedByteArray()
    while Time.get_ticks_msec() < deadline and client.poll() == OK:
        match client.get_status():
            HTTPClient.STATUS_CONNECTED:
                if sent:
                    break
                var method := HTTPClient.METHOD_GET if body.is_empty() else HTTPClient.METHOD_POST
                if client.request(method, path, headers, body) != OK:
                    break
                sent = true
            HTTPClient.STATUS_BODY:
                if client.get_response_code() != 200 or client.get_response_body_length() != 35:
                    break
                reply.append_array(client.read_response_body_chunk())
                if reply.size() >= 35:
                    return reply.get_string_from_utf8()
            HTTPClient.STATUS_CONNECTING, HTTPClient.STATUS_REQUESTING:
                OS.delay_msec(1)
            _:
                break
    return ""

func _input(event: InputEvent) -> void:
    if event is InputEventKey and event.pressed and not event.echo:
        # F8 stops a game run from the editor and opens the SDK's report form.
        if event.keycode == KEY_F3 or (is_open() and event.keycode == KEY_ESCAPE):
            toggle()
            get_viewport().set_input_as_handled()

func slider(label: String, low: float, high: float, initial: float, step: float, apply: Callable) -> void:
    if not _rows:
        return
    if _controls.size() >= 3 or label.strip_edges().is_empty() or label.length() > 32:
        push_warning("Use up to three short, unique playtest labels.")
        return
    if not (-1000000 <= low and low < high and high <= 1000000 and low <= initial and initial <= high and step > 0 and step <= high - low and apply.is_valid()):
        push_warning("Check the playtest range and callback.")
        return
    for item in _controls:
        if item.label == label:
            return
    var caption := Label.new()
    caption.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
    _rows.add_child(caption)
    var bar := HSlider.new()
    bar.min_value = low
    bar.max_value = high
    bar.step = step
    bar.value = initial
    _rows.add_child(bar)
    caption.text = label + "    " + str(bar.value)
    bar.value_changed.connect(func(value: float) -> void:
        caption.text = label + "    " + str(value)
        if apply.is_valid():
            apply.call(value)
    )
    _controls.append({"label": label, "bar": bar, "initial": bar.value})

func reset() -> void:
    for item in _controls:
        item.bar.value = item.initial

func _toggle_screenshot() -> void:
    if _sending or _capturing:
        return
    if _screenshot:
        _screenshot = ""
        _attach.text = "Attach screenshot"
        _status.text = ""
        return
    _capturing = true
    hide()
    await RenderingServer.frame_post_draw
    show()
    _capturing = false
    if not is_inside_tree() or not is_open():
        return
    var report := load("res://addons/glitchless/bug_report.gd")
    var texture := get_viewport().get_texture()
    if report and report.has_method("fit_screenshot") and texture:
        _screenshot = report.call("fit_screenshot", texture.get_image())
    if _screenshot:
        _attach.text = "Remove screenshot"
        _status.text = "Screenshot attached. Choose Message Glitchy to check it."
    else:
        _status.text = "Couldn't capture the game. You can still review a note."

func _feedback() -> Dictionary:
    var controls: Array[Dictionary] = []
    for item in _controls:
        controls.append({"label": item.label, "value": item.bar.value})
    var feedback := {"note": _note.text.strip_edges(), "controls": controls}
    if _screenshot:
        feedback.screenshot = _screenshot
    return feedback

func _copy() -> void:
    var lines := PackedStringArray([_note.text.strip_edges()])
    for item in _controls:
        lines.append("%s = %s" % [item.label, item.bar.value])
    DisplayServer.clipboard_set("\n".join(lines))
    _status.text = "Copied. Paste in Build."

func _submit() -> void:
    if _sending or _capturing:
        return
    var feedback := _feedback()
    if feedback.note.to_utf16_buffer().size() > 16000 * 2:
        _status.text = "Use up to 16,000 characters. Shorten or split your note."
        return
    if not feedback.note and not _screenshot and not _controls.any(func(item): return item.bar.value != item.initial):
        feedback.controls = []
    _sending = true
    _review.disabled = true
    _status.text = "Finding this game in Build…"
    var status: int = await _post(JSON.stringify(feedback))
    _sending = false
    _review.disabled = false
    if status == 200:
        if _screenshot:
            _screenshot = ""
            _attach.text = "Attach screenshot"
        _status.text = ""
        if _note.text.strip_edges() == feedback.note:
            _note.clear()
            if is_open():
                toggle()
    elif status == 409:
        _status.text = "Send or dismiss your open message first. You can reopen it above chat in Build."
    else:
        _status.text = "Open this game in Build or copy your note."

func _post(json: String, sample := false) -> int:
    var parts := CHANNEL.split("-")
    if parts.size() != 2 or parts[0].length() != 24 or parts[1].length() != 24:
        return 0
    for port in range(5393, 5400):
        var base := "http://127.0.0.1:" + str(port)
        var probe := HTTPRequest.new()
        probe.max_redirects = 0
        probe.timeout = 0.8
        probe.body_size_limit = 96
        add_child(probe)
        if probe.request(base + "/ready") != OK:
            probe.queue_free()
            continue
        var result: Array = await probe.request_completed
        probe.queue_free()
        if result[0] != HTTPRequest.RESULT_SUCCESS or result[1] != 200 or result[3].get_string_from_utf8() != "glitchless:" + parts[0]:
            continue
        _last_port = port
        var send := HTTPRequest.new()
        send.max_redirects = 0
        send.timeout = 3
        send.body_size_limit = 256
        add_child(send)
        var headers := PackedStringArray(["Content-Type: application/json", "X-Glitchless-Pair: " + parts[1]])
        if send.request(base + ("/playtest" if sample else "/feedback/compose"), headers, HTTPClient.METHOD_POST, json) != OK:
            send.queue_free()
            return 0
        var reply: Array = await send.request_completed
        send.queue_free()
        return reply[1] if reply[0] == HTTPRequest.RESULT_SUCCESS else 0
    return 0
