import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

function texture(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

function titleScreen() {
  return texture(1024, 512, (c) => {
    const background = c.createLinearGradient(0, 0, 400, 512);
    background.addColorStop(0, '#2b2435');
    background.addColorStop(1, '#050611');
    c.fillStyle = background;
    c.fillRect(0, 0, 1024, 512);
    const colors = ['#ff359d', '#ffde24', '#14f9c6', '#bb64ff', '#ff7931'];
    const letters = [
      [31, 31, 3, 6, 12, 31, 31],
      [27, 27, 27, 27, 27, 31, 14],
      [17, 27, 31, 31, 21, 17, 17],
      [30, 31, 27, 30, 27, 31, 30],
      [14, 31, 27, 27, 27, 31, 14],
    ];
    c.save();
    c.translate(105, 133);
    c.transform(1, 0, -0.12, 0.87, 0, 0);
    for (const [offset, pad, color] of [
      [14, 10, 'white'],
      [14, 5, '#341341'],
      [0, 5, '#fff'],
      [0, 0, ''],
    ] as const) {
      letters.forEach((rows, i) =>
        rows.forEach((bits, y) => {
          for (let x = 0; x < 5; x++)
            if (bits & (16 >> x)) {
              c.fillStyle = color || colors[i];
              c.fillRect(i * 173 + x * 29 - pad, y * 29 + offset - pad, 29 + 2 * pad, 29 + 2 * pad);
            }
        }),
      );
    }
    c.restore();
    for (let i = 0; i < 16; i++) {
      const x = 45 + ((i * 193) % 920),
        y = i % 2 ? 38 + i * 3 : 427 - i * 4;
      if (y > 350 && x > 320 && x < 700) continue;
      c.fillStyle = colors[i % 5];
      c.fillRect(x, y, 15, 15);
      if (i % 3 === 0) {
        c.fillRect(x - 13, y, 41, 15);
        c.fillRect(x, y - 13, 15, 41);
      }
    }
    c.fillStyle = 'white';
    c.textAlign = 'center';
    c.font = 'bold 45px monospace';
    c.fillText('▶ START', 512, 426);
  });
}

export function buildConsole() {
  const body = new T.Group();
  const controls: T.Mesh[] = [];
  const white = new T.MeshStandardMaterial({ color: 0xfffaff, roughness: 0.29 });
  const dark = new T.MeshStandardMaterial({ color: 0x141527, roughness: 0.36 });
  const shell = new T.MeshPhysicalMaterial({
    color: 0x00c6f6,
    roughness: 0.31,
    clearcoat: 0.38,
    clearcoatRoughness: 0.27,
  });
  function mesh(geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) {
    const item = new T.Mesh(geometry, material);
    item.position.set(x, y, z);
    body.add(item);
    return item;
  }
  function box(
    w: number,
    h: number,
    d: number,
    r: number,
    m: T.Material,
    x: number,
    y: number,
    z: number,
  ) {
    return mesh(new RoundedBoxGeometry(w, h, d, 5, r), m, x, y, z);
  }
  function disk(x: number, y: number, z: number, r: number, h: number, m: T.Material) {
    const item = mesh(new T.CylinderGeometry(r * 0.95, r, h, 48), m, x, y, z);
    item.rotation.x = Math.PI / 2;
    return item;
  }
  box(10, 3.9, 0.84, 0.42, dark, 0, 0, -0.19);
  box(10.04, 3.92, 0.68, 0.34, shell, 0, 0, 0.14);
  box(6.34, 3.6, 0.16, 0.078, dark, 0, 0, 0.47);
  mesh(
    new T.PlaneGeometry(6.14, 3.36),
    new T.MeshPhysicalMaterial({
      map: titleScreen(),
      roughness: 0.34,
      specularIntensity: 0.14,
      clearcoat: 0.012,
      clearcoatRoughness: 0.33,
      envMapIntensity: 0.19,
    }),
    0,
    0,
    0.558,
  );
  for (const side of [-1, 1]) {
    box(0.95, 0.22, 0.42, 0.1, white, side * 3.91, 1.96, -0.1);
    const x = side * 4,
      y = -side * 0.97;
    disk(x, y, 0.49, 0.49, 0.07, dark);
    disk(x, y, 0.62, 0.26, 0.25, white);
    const stick = disk(x, y, 0.79, 0.425, 0.2, white);
    controls.push(stick);
    mesh(new T.TorusGeometry(0.37, 0.048, 10, 48), white, x, y, 0.885);
    for (let i = 0; i < 6; i++)
      disk(
        x + ((i % 3) - 1) * 0.16,
        -side * 0.22 + Math.floor(i / 3) * 0.13,
        0.488,
        0.046,
        0.022,
        dark,
      );
  }
  for (const [w, h] of [
    [1.24, 0.42],
    [0.42, 1.24],
  ]) {
    box(w + 0.07, h + 0.07, 0.08, 0.04, dark, -4, -0.87, 0.49);
    controls.push(box(w, h, 0.26, 0.075, white, -4, -0.87, 0.62));
  }
  for (const [i, label] of ['A', 'Y', 'X', 'B'].entries()) {
    const x = 4 + 0.48 * Math.cos((i * Math.PI) / 2),
      y = 0.86 + 0.48 * Math.sin((i * Math.PI) / 2);
    disk(x, y, 0.5, 0.305, 0.06, dark);
    const key = disk(x, y, 0.625, 0.28, 0.23, white);
    controls.push(key);
    const mark = texture(96, 96, (c) => {
      c.fillStyle = '#353047';
      c.font = 'bold 64px sans-serif';
      c.textAlign = 'center';
      c.fillText(label, 48, 70);
    });
    const glyph = new T.Mesh(
      new T.PlaneGeometry(0.43, 0.43),
      new T.MeshBasicMaterial({ map: mark, transparent: true }),
    );
    glyph.rotation.x = -Math.PI / 2;
    glyph.position.y = 0.117;
    key.add(glyph);
  }
  disk(4.63, -1.52, 0.49, 0.069, 0.04, new T.MeshBasicMaterial({ color: 0xff2548 }));
  return { body, controls };
}
