#!/usr/bin/env node
/**
 * Draws the picture a link to World Pulse shows in a chat: one for the page, and
 * one for every country, on the globe with its outline and its name.
 *
 *   node scripts/build-cards.mjs <cache folder> [JP FR ...]
 *
 * The Earth is NASA's Blue Marble, asked for a piece at a time and kept in the
 * cache folder. It is in the public domain, which the globe's own imagery is not.
 * The outlines are those of the globe. They change about as often as countries
 * do, so the pictures are committed rather than built with the app.
 *
 * Needs a browser: see `playwright` in package.json. CHROMIUM names another one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, env, exit } from 'node:process';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const [cache, ...only] = argv.slice(2);
if (!cache) {
  console.error('Say where to keep the imagery: node scripts/build-cards.mjs <cache folder>');
  exit(2);
}
const OUT = 'web/public/share';
/** What Facebook, WhatsApp, X, iMessage and the rest all show whole. */
const [W, H] = [1200, 630];
const RAD = Math.PI / 180;
const FOCAL = H / 2 / Math.tan(30 * RAD);
/** In Earth radii. No nearer than NASA's half a kilometre to a pixel stays sharp. */
const CLOSEST = 0.05;

const load = async (entry) => {
  const { outputFiles } = await build({ entryPoints: [entry], write: false, format: 'esm', bundle: true, logLevel: 'error' });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
};
const { makeLevel, outlineOf } = await load('web/src/shapes.ts');
const { readStars } = await load('web/src/stars.ts');
const { COUNTRY_LIST } = await load('worker/lib/countries.generated.ts');
const { rings } = makeLevel(JSON.parse(readFileSync('web/public/data/world-close.json', 'utf8')), []);
const starFile = readFileSync('web/public/data/stars.bin');
const stars = readStars(starFile.buffer.slice(starFile.byteOffset, starFile.byteOffset + starFile.byteLength));

mkdirSync(cache, { recursive: true });
mkdirSync(OUT, { recursive: true });

