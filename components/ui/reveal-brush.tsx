"use client";

import { cn } from "cn";
import { type ReactNode, useEffect, useRef } from "react";

interface RevealBrushProps {
  children: ReactNode;
  className?: string;
}

const BRUSH_RADIUS = 36;
const BRUSH_SMEAR = 28;
const FRAME_MS = 1000 / 60;
const HOVER_QUERY = "(hover: hover) and (pointer: fine)";
const MAX_PIXEL_RATIO = 2;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const REVEAL_BOX = 48;
const REVEAL_MS = 1600;
const REVEAL_RATIO = 0.15;
const REVEAL_WAIT_MS = 2500;
const TRAIL_DECAY = 0.95;
const TRAIL_REST = 0.01;
const TRAIL_SCALE = 0.25;

const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

// The trail stores the brush's direction in red/green around 0.5 and its wetness in blue.
const TRAIL_SHADER = `#version 300 es
precision highp float;
uniform float uAspect;
uniform float uDecay;
uniform vec2 uFrom;
uniform sampler2D uPrevious;
uniform float uRadius;
uniform vec2 uTo;
uniform vec2 uVelocity;
in vec2 vUv;
out vec4 color;

float segmentDistance(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec3 offset = texelFetch(uPrevious, ivec2(gl_FragCoord.xy), 0).rgb - vec3(0.5, 0.5, 0.0);
  // 8-bit texels also step one level toward rest, so faint trails fade out instead of stalling.
  vec3 faded = sign(offset) * max(abs(offset) * uDecay - 1.0 / 255.0, 0.0);
  vec2 scale = vec2(uAspect, 1.0);
  float speed = min(length(uVelocity), 1.0);
  float dist = segmentDistance(vUv * scale, uFrom * scale, uTo * scale);
  float stamp = (1.0 - smoothstep(uRadius * 0.35, uRadius, dist)) * step(0.001, speed);
  vec3 brush = vec3(uVelocity * 0.5, 1.0 - pow(1.0 - speed, 3.0));
  color = vec4(vec3(0.5, 0.5, 0.0) + mix(faded, brush, stamp), 1.0);
}`;

const IMAGE_SHADER = `#version 300 es
precision highp float;
uniform vec4 uContent;
uniform vec4 uFrame;
uniform float uReveal;
uniform vec2 uSeed;
uniform vec2 uSize;
uniform float uSmear;
uniform sampler2D uTexture;
uniform sampler2D uTrail;
in vec2 vUv;
out vec4 color;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 point = vUv * uSize;
  vec2 local = (point - uFrame.xy) / uFrame.zw;
  vec2 uv = (point - uContent.xy) / uContent.zw;
  bool inFrame = all(greaterThanEqual(local, vec2(0.0))) && all(lessThanEqual(local, vec2(1.0)));
  bool inPhoto = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  if (!inFrame || !inPhoto) {
    color = vec4(0.0);
    return;
  }

  vec2 center = uFrame.xy + uFrame.zw * 0.5;
  vec2 source = center + (point - center) / (1.0 + 0.06 * (1.0 - smoothstep(0.0, 1.0, uReveal)));
  vec3 trail = texture(uTrail, vec2(vUv.x, 1.0 - vUv.y)).rgb;
  vec2 velocity = (trail.rg - 0.5) * 2.0;
  if (trail.b > 0.0 && length(velocity) > 0.001) {
    vec2 direction = normalize(velocity);
    vec2 across = vec2(-direction.y, direction.x);
    float bristles = 0.55 + 0.45 * noise(vec2(dot(point, across) * 0.3, dot(point, direction) * 0.02) + uSeed);
    source -= direction * trail.b * bristles * uSmear;
  }
  vec4 texel = texture(uTexture, clamp((source - uContent.xy) / uContent.zw, 0.0, 1.0));
  if (uReveal >= 1.0) {
    color = texel;
    return;
  }

  vec2 cells = max(round(uFrame.zw / ${REVEAL_BOX.toFixed(1)}), 1.0);
  vec2 cell = min(floor(local * cells), cells - 1.0);
  vec2 cellSize = uFrame.zw / cells;
  float row = cell.y / max(cells.y - 1.0, 1.0);
  float delay = 0.55 * row + 0.15 * hash(cell + uSeed);
  float grow = 1.0 - pow(1.0 - clamp((uReveal - delay) / 0.3, 0.0, 1.0), 2.0);
  vec2 extent = grow * cellSize * 0.5;
  vec2 inside = 1.0 - smoothstep(extent - 0.5, extent + 0.5, abs(fract(local * cells) - 0.5) * cellSize);
  // The last of each gap fades in, so nearly grown neighbours never show hairline seams.
  float cover = max(inside.x * inside.y, smoothstep(0.75, 1.0, grow));
  color = texel * cover * smoothstep(0.0, 0.35, grow);
}`;

