import { glb } from "./bake.mjs";

// A self-contained practice blade. Front palm at zero, pommel toward -Y.
// Build at export so the importer treats custom and stock props identically.
export function practiceSword(T) {
  const points = [],
    colors = [];
  function band(start, end, color, sides = 8) {
    function vertex([y, width, depth], i) {
      const a = (2 * Math.PI * i) / sides;
      points.push(Math.cos(a) * width, y, Math.sin(a) * depth);
      colors.push(...color);
    }
    for (let i = 0; i < sides; i++) {
      vertex(start, i);
      vertex(end, i);
      vertex(start, i + 1);
      vertex(end, i);
      vertex(end, i + 1);
      vertex(start, i + 1);
    }
  }
  const gold = [0.97, 0.42, 0.063],
    lacquer = [0.12, 0.015, 0.048];
  const ring = (y, radius) => [y, radius, radius];
  band(ring(-0.28, 0.001), ring(-0.25, 0.034), gold);
  band(ring(-0.25, 0.034), ring(-0.224, 0.018), gold);
  for (let i = 0; i < 16; i++) {
    const y = -0.224 + i * 0.02;
    band(ring(y, 0.018), ring(y + 0.017, 0.019), lacquer);
    band(ring(y + 0.017, 0.019), ring(y + 0.02, 0.018), [0.39, 0.046, 0.066]);
  }
  band(ring(0.087, 0.017), [0.108, 0.154, 0.048], gold);
  band([0.108, 0.154, 0.048], [0.127, 0.154, 0.048], lacquer);
  band([0.127, 0.154, 0.048], [0.16, 0.055, 0.026], gold);
  band([0.16, 0.055, 0.026], [0.23, 0.053, 0.015], lacquer, 4);
  band([0.23, 0.053, 0.015], [1.18, 0.042, 0.013], [0.106, 0.21, 0.39], 4);
  band([1.18, 0.042, 0.013], [1.35, 0.0001, 0.0001], [0.28, 0.44, 0.61], 4);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.rotateY(1.12);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const size = points.length * 4;
  const data = [
    geometry.attributes.position.array,
    geometry.attributes.normal.array,
    new Float32Array(colors),
  ];
  return glb(
    {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: "Sword" }],
      meshes: [
        { name: "Sword", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 } }] },
      ],
      buffers: [{ byteLength: 3 * size }],
      bufferViews: data.map((_, i) => ({ buffer: 0, byteOffset: i * size, byteLength: size })),
      accessors: data.map((_, i) => ({
        bufferView: i,
        componentType: 5126,
        type: "VEC3",
        count: points.length / 3,
        ...(i === 0 ? { min: min.toArray(), max: max.toArray() } : {}),
      })),
    },
    Buffer.concat(data.map((x) => Buffer.from(x.buffer))),
  );
}
