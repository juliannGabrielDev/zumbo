import { studio } from '../ui/avatar-scene';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Group, Mesh, MeshStandardMaterial } from 'three';
import { gsap } from 'gsap';

export function mountCrown(canvas: HTMLCanvasElement, animate: boolean) {
  const stage = studio(canvas, () => 9);
  if (!stage) return;
  const crown = new Group();
  const gold = new MeshStandardMaterial({ color: 0xffbd04, roughness: 0.25, metalness: 0.26 });
  const ruby = new MeshStandardMaterial({ color: 0xff217c });
  function block(x: number, y: number, z: number, w: number, h: number, d: number) {
    const mesh = new Mesh(new RoundedBoxGeometry(w, h, d, 3, 0.16), z ? ruby : gold);
    mesh.position.set(x, y, z);
    crown.add(mesh);
  }
  block(0, -1, 0, 6.6, 2.45, 3);
  for (const x of [-2.5, 0, 2.5]) block(x, 0.75, 0, 1.6, x ? 1.85 : 3.15, 3);
  block(0, -0.7, 1.55, 1.16, 1.16, 0.55);
  crown.rotation.set(0.29, -0.43, 0.24);
  stage.scene.add(crown);
  stage.draw();
  const spin = animate
    ? gsap.from(crown.rotation, {
        y: -6.72,
        duration: 1.08,
        ease: 'power3.out',
        onUpdate: stage.draw,
      })
    : null;
  return () => {
    spin?.kill();
    stage.dispose();
  };
}
