import { darkTokens } from '@runsphere/ui';
import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TubeGeometry,
  Vector3,
  WebGLRenderer
} from 'three';
import { HEX_RADIUS, buildCells, cellLift, loopPoints, storyAt, type Cell } from './loop-model';

const ROUTE_HEIGHT = 1.15;
const RADIAL_SEGMENTS = 8;
const TUBE_SEGMENTS = 400;

export interface HeroScene {
  render(progress: number, seconds: number, pointer: { x: number; y: number }): void;
  resize(width: number, height: number): void;
}

const glowTexture = (color: string): CanvasTexture => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, `${color}ff`);
  gradient.addColorStop(0.25, `${color}66`);
  gradient.addColorStop(1, `${color}00`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new CanvasTexture(canvas);
};

const hexOutline = (cells: readonly Cell[], height: number): BufferGeometry => {
  const points: Vector3[] = [];
  for (const cell of cells)
    for (let i = 0; i < 6; i += 1)
      for (const corner of [i, i + 1]) {
        const angle = (corner * Math.PI) / 3;
        points.push(
          new Vector3(
            cell.x + Math.cos(angle) * HEX_RADIUS * 0.93,
            height,
            cell.z + Math.sin(angle) * HEX_RADIUS * 0.93
          )
        );
      }
  return new BufferGeometry().setFromPoints(points);
};

export const createHeroScene = (canvas: HTMLCanvasElement): HeroScene => {
  const lime = darkTokens.brand.lime;
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  // Above 1.5 the extra pixels cost frames while scrolling and are hard to see.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

  const scene = new Scene();
  scene.background = new Color(darkTokens.background.canvas);
  const fog = new Fog(darkTokens.background.canvas, 24, 44);
  scene.fog = fog;
  const camera = new PerspectiveCamera(36, 1, 0.1, 100);

  scene.add(new HemisphereLight(darkTokens.text.primary, darkTokens.background.canvas, 1.5));
  const sun = new DirectionalLight(darkTokens.text.primary, 1.8);
  sun.position.set(-8, 14, 6);
  scene.add(sun);

  const cells = buildCells();
  // Unit-high prism with its base on the ground, so scaling y grows it upwards. A six-sided
  // cylinder starts with a corner towards +z; the quarter turn makes it flat-topped like the grid.
  const prism = new CylinderGeometry(HEX_RADIUS * 0.93, HEX_RADIUS * 0.93, 1, 6);
  prism.rotateY(Math.PI / 2);
  prism.translate(0, 0.5, 0);
  const blocks = new InstancedMesh(
    prism,
    new MeshStandardMaterial({ roughness: 0.72, metalness: 0.05 }),
    cells.length
  );
  scene.add(blocks);

  const resting = new Color(darkTokens.background.surfaceRaised);
  const owned = new Color(lime).multiplyScalar(0.62);
  const dummy = new Object3D();
  const tint = new Color();

  const outlineMaterial = new LineBasicMaterial({ color: lime, transparent: true, opacity: 0 });
  const claimed = cells.filter((cell) => cell.inside);
  scene.add(new LineSegments(hexOutline(claimed, 0.86), outlineMaterial));

  const curve = new CatmullRomCurve3(
    loopPoints().map(({ x, z }) => new Vector3(x, ROUTE_HEIGHT, z)),
    true
  );
  const tube = new TubeGeometry(curve, TUBE_SEGMENTS, 0.11, RADIAL_SEGMENTS, true);
  scene.add(new Mesh(tube, new MeshBasicMaterial({ color: lime })));

  const runner = new Mesh(
    new SphereGeometry(0.26, 24, 16),
    new MeshBasicMaterial({ color: darkTokens.text.primary })
  );
  const glow = new Sprite(
    new SpriteMaterial({
      map: glowTexture(lime),
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true
    })
  );
  glow.scale.setScalar(3);
  runner.add(glow);
  scene.add(runner);

  let distance = 24;
  let drawnClaim = -1;

  const placeBlocks = (claim: number): void => {
    cells.forEach((cell, index) => {
      const lift = cell.inside ? cellLift(claim, cell.delay) : 0;
      dummy.position.set(cell.x, 0, cell.z);
      dummy.scale.set(1, cell.height + lift * 0.55, 1);
      dummy.updateMatrix();
      blocks.setMatrixAt(index, dummy.matrix);
      blocks.setColorAt(index, tint.copy(resting).lerp(owned, lift));
    });
    blocks.instanceMatrix.needsUpdate = true;
    if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
  };

  return {
    render(progress, seconds, pointer) {
      const story = storyAt(progress);
      if (story.claim !== drawnClaim) {
        drawnClaim = story.claim;
        placeBlocks(story.claim);
      }
      // The outlines sit at full claim height, so they arrive once the ground is up.
      outlineMaterial.opacity = Math.max(0, story.claim - 0.6) * 2.5;

      const segments = Math.floor(story.drawn * TUBE_SEGMENTS);
      tube.setDrawRange(0, segments * RADIAL_SEGMENTS * 6);
      runner.position.copy(curve.getPointAt(story.drawn % 1));
      const flash = story.closed && story.claim < 0.4;
      glow.scale.setScalar(flash ? 5.5 : 3 + Math.sin(seconds * 4) * 0.3);

      const swing = Math.sin(seconds * 0.15) * 0.22 + pointer.x * 0.2;
      const pitch = 0.9 - progress * 0.16 + pointer.y * 0.06;
      camera.position.set(
        Math.sin(swing) * Math.cos(pitch) * distance,
        Math.sin(pitch) * distance,
        Math.cos(swing) * Math.cos(pitch) * distance
      );
      camera.lookAt(0, 0, 0.4);
      renderer.render(scene, camera);
    },
    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // A tall panel crops the sides, so step back until the whole loop fits.
      distance = 24 * Math.max(1, 1.05 / camera.aspect);
      fog.near = distance;
      fog.far = distance + 20;
      // Resizing clears the canvas; redraw now so it never flashes empty.
      renderer.render(scene, camera);
    }
  };
};
