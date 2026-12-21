"""Slice an evenly spaced transparent PNG into frames with a stable pivot.

Use the project's Python with Pillow. For a four-pose animation run
sheet_frames.py walk.png --cols 4 --out walk-frames
For unrelated icons add --separate. Optional --size 64 fits into 64 px
squares. Optional --colors 32 applies one pixel-art palette to the whole
loop. Keep the source and review the output at play size before importing.
"""

import argparse
from pathlib import Path

from PIL import Image


def cut(sheet, cols, rows, size, separate):
    width, height = sheet.width // cols, sheet.height // rows
    frames = [
        sheet.crop((x, y, x + width, y + height))
        for y in range(0, sheet.height, height)
        for x in range(0, sheet.width, width)
    ]
    boxes = [frame.getchannel("A").getbbox() for frame in frames]
    visible = [box for box in boxes if box]
    if not visible:
        raise ValueError("The sheet is fully transparent.")
    shared = (
        min(box[0] for box in visible),
        min(box[1] for box in visible),
        max(box[2] for box in visible),
        max(box[3] for box in visible),
    )
    for frame, bounds in zip(frames, boxes):
        canvas = Image.new("RGBA", (size, size))
        if bounds:
            pose = frame.crop(bounds if separate else shared)
            scale = size / max(pose.size)
            target = tuple(max(1, round(side * scale)) for side in pose.size)
            method = Image.Resampling.BOX if scale < 1 else Image.Resampling.NEAREST
            fitted = pose.convert("RGBa").resize(target, method).convert("RGBA")
            x = (size - fitted.width) // 2
            y = size - fitted.height
            canvas.alpha_composite(fitted, (x, y // 2 if separate else y))
        yield canvas


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sheet", type=Path)
    parser.add_argument("--cols", type=int, required=True)
    parser.add_argument("--rows", type=int, default=1)
    parser.add_argument("--size", type=int, default=64)
    parser.add_argument("--separate", action="store_true")
    parser.add_argument("--colors", type=int, choices=range(2, 257), metavar="2..256")
    parser.add_argument("--out", type=Path, required=True, help="new output directory")
    args = parser.parse_args()
    count = args.cols * args.rows
    if min(args.cols, args.rows, args.size) < 1 or count > 256 or count * args.size**2 > 16_777_216:
        parser.error("Use positive sizes, at most 256 cells and at most 16 megapixels of output.")
    if args.out.exists() or args.out.is_symlink():
        parser.error("Choose a new output directory.")
    with Image.open(args.sheet, formats=["PNG"]) as source:
        if source.width * source.height > 16_777_216:
            parser.error("Use a sheet up to 16 megapixels.")
        if source.width % args.cols or source.height % args.rows:
            parser.error("The grid must evenly divide the sheet.")
        sheet = source.convert("RGBA")
    if sheet.getchannel("A").getextrema()[0] == 255:
        parser.error("A transparent PNG is required.")

    atlas = Image.new("RGBA", (args.cols * args.size, args.rows * args.size))
    try:
        for index, frame in enumerate(cut(sheet, args.cols, args.rows, args.size, args.separate)):
            atlas.paste(frame, (index % args.cols * args.size, index // args.cols * args.size))
    except ValueError as error:
        parser.error(str(error))
    if args.colors:
        alpha = atlas.getchannel("A").point(lambda a: 255 if a >= 128 else 0)
        atlas = atlas.convert("RGB").quantize(args.colors, dither=Image.Dither.NONE).convert("RGBA")
        atlas.putalpha(alpha)

    args.out.mkdir()
    with (args.out / "atlas.png").open("xb") as dest:
        atlas.save(dest, "PNG")
    for index in range(count):
        x, y = index % args.cols * args.size, index // args.cols * args.size
        with (args.out / f"frame_{index:03}.png").open("xb") as dest:
            atlas.crop((x, y, x + args.size, y + args.size)).save(dest, "PNG")


if __name__ == "__main__":
    main()