interface Box {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface Layout {
  content: Box;
  frame: Box;
  height: number;
  left: number;
  top: number;
  width: number;
}

interface Point {
  x: number;
  y: number;
}

interface Stroke {
  from: Point;
  to: Point;
  velocity: Point;
}

interface Target {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

interface Renderer {
  gl: WebGL2RenderingContext;
  image: Program<"content" | "frame" | "reveal" | "seed" | "size" | "smear" | "texture" | "trail">;
  texture: WebGLTexture;
  trail: Program<"aspect" | "decay" | "from" | "previous" | "radius" | "to" | "velocity">;
  trailHeight: number;
  trailTargets: [Target, Target] | null;
  trailWidth: number;
}

interface Program<Name extends string> {
  program: WebGLProgram;
  uniforms: Record<Name, WebGLUniformLocation | null>;
}

interface Photo {
  canvas: HTMLCanvasElement;
  disposed: boolean;
  fit: string;
  image: HTMLImageElement;
  loadStarted: boolean;
  near: boolean;
  position: [string, string];
  renderer: Renderer | null;
  reveal: "armed" | "done" | "pending" | "playing";
  revealQueued: boolean;
  revealStart: number;
  root: HTMLElement;
  seed: [number, number];
  shown: boolean;
  source: HTMLImageElement | null;
  sourceUrl: string;
  textureWidth: number;
  trail: number;
  visible: boolean;
}

const photos = new Set<Photo>();
let animationFrame = 0;
let lastPointer: Point | null = null;
let lastTime = 0;
let pointer: Point | null = null;

/** Reveals the photo inside as boxes stacking in from top to bottom on first view, and smudges it under a moving pointer like a brush. */
export function RevealBrush({ children, className }: RevealBrushProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    const image = root?.querySelector("img");
    const canvas = root?.lastElementChild;
    if (!root || !image || !(canvas instanceof HTMLCanvasElement)) return;
    if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
    return trackPhoto(root, image, canvas);
  }, []);

  return (
    <div className={cn("relative", className)} ref={ref}>
      {children}
      <canvas aria-hidden className="pointer-events-none absolute inset-0 size-full opacity-0" />
    </div>
  );
}

