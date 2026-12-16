import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { gsap } from 'gsap';
import type { Avatar } from '../../../shared/types/avatar';
import { avatarParts } from './avatar-parts';

class AvatarModel extends T.Group {
  readonly eyes = new T.Group();
  readonly arms = new T.Group();
  readonly mouth = new T.Group();
  constructor() {
    super();
    this.mouth.position.y = -1.35;
    this.add(this.eyes, this.arms, this.mouth);
  }
  look(x: number, down: number) {
    this.eyes.position.set(x * 0.44, -down * 0.38, 0);
  }
}

export function buildAvatar(avatar: Avatar) {
  const model = new AvatarModel();
  const paints = new Map<string, T.MeshStandardMaterial>();
  for (const part of avatarParts(avatar)) {
    const { w, h, d, color, x, y, z } = part;
    const radius = Math.min(w, h, d) * 0.21;
    const material =
      paints.get(color) ??
      new T.MeshStandardMaterial({
        color,
        roughness: 0.34,
        metalness: color === '#ffca14' ? 0.26 : 0.03,
      });
    paints.set(color, material);
    const mesh = new T.Mesh(new RoundedBoxGeometry(w, h, d, 3, radius), material);
    const parent = part.joint === 'body' ? model : model[part.joint];
    mesh.position.set(x, y - parent.position.y, z);
    parent.add(mesh);
  }
  return model;
}

export function release(root: T.Object3D) {
  const materials = new Set<T.Material>();
  root.traverse((part) => {
    if (part instanceof T.Mesh) {
      part.geometry.dispose();
      materials.add(part.material);
    }
  });
  materials.forEach((material) => material.dispose());
}

export function studio(
  canvas: HTMLCanvasElement,
  frame: (width: number, height: number) => number,
) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) return;
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  camera.position.z = 110;
  const key = new T.DirectionalLight(0xfff2e8, 2.15);
  key.position.set(-4, 6, 5);
  const rim = new T.DirectionalLight(0xb6efff, 3.5);
  rim.position.set(4, 2, -4);
  scene.add(new T.HemisphereLight(0xfffaff, 0xe8bcff, 1.65), key, rim);
  const draw = () => renderer.render(scene, camera);
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const width = frame(w, h);
    renderer.setSize(w, h, false);
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = (width * h) / w / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function dispose() {
    observer.disconnect();
    release(scene);
    renderer.dispose();
  }
  return { scene, draw, dispose };
}

export function previewAvatar(canvas: HTMLCanvasElement) {
  const stage = studio(canvas, (w, h) => Math.max(17, (16 * w) / h));
  if (!stage) return;
  const { scene, draw } = stage;
  const pivot = new T.Group();
  scene.add(pivot);
  let current: AvatarModel | undefined;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const events = new AbortController();
  const gaze = { x: 0, y: 0 };
  function pose() {
    pivot.rotation.set(gaze.y * 0.35, gaze.x * 0.72, 0);
    current?.look(gaze.x, gaze.y);
    draw();
  }
  function follow(x: number, y: number) {
    gsap.to(gaze, { x, y, duration: 0.36, ease: 'power3.out', overwrite: true, onUpdate: pose });
  }
  function reset() {
    follow(0, 0);
  }
  const options = { signal: events.signal };
  window.addEventListener(
    'pointermove',
    (event) => {
      if (reduced.matches || event.pointerType === 'touch') return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      follow(
        Math.tanh((event.clientX - rect.left - rect.width / 2) / (rect.width * 0.38)),
        Math.tanh((event.clientY - rect.top - rect.height / 2) / (rect.height * 0.68)),
      );
    },
    options,
  );
  document.documentElement.addEventListener('pointerleave', reset, options);
  window.addEventListener('blur', reset, options);
  reduced.addEventListener(
    'change',
    () => {
      gsap.killTweensOf(gaze);
      gaze.x = gaze.y = 0;
      pose();
    },
    options,
  );
  function show(avatar: Avatar) {
    if (current) {
      gsap.killTweensOf(current.rotation);
      pivot.remove(current);
      release(current);
    }
    const model = buildAvatar(avatar);
    current = model;
    model.rotation.set(0.05, -0.08, -0.07);
    model.position.y = -0.85;
    pivot.add(model);
    pose();
    if (!reduced.matches)
      gsap.from(model.rotation, {
        y: 0.73,
        z: 0.17,
        duration: 0.54,
        ease: 'back.out(1.9)',
        onUpdate: draw,
      });
  }
  return {
    show,
    dispose() {
      events.abort();
      gsap.killTweensOf(gaze);
      if (current) gsap.killTweensOf(current.rotation);
      stage.dispose();
    },
  };
}
