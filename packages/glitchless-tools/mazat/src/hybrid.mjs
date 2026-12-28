import { panelCloth } from "./panel-cloth.mjs";
// Shared by the headless mesh bake, portrait and both WebGL players.
// Never interpolate user text into shader source. Only finite numeric literals.
export function hybridOptions(value) {
  if (value === undefined || value === false) return;
  if (value === true) value = {};
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Use hybrid true, false or a look object.");
  const {
    ornament = "none",
    panels = "off",
    cloth = "flow",
    selfCollision = true,
    coverage = panels !== "off" || value.cloth ? "garment" : "panels",
    trim = "#ffcd72",
    accent = "#db3460",
    fabric = "#232149",
  } = value;
  for (const k of Object.keys(value))
    if (
      ![
        "ornament",
        "panels",
        "cloth",
        "selfCollision",
        "coverage",
        "trim",
        "accent",
        "fabric",
      ].includes(k)
    )
      throw Error("Unknown hybrid option " + k);
  if (!["none", "blossom", "star"].includes(ornament))
    throw Error("Choose ornament none, blossom or star.");
  if (!["off", "auto", "required"].includes(panels))
    throw Error("Choose panels off, auto or required.");
  for (const color of [trim, accent, fabric])
    if (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color))
      throw Error("Use six-digit hex colors for hybrid trim, accent and fabric.");
  if (!["off", "structured", "flow"].includes(cloth))
    throw Error("Choose cloth off, structured or flow.");
  if (!["panels", "garment"].includes(coverage)) throw Error("Choose coverage garment or panels.");
  if (typeof selfCollision !== "boolean") throw Error("Use a boolean for selfCollision.");
  return { ornament, panels, cloth, selfCollision, coverage, trim, accent, fabric };
}

export function role(name) {
  if (/EyeIris/i.test(name)) return "iris";
  if (/Face_\d+_SKIN/i.test(name)) return "skin";
  if (/_HAIR/i.test(name)) return "hair";
  if (/_CLOTH/i.test(name)) return "cloth";
}
const shades = {
  iris: `
vec2 p=(uv-vec2(uv.x<.5?.254:.746,.514))/vec2(.102,.232);
float d=length(p); float j=atan(p.y,p.x);float t=smoothstep(-.63,.9,p.y);
float star=.5+.26*sin(j*25.+d*3.)+.24*cos(42.*j-d*5.);
vec3 ink=vec3(.009,.006,.045);
vec3 tone=mix(vec3(.011,.028,.124),(.66*irisHue),t*t);
tone+=(.24*irisHue)*smoothstep(-.21,.21,p.y)*star;
tone+=(.16*irisHue)*smoothstep(.27,.53,p.y)*(1.-smoothstep(.68,.8,d));
tone=mix(tone,ink,smoothstep(.689,.96,d));
float pupilDist=length((p+vec2(0.,.048))*vec2(1.,.77));
tone=mix(vec3(.009,.006,.048),tone,smoothstep(.306,.353,pupilDist));
tone+=(.28*irisHue)*(1.-smoothstep(.008,.044,abs(pupilDist-.382)))*t;
tone+=vec3(.12,.18,.4)*smoothstep(.5,.87,-p.y);
vec2 h=p-vec2(-.36,-.36)-normal.xy*.083;
float gl=1.-smoothstep(.113,.158,length(h));
gl=max(gl,1.-smoothstep(.035,.064,length(h-vec2(.263,-.066))));
vec2 k=p-vec2(.36,.36);
gl=max(gl,1.-smoothstep(.071,.11,abs(k.x)+.63*abs(k.y)));
gl=max(gl,.96*(1.-smoothstep(.015,.06,length(p-vec2(-.24,.54)))));
col=mix(tone,vec3(1.,.984,.94),gl);`,
  skin: `
vec2 q=vec2(abs(kPos.x),kPos.y);
float front=smoothstep(.005,.035,kPos.z);
float cheek=length((q-vec2(.043,1.371))/vec2(.03,.016));
float rose=front*(1.-smoothstep(.12,1.15,cheek));
float nose=front*(1.-smoothstep(.001,.011,length(q-vec2(0.,1.364))));
float lip=front*(1.-smoothstep(.1,1.,length((q-vec2(0.,1.345))/vec2(.014,.004))));
float shadow=smoothstep(1.398,1.432,q.y+.14*q.x);
col*=mix(vec3(1.08,1.06,1.035),vec3(.92,.68,.76),shadow);
col=mix(col,vec3(1.,.221,.235),rose*.295+nose*.23+lip*.45);
col+=vec3(.09,.07,.075)*rose*step(.86,sin(1700.*(q.x-q.y*.36)))*(1.-smoothstep(.28,.51,cheek));
col+=vec3(.125,.14,.15)*front*(1.-smoothstep(.0008,.0025,length(q-vec2(.046,1.375))));
`,
  hair: `
float nd=abs(dot(normal,viewDir));float r=1.-smoothstep(.02,.37,nd);
float u=atan(kPos.x,kPos.z+.023);
float y=kPos.y+.005*cos(u*8.)+.003*sin(u*23.)+.018*normal.y+.013*normal.x-.02*abs(u);
float shine=(1.-smoothstep(.003,.013,abs(y-1.477)))*(.62+.38*cos(u*73.));
float side=smoothstep(-.17,.29,normal.y+normal.x*.39);
float ends=smoothstep(1.395,1.52,kPos.y);
col*=mix(vec3(.52,.46,.71),vec3(.99,.94,1.),.16+.40*side+.44*ends);
col+=vec3(.32,.30,.24)*shine+vec3(.13,.20,.27)*r;
col=mix(col,vec3(.48,.33,.56),.36*(1.-smoothstep(1.28,1.38,kPos.y)));`,
  cloth: `

float rimLight=1.-clamp(abs(dot(viewDir,normal)),0.,1.);
float wave=.5+.5*sin(13.*kPos.y-9.*kPos.x+normal.x*3.);
float hem=smoothstep(.42,1.06,kPos.y);
col*=mix(vec3(.58,.57,.78),vec3(1.07,1.02,1.),hem);
col+=trimColor*(.09*wave*max(col.r,max(col.g,col.b))+.105*rimLight*rimLight*rimLight);`,
};