/** A piece of the Blue Marble, from the cache or from NASA. */
async function marble([west, south, east, north], width, height) {
  const file = join(cache, `${[west, south, east, north].map((v) => v.toFixed(2)).join('_')}_${width}.jpg`);
  if (!existsSync(file)) {
    const query = new URLSearchParams({
      SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: 'BlueMarble_ShadedRelief_Bathymetry', STYLES: '',
      SRS: 'EPSG:4326', BBOX: [west, south, east, north].join(), WIDTH: String(width), HEIGHT: String(height), FORMAT: 'image/jpeg',
    });
    for (let left = 3; ; left--) {
      const res = await fetch(`https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?${query}`);
      if (res.ok && res.headers.get('content-type')?.startsWith('image/')) {
        writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        break;
      }
      if (!left) throw new Error(`NASA answered ${res.status} for ${file}`);
      await new Promise((r) => setTimeout(r, 4000));
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
}

/** Where to look from so that a country fills most of the picture, as the globe itself does it. */
function viewOf({ bbox: [west, south, east, north], centroid }) {
  const wide = (east - west + 360) % 360;
  const spread = wide > 90;
  const middle = (north + south) / 2;
  const fit = (degrees, pixels) => {
    const half = (Math.min(100, degrees) / 2) * RAD;
    return (FOCAL * Math.sin(half)) / (pixels / 2) - (1 - Math.cos(half));
  };
  const height = Math.max(fit((spread ? 70 : wide) * Math.cos(middle * RAD), W * 0.6), fit(Math.min(60, north - south), H * 0.6));
  const lon = spread ? centroid[0] : west + wide / 2;
  return { lon: ((lon + 540) % 360) - 180, lat: Math.max(-82, Math.min(82, spread ? centroid[1] : middle)), height: Math.max(CLOSEST, Math.min(1.35, height)), x: W / 2, y: H * 0.45 };
}

/** The part of the map that can be seen, or null if that is most of a side of it. */
function boxOf({ lon, lat, height, x, y }) {
  const [dx, dy] = [Math.max(x, W - x), Math.max(y, H - y)];
  const off = Math.atan(Math.hypot(dx, dy) / FOCAL);
  const reach = Math.sin(off) * (1 + height);
  if (reach >= 1) return null;
  const degrees = (Math.asin(reach) - off) / RAD;
  const [south, north] = [Math.max(-90, lat - degrees), Math.min(90, lat + degrees)];
  const sides = degrees / Math.max(0.05, Math.cos(Math.max(Math.abs(south), Math.abs(north)) * RAD));
  return sides > 60 ? null : [lon - sides, south, lon + sides, north];
}

const page = await (await chromium.launch({
  ...(env.CHROMIUM ? { executablePath: env.CHROMIUM } : {}),
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
})).newPage({ viewport: { width: W, height: H } });
page.on('pageerror', (err) => console.error('in the page:', err.message));
await page.setContent(`<!doctype html><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:opsz,wght@8..60,600&family=Archivo:wght@400;500&display=block">
  <body style="margin:0;background:#000"><canvas id="card" width="${W}" height="${H}"></canvas>`);
await page.evaluate(async () => {
  await Promise.all(['600 80px "Source Serif 4"', '500 20px Archivo', '400 13px Archivo'].map((font) => document.fonts.load(font)));
  if (!document.fonts.check('600 80px "Source Serif 4"')) throw new Error('the typeface did not load');
});

/** Sets up the drawing once: the Earth on the card, everything else on paper over it. */
await page.evaluate(({ W, H, FOCAL, stars }) => {
  const SHARP = 2;
  const PAPER = '#ede8e0';
  const canvas = Object.assign(document.createElement('canvas'), { width: W * SHARP, height: H * SHARP });
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
  const shader = (type, source) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, 'in vec2 at; out vec2 p; void main() { p = at; gl_Position = vec4(at, 0.0, 1.0); }'));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `
    in vec2 p; out vec4 ink;
    uniform vec3 up, east, north; uniform vec2 size, middle; uniform float focal, away;
    uniform sampler2D world, near, inside; uniform vec4 box; uniform float nearShown, picked, veil;
    const float PI = 3.141592653589793;
    void main() {
      vec2 at = (p * 0.5 + 0.5) * size; at.y = size.y - at.y;
      vec3 dir = normalize(-up * focal + east * (at.x - middle.x) - north * (at.y - middle.y));
      vec3 from = up * away;
      float b = dot(from, dir), c = away * away - 1.0, d = b * b - c;
      vec3 sun = normalize(up * 0.75 - east * 0.5 + north * 0.42);
      if (d < 0.0) {
        vec3 closest = from - dir * b; float past = length(closest) - 1.0;
        float day = smoothstep(-0.32, 0.5, dot(closest / length(closest), sun));
        float low = exp(-past * 70.0);
        ink = vec4(mix(vec3(0.20, 0.42, 0.95), vec3(0.55, 0.77, 1.0), low) * (0.45 * low + 0.20 * exp(-past * 17.0) + 0.07 * exp(-past * 5.0)) * mix(0.16, 1.0, day), 1.0);
        return;
      }
      vec3 ground = from + dir * (-b - sqrt(d));
      float lon = atan(ground.y, ground.x) / PI * 180.0, lat = asin(clamp(ground.z, -1.0, 1.0)) / PI * 180.0;
      // From the gradient of the place, not of the number, which jumps at the date line.
      vec3 photo = textureLod(world, vec2(lon / 360.0 + 0.5, 0.5 - lat / 180.0), 0.0).rgb;
      if (nearShown > 0.5) {
        float x = lon; if (x < box.x) x += 360.0; if (x > box.z) x -= 360.0;
        photo = textureLod(near, vec2((x - box.x) / (box.z - box.x), (box.w - lat) / (box.w - box.y)), 0.0).rgb;
      }
      photo = pow(photo, vec3(0.80));
      photo = mix(vec3(dot(photo, vec3(0.30, 0.59, 0.11))), photo, 0.72) * 1.08;
      float facing = dot(ground, -dir);
      float light = mix(0.38, 1.0, smoothstep(-0.15, 0.85, dot(ground, sun)));
      float mine = texture(inside, vec2(at.x / size.x, at.y / size.y)).r;
      photo *= light * mix(1.0, mix(veil, 1.16, mine), picked);
      // Sand and ice come out near white, and a white outline is lost on them.
      float bright = max(photo.r, max(photo.g, photo.b));
      photo *= (min(bright, 0.55) + max(0.0, bright - 0.55) * 0.42) / max(bright, 0.001);
      photo += vec3(0.30, 0.52, 0.95) * pow(1.0 - clamp(facing, 0.0, 1.0), 4.0) * 0.55 * light;
      ink = vec4(photo, 1.0);
    }`));
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(gl.getAttribLocation(program, 'at'));
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'at'), 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(program, name);
  const textures = {};
  const picture = (unit, name, source) => {
    textures[name] ??= gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, textures[name]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.uniform1i(at(name), unit);
  };
  /** Pieces of a map side by side, as one. */
  const joined = async (pieces) => {
    const images = await Promise.all(pieces.map(async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; }));
    const sheet = Object.assign(document.createElement('canvas'), { width: images.reduce((n, i) => n + i.width, 0), height: images[0].height });
    const pen = sheet.getContext('2d');
    let x = 0;
    for (const i of images) { pen.drawImage(i, x, 0); x += i.width; }
    return sheet;
  };
  window.setWorld = async (pieces) => picture(0, 'world', await joined(pieces));

  window.drawCard = async ({ view, near, box, polygons, outline, name, home }) => {
    const { lon, lat, height, x: mx, y: my } = view;
    const [sl, cl, sb, cb] = [Math.sin(lon * Math.PI / 180), Math.cos(lon * Math.PI / 180), Math.sin(lat * Math.PI / 180), Math.cos(lat * Math.PI / 180)];
    const [up, east, north] = [[cb * cl, cb * sl, sb], [-sl, cl, 0], [-sb * cl, -sb * sl, cb]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const away = 1 + height;
    const project = (g) => { const z = away - dot(g, up); return [mx + (FOCAL * dot(g, east)) / z, my - (FOCAL * dot(g, north)) / z]; };
    /** Where on the card a place is, and whether it is on this side of the Earth. */
    const place = ([a, b]) => {
      const [u, v] = [a * Math.PI / 180, b * Math.PI / 180];
      const g = [Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u), Math.sin(v)];
      const seen = dot(g, up) > 1 / away;
      if (seen) return { at: project(g), seen };
      // One that is not goes to the edge, so that what it belongs to is still filled.
      const [e, n] = [dot(g, east), dot(g, north)];
      const [side, over] = [Math.sqrt(1 - 1 / (away * away)) / Math.max(1e-6, Math.hypot(e, n)), 1 / away];
      return { at: project([0, 1, 2].map((i) => up[i] * over + (east[i] * e + north[i] * n) * side)), seen };
    };

    const mask = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const cut = mask.getContext('2d');
    cut.fillStyle = '#000'; cut.fillRect(0, 0, W, H);
    cut.fillStyle = '#fff'; cut.beginPath();
    for (const ring of polygons) { ring.forEach((p, i) => { const [x, y] = place(p).at; if (i) cut.lineTo(x, y); else cut.moveTo(x, y); }); cut.closePath(); }
    cut.fill('evenodd');

    // Round a few islets everything else is all there is to see.
    const marks = cut.getImageData(0, 0, W, H).data;
    let land = 0;
    for (let i = 0; i < marks.length; i += 4) land += marks[i] > 127 ? 1 : 0;
    gl.uniform1f(at('veil'), 0.46 + 0.5 * Math.max(0, 1 - land / (W * H) / 0.01));
    picture(2, 'inside', mask);
    if (near) picture(1, 'near', await joined(near)); else picture(1, 'near', mask);
    gl.uniform1f(at('nearShown'), near ? 1 : 0);
    gl.uniform1f(at('picked'), home ? 0 : 1);
    gl.uniform4f(at('box'), ...(box ?? [0, 0, 1, 1]));
    gl.uniform3f(at('up'), ...up); gl.uniform3f(at('east'), ...east); gl.uniform3f(at('north'), ...north);
    gl.uniform2f(at('size'), W, H); gl.uniform2f(at('middle'), mx, my);
    gl.uniform1f(at('focal'), FOCAL); gl.uniform1f(at('away'), away);
    gl.viewport(0, 0, W * SHARP, H * SHARP);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const card = document.getElementById('card').getContext('2d');
    card.globalAlpha = 1; card.imageSmoothingQuality = 'high';
    card.drawImage(canvas, 0, 0, W, H);

    // The stars, where they are when it is midnight at Greenwich on the equinox.
    const rim = FOCAL * Math.tan(Math.asin(1 / away));
    for (let i = 0; i < stars.length; i += 4) {
      const [a, b, mag, tint] = [stars[i], stars[i + 1], stars[i + 2], stars[i + 3]];
      const g = [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
      const z = -dot(g, up);
      if (z < 0.05 || mag > 5.6) continue;
      const [x, y] = [mx + (FOCAL * dot(g, east)) / z, my - (FOCAL * dot(g, north)) / z];
      const out = Math.hypot(x - mx, y - my) - rim;
      if (x < 0 || y < 0 || x > W || y > H || out < 6) continue;
      card.globalAlpha = Math.min(1, 10 ** (-0.125 * (mag - 2.2))) * Math.min(1, out / 60);
      card.fillStyle = tint < 0.1 ? '#cfdcff' : tint > 1 ? '#ffd9b8' : '#ffffff';
      card.beginPath(); card.arc(x, y, 0.7 + 1.1 * Math.max(0, (5 - mag) / 6), 0, 7); card.fill();
    }
    card.globalAlpha = 1;

    if (!home) {
      card.strokeStyle = card.fillStyle = PAPER; card.lineWidth = 2.4; card.lineJoin = 'round';
      let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const ring of outline) {
        const points = ring.map(place);
        const shown = points.filter((p) => p.seen).map((p) => p.at);
        if (!shown.length) continue;
        const [xs, ys] = [shown.map((p) => p[0]), shown.map((p) => p[1])];
        const own = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        [l, t, r, b] = [Math.min(l, own[0]), Math.min(t, own[1]), Math.max(r, own[2]), Math.max(b, own[3])];
        card.beginPath();
        // An atoll drawn as it is would be nothing at all.
        if (own[2] - own[0] < 4 && own[3] - own[1] < 4) { card.arc((own[0] + own[2]) / 2, (own[1] + own[3]) / 2, 2.6, 0, 7); card.fill(); continue; }
        let on = false;
        for (const p of points) { if (!p.seen) { on = false; continue; } if (on) card.lineTo(...p.at); else card.moveTo(...p.at); on = true; }
        card.stroke();
      }
      if (Math.max(r - l, b - t) < 46) { card.beginPath(); card.arc((l + r) / 2, (t + b) / 2, 34, 0, 7); card.stroke(); }
    }

    // Dark enough under the words, whatever is behind them.
    const shade = (x0, y0, x1, y1, stops) => { const g = card.createLinearGradient(x0, y0, x1, y1); for (const [o, a] of stops) g.addColorStop(o, `rgba(0,0,0,${a})`); card.fillStyle = g; card.fillRect(0, 0, W, H); };
    if (home) shade(0, 0, W * 0.62, 0, [[0, 0.9], [0.55, 0.62], [1, 0]]);
    else { shade(0, H, 0, H * 0.52, [[0, 0.92], [0.42, 0.62], [1, 0]]); shade(0, 0, 0, H * 0.26, [[0, 0.62], [1, 0]]); }

    const words = (text, x, y, font, colour = PAPER, spacing = '0px') => { card.font = font; card.letterSpacing = spacing; card.fillStyle = colour; card.fillText(text, x, y); return card.measureText(text).width; };
    const serif = (px) => `600 ${px}px "Source Serif 4"`;
    if (home) {
      words('World Pulse', 60, 318, serif(104), PAPER, '-3px');
      words('World news on a live globe', 64, 370, '500 29px Archivo', '#b9b3a8');
    } else {
      const wide = words('World Pulse', 56, 82, serif(36), PAPER, '-0.7px');
      card.fillStyle = '#d23a2e'; card.beginPath(); card.arc(56 + wide + 26, 70, 6, 0, 7); card.fill();
      words('Live', 56 + wide + 42, 77, '500 21px Archivo');
      // As large as fits on a line, or else on two.
      card.letterSpacing = '-2px';
      const fits = (text, px) => { card.font = serif(px); return card.measureText(text).width <= W - 112; };
      let lines = [name]; let px = 96;
      while (px > 66 && !fits(name, px)) px -= 2;
      if (!fits(name, px)) {
        const parts = name.split(' ');
        const cuts = parts.slice(1).map((_, i) => [parts.slice(0, i + 1).join(' '), parts.slice(i + 1).join(' ')]);
        lines = cuts.sort((a, b) => Math.max(...a.map((s) => s.length)) - Math.max(...b.map((s) => s.length)))[0];
        px = 72; while (px > 40 && !lines.every((line) => fits(line, px))) px -= 2;
      }
      lines.forEach((line, i) => words(line, 54, H - 62 - (lines.length - 1 - i) * px * 1.02, serif(px), PAPER, '-2px'));
    }
    const credit = home ? 'Image: NASA' : 'Image: NASA. Borders: © OpenStreetMap';
    card.font = '400 14px Archivo'; card.letterSpacing = '0px';
    words(credit, W - 24 - card.measureText(credit).width, H - 20, '400 14px Archivo', 'rgba(237,232,224,0.62)');
    return document.getElementById('card').toDataURL('image/jpeg', 0.8);
  };
}, { W, H, FOCAL, stars: [...stars] });

