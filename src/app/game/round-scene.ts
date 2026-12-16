import type { Avatar } from '../../../shared/types/avatar';
import { buildAvatar, release } from '../ui/avatar-scene';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { gsap } from 'gsap';

export function createRoundScene(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) return;
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const world = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000);
  camera.position.z = 800;
  const key = new T.DirectionalLight(0xfffbfa, 2.25);
  key.position.set(-3, 6, 5);
  const rim = new T.DirectionalLight(0xffccff, 2.1);
  rim.position.set(5, 3, -3);
  world.add(new T.HemisphereLight(0xfffaff, 0x9e86dc, 1.65), key, rim);
  const buddy = new T.Group(),
    token = new T.Group();
  // Keep pointer motion independent of the entrance animation on each model.
  const left = new T.Group(),
    right = new T.Group();
  left.add(buddy);
  right.add(token);
  world.add(left, right);
  let model: ReturnType<typeof buildAvatar> | undefined;
  let selected: Avatar | undefined;
  let animation: gsap.core.Timeline | undefined;
  function box(
    parent: T.Group,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0.18,
  ) {
    const mesh = new T.Mesh(
      new RoundedBoxGeometry(w, h, d, 3, r),
      new T.MeshPhongMaterial({ color, shininess: 32 }),
    );
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  const glyphs = [
    ['01110', '11011', '00011', '00110', '00100', '00000', '00100'],
    ['00001', '00011', '10110', '11100', '01000'],
    ['10001', '11011', '01110', '11011', '10001'],
    ['00100', '00100', '00100', '00100', '00000', '00100'],
  ].map((rows) => {
    const glyph = new T.Group();
    token.add(glyph);
    rows.forEach((row, y) =>
      [...row].forEach((cell, x) => {
        if (cell === '1')
          box(
            glyph,
            0xffce0a,
            (x - 2) * 1.43,
            ((rows.length - 1) / 2 - y) * 1.43,
            0,
            1.48,
            1.48,
            2.35,
            0.14,
          );
      }),
    );
    return glyph;
  });
  for (const group of [buddy, token]) {
    for (const side of [-1, 1]) {
      const sparkle = new T.Mesh(
        new T.OctahedronGeometry(0.87),
        new T.MeshPhongMaterial({ color: 0xfffaff }),
      );
      sparkle.position.set(side * 5.9, side * 3.9, 1);
      sparkle.scale.y = 1.45;
      group.add(sparkle);
    }
  }
  const draw = () => renderer.render(world, camera);
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    camera.updateProjectionMatrix();
    const size = Math.min(w * (w < 220 ? 0.36 : 0.15), h * 0.84, 258);
    buddy.scale.setScalar(size / 15);
    token.scale.copy(buddy.scale);
    left.position.x = -w / 2 + size * 0.7;
    right.position.x = -left.position.x;
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const gaze = { left: 0, right: 0, down: 0 };
  function follow(leftTurn: number, rightTurn: number, down: number) {
    gsap.to(gaze, {
      left: leftTurn,
      right: rightTurn,
      down,
      overwrite: true,
      duration: 0.42,
      ease: 'power3.out',
      onUpdate() {
        left.rotation.set(gaze.down * 0.32, gaze.left * 0.54, 0);
        right.rotation.set(gaze.down * 0.42, gaze.right * 0.62, 0);
        model?.look(gaze.left, gaze.down);
        draw();
      },
    });
  }
  function move(event: PointerEvent) {
    if (reduced.matches || event.pointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    const range = Math.max(100, rect.width * 0.24);
    follow(
      Math.tanh((x - left.position.x) / range) - 0.55,
      Math.tanh((x - right.position.x) / range) + 0.55,
      Math.tanh(y / Math.max(130, rect.height)),
    );
  }
  function reset() {
    follow(0, 0, 0);
  }
  const events = new AbortController();
  const options = { signal: events.signal };
  window.addEventListener('pointermove', move, options);
  window.addEventListener('blur', reset, options);
  document.documentElement.addEventListener('pointerleave', reset, options);
  reduced.addEventListener('change', reset, options);
  function update(mood: string, avatar: Avatar, animate = true) {
    animation?.kill();
    if (
      !model ||
      selected?.character !== avatar.character ||
      selected.accessory !== avatar.accessory
    ) {
      if (model) {
        buddy.remove(model);
        release(model);
      }
      selected = avatar;
      model = buildAvatar(avatar);
      buddy.add(model);
    }
    const win = mood === 'win',
      miss = mood === 'miss';
    model.look(gaze.left, gaze.down);
    model.mouth.rotation.z = miss ? Math.PI : 0;
    model.arms.position.y = win ? 1.6 : miss ? -0.6 : 0;
    model.position.set(0, miss ? -1.35 : -0.85, 0);
    model.scale.setScalar(1);
    model.rotation.set(miss ? 0.32 : 0, 0, 0);
    const index = miss ? 2 : mood === 'urgent' ? 3 : win ? 1 : 0;
    glyphs.forEach((g, i) => (g.visible = i === index));
    buddy.rotation.set(-0.09, 0.37, miss ? 0.16 : -0.12);
    token.rotation.set(0.07, -0.42, -0.19);
    resize();
    if (reduced.matches || !animate) return;
    animation = gsap.timeline({ onUpdate: draw });
    animation.from(token.rotation, { y: -Math.PI * 1.65, duration: 0.89, ease: 'power3.out' }, 0);
    if (win) {
      animation
        .from(model.arms.position, { y: -0.45, duration: 0.32, ease: 'back.out(2)' }, 0)
        .to(model.scale, { x: 1.08, y: 0.84, duration: 0.13, ease: 'power2.in' }, 0)
        .to(model.scale, { x: 1, y: 1, duration: 0.2, ease: 'back.out(2)' }, 0.13)
        .to(model.position, { y: 0.92, duration: 0.34, ease: 'power2.out' }, 0.13)
        .to(model.position, { y: -0.85, duration: 0.33, ease: 'power2.in' }, 0.47)
        .from(model.rotation, { y: -2 * Math.PI, duration: 0.76, ease: 'power2.inOut' }, 0.04)
        .to(model.scale, { y: 0.87, x: 1.07, duration: 0.1, repeat: 1, yoyo: true }, 0.8);
    } else if (miss) {
      animation
        .fromTo(
          model.rotation,
          { y: -0.36 },
          { y: 0.36, duration: 0.12, repeat: 3, yoyo: true, ease: 'sine.inOut' },
          0,
        )
        .to(model.rotation, { y: 0, duration: 0.19 }, 0.48)
        .from(model.rotation, { x: 0, duration: 0.46, ease: 'back.out(1.7)' }, 0.46)
        .from(model.position, { y: -0.6, duration: 0.46, ease: 'power2.out' }, 0.46)
        .from(model.arms.position, { y: 0.25, duration: 0.5 }, 0.36);
    } else {
      animation.from(buddy.rotation, { z: 0.32, y: -0.58, duration: 0.76, ease: 'back.out(2)' }, 0);
    }
  }
  function dispose() {
    events.abort();
    gsap.killTweensOf(gaze);
    observer.disconnect();
    animation?.kill();
    release(world);
    renderer.dispose();
  }
  return { update, dispose };
}
