export const characters = {
  zumbo: 'Zumbo',
  cat: 'Gato',
  rabbit: 'Conejo',
  frog: 'Rana',
  bot: 'Robot',
  bear: 'Oso',
} as const;
export const accessories = {
  none: 'Sin accesorio',
  crown: 'Corona',
  shades: 'Lentes',
  headphones: 'Audífonos',
  cap: 'Gorra',
  bow: 'Moño',
} as const;
export type Character = keyof typeof characters;
export type Accessory = keyof typeof accessories;
export interface Avatar {
  character: Character;
  accessory: Accessory;
}

export function isAvatar(value: unknown): value is Avatar {
  return (
    !!value &&
    typeof value === 'object' &&
    'character' in value &&
    typeof value.character === 'string' &&
    Object.hasOwn(characters, value.character) &&
    'accessory' in value &&
    typeof value.accessory === 'string' &&
    Object.hasOwn(accessories, value.accessory)
  );
}
export function defaultAvatar(name: string): Avatar {
  const keys = Object.keys(characters) as Character[];
  const seed = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  return { character: keys[seed % keys.length], accessory: 'none' };
}
