"""Build rigged game hair and trace short-range visibility in Blender's BVH.

Everything here stays in glTF coordinates (metres, Y up). Sample on a fixed
anatomical template, then interpolate roots on the shaped, clothed surface.
"""
from pathlib import Path
import json
import sys

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def unit(values):
    return values / np.maximum(1e-10, np.linalg.norm(values, axis=1, keepdims=True))


def ramp(a, b, x):
    return np.clip((x - a) / (b - a), 0, 1)


def contact_shading(p, n, faces):
    """Cosine-weighted hemisphere. Keep occlusion subtle in the color atlas."""
    tree = BVHTree.FromPolygons(p.tolist(), faces.tolist(), all_triangles=True)
    samples = 18
    i = np.arange(samples) + 0.5
    r = np.sqrt(i / samples)
    theta = i * 2.399963
    hemisphere = list(
        zip((r * np.cos(theta)).tolist(), (r * np.sin(theta)).tolist(), np.sqrt(1 - r * r).tolist())
    )
    values = np.ones(len(p), dtype=np.float32)
    for j, (point, normal) in enumerate(zip(p.tolist(), n.tolist())):
        axis = Vector(normal)
        across = axis.orthogonal().normalized()
        along = axis.cross(across)
        origin = Vector(point) + axis * 0.00020
        for a, b, c in hemisphere:
            distance = tree.ray_cast(origin, across * a + along * b + axis * c, 0.034)[3]
            if distance is not None:
                values[j] -= (0.35 / samples) * (1 - distance / 0.034)
    # Smooth ray variance. Avoid stepping over UV seams by smoothing on
    # welded positions, then scatter back to the original vertex order.
    _, ids = np.unique(p, axis=0, return_inverse=True)
    ids = ids.reshape(-1)
    i, j, k = ids[faces].T
    start, end = np.concatenate((i, j, k)), np.concatenate((j, k, i))
    base = np.bincount(ids, weights=values) / np.bincount(ids)
    neighbours = np.bincount(start, weights=base[end], minlength=len(base))
    degree = np.bincount(start, minlength=len(base))
    return (0.60 * base + 0.40 * np.where(degree, neighbours / np.maximum(1, degree), base))[ids]


