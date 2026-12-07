import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { autoProgress, stepAt } from '../scene/loop-model';

gsap.registerPlugin(ScrollTrigger);

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wide = window.matchMedia('(min-width: 1024px)');

if (!reduceMotion) {
  // One clock for scrolling, scroll triggers and the 3D scene, so they never disagree by a frame.
  const lenis = new Lenis({ anchors: true, lerp: 0.1 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);

  for (const element of document.querySelectorAll<HTMLElement>('[data-reveal]'))
    gsap.from(element, {
      opacity: 0,
      y: 36,
      duration: 0.7,
      ease: 'power2.out',
      scrollTrigger: { trigger: element, start: 'top 88%', once: true }
    });

  for (const phone of document.querySelectorAll<HTMLElement>('[data-tilt]')) {
    phone.addEventListener('pointermove', (event) => {
      const box = phone.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width - 0.5;
      const y = (event.clientY - box.top) / box.height - 0.5;
      phone.style.setProperty('--tilt-x', `${(-y * 10).toFixed(2)}deg`);
      phone.style.setProperty('--tilt-y', `${(x * 14).toFixed(2)}deg`);
    });
    phone.addEventListener('pointerleave', () => phone.removeAttribute('style'));
  }
}

/** The 3D stage. Anything that goes wrong leaves the still poster in place. */
const startStage = async (): Promise<void> => {
  const stage = document.querySelector<HTMLElement>('[data-stage]');
  const canvas = stage?.querySelector('canvas');
  const how = document.querySelector<HTMLElement>('#how');
  if (!stage || !canvas || !how || reduceMotion) return;

  const { createHeroScene } = await import('../scene/hero-scene');
  const scene = createHeroScene(canvas);
  const steps = [...document.querySelectorAll<HTMLElement>('li[data-step]')];

  // null: play on its own. A number: the reader's scroll position drives the story.
  let scrolled: number | null = null;
  ScrollTrigger.create({
    trigger: how,
    start: 'top 75%',
    end: 'bottom 97%',
    onUpdate: (self) => {
      scrolled = wide.matches ? self.progress : null;
    },
    onLeaveBack: () => {
      scrolled = null;
    }
  });

  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };
  stage.addEventListener('pointermove', (event) => {
    const box = stage.getBoundingClientRect();
    pointer.x = (event.clientX - box.left) / box.width - 0.5;
    pointer.y = (event.clientY - box.top) / box.height - 0.5;
  });
  stage.addEventListener('pointerleave', () => {
    pointer.x = 0;
    pointer.y = 0;
  });

  new ResizeObserver(([entry]) => {
    if (entry) scene.resize(entry.contentRect.width, entry.contentRect.height);
  }).observe(stage);

  let shown = 0;
  let seconds = 0;
  let autoSeconds = 0;
  let step = '';
  const tick = (_time: number, deltaMs: number): void => {
    const delta = Math.min(deltaMs, 50) / 1000;
    seconds += delta;
    autoSeconds = scrolled === null ? autoSeconds + delta : 0;
    const target = scrolled ?? autoProgress(autoSeconds);
    // Frame-rate independent easing, so a hand-over between auto-play and scroll never jumps.
    const ease = 1 - Math.exp(-delta * 8);
    // The auto loop restarting is the one cut that should be instant.
    if (scrolled === null && autoSeconds % 9 < delta) shown = target;
    else shown += (target - shown) * ease;
    eased.x += (pointer.x - eased.x) * ease;
    eased.y += (pointer.y - eased.y) * ease;
    scene.render(shown, seconds, eased);

    const active = stepAt(shown);
    if (active !== step) {
      step = active;
      for (const item of steps) item.toggleAttribute('data-active', item.dataset.step === active);
      stage.dataset.step = active;
      stage.dataset.live = '';
    }
  };

  // Draw only while the stage is on screen.
  new IntersectionObserver(([entry]) => {
    gsap.ticker.remove(tick);
    if (entry?.isIntersecting) gsap.ticker.add(tick);
  }).observe(stage);

  canvas.addEventListener('webglcontextlost', () => {
    gsap.ticker.remove(tick);
    delete stage.dataset.live;
  });
};

startStage().catch(() => undefined);