export function shaderFor(kind, settings, unreal = false) {
  const { fit, trim } = settings.hybrid;
  const literal = (x) => {
    if (!Number.isFinite(x)) throw Error("Invalid fit");
    return x.toFixed(6);
  };
  const rgb = (color, min) => {
    const v = color
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16));
    return "vec3(" + v.map((x) => literal(x / Math.max(min, ...v))).join(",") + ")";
  };
  let code = "";
  if (kind === "iris") {
    const hue = /^#[a-f0-9]{6}$/i.test(settings.eyeColor)
      ? rgb(settings.eyeColor, 120)
      : "col/max(.25,max(col.r,max(col.g,col.b)))";
    code = "vec3 irisHue=" + hue + ";";
  } else if (kind === "cloth") {
    code =
      "vec3 trimColor=" + rgb(trim, 255) + "; vec3 kPos=bindPos*" + literal(0.877 / fit.hips) + ";";
  } else {
    // Express the shader in the same face-relative frame for different proportions.
    code =
      "vec3 kPos=(bindPos-vec3(0.," +
      literal(fit.eye) +
      "," +
      literal(fit.z) +
      "))/" +
      literal(fit.scale) +
      "+vec3(0.,1.395,-.025);";
  }
  code += shades[kind];
  return unreal
    ? code
        .replaceAll("vec2", "float2")
        .replaceAll("vec3", "float3")
        .replaceAll("mix(", "lerp(")
        .replaceAll("atan(", "atan2(")
        .replaceAll("normal.", "Nrm.xzy.")
        .replaceAll("dot(normal,viewDir)", "dot(Nrm,VV)")
        .replaceAll("dot(viewDir,normal)", "dot(VV,Nrm)")
    : code;
}
export function applyHybrid(T, model, settings) {
  const seen = new Set();
  model.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [o.material].flat()) {
      const id = role(m.name);
      if (!id || m.isOutline || !m.isMToonMaterial || seen.has(m)) continue;
      seen.add(m);
      const old = m.onBeforeCompile,
        key = m.customProgramCacheKey(),
        source = shaderFor(id, settings);
      m.customProgramCacheKey = () => key + "/hybrid/" + source;
      m.onBeforeCompile = function (sh, r) {
        old.call(m, sh, r);
        const tag = "col += totalEmissiveRadiance;";
        if (!sh.fragmentShader.includes(tag) || !sh.vertexShader.includes("void main() {"))
          throw Error("Check the pinned MToon shader hooks.");
        sh.vertexShader =
          "varying vec3 bindPos;\n" +
          sh.vertexShader.replace("void main() {", "void main() { bindPos=position;");
        sh.fragmentShader =
          "varying vec3 bindPos;\n" +
          sh.fragmentShader.replace(tag, tag + "\n#ifndef OUTLINE\n{\n" + source + "\n}\n#endif\n");
      };
      m.needsUpdate = true;
    }
  });
  model.scene.updateMatrixWorld(true);
  const { drop, silk } = makeDetails(T, model, settings.hybrid);
  const cloth =
    (silk || settings.hybrid.coverage === "garment") &&
    settings.hybrid.cloth &&
    settings.hybrid.cloth !== "off"
      ? panelCloth(T, model, silk, settings.hybrid)
      : undefined;
  const step = (dt, dash) => {
    cloth?.step(dt);
    swing?.(dt, dash);
  };
  step.cloth = cloth;
  const swing = drop ? ornamentSpring(T, drop) : undefined;
  return step;
}
function ornamentSpring(T, drop) {
  const head = drop.parent,
    q = new T.Quaternion(),
    up = new T.Vector3();
  let angle = 0,
    rate = 0,
    prev = 0;
  return (dt, dash = 0) => {
    if (dt <= 0) return;
    head.getWorldQuaternion(q);
    up.set(0, 1, 0).applyQuaternion(q.invert());
    const roll = Math.atan2(-up.x, up.y);
    rate -= 3 * (roll - prev);
    prev = roll;
    for (let left = Math.min(0.1, dt); left > 0; left -= 1 / 60) {
      const step = Math.min(left, 1 / 60);
      rate += (122 * (roll - angle) - 10 * rate) * step;
      angle = T.MathUtils.clamp(angle + rate * step, -0.18, 0.5);
    }
    drop.rotation.z = angle;
    drop.rotation.x = 0.14 + 0.44 * dash;
  };
}
// Group fine metal work, petals and beads into one mesh per moving part.
function enamel(T, look) {
  const pos = [],
    color = [],
    idx = [];
  function surface(U, V, fn) {
    const start = pos.length / 3;
    for (let j = 0; j <= V; j++)
      for (let i = 0; i <= U; i++) {
        const [x, y, z, c] = fn(i / U, j / V);
        pos.push(x, y, z);
        color.push(c.r, c.g, c.b);
        const a = start + i + j * (U + 1);
        if (i && j) idx.push(a - U - 2, a - U - 1, a, a - U - 2, a, a - 1);
      }
  }
  const C = (v) => new T.Color(v),
    pi = Math.PI,
    gold = look.trim;
  function bead(x, y, z, w, h, d, c, steps = 10) {
    surface(steps, 7, (u, v) => {
      const a = 2 * pi * u,
        b = pi * v;
      return [
        x + w * Math.cos(a) * Math.sin(b),
        y - h * Math.cos(b),
        z + d * Math.sin(a) * Math.sin(b),
        C(c).multiplyScalar(0.62 + 0.42 * v + 0.24 * Math.pow(Math.max(0, Math.cos(a - 1.07)), 7)),
      ];
    });
  }
  function flower(x, y, z, size, turn) {
    if (look.ornament === "star") {
      surface(10, 3, (u, v) => {
        const a = turn + u * 2 * pi,
          r = size * (Math.round(10 * u) % 2 ? 0.45 : 1) * v;
        return [
          x + Math.cos(a) * r,
          y + Math.sin(a) * r,
          z + size * 0.36 * (1 - v),
          C(v === 1 ? gold : look.accent).multiplyScalar(0.65 + 0.35 * Math.cos(a)),
        ];
      });
    } else
      for (let i = 0; i < 10; i++) {
        const a = turn + pi * 0.4 * i + (i >= 5 ? 0.6 : 0),
          r = size * (i < 5 ? 1 : 0.68);
        surface(9, 8, (u, v) => {
          const b = u * 2 - 1,
            dist = r * v * (1 - 0.13 * b * b - 0.084 * Math.exp(-26 * b * b));
          const w = r * 0.494 * b * Math.sin(pi * 0.79 * v);
          let c = C(look.accent)
            .multiplyScalar(0.34 + 0.65 * v)
            .lerp(C(gold), i < 5 ? 0.04 : 0.21);
          if (v === 1 || Math.abs(b) > 0.98) c.lerp(C(gold), 0.66);
          return [
            x + Math.cos(a) * dist - Math.sin(a) * w,
            y + Math.sin(a) * dist + Math.cos(a) * w,
            z + size * (0.21 * v + 0.09 * b * b + (i >= 5 ? 0.11 : 0) + 0.035 * Math.sin(a)),
            c,
          ];
        });
      }
    for (let i = 0; i < 8; i++) {
      let a = (pi * i) / 4;
      bead(
        x + 0.25 * size * Math.sin(a),
        y + 0.25 * size * Math.cos(a),
        z + 0.24 * size,
        size * 0.062,
        size * 0.062,
        size * 0.06,
        gold,
        6,
      );
    }
    bead(x, y, z + 0.19 * size, 0.2 * size, 0.2 * size, 0.16 * size, gold);
    bead(x, y, z + 0.29 * size, 0.135 * size, 0.135 * size, 0.1 * size, look.trim);
  }
  function done() {
    const g = new T.BufferGeometry();
    for (let [id, v] of [
      ["position", pos],
      ["color", color],
    ])
      g.setAttribute(id, new T.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
    mesh.name = "Enamel";
    return mesh;
  }
  return { flower, bead, done, surface };
}
function ornaments(T, model, look) {
  const head = model.humanoid.getRawBoneNode("head");
  const g = enamel(T, look);
  for (let side of [-1, 1]) {
    let x = side * look.fit.pinX,
      y = look.fit.pinY,
      z = look.fit.pinZ;
    const size = side === 1 ? 0.039 : 0.024;
    // A backing pin runs into the hair, behind the enamel in profile.
    g.surface(6, 1, (u, v) => [
      x - side * 0.034 * v + 0.002 * Math.cos(2 * Math.PI * u),
      y + 0.002 * Math.sin(2 * Math.PI * u),
      z - 0.066 * v,
      new T.Color(look.trim),
    ]);
    for (let i = 0; i < 6; i++) {
      let a = 0.85 + i * 0.32;
      const dx = 0.05 * Math.sin(a) * side,
        dy = 0.061 * Math.cos(a);
      g.surface(6, 1, (u, v) => [
        x + v * dx + 0.001 * Math.cos(u * 6.283),
        y + v * dy + 0.001 * Math.sin(u * 6.283),
        z - 0.02 * v + 0.001 * Math.sin(u * 6.283),
        new T.Color(look.trim),
      ]);
      g.bead(x + dx * 0.73, y + dy * 0.73, z - 0.0146, 0.002, 0.002, 0.002, look.trim, 6);
      g.bead(x + dx, y + dy, z - 0.02, 0.004, 0.004, 0.004, i % 2 ? look.trim : look.accent);
    }
    g.flower(x, y, z, size, 0.12);
    g.flower(x + side * 0.023, y - 0.019, z + 0.008, 0.017, 0.37);
  }
  const pins = g.done(),
    p = pins.geometry.attributes.position;
  for (let i = 0; i < p.count; i++)
    p.setZ(i, p.getZ(i) - 0.52 * (Math.abs(p.getX(i)) - look.fit.pinX));
  pins.geometry.scale(...Array(3).fill(look.fit.scale));
  head.add(pins);
  const chain = enamel(T, look);
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.011,
      drop = 0.064 + 0.023 * (i === 1) + 0.011 * i;
    chain.bead(x, -drop * 0.5, 0, 0.0012, drop * 0.5, 0.0012, look.trim);
    for (let j = 1; j <= 4; j++)
      chain.bead(x, (-drop * j) / 4, 0, 0.0025, 0.0033, 0.0025, look.trim);
    chain.bead(x, -drop - 0.012, 0, 0.005, 0.011, 0.005, look.trim);
    chain.bead(x, -drop - 0.012, 0.002, 0.004, 0.009, 0.004, look.accent);
  }
  const drop = chain.done();
  drop.geometry.scale(...Array(3).fill(look.fit.scale));
  head.add(drop);
  drop.position
    .set(look.fit.pinX + 0.024, look.fit.pinY - 0.025, look.fit.pinZ - 0.009)
    .multiplyScalar(look.fit.scale);
  return { drop, pins };
}