class Groom:
    def __init__(self, folder):
        def read(name, size, dtype="<f4"):
            return np.fromfile(folder / name, dtype=dtype).reshape(-1, size)

        self.folder = folder
        self.spec = json.loads((folder / "spec.json").read_text())
        self.p = read("position", 3)
        self.n = read("normal", 3)
        self.rest = read("anchor", 3) * 100
        self.faces = read("indices", 3, "<u4")
        self.blink = read("blink", 3)
        self.edge = read("edges", 1)
        self.joints = read("joints", 4, "<u2")
        self.weights = read("weights", 4)
        self.rng = np.random.default_rng(43)
        self.parts = []
        self.counts = {}

    def scatter(self, mask, density):
        """Uniform samples per square centimetre, independent of triangulation."""
        faces = self.faces[np.any(mask[self.faces], axis=1)]
        a, b, c = (self.rest[faces[:, i]] for i in range(3))
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
        ids = np.repeat(faces, self.rng.poisson(density * area), axis=0)
        s, t = self.rng.random((2, len(ids)))
        s = np.sqrt(s)
        weights = np.stack((1 - s, s * (1 - t), s * t), axis=1)
        return ids, weights

    @staticmethod
    def interpolate(data, ids, bary):
        return (data[ids] * bary[:, :, None]).sum(axis=1)

    def hairs(self, name, ids, bary, flow, length, width, lift, curl, darkness):
        """Taper each strand through a curved midpoint and keep its root weights."""
        count = len(ids)
        self.counts[name] = count
        if not count:
            return

        def at(data):
            return self.interpolate(data, ids, bary)

        n = unit(at(self.n))
        flow = unit(flow)
        across = unit(np.cross(flow, n))
        lash = name in ("lashes", "lowerLashes")
        if lash:
            across = unit(np.cross(np.broadcast_to([0, 1, 0], flow.shape), flow))
        length = np.asarray(length).reshape(-1, 1)
        spread = across * np.asarray(width).reshape(-1, 1)
        root = at(self.p) - n * np.minimum(0.00018, length * 0.082)
        if lash:
            if "lashRoots" in self.spec:
                root = at(self.p)
                root[:, 2] += 0.00005
                root[:, 1] -= 0.00013 if name == 'lashes' else 0.0
            else:
                root[:, 2] += 0.00038
        mid = root + length * (0.5 * flow + np.asarray(lift).reshape(-1, 1) * n)
        tip = root + length * (flow + np.asarray(curl).reshape(-1, 1) * n)
        if name == "lashes":
            tip[:, 1] += length[:, 0] * 0.29
        elif name == "lowerLashes":
            tip[:, 1] -= length[:, 0] * 0.19
        points = np.stack(
            (root - spread, root + spread, mid - spread * 0.65, mid + spread * 0.65, tip), axis=1
        )
        # Keep the normals close to the skin normal so thin strips read as
        # a continuous groom even under grazing light.
        shade = unit(n + self.rng.normal(0, 0.16, (count, 1)) * across)
        shade = np.stack((n, n, shade, shade, unit(shade + 0.17 * flow)), axis=1)
        uv = np.empty((count, 5, 2))
        uv[:, :, 0] = self.rng.uniform(0.02, 0.75, (count, 1))
        if name == "beard":
            uv[:, :, 0] = self.rng.uniform(0.83, 0.99, (count, 1))
        uv[:, :, 1] = np.array([0.03, 0.03, 0.5, 0.5, 0.97]) * darkness
        nearest = ids[np.arange(count), bary.argmax(axis=1)]
        # A lash must move with the lid. Follow the local displacement and
        # sweep its tip down as the eye closes.
        delta = np.repeat(at(self.blink)[:, None, :], 5, axis=1)
        if name == "lashes":
            delta[:, :, 1] -= length * np.array([0, 0, 0.29, 0.29, 0.73])
        self.parts.append((points, shade, uv, nearest, delta))

    def scalp(self):
        cut = self.spec["cut"]
        if cut in ("shaved", "layers"):
            return
        ids, w = self.scatter(self.rest[:, 1] > 153, 47 if cut == "crop" else 28)
        x, y, z = self.interpolate(self.rest, ids, w).T
        edge = self.interpolate(self.edge, ids, w).ravel()
        r = np.abs(x)
        fade = ramp(-0.36, 2.5, edge + 0.16 * np.sin(5 * x + z)) * ramp(7.72, 7.06, r)
        if self.spec["look"] == "photo":
            fade = ramp(0.08, 1.05, edge + 0.09 * np.sin(5 * x + z)) * ramp(7.72, 7.06, r)
        if self.spec.get("cap"):
            fade *= .10 + .90 * ramp(163.9, 168.1, y)
        keep = (self.rng.random(len(x)) < np.sqrt(fade)) & ((y > 163.8) | (z < 3.55))
        ids, w, x, y, z, fade = [a[keep] for a in (ids, w, x, y, z, fade)]
        crown = ramp(163, 169.6, y)
        n = unit(self.interpolate(self.n, ids, w))
        # Longer on the crown, swept away from the forehead. Turn down
        # at the sides with local variation in length, part and direction.
        wave = np.sin(1.57 * x + 0.75 * z + 0.45 * np.sin(y))
        direction = np.stack(
            ((-0.79 + wave * 0.33) * crown, -0.89 + 1.65 * crown, -0.81 - 0.42 * crown), axis=1
        )
        direction += self.rng.normal(0, 0.135, direction.shape)
        flow = unit(direction - (n * direction).sum(axis=1, keepdims=True) * n)
        length = (0.0023 + 0.026 * crown) * (0.5 + 0.50 * fade) * self.rng.uniform(0.6, 1.41, len(x))
        if self.spec.get("cap"):
            rise = self.spec["cap"]["rise"]
            length *= np.clip(.12 + .044 * rise, .19, 1.02)
            length *= .65 + .28 * crown + .11 * np.sin(5 * x + np.cos(4 * z)) * np.sin(5 * z)
            coil = self.spec["cap"]["curl"]
            flow = unit(flow + self.rng.normal(0, .27 + coil * .31, flow.shape))
            length *= (1 - .27 * coil) * (.34 + .66 * ramp(164, 168.3, y))
        elif cut == "buzz":
            length *= 0.31 if self.spec['look'] == 'photo' else 0.41
            flow = unit(flow + self.rng.normal(0, 0.45, flow.shape))
            length *= 0.78 + 0.18 * np.sin(6 * x + np.cos(4 * z)) * np.sin(5 * z)
        flyaway = self.rng.random(len(x)) < 0.048
        width = (0.00014 + 0.00020 * crown) * self.rng.uniform(0.52, 1.17, len(x))
        width *= np.where(flyaway, 0.31, 1)
        lift = 0.32 + 0.07 * wave + 0.16 * flyaway
        curl = 0.18 + 0.32 * flyaway + self.rng.uniform(-0.08, 0.16, len(x))
        if self.spec.get("cap"):
            lift += .24 * coil
            curl += .31 * coil
        self.hairs("scalp", ids, w, flow, length, width, lift, curl, 1)

    def face(self):
        x, y, z = self.rest.T
        ids, w = self.scatter((y > 150) & (y < 166) & (z > 5.2), 135)
        x, y, z = self.interpolate(self.rest, ids, w).T
        r = np.abs(x)
        sign = np.sign(x)
        n = unit(self.interpolate(self.n, ids, w))
        front = (n[:, 2] > 0.21) & (z > 7.0)
        arch = 164.2 - 0.125 * (r - 3.45) ** 2
        if self.spec["look"] == "photo":
            left, right = self.spec["brows"]
            knots = [1.5, 2.65, 3.8, 4.7, 5.3]
            arch = 162.3 + 0.1 * np.where(x < 0, np.interp(r, knots, left), np.interp(r, knots, right))
        brow = np.hypot((r - 3.26) / 2.15, (y - arch) / 0.41)
        density = 0.74 if self.spec["look"] == "photo" else 1.0
        if self.spec.get("tracedBrow"):
            density = 1.0
        keep = front & (self.rng.random(len(x)) < density * ramp(1.18, 0.65, brow))
        direction = np.stack((sign, 0.98 - 0.29 * r, 0 * x), axis=1)
        if self.spec["look"] == "photo":
            # Inner hairs rise and fan out. Both rows converge along the arch.
            direction[:, 1] = (0.93 * ramp(2.95, 1.55, r) - 0.50 * ramp(3.46, 5.22, r)
                                - 0.75 * (y - arch))
            direction += self.rng.normal(0, 0.117, direction.shape)
        else:
            direction += self.rng.normal(0, 0.22, direction.shape)
        flow = unit(direction - (n * direction).sum(axis=1, keepdims=True) * n)
        count = int(keep.sum())
        self.hairs(
            "brows",
            ids[keep],
            w[keep],
            flow[keep],
            self.rng.uniform(0.0022, 0.0055, count),
            0.000074 if self.spec["look"] == "photo" else 0.00011,
            0.105 if self.spec["look"] == "photo" else 0.17,
            0.12,
            0.82,
        )
        strength = self.spec["stubble"]
        if strength:
            seam = 155.6 + 0.035 * r * r
            cheek = ramp(154.4, 152.1, y - 0.145 * r * r) * ramp(149.9, 152.5, y)
            upper = ramp(1.1, 0.64, np.hypot(r / 2.48, (y - 156.51) / 0.65))
            patch = ramp(1.11, 0.47, np.hypot(r / 0.86, (y - 154.4) / 0.51))
            if self.spec["look"] == "photo":
                # Light facial hair is concentrated at the chin and upper lip.
                chin = ramp(1.08, 0.62, np.hypot(r / 3.45, (y - 151.18) / 1.62))
                cheek = np.maximum(
                    chin * (0.47 + 0.58 * ramp(0.22, 0.41, strength)),
                    cheek * (0.46 + 0.46 * ramp(0.34, 0.62, strength)),
                )
                upper = ramp(1.16, 0.58, np.hypot(r / 3.13, (y - 157.04 + 0.052 * r * r) / 0.54))
                strength = min(1.0, strength * 1.37)
                patch *= 0.38
            lip = np.hypot(r / 2.5, (y - seam) / 0.63)
            coverage = np.maximum(np.maximum(cheek, upper), patch) * ramp(1, 1.26, lip)
            side = (y < 160) & (r < 6.7) & (z > 6.1) & (n[:, 2] > -0.16)
            keep = side & (self.rng.random(len(x)) < coverage * min(1.0, strength * 1.35))
            count = int(keep.sum())
            direction = np.stack((sign * (upper * 0.66 - 0.17), -1 + 0 * r, 0 * r), axis=1)
            direction += self.rng.normal(0, 0.31, direction.shape)
            flow = unit(direction - (n * direction).sum(axis=1, keepdims=True) * n)
            length = (
                (0.00052 + 0.0025 * strength)
                * self.rng.uniform(0.36, 1.5, count)
                * (1 + 0.52 * upper[keep])
            )
            if self.spec["look"] == "photo":
                length *= 0.72 + (2.33 + 2.8 * (self.spec.get("chinShade") or 0)) * strength * chin[keep]
            self.hairs(
                "beard",
                ids[keep],
                w[keep],
                flow[keep],
                length,
                self.rng.uniform(0.000038, 0.000079, count),
                0.31,
                0.40,
                0.87,
            )

    def rim_lashes(self, rows, upper):
        # Interpolate along the same two vertex rings used by the skin.
        count = 110 if upper else 48
        for_side, weights = [], []
        for row in rows:
            ids = np.asarray(row)
            x = np.abs(self.rest[ids, 0])
            start, end = max(x[0], 2.11 if upper else 2.34), min(x[-1], 4.56)
            targets = start + (end - start) * (np.arange(count) + self.rng.uniform(0, 1, count)) / count
            j = np.clip(np.searchsorted(x, targets), 1, len(x) - 1)
            t = (targets - x[j - 1]) / np.maximum(1e-6, x[j] - x[j - 1])
            for_side.append(np.stack((ids[j - 1], ids[j]), axis=1))
            weights.append(np.stack((1 - t, t), axis=1))
        ids, w = np.concatenate(for_side), np.concatenate(weights)
        x = self.interpolate(self.rest, ids, w)[:, 0]
        t = ramp(2.15, 4.54, np.abs(x))
        fan = np.sign(x) * (0.61 * t - 0.12)
        depth = np.full_like(x, -0.205 if upper else -0.34)
        flow = np.stack((fan, depth, np.ones_like(t)), axis=1)
        flow += self.rng.normal(0, [0.09, 0.073, 0.018], flow.shape)
        length = (0.0062 if upper else 0.00265) * self.rng.uniform(0.5, 1.2, len(t))
        length *= 0.36 + 0.64 * np.sin(2.51 * t)
        width = self.rng.uniform(0.000044, 0.000084, len(t)) * (1 if upper else 0.65)
        self.hairs("lashes" if upper else "lowerLashes", ids, w, flow, length, width, 0.0, 0.025, 0.63)

    def lashes(self):
        if "lashRoots" in self.spec:
            left, right = self.spec["lashRoots"]
            self.rim_lashes([left[0], right[0]], True)
            self.rim_lashes([left[1], right[1]], False)
            return
        # Samples nearest the outer upper lid in canonical space. The
        # template contains inner eyelid loops too, so constrain depth.
        x, y, z = self.rest.T
        for_side = []
        for sign in (-1, 1):
            lid = np.flatnonzero(
                (x * sign > 1.88)
                & (x * sign < 4.64)
                & (z > 10.8)
                & (y > 162.3)
                & (y < 163.1)
                & (self.blink[:, 1] < -0.0031)
            )
            if len(lid) < 2:
                raise ValueError("Upper eyelid landmarks are missing")
            targets = np.linspace(2.01, 4.55, 92)
            arch = 162.88 - 0.17 * (targets - 3.18) ** 2
            score = (
                (sign * x[lid, None] - targets) ** 2 + (y[lid, None] - arch) ** 2 - 0.058 * z[lid, None]
            )
            pair = lid[np.argsort(score, axis=0)[:2].T]
            for_side.append(pair)
        ids = np.concatenate(for_side)
        t = self.rng.uniform(0.03, 0.97, len(ids))
        w = np.stack((1 - t, t), axis=1)
        x = self.interpolate(self.rest, ids, w)[:, 0]
        direction = np.stack((0.22 * np.sign(x), -0.10 + 0 * x, np.ones_like(x)), axis=1)
        direction += self.rng.normal(0, 0.10, direction.shape)
        length = self.rng.uniform(0.0032, 0.0065, len(x)) * ramp(1.6, 3.1, np.abs(x))
        self.hairs("lashes", ids, w, direction, length, 0.000098, 0.04, 0.12, 0.6)

    def write(self):
        positions, normals, uv, roots, delta = [np.concatenate(c) for c in zip(*self.parts)]
        faces = np.array([[0, 1, 2], [1, 3, 2], [2, 3, 4]]) + 5 * np.arange(len(roots))[:, None, None]
        for name, data in [("position", positions), ("normal", normals), ("uv", uv), ("blink", delta)]:
            data.astype("<f4").tofile(self.folder / ("strand-" + name))
        roots.astype("<u4").tofile(self.folder / "strand-roots")
        np.repeat(self.weights[roots], 5, axis=0).tofile(self.folder / "strand-weights")
        np.repeat(self.joints[roots], 5, axis=0).tofile(self.folder / "strand-joints")
        faces.astype("<u4").tofile(self.folder / "strand-indices")
        color = np.array(list(bytes.fromhex(self.spec["hair"][1:])))
        value = np.linspace(0.52, 1.73, 64)[None, :] * np.linspace(0.64, 1.36, 64)[:, None]
        value[:, 51:] *= 1.20
        np.clip(value[:, :, None] * color, 0, 255).astype("u1").tofile(self.folder / "palette")
        report = dict(self.counts, vertices=len(roots) * 5, triangles=len(roots) * 3)
        if self.spec.get("cap"):
            report["curl"] = self.spec["cap"]["curl"]
        (self.folder / "groom.json").write_text(json.dumps(report))


if __name__ == "__main__":
    groom = Groom(Path(sys.argv[-1]))
    groom.scalp()
    groom.face()
    groom.lashes()
    groom.write()
    ao = contact_shading(groom.p, groom.n, groom.faces)
    ao.astype("<f4").tofile(groom.folder / "occlusion")
