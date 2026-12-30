"""Fit the kit's generated portrait without replacing its skinned topology."""

import json
from pathlib import Path
import struct

import numpy as np
from scipy import ndimage
from scipy.interpolate import RectBivariateSpline


# Coordinates are relative to the eye midpoint, scaled to a 65 mm eye span.
# Measure the outermost surface by height and azimuth around an interior axis.
def profile(vertices, indices):
    tri = vertices[indices]
    tri = tri[
        (tri[:, :, 1].max(1) > -142)
        & (tri[:, :, 1].min(1) < 48)
        & (tri[:, :, 2].max(1) > -96)
    ]
    x, y, z = np.concatenate(
        [
            (tri[:, 0] * i + tri[:, 1] * j + tri[:, 2] * (6 - i - j)) / 6
            for i in range(7)
            for j in range(7 - i)
        ]
    ).T
    angle = np.degrees(np.arctan2(abs(x), z + 85))
    radius = np.hypot(x, z + 85)
    grid = np.zeros((181, 106))
    use = (y > -137) & (y < 43) & (angle < 105) & (radius > 38) & (radius < 135)
    if not use.any():
        raise ValueError("Cannot register the portrait to GNM.")
    row = np.rint(y[use] + 137).astype(int)
    col = np.rint(angle[use]).astype(int)
    np.maximum.at(grid, (row, col), radius[use])
    nearest = ndimage.distance_transform_edt(
        grid == 0, return_distances=False, return_indices=True
    )
    return grid[tuple(nearest)]


def smooth(x):
    t = np.clip(x, 0, 1)
    return t * t * (3 - 2 * t)


def displacement(base, indices, target, lip_height):
    # The same midline vertices define the oral cavity in mouth.mjs.
    lip = base[[9768, 9669], 1].mean()
    lift = np.clip(lip_height - lip, -4, 5)

    def vertical(x, y, z):
        return (
            lift
            * np.exp(-(((y - lip) / 32) ** 2) - (x / 41) ** 4)
            * smooth((z + 65) / 48)
        )

    shifted = base.copy()
    shifted[:, 1] += vertical(*base.T)
    residual = np.clip(target - profile(shifted, indices), -10, 10)
    field = RectBivariateSpline(
        np.arange(-137, 44), np.arange(106), ndimage.gaussian_filter(residual, (8, 6))
    )

    def warp(points):
        x, y, z = points.T
        y = y + vertical(x, y, z)
        r = np.maximum(1, np.hypot(x, z + 85))
        angle = np.degrees(np.arctan2(abs(x), z + 85))
        d = field.ev(y, angle)
        # Feather at the neck, temples and nose bridge. Leave orbital rims fixed.
        w = (
            smooth((y + 136) / 34)
            * smooth((18 - y) / 43)
            * smooth((z + 86) / 39)
            * smooth((85 - abs(x)) / 18)
        )
        w *= 1 - smooth((y + 32) / 20) * smooth((abs(x) - 6) / 11)
        w *= smooth((r - 35) / 38)
        radial = w * np.where(d < 0, d * 0.64, d * 0.92)
        return np.column_stack((x + x / r * radial, y, z + (z + 85) / r * radial))

    return warp


def checked_warp(warp, points, normal, indices):
    out = warp(points)

    def cross(p):
        a, b, c = p[indices].transpose(1, 0, 2)
        return np.cross(b - a, c - a)

    old = cross(points)
    if np.any(
        ((old * cross(out)).sum(axis=1) < 0) & (np.linalg.norm(old, axis=1) > 0.0001)
    ):
        raise ValueError("GNM would invert face triangles. Check angles or omit --gnm.")
    # Inverse transpose for normals, including expression-space normals.
    h = 0.01
    jt = np.stack(
        [(warp(points + ax * h) - warp(points - ax * h)) / (2 * h) for ax in np.eye(3)],
        axis=1,
    )
    n = np.linalg.solve(jt, normal[:, :, None])[:, :, 0]
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-8)
    return out, n, jt


def preserve_jaw(radial, base, guide):
    """Bound the lateral residual after depth fitting, in eye-normalized units."""
    ratio = 65 / 64
    level = guide["height"] * ratio
    x, y, z = radial(base).T
    band = (np.abs(y + level) < 2.4) & (z > -66) & (np.abs(x) < 80)
    if not np.any(band):
        return radial, 0.0
    # Allow for perspective and landmarks slightly inside the contour.
    span = np.max(np.abs(x[band]) / (1 + np.maximum(0, -z[band]) / 900))
    limit = guide["half"] * ratio * 1.038
    inset = float(np.clip(span - limit, 0, 3.4)) * guide["confidence"]

    def warp(points):
        out = radial(points)
        x, y, z = out.T
        w = np.exp(-(((y + level) / 30) ** 2)) * smooth((np.abs(x) - 31) / 24)
        w *= smooth((z + 96) / 46) * smooth((-y - 32) / 31)
        out[:, 0] -= np.sign(x) * inset * w
        return out

    return warp, round(inset / ratio, 3)


