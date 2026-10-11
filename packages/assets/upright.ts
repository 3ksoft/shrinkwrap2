/**
 * Obrót całej sceny GLB: nowy węzeł główny z obrotem (kwaternion glTF, [x, y, z, w]) nad dotychczasowymi węzłami
 * sceny. Wierzchołki zostają, więc tekstura i UV też; loader GUI składa transformacje węzłów.
 */
import { readFileSync, writeFileSync } from "node:fs";

export function rotateGlb(file: string, rotation: [number, number, number, number]) {
  const glb = readFileSync(file);
  const jsonLength = glb.readUInt32LE(12);
  if (glb.readUInt32LE(16) !== 0x4e4f534a) throw new Error(`${file}: pierwszy fragment GLB to nie JSON`);
  const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString("utf8"));
  const scene = gltf.scenes[gltf.scene ?? 0];
  gltf.nodes ??= [];
  gltf.nodes.push({ name: "upright", rotation, children: scene.nodes });
  scene.nodes = [gltf.nodes.length - 1];
  let json = Buffer.from(JSON.stringify(gltf), "utf8");
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const rest = glb.subarray(20 + jsonLength);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + json.length + rest.length, 8);
  header.writeUInt32LE(json.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  writeFileSync(file, Buffer.concat([header, json, rest]));
}
