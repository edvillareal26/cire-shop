"use client";

import { cn } from "cn";
import { type ReactNode, useEffect, useRef } from "react";

interface RevealBrushProps {
  children: ReactNode;
  className?: string;
}

const HOVER_QUERY = "(hover: hover) and (pointer: fine)";
const HANDOFF_MS = 300;
const LASH_GROW_MS = 220;
const LASH_LIFE_MS = 1200;
const LASH_LIMIT = 500;
const LASH_OPACITY = 0.85;
const LASH_RGB = [22, 17, 14];
const LASH_SPACING = 5;
const LASH_STEPS = 8;
const LASH_WIDTH = 1.6;
const MAX_PIXEL_RATIO = 2;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const REVEAL_LASH_GAP = 6;
const REVEAL_MS = 1800;
const REVEAL_ROW = 40;
const REVEAL_RATIO = 0.15;
const REVEAL_WAIT_MS = 2500;

const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const IMAGE_SHADER = `#version 300 es
precision highp float;
uniform vec4 uContent;
uniform vec4 uFrame;
uniform float uReveal;
uniform vec2 uSeed;
uniform vec2 uSize;
uniform sampler2D uTexture;
in vec2 vUv;
out vec4 color;

const float GAP = ${REVEAL_LASH_GAP.toFixed(1)};
const vec3 INK = vec3(${LASH_RGB.map((channel) => (channel / 255).toFixed(3)).join(", ")});

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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
  vec4 texel = texture(uTexture, clamp((source - uContent.xy) / uContent.zw, 0.0, 1.0));

  // Rows of lashes hang from each row's top edge, grow down as ink, then widen into the photo.
  vec2 at = local * uFrame.zw;
  float rows = max(round(uFrame.w / ${REVEAL_ROW.toFixed(1)}), 1.0);
  float rowHeight = uFrame.w / rows;
  float row = min(floor(at.y / rowHeight), rows - 1.0);
  float ink = 0.0;
  float photo = 0.0;
  for (int back = 0; back < 2; back++) {
    float r = row - float(back);
    if (r < 0.0) continue;
    float top = r * rowHeight;
    float side = hash(vec2(r, 3.1) + uSeed) < 0.5 ? -1.0 : 1.0;
    float rowDelay = 0.6 * r / max(rows - 1.0, 1.0);
    float guess = clamp((at.y - top) / (1.35 * rowHeight), 0.0, 1.0);
    float nearest = floor((at.x - side * 0.47 * rowHeight * guess * guess) / GAP);
    for (int i = -4; i <= 4; i++) {
      float k = nearest + float(i);
      vec2 id = vec2(k, r) + uSeed;
      float reach = rowHeight * (1.05 + 0.6 * hash(id));
      float t = (at.y - top) / reach;
      float grow = 1.0 - pow(1.0 - clamp((uReveal - rowDelay - 0.1 * hash(id + 7.1)) / 0.28, 0.0, 1.0), 3.0);
      if (t < 0.0 || t > grow) continue;
      float curl = side * reach * (0.25 + 0.2 * hash(id + 3.7));
      float x = (k + 0.5 + 0.6 * (hash(id + 1.3) - 0.5)) * GAP + curl * t * t;
      float slope = 2.0 * curl * t / reach;
      float wet = smoothstep(0.6, 1.0, grow);
      float thin = ${(LASH_WIDTH / 2).toFixed(2)} * (1.0 - t / grow) + 0.2;
      float wide = thin + GAP * 0.65 * wet;
      float d = abs(at.x - x) / sqrt(1.0 + slope * slope);
      ink = max(ink, (1.0 - smoothstep(thin - 0.6, thin + 0.6, d)) * (1.0 - wet));
      photo = max(photo, (1.0 - smoothstep(wide - 0.6, wide + 0.6, d)) * wet);
    }
  }
  // Whatever the strands leave uncovered fades in as each row finishes.
  float rowDone = clamp((uReveal - 0.6 * row / max(rows - 1.0, 1.0)) / 0.4, 0.0, 1.0);
  photo = max(photo, smoothstep(0.85, 1.0, rowDone));
  ink *= ${LASH_OPACITY.toFixed(2)};
  color = texel * photo * (1.0 - ink) + vec4(INK, 1.0) * ink;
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
  width: number;
}

interface Point {
  x: number;
  y: number;
}

interface Lash {
  born: number;
  curl: number;
  length: number;
  normal: Point;
  root: Point;
  tangent: Point;
}

interface Gpu {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  image: Program<"content" | "frame" | "reveal" | "seed" | "size" | "texture">;
}

interface Program<Name extends string> {
  program: WebGLProgram;
  uniforms: Record<Name, WebGLUniformLocation | null>;
}

interface Photo {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  disposed: boolean;
  fit: string;
  image: HTMLImageElement;
  lashCount: number;
  lashes: Lash[];
  loadStarted: boolean;
  near: boolean;
  position: [string, string];
  reveal: "armed" | "done" | "pending" | "playing" | "settling";
  revealQueued: boolean;
  revealStart: number;
  root: HTMLElement;
  seed: [number, number];
  shown: boolean;
  source: HTMLImageElement | null;
  sourceUrl: string;
  texture: WebGLTexture | null;
  textureWidth: number;
  travel: number;
  visible: boolean;
}

const photos = new Set<Photo>();
let animationFrame = 0;
// One WebGL context serves every photo, since browsers cap a page at about 16.
let gpu: Gpu | null | undefined;
let lastPointer: Point | null = null;
let pointer: Point | null = null;

/** Reveals the photo inside as rows of lashes filling in from top to bottom each time its page is shown, and draws fading lashes along a moving pointer. */
export function RevealBrush({ children, className }: RevealBrushProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const image = root.querySelector("img");
    const canvas = root.lastElementChild;
    if (
      !image ||
      !(canvas instanceof HTMLCanvasElement) ||
      window.matchMedia(REDUCED_MOTION_QUERY).matches
    ) {
      root.dataset.reveal = "off";
      return;
    }
    const hidden = getComputedStyle(image).opacity === "0";
    if (hidden) image.style.opacity = "0";
    root.dataset.reveal = "live";
    return trackPhoto(root, image, canvas, hidden);
  }, []);

  // Photos start hidden so one already on screen can reveal without a flash; the fallback shows any that script never takes over.
  return (
    <div
      className={cn(
        "relative motion-safe:data-[reveal=waiting]:[&_img]:animate-reveal-fallback motion-safe:data-[reveal=waiting]:[&_img]:opacity-0",
        className,
      )}
      data-reveal="waiting"
      ref={ref}
    >
      {children}
      <canvas aria-hidden className="pointer-events-none absolute inset-0 size-full opacity-0" />
    </div>
  );
}

function trackPhoto(
  root: HTMLElement,
  image: HTMLImageElement,
  canvas: HTMLCanvasElement,
  startHidden: boolean,
) {
  const photo: Photo = {
    canvas,
    context: null,
    disposed: false,
    fit: "fill",
    image,
    lashCount: 0,
    lashes: [],
    loadStarted: false,
    near: false,
    position: ["50%", "50%"],
    reveal: "pending",
    revealQueued: false,
    revealStart: 0,
    root,
    seed: [Math.random() * 100, Math.random() * 100],
    shown: false,
    source: null,
    sourceUrl: "",
    texture: null,
    textureWidth: 0,
    travel: 0,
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
      if (photo.near) requestLoad(photo);
      else if (photo.reveal !== "playing") unloadPhoto(photo);
    },
    { rootMargin: "50% 0px" },
  );
  // A photo the page has already shown stays put; a hidden one reveals once it is in view.
  const view = new IntersectionObserver(
    ([entry]) => {
      if (!entry) return;
      photo.visible = entry.isIntersecting;
      if (photo.reveal === "pending") {
        if (entry.isIntersecting && !startHidden) photo.reveal = "done";
        else armReveal(photo);
      }
      if (photo.reveal === "armed" && entry.intersectionRatio >= REVEAL_RATIO) queueReveal(photo);
      requestLoad(photo);
    },
    { threshold: [0, REVEAL_RATIO] },
  );
  // A <picture> can swap to another source on resize; the texture follows it.
  const swap = () => {
    if (photo.texture && currentUrl(photo.image) !== photo.sourceUrl) void refreshSource(photo);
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
    // Next.js keeps a page it navigates away from and shows it again on return, so the photo hides here to reveal again then.
    root.dataset.reveal = "waiting";
    endReveal(photo);
    unloadPhoto(photo);
    photo.lashes = [];
    setShown(photo, false);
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
    if (photo.reveal === "armed") endReveal(photo);
  }, REVEAL_WAIT_MS);
}

function startReveal(photo: Photo) {
  if (photo.reveal !== "armed" || !photo.texture) return;
  photo.reveal = "playing";
  photo.revealStart = performance.now();
  wake();
}

// The photo returns beneath a finished frame, and the canvas fades only once the photo can be painted, so a large photo never flashes.
function settleReveal(photo: Photo) {
  photo.reveal = "settling";
  const drawn = photo.visible && renderReveal(photo, 1);
  photo.image.style.opacity = "";
  if (!drawn) {
    endReveal(photo);
    return;
  }
  const finish = () => requestAnimationFrame(() => requestAnimationFrame(() => endReveal(photo)));
  photo.image.decode().then(finish, finish);
}

function endReveal(photo: Photo) {
  if (photo.reveal === "done") return;
  const fade = photo.reveal === "settling" ? HANDOFF_MS : 0;
  photo.reveal = "done";
  photo.image.style.opacity = "";
  unloadPhoto(photo);
  setShown(photo, photo.lashes.length > 0, fade);
}

// WebGL only plays reveals, so only a photo waiting for one loads a texture.
function requestLoad(photo: Photo) {
  if (photo.loadStarted || !photo.near || photo.reveal !== "armed") return;
  photo.loadStarted = true;
  void loadPhoto(photo);
}

async function loadPhoto(photo: Photo) {
  try {
    const source =
      photo.source && photo.sourceUrl === currentUrl(photo.image)
        ? photo.source
        : await loadSource(photo.image);
    if (photo.disposed || !photo.loadStarted || photo.texture) return;
    photo.source = source;
    photo.sourceUrl = currentUrl(photo.image);
    readFit(photo);
    photo.texture = createTexture();
    if (!photo.texture) throw new Error("WebGL2 is unavailable.");
    resizePhoto(photo);
    upload(photo);
    if (photo.revealQueued) startReveal(photo);
  } catch {
    endReveal(photo);
  }
}

// A photo far off screen gives its texture back and loads again on its way into range.
function unloadPhoto(photo: Photo) {
  photo.loadStarted = false;
  photo.textureWidth = 0;
  if (photo.texture) gpu?.gl.deleteTexture(photo.texture);
  photo.texture = null;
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

function createTexture(): WebGLTexture | null {
  if (gpu === undefined) gpu = createGpu();
  if (!gpu) return null;
  const { gl } = gpu;
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function createGpu(): Gpu | null {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const image = createProgram(gl, IMAGE_SHADER, [
    "content",
    "frame",
    "reveal",
    "seed",
    "size",
    "texture",
  ]);
  if (!image) return null;

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.useProgram(image.program);
  gl.uniform1i(image.uniforms.texture, 0);

  canvas.addEventListener(
    "webglcontextlost",
    () => {
      gpu = null;
      for (const photo of photos) {
        photo.texture = null;
        endReveal(photo);
        setShown(photo, photo.lashes.length > 0);
      }
    },
    { once: true },
  );
  return { canvas, gl, image };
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

// The texture matches the photo's on-screen size, so it is as sharp as the photo without
// holding a full-resolution copy in GPU memory.
function upload(photo: Photo) {
  const { source, texture } = photo;
  if (!gpu || !texture || !source) return;
  const width = textureWidth(photo, source);
  const height = Math.max(1, Math.round((width * source.naturalHeight) / source.naturalWidth));
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const context = scratch.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, width, height);
  const { gl } = gpu;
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
  if (!photo.source) return;
  readFit(photo);
  if (textureWidth(photo, photo.source) > photo.textureWidth * 1.25) upload(photo);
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
  animationFrame = requestAnimationFrame(tick);
}

// Lashes follow the pointer's own movement, so scrolling under a resting pointer draws nothing.
function tick(time: number) {
  const moved =
    pointer && lastPointer ? { x: pointer.x - lastPointer.x, y: pointer.y - lastPointer.y } : null;
  lastPointer = pointer;

  let busy = false;
  for (const photo of photos) {
    if (photo.reveal === "playing") {
      const progress = (time - photo.revealStart) / REVEAL_MS;
      if (progress < 1) {
        busy = true;
        setShown(photo, photo.visible && renderReveal(photo, progress));
      } else {
        settleReveal(photo);
      }
      continue;
    }
    if (photo.reveal === "settling") continue;
    if (photo.reveal === "done") {
      if (photo.visible && moved) growLashes(photo, moved, time);
      const alive = photo.lashes.findIndex((lash) => time - lash.born < LASH_LIFE_MS);
      photo.lashes.splice(0, alive === -1 ? photo.lashes.length : alive);
      if (photo.lashes.length > 0) {
        busy = true;
        drawLashes(photo, time);
      }
    }
    setShown(photo, photo.reveal === "armed" || photo.lashes.length > 0);
  }
  animationFrame = busy ? requestAnimationFrame(tick) : 0;
}

// Lashes rise from the path like an upper lash line whichever way the pointer moves.
function growLashes(photo: Photo, moved: Point, time: number) {
  const distance = Math.hypot(moved.x, moved.y);
  if (!pointer || distance === 0) return;
  const box = photo.root.getBoundingClientRect();
  const to = { x: pointer.x - box.left, y: pointer.y - box.top };
  const from = { x: to.x - moved.x, y: to.y - moved.y };
  const inside = (point: Point) =>
    point.x >= 0 && point.y >= 0 && point.x <= box.width && point.y <= box.height;
  if (!inside(to) && !inside(from)) {
    photo.travel = 0;
    return;
  }
  const tangent = { x: moved.x / distance, y: moved.y / distance };
  const up = tangent.x > 0 || (tangent.x === 0 && tangent.y < 0) ? 1 : -1;
  const normal = { x: tangent.y * up, y: -tangent.x * up };
  let next = LASH_SPACING - photo.travel;
  for (; next <= distance; next += LASH_SPACING) {
    // Lengths rise and fall along the stroke like a lash map.
    const length = 14 + 10 * (0.5 + 0.5 * Math.sin(photo.lashCount++ * 0.35)) + Math.random() * 5;
    const lean = 0.2 + (Math.random() - 0.5) * 0.3;
    const drift = (Math.random() - 0.5) * 2;
    const direction = { x: normal.x + tangent.x * lean, y: normal.y + tangent.y * lean };
    const size = Math.hypot(direction.x, direction.y);
    photo.lashes.push({
      born: time,
      curl: length * (0.3 + Math.random() * 0.15),
      length,
      normal: { x: direction.x / size, y: direction.y / size },
      root: {
        x: from.x + tangent.x * next + normal.x * drift,
        y: from.y + tangent.y * next + normal.y * drift,
      },
      tangent,
    });
  }
  photo.travel = distance - (next - LASH_SPACING);
  if (photo.lashes.length > LASH_LIMIT) photo.lashes.splice(0, photo.lashes.length - LASH_LIMIT);
}

function drawLashes(photo: Photo, time: number) {
  photo.context ??= photo.canvas.getContext("2d");
  const { canvas, context } = photo;
  if (!context) return;
  const ratio = pixelRatio();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = `rgb(${LASH_RGB.join(" ")})`;
  for (const lash of photo.lashes) {
    const age = time - lash.born;
    const grow = 1 - (1 - Math.min(age / LASH_GROW_MS, 1)) ** 3;
    const fade = Math.min(Math.max((age / LASH_LIFE_MS - 0.35) / 0.65, 0), 1);
    context.globalAlpha = LASH_OPACITY * (1 - fade * fade * (3 - 2 * fade));
    traceLash(context, lash, grow);
    context.fill();
  }
  context.globalAlpha = 1;
}

// Outlines a curve from the root, out along one side and back along the other, tapering to the tip.
function traceLash(context: CanvasRenderingContext2D, lash: Lash, grow: number) {
  const reach = lash.length * grow;
  const bend = lash.curl * grow;
  const controlX = lash.normal.x * reach * 0.6;
  const controlY = lash.normal.y * reach * 0.6;
  const tipX = lash.normal.x * reach + lash.tangent.x * bend;
  const tipY = lash.normal.y * reach + lash.tangent.y * bend;
  context.beginPath();
  for (let step = 0; step <= LASH_STEPS * 2 + 1; step++) {
    const forward = step <= LASH_STEPS;
    const s = (forward ? step : LASH_STEPS * 2 + 1 - step) / LASH_STEPS;
    const x = 2 * (1 - s) * s * controlX + s * s * tipX;
    const y = 2 * (1 - s) * s * controlY + s * s * tipY;
    const dx = 2 * (1 - s) * controlX + 2 * s * (tipX - controlX);
    const dy = 2 * (1 - s) * controlY + 2 * s * (tipY - controlY);
    const half =
      ((forward ? 1 : -1) * (LASH_WIDTH * 0.5 * (1 - s) + 0.15)) / (Math.hypot(dx, dy) || 1);
    const pointX = lash.root.x + x - dy * half;
    const pointY = lash.root.y + y + dx * half;
    if (step === 0) context.moveTo(pointX, pointY);
    else context.lineTo(pointX, pointY);
  }
  context.closePath();
}

function measure(photo: Photo, source: HTMLImageElement): Layout | null {
  const root = photo.root.getBoundingClientRect();
  const box = photo.image.getBoundingClientRect();
  if (root.width === 0 || box.width === 0) return null;
  const frame = {
    height: box.height,
    width: box.width,
    x: box.left - root.left,
    y: box.top - root.top,
  };
  return {
    content: fitContent(frame, source, photo),
    frame,
    height: root.height,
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

// Each photo draws into the shared canvas's bottom-left corner, the bottom rows of its image, then copies them.
function renderReveal(photo: Photo, reveal: number) {
  photo.context ??= photo.canvas.getContext("2d");
  const { canvas: target, context, source, texture } = photo;
  const layout = gpu && source ? measure(photo, source) : null;
  if (!gpu || !context || !texture || !layout) return false;
  const { canvas, gl, image } = gpu;
  const { content, frame, height, width } = layout;
  if (canvas.width < target.width) canvas.width = target.width;
  if (canvas.height < target.height) canvas.height = target.height;
  gl.useProgram(image.program);
  gl.viewport(0, 0, target.width, target.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.uniform2f(image.uniforms.size, width, height);
  gl.uniform4f(image.uniforms.frame, frame.x, frame.y, frame.width, frame.height);
  gl.uniform4f(image.uniforms.content, content.x, content.y, content.width, content.height);
  gl.uniform1f(image.uniforms.reveal, reveal);
  gl.uniform2f(image.uniforms.seed, ...photo.seed);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(
    canvas,
    0,
    canvas.height - target.height,
    target.width,
    target.height,
    0,
    0,
    target.width,
    target.height,
  );
  return true;
}

function setShown(photo: Photo, shown: boolean, fadeMs = 0) {
  if (photo.shown === shown) return;
  photo.shown = shown;
  photo.canvas.style.transition = fadeMs ? `opacity ${fadeMs}ms` : "";
  photo.canvas.style.opacity = shown ? "1" : "0";
}
