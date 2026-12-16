import type { Avatar } from '../../../shared/types/avatar';

const colors = {
  zumbo: '#ff3996',
  cat: '#b083ff',
  rabbit: '#fff0f7',
  frog: '#69e672',
  bot: '#54dfff',
  bear: '#ff9951',
};

// Coordinates in the same units for the lobby sprites and the podium meshes.
export function avatarParts({ character, accessory }: Avatar) {
  type Joint = 'body' | 'eyes' | 'mouth' | 'arms';
  const parts: {
    joint: Joint;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    color: string;
  }[] = [];
  const body = colors[character],
    ink = '#251932',
    cheek = '#ff8299',
    gold = '#ffca14';
  function add(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    joint: Joint = 'body',
  ) {
    parts.push({ joint, x, y, z, w, h, d, color });
  }
  for (const side of [-1, 1]) {
    const at = (x: number, y: number, z: number, w: number, h: number, d: number, color: string) =>
      add(side * x, y, z, w, h, d, color);
    at(2.8, -3.65, 0.55, 2.6, 1.9, 3.8, character === 'bot' ? ink : body);
    add(side * 5, -0.75, 0, 1.8, 3.1, 2.7, body, 'arms');
    switch (character) {
      case 'cat':
        at(3.35, 3.85, 0, 2.5, 2.2, 2.6, body);
        at(3.84, 5, 0, 1.5, 1, 2, body);
        at(3.4, 4, 1.4, 1, 1, 0.4, cheek);
        break;
      case 'bear':
        at(3.65, 3.5, 0, 3, 2.8, 2.6, body);
        at(3.65, 3.5, 1.4, 1.7, 1.6, 0.4, '#ffcf89');
        break;
      case 'rabbit':
        at(2.65, 4.95, 0, 2.25, 4.7, 2, body);
        at(2.65, 5, 1.1, 1.1, 3.4, 0.4, cheek);
        break;
      case 'frog':
        at(2.6, 3.35, 0, 3.6, 2.5, 3.3, body);
        at(2.6, 3.6, 1.75, 1, 0.55, 0.3, '#339d58');
        break;
      case 'bot':
        at(4.75, 1, 0, 1.3, 2, 2.9, ink);
        break;
      case 'zumbo':
        at(2.4, 3.75, 0, 0.7, 2.3, 1, body);
        at(2.4, 5, 0, 1.55, 1.55, 1.5, gold);
        break;
    }
  }
  add(0, 0, 0, 9.3, 7, 4.6, body);
  if (character === 'bot') {
    add(0, 4, 0, 0.55, 2, 1, ink);
    add(0, 5, 0, 1.65, 1.65, 1.65, '#ff427e');
    add(0, 0.5, 2.3, 8, 4, 0.6, ink);
  }
  for (const side of [-1, 1]) {
    add(side * 1.95, 0.65, 2.5, 2.55, 2.85, 0.7, character === 'bot' ? '#cfffff' : 'white');
    add(side * 1.95 + 0.23, 0.55, 2.91, 1.24, 1.84, 0.32, ink, 'eyes');
    add(side * 1.95 + 0.4, 0.96, 3.1, 0.41, 0.46, 0.16, 'white', 'eyes');
    add(side * 3, -1.18, 2.42, 1.32, 0.62, 0.36, cheek);
  }
  if (character === 'bear' || character === 'cat') {
    add(0, -1.36, 2.47, 2.75, 1.7, 0.44, '#fff0d0');
    add(0, -1, 2.77, 1.1, 0.64, 0.35, ink);
  } else {
    add(0, -1.52, 2.46, 1.4, 0.42, 0.4, ink, 'mouth');
    for (const s of [-1, 1]) add(s * 0.84, -1.17, 2.46, 0.42, 0.77, 0.4, ink, 'mouth');
  }
  switch (accessory) {
    case 'crown':
      add(0, 4, 1.5, 5.6, 1.65, 3, gold);
      for (const x of [-2.1, 0, 2.1]) add(x, 5.16, 1.5, 1.42, x ? 1.6 : 2.5, 3, gold);
      add(0, 4.1, 3.1, 0.92, 0.92, 0.45, '#ff3163');
      break;
    case 'headphones':
      add(0, 4, 0, 10, 0.85, 1.85, ink);
      for (const s of [-1, 1]) {
        add(s * 5, 2, 0, 0.8, 4, 1.75, ink);
        add(s * 5.35, 0.4, 0.2, 2, 3.45, 4.1, '#7c48ff');
        add(s * 6.36, 0.4, 0.2, 0.45, 2.25, 2.5, '#fa61bc');
      }
      break;
    case 'shades':
      add(0, 1.41, 3.36, 9, 0.57, 0.58, ink);
      for (const s of [-1, 1]) {
        add(s * 2, 0.54, 3.4, 3.6, 2.45, 0.6, ink);
        add(s * 2 - 0.62, 0.97, 3.75, 1.2, 0.33, 0.15, '#95e2ff');
      }
      break;
    case 'cap':
      add(0, 3.55, 0.5, 8.7, 2.6, 4.7, '#e71a48');
      add(0, 4.95, 0, 1.4, 0.72, 1.3, '#9d163c');
      add(1, 2.41, 3, 9.9, 0.68, 3.2, '#ff344f');
      add(0, 3.7, 2.93, 1.42, 1.42, 0.27, 'white');
      break;
    case 'bow':
      for (const s of [-1, 1]) add(-2.26 + s * 1.4, 3.62, 2.5, 2.2, 2.38, 1.56, '#ff216b');
      add(-2.26, 3.62, 2.8, 1.48, 1.63, 1.9, gold);
      break;
  }
  return parts;
}