function trackPhoto(root: HTMLElement, image: HTMLImageElement, canvas: HTMLCanvasElement) {
  const photo: Photo = {
    canvas,
    disposed: false,
    fit: "fill",
    image,
    loadStarted: false,
    near: false,
    position: ["50%", "50%"],
    renderer: null,
    reveal: "pending",
    revealQueued: false,
    revealStart: 0,
    root,
    seed: [Math.random() * 100, Math.random() * 100],
    shown: false,
    source: null,
    sourceUrl: "",
    textureWidth: 0,
    trail: 0,
    visible: false,
  };
  if (photos.size === 0 && window.matchMedia(HOVER_QUERY).matches) {
    window.addEventListener("pointermove", trackPointer, { passive: true });
    window.addEventListener("pointerout", dropPointer, { passive: true });
  }
  photos.add(photo);

  const resize = new ResizeObserver(() => resizePhoto(photo));
  const near = new IntersectionObserver(
    ([entry]) => {
      photo.near = entry?.isIntersecting ?? false;
      requestLoad(photo);
    },
    { rootMargin: "50% 0px" },
  );
  // Only photos still off screen are hidden for a reveal; one already in view stays put.
  const view = new IntersectionObserver(
    ([entry]) => {
      if (!entry) return;
      photo.visible = entry.isIntersecting;
      if (photo.reveal === "pending") {
        if (entry.isIntersecting) photo.reveal = "done";
        else armReveal(photo);
      }
      if (photo.reveal === "armed" && entry.intersectionRatio >= REVEAL_RATIO) queueReveal(photo);
      requestLoad(photo);
    },
    { threshold: [0, REVEAL_RATIO] },
  );
  // A <picture> can swap to another source on resize; the texture follows it.
  const swap = () => {
    if (photo.source && currentUrl(photo.image) !== photo.sourceUrl) void refreshSource(photo);
  };
  image.addEventListener("load", swap);
  resize.observe(root);
  near.observe(root);
  view.observe(root);

  return () => {
    image.removeEventListener("load", swap);
    resize.disconnect();
    near.disconnect();
    view.disconnect();
    photo.disposed = true;
    photos.delete(photo);
    endReveal(photo);
    photo.renderer?.gl.getExtension("WEBGL_lose_context")?.loseContext();
    photo.renderer = null;
    if (photos.size > 0) return;
    window.removeEventListener("pointermove", trackPointer);
    window.removeEventListener("pointerout", dropPointer);
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    lastPointer = null;
    pointer = null;
  };
}

function armReveal(photo: Photo) {
  photo.reveal = "armed";
  photo.image.style.opacity = "0";
  setShown(photo, true);
}

// A photo whose texture is late shows plainly rather than leaving a gap.
function queueReveal(photo: Photo) {
  if (photo.revealQueued) return;
  photo.revealQueued = true;
  if (photo.textureWidth > 0) {
    startReveal(photo);
    return;
  }
  window.setTimeout(() => {
    if (photo.reveal !== "armed") return;
    endReveal(photo);
    setShown(photo, false);
  }, REVEAL_WAIT_MS);
}

function startReveal(photo: Photo) {
  if (photo.reveal !== "armed" || !photo.renderer) return;
  photo.reveal = "playing";
  photo.revealStart = performance.now();
  wake();
}

function endReveal(photo: Photo) {
  if (photo.reveal === "done") return;
  photo.reveal = "done";
  photo.image.style.opacity = "";
}

// A photo already in view needs WebGL only for the brush, so it waits for idle time and is
// skipped where there is no hover.
function requestLoad(photo: Photo) {
  if (photo.loadStarted || !photo.near || photo.reveal === "pending") return;
  if (photo.reveal !== "armed" && !window.matchMedia(HOVER_QUERY).matches) return;
  photo.loadStarted = true;
  if (photo.reveal === "armed") void loadPhoto(photo);
  else if ("requestIdleCallback" in window) requestIdleCallback(() => void loadPhoto(photo));
  else setTimeout(() => void loadPhoto(photo), 300);
}

async function loadPhoto(photo: Photo) {
  try {
    const source = await loadSource(photo.image);
    if (photo.disposed) return;
    photo.source = source;
    photo.sourceUrl = currentUrl(photo.image);
    readFit(photo);
    photo.renderer = createRenderer(photo.canvas);
    if (!photo.renderer) throw new Error("WebGL2 is unavailable.");
    photo.canvas.addEventListener(
      "webglcontextlost",
      () => {
        photo.renderer = null;
        endReveal(photo);
        setShown(photo, false);
      },
      { once: true },
    );
    resizePhoto(photo);
    upload(photo);
    if (photo.revealQueued) startReveal(photo);
  } catch {
    photo.renderer = null;
    endReveal(photo);
    setShown(photo, false);
  }
}