// Use the indexed region. Multiple clothing slots can share one position buffer.
function bounds(T, o) {
  const b = new T.Box3(),
    p = new T.Vector3(),
    g = o.geometry;
  for (const i of g.index.array) b.expandByPoint(p.fromBufferAttribute(g.attributes.position, i));
  return b;
}
function findMesh(model, pattern) {
  let mesh;
  model.scene.traverse((o) => {
    if (
      o.isSkinnedMesh &&
      o.geometry.index &&
      [o.material].flat().some((m) => !m.isOutline && pattern.test(m.name))
    )
      mesh = o;
  });
  return mesh;
}
const skirts = /\bskirt\b.*_CLOTH/i;
export function fitHybrid({ T, model }, settings, options) {
  if (settings.imported || settings.style !== "Anime")
    throw Error(
      "Hybrid needs a native Mazat Anime character. Use hybrid false for imported VRMs, Chibi and PS2.",
    );
  const face = findMesh(model, /Face_\d+_SKIN/i),
    iris = findMesh(model, /EyeIris/i);
  if (!face || !iris) throw Error("No compatible Mazat face or dual iris atlas. Use hybrid false.");
  const head = model.humanoid.getRawBoneNode("head").getWorldPosition(new T.Vector3());
  const hips = model.humanoid.getRawBoneNode("hips").getWorldPosition(new T.Vector3()).y;
  const eye = bounds(T, iris).getCenter(new T.Vector3()).y;
  const scale = bounds(T, face).getSize(new T.Vector3()).x / 0.192;
  if (!(scale > 0.4 && scale < 2 && hips > 0.2)) throw Error("Check the head and hips bind pose.");
  const fit = { eye, scale, hips, z: head.z };
  if (options.ornament !== "none") {
    const hair = findMesh(model, /_HAIR/i);
    if (!hair) throw Error("No hair surface for an ornament. Choose ornament none.");
    // Long hair can flare well outside the temples. Use local samples near
    // the desired attachment instead of the overall width of the hairstyle.
    const temple = (eye - head.y) / scale + 0.082;
    const point = new T.Vector3(),
      { position } = hair.geometry.attributes;
    let nearest = Infinity;
    for (const i of hair.geometry.index.array) {
      point.fromBufferAttribute(position, i).sub(head).divideScalar(scale);
      const x = Math.abs(point.x),
        delta = (x - 0.09) ** 2 + (point.y - temple) ** 2 + (point.z - 0.065) ** 2;
      if (delta < nearest) {
        nearest = delta;
        fit.pinX = Math.min(0.099, Math.max(0.079, x + 0.006));
        fit.pinY = temple;
        fit.pinZ = Math.min(0.085, Math.max(0.045, point.z + 0.007));
      }
    }
    if (nearest > 0.004) throw Error("No temple hair near the pin. Choose ornament none.");
  }
  if (options.panels !== "off") {
    const skirt = findMesh(model, skirts);
    if (skirt) {
      const box = bounds(T, skirt);
      const top = Math.min(hips * 1.115, box.max.y - 0.015),
        bottom = Math.max(box.min.y + 0.045, hips * 0.41);
      if (top - bottom > 0.14) fit.panel = { top, bottom };
    }
  }
  return { ...options, fit };
}

