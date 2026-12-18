import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { gsap } from 'gsap';
import { buildAvatar, release, studio } from '../ui/avatar-scene';
import { defaultAvatar } from '../../../shared/types/avatar';
import type { Player } from '../../../shared/types/player';

const paints = [0xffd42a, 0x43dafa, 0xff70b4];

export interface PodiumStandInput {
  rank: 1 | 2 | 3;
  featured: Player;
}

export function mountPodium(canvas: HTMLCanvasElement, standsInput: readonly PodiumStandInput[]) {
  const stage = studio(canvas, () => 100);
  if (!stage) return;
  const { scene, draw } = stage;
  const stands = standsInput.map(({ rank, featured }, i) => {
    const group = new T.Group();
    const place = Math.min(Math.max(rank, 1), 3) - 1;
    const paint = paints[place];
    const block = new T.Mesh(
      new RoundedBoxGeometry(27, 1, 15, 5, 0.22),
      new T.MeshStandardMaterial({ color: paint, roughness: 0.25 }),
    );
    const cap = new T.Mesh(
      new RoundedBoxGeometry(28, 2.2, 16, 5, 0.85),
      new T.MeshStandardMaterial({ color: paint, roughness: 0.27 }),
    );
    const model = buildAvatar(featured.avatar ?? defaultAvatar(featured.nickname));
    const shadow = new T.Mesh(
      new T.CircleGeometry(1, 48),
      new T.MeshBasicMaterial({ color: 0x361729, transparent: true, opacity: 0.19 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    const platform = new T.Group();
    platform.add(block, cap, shadow);
    platform.rotation.x = 0.16;
    group.add(platform, model);
    scene.add(group);
    const offset = standsInput.length === 3 ? [0, -1, 1][i] : standsInput.length === 2 ? i - 0.5 : 0;
    group.position.x = offset * 30;
    model.rotation.set(0.11, -offset * 0.36 - 0.07, offset * 0.085);
    return { rank, group, model, cap, block, shadow, place, offset };
  });
  function layout() {
    const height = (100 * canvas.clientHeight) / canvas.clientWidth;
    const base = -height / 2;
    for (const { group, model, block, shadow, place } of stands) {
      const h = height * [0.43, 0.32, 0.23][place];
      const scale = Math.min(1.94, height * 0.033) * (place === 0 ? 1.08 : 0.94);
      group.position.y = base + h;
      block.scale.y = h + 4;
      block.position.y = -(h + 4) / 2;
      shadow.position.set(0, 1.14, 0);
      shadow.scale.set(5 * scale, 2.9 * scale, 1);
      model.scale.setScalar(scale);
      model.position.y = scale * 4.56 + 1.35;
    }
    draw();
  }
  const observer = new ResizeObserver(layout);
  observer.observe(canvas);
  layout();
  const pieces = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1.9),
    new T.MeshBasicMaterial({ side: T.DoubleSide }),
    190,
  );
  pieces.frustumCulled = false;
  pieces.visible = false;
  scene.add(pieces);
  const palette = [0xff258a, 0xffcc00, 0x00bbff, 0x9440ff, 0x21d59e, 0xff6f23];
  const flight = Array.from({ length: pieces.count }, (_, i) => {
    pieces.setColorAt(i, new T.Color(palette[i % palette.length]));
    return {
      side: i % 2 ? 1 : -1,
      delay: Math.random() * 0.65,
      vx: 8 + Math.random() * 23,
      vy: 1.15 + Math.random() * 0.55,
      spin: Math.random() * 12 + 3,
      size: 0.44 + Math.random() * 0.9,
    };
  });
  const dummy = new T.Object3D();
  const look = { x: 0, y: 0 };
  function aim(x: number, y: number) {
    if (reduced.matches) return;
    gsap.to(look, {
      x,
      y,
      duration: 0.4,
      ease: 'power2.out',
      overwrite: true,
      onUpdate() {
        for (const { model, group } of stands) {
          model.rotation.y = -group.position.x * 0.012 - 0.07 + look.x * 0.36;
          model.rotation.x = 0.11 + look.y * 0.19;
        }
        draw();
      },
    });
  }
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    aim(
      Math.tanh(((event.clientX - rect.left - rect.width / 2) * 2) / rect.width),
      Math.tanh(((event.clientY - rect.top - rect.height / 2) * 2) / rect.height),
    );
  }
  const events = new AbortController();
  window.addEventListener('pointermove', move, { signal: events.signal });
  document.documentElement.addEventListener('pointerleave', () => aim(0, 0), {
    signal: events.signal,
  });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let timeline: gsap.core.Timeline | undefined;
  function celebrate() {
    timeline?.kill();
    layout();
    pieces.visible = !reduced.matches;
    if (reduced.matches) {
      draw();
      return;
    }
    const timer = { seconds: 0 };
    timeline = gsap.timeline({ onUpdate: draw });
    for (const { model, place } of stands) {
      const rest = model.scale.y * 4.56 + 1.35;
      timeline.fromTo(
        model.position,
        { y: rest + 6 },
        { y: rest, duration: 0.72, ease: 'bounce.out' },
        (2 - place) * 0.22,
      );
    }
    timeline.to(
      timer,
      {
        seconds: 4,
        duration: 4,
        ease: 'none',
        onUpdate() {
          const h = (canvas.clientHeight / canvas.clientWidth) * 100;
          flight.forEach((p, i) => {
            const t = timer.seconds - p.delay;
            dummy.position.set(
              p.side * (49 - p.vx * t) + Math.sin(t * 6 + i) * 1.8,
              h * (-0.47 + p.vy * t - 0.64 * t * t),
              i % 4 === 0 ? 20 : -20,
            );
            dummy.rotation.set(t * p.spin, i + t * 4, t * 3 + i);
            dummy.scale.setScalar(t < 0 ? 0 : p.size);
            dummy.updateMatrix();
            pieces.setMatrixAt(i, dummy.matrix);
          });
          pieces.instanceMatrix.needsUpdate = true;
        },
        onComplete() {
          pieces.visible = false;
          draw();
        },
      },
      0.36,
    );
  }
  function setFeatured(rank: 1 | 2 | 3, player: Player) {
    const stand = stands.find((s) => s.rank === rank);
    if (!stand) return;
    stand.group.remove(stand.model);
    release(stand.model);
    const nextModel = buildAvatar(player.avatar ?? defaultAvatar(player.nickname));
    nextModel.rotation.set(0.11, -stand.offset * 0.36 - 0.07 + look.x * 0.36, stand.offset * 0.085);
    stand.model = nextModel;
    stand.group.add(nextModel);
    layout();
  }
  celebrate();
  return {
    celebrate,
    setFeatured,
    dispose() {
      timeline?.kill();
      events.abort();
      gsap.killTweensOf(look);
      observer.disconnect();
      pieces.dispose();
      stage.dispose();
    },
  };
}
