import { sheetPixel, type SheetViewRecord, type Vec3 } from "./sheet";

/** Kadr wspólny dla obrazu i modelu. span to wysokość okna w jednostkach modelu
 * na płaszczyźnie rzutu, pan to przesunięcie w tych samych jednostkach. */
export class SheetCamera {
  span = 2.45;
  panX = 0;
  panY = 0;
  target: Vec3 = [0, 0, 0];

  constructor(public view: SheetViewRecord) {}

  center(point: Vec3) {
    this.target = point;
    this.panX = this.panY = 0;
  }

  /** Pozycja kursora względem środka okna w jednostkach wysokości okna. */
  zoom(delta: number, x: number, y: number) {
    const span = Math.max(0.01, Math.min(12, this.span * Math.exp(delta * 0.001)));
    this.panX += x * (span - this.span);
    this.panY += y * (span - this.span);
    this.span = span;
  }

  get origin() {
    const [x, y] = sheetPixel(this.view, ...this.target);
    return [x - this.panX * this.view.scale, y - this.panY * this.view.scale] as const;
  }

  eye(): Vec3 {
    const { right, up, forward, plane, distance } = this.view;
    return forward.map((f, i) => plane[0] * right[i]! + plane[1] * up[i]! - (distance || 1000) * f) as Vec3;
  }

  viewProj(aspect: number): number[][] {
    const { right, up, forward, pixel, plane, scale, distance } = this.view;
    const [x, y] = this.origin;
    // Po podzieleniu przez w współrzędne ekranu odpowiadają dokładnie sheetPixel.
    // Głębia rośnie wzdłuż forward, model mieści się w kuli o promieniu √3.
    const near = distance > 0 ? Math.min(2, 0.99 * distance) : 2;
    const farW = distance > 0 ? 1 + 2 / distance : 1;
    return [0, 1, 2, 3].map(i => {
      const t = i === 3 ? 1 : 0;
      const z = forward[i] ?? 0;
      const w = t + (distance > 0 ? z / distance : 0);
      const u = (right[i] ?? 0) - plane[0] * t + (pixel[0] - x) * w / scale;
      const v = (up[i] ?? 0) - plane[1] * t + (y - pixel[1]) * w / scale;
      const depth = (z + near * t) * farW / (2 + near);
      return [2 * u / (aspect * this.span), 2 * v / this.span, depth, w];
    });
  }
}
