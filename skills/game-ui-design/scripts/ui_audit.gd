extends RefCounted
## Optional Godot 4 test helper. Preload in tests only. See references/checks.md.
## Supply visible controls, a safe rectangle, protected areas and a font size
## floor in viewport units. Map controls that should stay put to bounds(control)
## after initial layout. Call issues after each focus change or data refresh.

static func bounds(control: Control) -> Rect2:
    return control.get_global_transform_with_canvas() * Rect2(Vector2.ZERO, control.size)

static func issues(controls: Array[Control], safe: Rect2, keep_clear: Array[Rect2],
        min_size: float, fixed: Dictionary) -> PackedStringArray:
    var failures := PackedStringArray()
    for control in controls:
        var label := str(control.get_path())
        if not control.is_visible_in_tree() or control.size.x <= 0 or control.size.y <= 0:
            failures.append(label + " is hidden or empty")
            continue
        var rect := bounds(control)
        if not safe.grow(0.5).encloses(rect):
            failures.append(label + " outside safe area")
        for target in keep_clear:
            if rect.intersects(target):
                failures.append(label + " covers a target")
                break
        if fixed.has(control) and not rect.is_equal_approx(fixed[control]):
            failures.append(label + " moved or resized")
        var font := &"font_size"
        if control is RichTextLabel:
            if control.get_parsed_text().strip_edges().is_empty():
                continue
            font = &"normal_font_size"
        elif not (control is Label or control is Button or control is LineEdit):
            continue
        elif str(control.get("text")).strip_edges().is_empty():
            continue
        var scale_y := control.get_global_transform_with_canvas().y.length()
        if control.get_theme_font_size(font) * scale_y < min_size:
            failures.append(label + " type too small")
    return failures
