import * as T from 'three';
import { gsap } from 'gsap';

export function mountFlame(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) return;
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setSize(144, 174, false);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-2, 2, 2.42, -2.42, 0.1, 30);
  camera.position.z = 10;
  const light = new T.DirectionalLight(0xfff6d2, 2.2);
  light.position.set(-3, 5, 6);
  scene.add(light, new T.HemisphereLight(0xfff3b0, 0xff623c, 1.7));
  const fire = new T.Group();
  scene.add(fire);
  const contour = new T.Shape();
  contour.moveTo(-0.15, 1.83);
  contour.bezierCurveTo(0.14, 0.8, -0.85, 0.48, -0.87, -0.32);
  contour.quadraticCurveTo(-1.15, -0.18, -1.18, 0.33);
  contour.bezierCurveTo(-2, -1.21, -0.93, -1.77, 0, -1.77);
  contour.bezierCurveTo(1.13, -1.77, 1.82, -0.65, 1.06, 0.5);
  contour.quadraticCurveTo(1.04, 0.04, 0.77, -0.09);
  contour.bezierCurveTo(0.86, 0.87, 0.5, 1.18, -0.15, 1.83);
  const shape = new T.ExtrudeGeometry(contour, {
    depth: 0.36,
    bevelThickness: 0.17,
    bevelSize: 0.13,
    bevelSegments: 6,
    curveSegments: 16,
  });
  const outer = new T.Mesh(
    shape,
    new T.MeshPhongMaterial({ color: 0xff5010, emissive: 0x8a1300, shininess: 54 }),
  );
  const core = new T.Mesh(shape, new T.MeshPhongMaterial({ color: 0xffde39, emissive: 0xff9d13 }));
  core.position.set(0, -0.8, 0.58);
  core.scale.set(0.52, 0.53, 0.68);
  fire.add(outer, core);
  fire.rotation.y = -0.24;
  const draw = () => renderer.render(scene, camera);
  draw();
  const media = gsap.matchMedia();
  media.add('(prefers-reduced-motion: no-preference)', () => {
    gsap
      .timeline({ onUpdate: draw })
      .from(fire.scale, { x: 0.4, y: 0.2, duration: 0.5, ease: 'back.out(2)' })
      .to(fire.rotation, {
        y: 0.27,
        z: -0.1,
        repeat: 5,
        yoyo: true,
        duration: 0.5,
        ease: 'sine.inOut',
      })
      .to(core.scale, { y: 0.69, repeat: 9, yoyo: true, duration: 0.3 }, 0.5);
  });
  return () => {
    media.revert();
    shape.dispose();
    outer.material.dispose();
    core.material.dispose();
    renderer.dispose();
  };
}