await page.evaluate((pieces) => window.setWorld(pieces), await Promise.all([marble([-180, -90, 0, 90], 4096, 4096), marble([0, -90, 180, 90], 4096, 4096)]));

const save = (name, url) => {
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(join(OUT, `${name}.jpg`), bytes);
  return bytes.length;
};
let total = 0;
const wanted = COUNTRY_LIST.filter((c) => !only.length || only.includes(c.iso2));
for (const country of wanted) {
  const { iso2, name } = country;
  const view = viewOf(country);
  const box = boxOf(view);
  let near = null;
  if (box) {
    const [west, south, east, north] = box;
    // As fine as the drawing is in the middle, or as the Blue Marble is.
    const detail = Math.min(4096 / (east - west), 4096 / (north - south), 240, (FOCAL / view.height) * RAD * 2);
    const tall = Math.round((north - south) * detail);
    const cuts = west < -180 ? [[west + 360, 180], [-180, east]] : east > 180 ? [[west, 180], [-180, east - 360]] : [[west, east]];
    near = [];
    for (const [a, b] of cuts) near.push(await marble([a, south, b, north], Math.max(1, Math.round((b - a) * detail)), tall));
  }
  const grain = (view.height / FOCAL) / RAD;
  const polygons = (rings.of.find(([id]) => id === iso2)?.[1] ?? []).flatMap((ends) => {
    const found = [];
    for (let i = 0; i < ends.length; i += 2) {
      const ring = [];
      for (let k = ends[i]; k < ends[i + 1]; k += 2) ring.push([rings.points[k], rings.points[k + 1]]);
      found.push(ring);
    }
    return found;
  });
  if (!polygons.length) console.warn(`${iso2} is not on the map`);
  const url = await page.evaluate((card) => window.drawCard(card), { view, near, box, polygons, outline: outlineOf(rings, iso2, grain * 1.4), name });
  total += save(iso2, url);
  if (only.length) console.log(iso2, name, `${Math.round(view.height * 6371)} km up`);
}
if (!only.length || only.includes('world')) {
  total += save('world', await page.evaluate((card) => window.drawCard(card), { view: { lon: 18, lat: 20, height: 1.22, x: 850, y: H / 2 }, near: null, box: null, polygons: [], outline: [], name: '', home: true }));
}
console.log(`${wanted.length} countries, ${(total / 1024 / 1024).toFixed(1)} MB, ${Math.round(total / 1024 / Math.max(1, wanted.length))} KB each`);
await page.context().browser().close();