function panels(T, skirt, look) {
  const { top, bottom } = look.fit.panel;
  const { position, skinIndex, skinWeight } = skirt.geometry.attributes;
  const pts = [...new Set(skirt.geometry.index.array)]
    .map((i) => {
      const p = new T.Vector3().fromBufferAttribute(position, i);
      return { i, y: p.y, angle: Math.atan2(p.x, p.z), r: Math.hypot(p.x, p.z) };
    })
    .filter((p) => p.y <= top + 0.04 && p.y > bottom - 0.04);
  // Fit a pair of tapered gussets over the existing wrap. Carry the underlying rig with them.
  const P = [],
    UV = [],
    J = [],
    W = [],
    I = [],
    N = 18,
    H = 29;
  for (const side of [-1, 1]) {
    for (let row = 0; row <= H; row++)
      for (let k = 0; k <= N; k++) {
        const u = k / N,
          v = row / H;
        const theta = side * (0.6 + 0.265 * v + (1.43 + 0.56 * v) * u);
        const y =
          top - v * (top - bottom) * (0.64 + 0.27 * Math.sin(Math.PI * u * 0.76) + 0.09 * u);
        let total = 0,
          radius = 0,
          weights = new Map();
        for (const p of pts) {
          const d = (p.y - y) ** 2 + (0.29 * (p.angle - theta)) ** 2;
          if (d > 0.021) continue;
          const w = 1 / (0.0012 + d) ** 2.3;
          total += w;
          radius += w * p.r;
          for (let j = 0; j < 4; j++) {
            const joint = skinIndex.getComponent(p.i, j);
            weights.set(joint, (weights.get(joint) || 0) + w * skinWeight.getComponent(p.i, j));
          }
        }
        if (!total) return null;
        const r = radius / total + 0.009 + 0.012 * v + 0.01 * Math.sin(u * 15 + v) * v;
        let list = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4),
          sum = list.reduce((a, b) => a + b[1], 0);
        if (!(sum > 0)) return null;
        for (let l = 0; l < 4; l++) {
          J.push(list[l]?.[0] || 0);
          W.push((list[l]?.[1] || 0) / sum);
        }
        const id = P.length / 3;
        P.push(Math.sin(theta) * r, y, Math.cos(theta) * r);
        UV.push(u, v);
        if (k && row) I.push(id - N - 2, id - N - 1, id, id - N - 2, id, id - 1);
      }
  }
  const geo = new T.BufferGeometry();
  for (let [name, data, n] of [
    ["position", P, 3],
    ["uv", UV, 2],
    ["skinWeight", W, 4],
  ])
    geo.setAttribute(name, new T.Float32BufferAttribute(data, n));
  geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(J, 4));
  geo.setIndex(I);
  let mat = new T.MeshToonMaterial({ side: T.DoubleSide, map: brocade(T, look) });
  // Two independent panels face opposite directions. Keep both outer faces outward.
  const ix = geo.index.array;
  for (let i = ix.length / 2; i < ix.length; i += 3) [ix[i], ix[i + 1]] = [ix[i + 1], ix[i]];
  geo.computeVertexNormals();
  const o = new T.SkinnedMesh(geo, mat);
  o.userData.columns = N + 1;
  o.frustumCulled = false;
  o.bind(skirt.skeleton, skirt.bindMatrix);
  o.name = "Embroidered silk";
  skirt.parent.add(o);
  return o;
}

