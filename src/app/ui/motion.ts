export const motion = {
  fast: 150,
  normal: 250,
  slow: 400,
  emphasis: 600,
  enter: 'cubic-bezier(.16,1,.3,1)',
  exit: 'cubic-bezier(.55,0,1,.45)',
  move: 'cubic-bezier(.65,0,.25,1)',
  bounce: 'cubic-bezier(.22,1.7,.44,1)',
  celebrate: 'cubic-bezier(.3,0,.2,1)',
};

export function canMove() {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
  );
}