def transfer(vertices, triangles, weights, eyes, jaw=None):
    # This reader is for the tightly packed internal GLB from model.mjs only.
    buf = bytearray(Path("base.glb").read_bytes())
    size = struct.unpack_from("<I", buf, 12)[0]
    doc = json.loads(buf[20 : 20 + size])

    def array(i):
        a = doc["accessors"][i]
        view = doc["bufferViews"][a["bufferView"]]
        offset = 28 + size + view.get("byteOffset", 0) + a.get("byteOffset", 0)
        dtype = {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]]
        width = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}[a["type"]]
        return np.frombuffer(buf, dtype, a["count"] * width, offset).reshape(-1, width)

    def store(i, values):
        dest = array(i)
        dest[:] = values
        if not np.isfinite(dest).all():
            raise ValueError("Non-finite GNM output.")
        a = doc["accessors"][i]
        if "min" in a:
            a.update(min=dest.min(0).tolist(), max=dest.max(0).tolist())

    parts = {
        doc["materials"][p["material"]]["name"]: p
        for p in doc["meshes"][0]["primitives"]
    }
    skin = parts["Portrait surface"]
    points = array(skin["attributes"]["POSITION"]).astype(float)
    centers = points[eyes].mean(axis=1)
    origin = centers.mean(axis=0)
    unit = abs(centers[0, 0] - centers[1, 0]) / 65
    lm = (vertices[weights[:, ::2].astype(int)] * weights[:, 1::2, None]).sum(axis=1)
    span = lm[42:48, 0].mean() - lm[36:42, 0].mean()
    if not (0.0006 < unit < 0.0015 and span > 0 and np.isfinite(vertices).all()):
        raise ValueError("Invalid eye alignment.")
    anchor = lm[36:48].mean(axis=0)
    target = profile((vertices - anchor) * (65 / span), triangles.reshape(-1, 3))
    lip_height = (lm[[62, 66], 1].mean() - anchor[1]) * 65 / span
    surface = array(skin["indices"]).reshape(-1, 3)
    base = (points - origin) / unit
    warp = displacement(base, surface, target, lip_height)
    metrics = {}
    if jaw is not None:
        warp, correction = preserve_jaw(warp, base, jaw)
        metrics["jawInsetEye64"] = correction
    for part in (skin, parts["Mouth"]):
        attrs = part["attributes"]
        q = (array(attrs["POSITION"]).astype(float) - origin) / unit
        n = array(attrs["NORMAL"]).astype(float)
        faces = array(part["indices"]).reshape(-1, 3)
        new, nn, jt = checked_warp(warp, q, n, faces)
        if part is skin:
            for name, p in (("before", q), ("after", new)):
                delta = profile(p, faces) - target
                metrics[name + "ProfileErrorMm"] = float(
                    abs(delta[33:119, :68]).mean() * unit * 1000
                )
            metrics["maxShiftMm"] = float(
                np.linalg.norm(new - q, axis=1).max() * unit * 1000
            )
            if metrics["afterProfileErrorMm"] >= metrics["beforeProfileErrorMm"]:
                raise ValueError(
                    "GNM did not improve the profile match. Review photos or omit --gnm."
                )
        store(attrs["POSITION"], new * unit + origin)
        store(attrs["NORMAL"], nn)
        if "TANGENT" in attrs:
            tangent = array(attrs["TANGENT"]).copy()
            xyz = np.einsum("ni,nij->nj", tangent[:, :3], jt)
            tangent[:, :3] = xyz / np.maximum(
                np.linalg.norm(xyz, axis=1, keepdims=True), 1e-8
            )
            store(attrs["TANGENT"], tangent)
        for morph in part.get("targets", []):
            pose = q + array(morph["POSITION"]) / unit
            normals = n + array(morph["NORMAL"]) if "NORMAL" in morph else n
            changed, cn, _ = checked_warp(warp, pose, normals, faces)
            store(morph["POSITION"], (changed - new) * unit)
            if "NORMAL" in morph:
                store(morph["NORMAL"], cn - nn)

    data = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    data += b" " * (-len(data) % 4)
    header = struct.pack(
        "<4s4I", b"glTF", 2, len(buf) - size + len(data), len(data), 0x4E4F534A
    )
    Path("result.glb").write_bytes(header + data + buf[20 + size :])
    return metrics