async function refreshSource(photo: Photo) {
  try {
    const source = await loadSource(photo.image);
    if (photo.disposed) return;
    photo.source = source;
    photo.sourceUrl = currentUrl(photo.image);
    readFit(photo);
    upload(photo);
  } catch {
    photo.source = null;
  }
}

function readFit(photo: Photo) {
  const style = getComputedStyle(photo.image);
  const [x = "50%", y = "50%"] = style.objectPosition.split(" ");
  photo.fit = style.objectFit;
  photo.position = [x, y];
}

function currentUrl(image: HTMLImageElement) {
  return image.currentSrc || image.src;
}

// Shopify's CDN answers CORS, so a CORS copy of a cross-origin photo can become a texture.
async function loadSource(image: HTMLImageElement): Promise<HTMLImageElement> {
  if (!image.complete) {
    await new Promise((resolve, reject) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", reject, { once: true });
    });
  }
  if (image.naturalWidth === 0) throw new Error("Photo did not load.");
  const url = currentUrl(image);
  if (new URL(url, window.location.href).origin === window.location.origin) return image;
  const copy = new Image();
  copy.crossOrigin = "anonymous";
  copy.src = url;
  await copy.decode();
  return copy;
}

function createRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const image = createProgram(gl, IMAGE_SHADER, [
    "content",
    "frame",
    "reveal",
    "seed",
    "size",
    "smear",
    "texture",
    "trail",
  ]);
  const trail = createProgram(gl, TRAIL_SHADER, [
    "aspect",
    "decay",
    "from",
    "previous",
    "radius",
    "to",
    "velocity",
  ]);
  const texture = gl.createTexture();
  if (!image || !trail || !texture) return null;

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, texture);
  setSampling(gl);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  gl.useProgram(image.program);
  gl.uniform1i(image.uniforms.texture, 0);
  gl.uniform1i(image.uniforms.trail, 1);
  gl.uniform1f(image.uniforms.smear, BRUSH_SMEAR);
  gl.useProgram(trail.program);
  gl.uniform1i(trail.uniforms.previous, 0);

  return { gl, image, texture, trail, trailHeight: 0, trailTargets: null, trailWidth: 0 };
}

function createProgram<Name extends string>(
  gl: WebGL2RenderingContext,
  fragmentShader: string,
  names: Name[],
): Program<Name> | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, fragmentShader],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "aPosition");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  const uniforms = {} as Record<Name, WebGLUniformLocation | null>;
  for (const name of names) {
    uniforms[name] = gl.getUniformLocation(program, `u${name[0]?.toUpperCase()}${name.slice(1)}`);
  }
  return { program, uniforms };
}

