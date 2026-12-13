// Confetti fired from the download button on export confirm.
// "Realistic look" preset from https://www.kirilv.com/canvas-confetti/,
// origin'd at the clicked element instead of screen-bottom, stretched a
// little longer than the reference (decay closer to 1 = slower fade).

import confetti from 'canvas-confetti';

export function fireConfetti(originEl) {
  const rect = originEl?.getBoundingClientRect?.();
  const origin = rect
    ? { x: (rect.left + rect.width / 2) / innerWidth, y: (rect.top + rect.height / 2) / innerHeight }
    : { x: 0.5, y: 0.7 };

  const count = 350;
  const defaults = { origin, zIndex: 9999 };

  const fire = (particleRatio, opts) => {
    confetti({ ...defaults, ...opts, particleCount: Math.floor(count * particleRatio) });
  };

  fire(0.25, { spread: 26, startVelocity: 55, decay: 0.94 });
  fire(0.2, { spread: 60, decay: 0.94 });
  fire(0.35, { spread: 100, decay: 0.93, scalar: 0.8 });
  fire(0.1, { spread: 120, startVelocity: 25, decay: 0.95, scalar: 1.2 });
  fire(0.1, { spread: 120, startVelocity: 45, decay: 0.94 });
}
