// Kamera orbitalna: lewy przycisk obraca, kółko przybliża, prawy centruje na punkcie.
// Model jest znormalizowany do [-1, 1]³, więc start i zakres zoomu są stałe.

export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export class OrbitCamera {
  yaw = 0.6;
  pitch = 0.35;
  distance = 3.2;
  target: Vec3 = [0, 0, 0];
  readonly fovY = (50 * Math.PI) / 180;

  reset(): void {
    this.yaw = 0.6;
    this.pitch = 0.35;
    this.distance = 3.2;
    this.target = [0, 0, 0];
  }

  center(point: Vec3): void {
    this.target = point;
  }

  /** Patrz wzdłuż osi: kamera staje po stronie `sign` osi `axis` (0 = X, 1 = Y, 2 = Z). */
  lookAlong(axis: 0 | 1 | 2, sign: 1 | -1): void {
    const pole = Math.PI / 2 - 0.02;
    if (axis === 1) {
      this.pitch = sign * pole;
      return;
    }
    this.pitch = 0;
    this.yaw = axis === 0 ? (sign * Math.PI) / 2 : sign > 0 ? 0 : Math.PI;
  }

  /** Osie kamery w świecie: prawo, góra i kierunek patrzenia. */
  basis(): { right: Vec3; up: Vec3; forward: Vec3 } {
    const forward = normalize(sub(this.target, this.eye()));
    const right = normalize(cross(forward, [0, 1, 0]));
    return { right, up: cross(right, forward), forward };
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.006;
    // Na samym biegunie kierunek patrzenia jest równoległy do „góry” i lookAt się psuje.
    const limit = Math.PI / 2 - 0.02;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch + dy * 0.006));
  }

  zoom(delta: number): void {
    this.distance = Math.max(0.005, Math.min(12, this.distance * Math.exp(delta * 0.001)));
  }

  eye(): Vec3 {
    const c = Math.cos(this.pitch);
    return [
      this.target[0] + this.distance * c * Math.sin(this.yaw),
      this.target[1] + this.distance * Math.sin(this.pitch),
      this.target[2] + this.distance * c * Math.cos(this.yaw),
    ];
  }

  /** viewProj jako cztery kolumny, tak jak `mat4x4f` w WGSL. */
  viewProj(aspect: number): number[][] {
    const eye = this.eye();
    const { right: r, up: u, forward: f } = this.basis();
    const view = [
      [r[0], u[0], -f[0], 0],
      [r[1], u[1], -f[1], 0],
      [r[2], u[2], -f[2], 0],
      [-dot(r, eye), -dot(u, eye), dot(f, eye), 1],
    ];
    // Głębia WebGPU idzie od 0 do 1, nie od -1 jak w OpenGL-u.
    // Bliska płaszczyzna idzie za odległością: przy zbliżeniu stała 0.01 ucinałaby model.
    const near = this.distance * 0.01;
    const far = 50;
    const t = 1 / Math.tan(this.fovY / 2);
    const proj = [
      [t / aspect, 0, 0, 0],
      [0, t, 0, 0],
      [0, 0, far / (near - far), -1],
      [0, 0, (near * far) / (near - far), 0],
    ];
    return view.map((col) =>
      [0, 1, 2, 3].map((row) => proj.reduce((sum, pcol, k) => sum + pcol[row]! * col[k]!, 0)),
    );
  }
}