function setSampling(gl: WebGL2RenderingContext) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function createTarget(gl: WebGL2RenderingContext, width: number, height: number): Target | null {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  setSampling(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { framebuffer, texture };
}

function resizeTrail(renderer: Renderer, width: number, height: number) {
  const trailWidth = Math.max(1, Math.round(width * TRAIL_SCALE));
  const trailHeight = Math.max(1, Math.round(height * TRAIL_SCALE));
  if (
    renderer.trailTargets &&
    renderer.trailWidth === trailWidth &&
    renderer.trailHeight === trailHeight
  ) {
    return;
  }
  const { gl } = renderer;
  for (const target of renderer.trailTargets ?? []) {
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteTexture(target.texture);
  }
  const first = createTarget(gl, trailWidth, trailHeight);
  const second = createTarget(gl, trailWidth, trailHeight);
  renderer.trailTargets = first && second ? [first, second] : null;
  renderer.trailWidth = trailWidth;
  renderer.trailHeight = trailHeight;
  clearTrail(renderer);
}

function clearTrail({ gl, trailTargets }: Renderer) {
  gl.clearColor(0.5, 0.5, 0, 1);
  for (const target of trailTargets ?? []) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

// The texture matches the photo's on-screen size, so it is as sharp as the photo without
// holding a full-resolution copy in GPU memory.
function upload(photo: Photo) {
  const { renderer, source } = photo;
  if (!renderer || !source) return;
  const width = textureWidth(photo, source);
  const height = Math.max(1, Math.round((width * source.naturalHeight) / source.naturalWidth));
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const context = scratch.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  const { gl, texture } = renderer;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
  photo.textureWidth = width;
}

function resizePhoto(photo: Photo) {
  const ratio = pixelRatio();
  const width = Math.max(1, Math.round(photo.root.clientWidth * ratio));
  const height = Math.max(1, Math.round(photo.root.clientHeight * ratio));
  if (photo.canvas.width !== width) photo.canvas.width = width;
  if (photo.canvas.height !== height) photo.canvas.height = height;
  if (photo.renderer) resizeTrail(photo.renderer, photo.root.clientWidth, photo.root.clientHeight);
  if (photo.source) readFit(photo);
  if (photo.source && textureWidth(photo, photo.source) > photo.textureWidth * 1.25) upload(photo);
}

function textureWidth(photo: Photo, source: HTMLImageElement) {
  const box = { height: photo.image.offsetHeight, width: photo.image.offsetWidth, x: 0, y: 0 };
  const content = fitContent(box, source, photo);
  return Math.max(1, Math.min(source.naturalWidth, Math.ceil(content.width * pixelRatio())));
}

function pixelRatio() {
  return Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
}

function trackPointer(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  pointer = { x: event.clientX, y: event.clientY };
  wake();
}

function dropPointer(event: PointerEvent) {
  if (event.relatedTarget) return;
  pointer = null;
  lastPointer = null;
}

function wake() {
  if (animationFrame) return;
  lastTime = 0;
  animationFrame = requestAnimationFrame(tick);
}

// Strokes follow the pointer's own movement, so scrolling under a resting pointer paints nothing.
function tick(time: number) {
  const frames = (lastTime ? Math.min(time - lastTime, 100) : FRAME_MS) / FRAME_MS;
  lastTime = time;
  const decay = TRAIL_DECAY ** frames;
  const moved =
    pointer && lastPointer ? { x: pointer.x - lastPointer.x, y: pointer.y - lastPointer.y } : null;
  lastPointer = pointer;

  const draws = new Map<Photo, [Layout, number, Stroke | null]>();
  let busy = false;
  for (const photo of photos) {
    const progress =
      photo.reveal === "playing" ? Math.min((time - photo.revealStart) / REVEAL_MS, 1) : 1;
    if (photo.reveal === "playing" && progress >= 1) endReveal(photo);
    const layout = photo.visible && photo.renderer && photo.source ? measure(photo) : null;
    const stroke = layout && photo.reveal === "done" ? strokeOver(layout, moved, frames) : null;
    photo.trail *= decay;
    if (stroke) {
      const speed = Math.min(Math.hypot(stroke.velocity.x, stroke.velocity.y), 1);
      photo.trail = Math.max(photo.trail, 1 - (1 - speed) ** 3);
    }
    if (photo.trail < TRAIL_REST && photo.trail > 0) {
      photo.trail = 0;
      if (photo.renderer) clearTrail(photo.renderer);
    }
    const revealing = photo.reveal === "playing";
    if (layout && (revealing || photo.trail > 0)) {
      draws.set(photo, [layout, progress, stroke]);
    }
    busy ||= revealing || photo.trail > 0;
  }

  for (const [photo, [layout, reveal, stroke]] of draws) {
    if (!photo.renderer) continue;
    if (photo.trail > 0) paintTrail(photo.renderer, layout, stroke, decay);
    render(photo, photo.renderer, layout, reveal);
  }
  for (const photo of photos) setShown(photo, photo.reveal === "armed" || draws.has(photo));
  animationFrame = busy ? requestAnimationFrame(tick) : 0;
}

function strokeOver(layout: Layout, moved: Point | null, frames: number): Stroke | null {
  if (!pointer || !moved || (moved.x === 0 && moved.y === 0)) return null;
  const to = { x: pointer.x - layout.left, y: pointer.y - layout.top };
  const from = { x: to.x - moved.x, y: to.y - moved.y };
  const inside = (point: Point) =>
    point.x >= 0 && point.y >= 0 && point.x <= layout.width && point.y <= layout.height;
  if (!inside(to) && !inside(from)) return null;
  const scale = 1 / (BRUSH_RADIUS * frames);
  const velocity = { x: moved.x * scale, y: moved.y * scale };
  const length = Math.hypot(velocity.x, velocity.y);
  if (length > 1) {
    velocity.x /= length;
    velocity.y /= length;
  }
  return { from, to, velocity };
}

function paintTrail(renderer: Renderer, layout: Layout, stroke: Stroke | null, decay: number) {
  const { gl, trail, trailTargets } = renderer;
  if (!trailTargets) return;
  const [previous, next] = trailTargets;
  const normalize = (point: Point) => [point.x / layout.width, point.y / layout.height] as const;
  gl.useProgram(trail.program);
  gl.bindFramebuffer(gl.FRAMEBUFFER, next.framebuffer);
  gl.viewport(0, 0, renderer.trailWidth, renderer.trailHeight);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, previous.texture);
  gl.uniform1f(trail.uniforms.aspect, layout.width / layout.height);
  gl.uniform1f(trail.uniforms.decay, decay);
  gl.uniform1f(trail.uniforms.radius, BRUSH_RADIUS / layout.height);
  gl.uniform2f(trail.uniforms.from, ...normalize(stroke?.from ?? { x: -1e4, y: -1e4 }));
  gl.uniform2f(trail.uniforms.to, ...normalize(stroke?.to ?? { x: -1e4, y: -1e4 }));
  gl.uniform2f(trail.uniforms.velocity, stroke?.velocity.x ?? 0, stroke?.velocity.y ?? 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  renderer.trailTargets = [next, previous];
}

function measure(photo: Photo): Layout | null {
  const root = photo.root.getBoundingClientRect();
  const box = photo.image.getBoundingClientRect();
  if (!photo.source || root.width === 0 || box.width === 0) return null;
  const frame = {
    height: box.height,
    width: box.width,
    x: box.left - root.left,
    y: box.top - root.top,
  };
  return {
    content: fitContent(frame, photo.source, photo),
    frame,
    height: root.height,
    left: root.left,
    top: root.top,
    width: root.width,
  };
}

function fitContent(frame: Box, source: HTMLImageElement, { fit, position }: Photo): Box {
  const widthScale = frame.width / source.naturalWidth;
  const heightScale = frame.height / source.naturalHeight;
  const scale =
    fit === "cover"
      ? Math.max(widthScale, heightScale)
      : fit === "contain"
        ? Math.min(widthScale, heightScale)
        : 0;
  if (!scale) return frame;
  const width = source.naturalWidth * scale;
  const height = source.naturalHeight * scale;
  return {
    height,
    width,
    x: frame.x + offset(position[0], frame.width - width),
    y: frame.y + offset(position[1], frame.height - height),
  };
}

function offset(value: string, free: number) {
  return value.endsWith("%")
    ? (free * Number.parseFloat(value)) / 100
    : Number.parseFloat(value) || 0;
}

function render(photo: Photo, renderer: Renderer, layout: Layout, reveal: number) {
  const { gl, image, texture, trailTargets } = renderer;
  const { content, frame, height, width } = layout;
  gl.useProgram(image.program);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, trailTargets?.[0].texture ?? null);
  gl.uniform2f(image.uniforms.size, width, height);
  gl.uniform4f(image.uniforms.frame, frame.x, frame.y, frame.width, frame.height);
  gl.uniform4f(image.uniforms.content, content.x, content.y, content.width, content.height);
  gl.uniform1f(image.uniforms.reveal, reveal);
  gl.uniform2f(image.uniforms.seed, ...photo.seed);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function setShown(photo: Photo, shown: boolean) {
  if (photo.shown === shown) return;
  photo.shown = shown;
  photo.canvas.style.opacity = shown ? "1" : "0";
}
