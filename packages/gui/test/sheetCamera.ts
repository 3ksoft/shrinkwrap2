import { strict as assert } from "node:assert";
import { DISABLED, poseView, sheetPixel, type Vec3 } from "../src/sheet";
import { SheetCamera } from "../src/sheetCamera";

const points: Vec3[] = [[0, 0, 0], [1, -1, 1], [-0.5, 0.8, -0.3]];
for (const focal of [0, 1300, 11749]) {
  const view = poseView({ ...DISABLED, enabled: 1 }, { yaw: 89, pitch: -5, roll: 3, scale: 470, pixel: [2687, 518] }, focal);
  view.plane = [0.12, -0.07];
  const c = new SheetCamera(view);
  c.center([0.1, 0.7, 0]);
  const cursor = () => [c.origin[0] + 0.17 * c.span * view.scale, c.origin[1] - 0.25 * c.span * view.scale];
  const before = cursor();
  c.zoom(-1200, 0.17, -0.25);
  cursor().forEach((value, i) => assert.ok(Math.abs(value - before[i]!) < 1e-8));
  c.panY += 0.13;
  for (const aspect of [0.7, 1, 1.8]) {
    const m = c.viewProj(aspect);
    for (const p of points) {
      const clip = [0, 1, 2, 3].map(i => m.reduce((sum, col, j) => sum + col[i]! * (p[j] ?? 1), 0));
      const [x, y] = sheetPixel(view, ...p);
      const k = c.span * view.scale / (2 * clip[3]!);
      assert.ok(Math.abs(c.origin[0] + clip[0]! * k * aspect - x) < 1e-8);
      assert.ok(Math.abs(c.origin[1] - clip[1]! * k - y) < 1e-8);
      assert.ok(clip[2]! > 0 && clip[2]! < clip[3]!);
    }
  }
}
console.log("sheet camera aligned");