export function makeDetails(T, model, look, baking = false) {
  const parts = look.ornament === "none" ? {} : ornaments(T, model, look);
  if (look.fit.panel) {
    const skirt = findMesh(model, skirts);
    parts.silk = skirt && panels(T, skirt, look);
    if (!parts.silk) {
      if (!baking) throw Error("Hybrid skirt has changed. Re-export this character.");
      delete look.fit.panel;
    }
  }
  if (baking && look.panels !== "off" && !parts.silk) {
    if (look.panels === "required")
      throw Error("No compatible continuous skirt surface. Use panels auto or off.");
    look.skipped = "No compatible continuous skirt surface. Kept the original garment.";
  }
  return parts;
}

// Use the identical sRGB pixels in Three and UE, without a canvas or browser.
function brocade(T, look) {
  const width = 512,
    height = 1024,
    pixels = new Uint8Array(width * height * 4);
  const rgb = (hex) =>
    hex
      .slice(1)
      .match(/../g)
      .map((c) => parseInt(c, 16));
  const base = rgb(look.fabric),
    gold = rgb(look.trim),
    petal = rgb(look.accent);
  const motifs = [
    [145, 820, 92],
    [275, 692, 50],
    [372, 646, 36],
    [224, 566, 67],
    [345, 463, 41],
    [167, 301, 24],
    [327, 213, 21],
    [113, 525, 19],
    [425, 850, 35],
  ];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const edge = Math.min(x, width - 1 - x),
        row = Math.floor(y / 48);
      const ring = Math.hypot(((x + 48 * (row % 2)) % 96) - 48, (y % 48) - 48) % 12;
      let color = base,
        light = 0.69 + (0.31 * y) / height;
      if (ring < 1.6) light += 0.25;
      if (
        edge < 10 ||
        Math.abs(edge - 18) < 2 ||
        y > 1015 ||
        Math.abs(y - 999) < 8 ||
        Math.abs(y - 981) < 2
      ) {
        color = gold;
        light = 1;
      } else if (Math.abs(x - 256 - 167 * Math.cos(0.0062 * y)) < 3 && y > 310) {
        color = gold;
        light = 0.91;
      }
      for (const [cx, cy, r] of motifs) {
        const dx = x - cx,
          dy = y - cy;
        if (Math.abs(dx) > r || Math.abs(dy) > r) continue;
        const d = Math.hypot(dx, dy) / r;
        const bloom = 0.71 + 0.27 * Math.cos(5 * Math.atan2(dy, dx) + cx);
        if (d < bloom) {
          color = d < 0.17 || bloom - d < 0.05 ? gold : petal;
          light = 0.8 + 0.2 * d;
        }
      }
      const i = 4 * (y * width + x);
      for (let c = 0; c < 3; c++) pixels[i + c] = Math.min(255, color[c] * light);
      pixels[i + 3] = 255;
    }
  const tex = new T.DataTexture(pixels, width, height);
  tex.colorSpace = T.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
