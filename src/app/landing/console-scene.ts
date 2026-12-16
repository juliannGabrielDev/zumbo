import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { gsap } from 'gsap';
import { buildConsole } from './console-model';

export function mountConsole(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) return;
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.toneMappingExposure = 0.94;
  const scene = new T.Scene();
  const studio = new RoomEnvironment();
  const generator = new T.PMREMGenerator(renderer);
  const env = generator.fromScene(studio, 0.04);
  studio.dispose();
  generator.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.48;
  const light = new T.DirectionalLight(0xfffaff, 1.65);
  light.position.set(-3, 6, 5);
  scene.add(light);
  const rim = new T.DirectionalLight(0xff4296, 3);
  rim.position.set(-8, 1, -2);
  scene.add(rim);
  const camera = new T.PerspectiveCamera(22, 2, 1, 45);
  camera.position.z = 14;
  const { body, controls } = buildConsole();
  scene.add(body);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const draw = () => renderer.render(scene, camera);
  const resize = () => {
    const width = Math.max(1, canvas.clientWidth);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, width / 2, false);
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const rest = { x: -0.24, y: -0.065, z: -0.092 };
  body.rotation.set(rest.x, rest.y, rest.z);
  resize();
  if (!motion.matches)
    gsap.from(body.rotation, {
      x: -0.65,
      y: -1.6,
      z: 0.32,
      duration: 1.14,
      ease: 'back.out(1.35)',
      onUpdate: draw,
    });
  function tilt(x = 0, y = 0) {
    if (motion.matches) return;
    gsap.to(body.rotation, {
      x: rest.x + y * 0.38,
      y: rest.y + x * 0.52,
      z: rest.z,
      duration: 0.48,
      overwrite: true,
      ease: 'power3.out',
      onUpdate: draw,
    });
  }
  function press(x: number, y: number) {
    if (motion.matches) return;
    const ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2(x * 2, -y * 2), camera);
    const hit = ray.intersectObjects(controls, false)[0]?.object;
    if (hit)
      gsap.fromTo(
        hit.position,
        { z: hit.position.z },
        { z: hit.position.z - 0.105, repeat: 1, yoyo: true, duration: 0.12, onUpdate: draw },
      );
  }
  function dispose() {
    observer.disconnect();
    gsap.killTweensOf(body.rotation);
    body.traverse((item) => {
      if (item instanceof T.Mesh) {
        gsap.killTweensOf(item.position);
        item.geometry.dispose();
        item.material.map?.dispose();
        item.material.dispose();
      }
    });
    env.dispose();
    renderer.dispose();
  }
  return { tilt, press, dispose };
}
