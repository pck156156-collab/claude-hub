// Quaternius Ultimate Gun Pack (CC0) OBJ+MTL → 게임 총 5종 GLB
// 사용: node scripts/convert-guns.mjs <프로젝트 루트> <OBJ 폴더> <출력 GLB>
// 각 총: 재질 색을 정점 색으로 굽고 하나의 메시로 합침. 총구 = +z 방향, 원점 = 총구 중심, 길이(m) 맞춤
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , root, dir, out] = process.argv;
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { OBJLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/OBJLoader.js').href);
const { mergeVertices } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);

/** 게임 총 ID → [원본 이름, 전체 길이 m] */
const GUNS = { ar12: ['AssaultRifle2_1', 0.86], p9: ['Pistol_1', 0.21], viper: ['SubmachineGun_2', 0.52], bulldog: ['Shotgun_3', 1.0], titan: ['Bullpup_3', 0.92], hawk: ['SniperRifle_4', 1.12], havoc: ['Shotgun_ShortStock', 0.82], magnum: ['Revolver_2', 0.3] };

const scene = new T.Scene();
const info = {};
for (const [id, [name, length]] of Object.entries(GUNS)) {
  const kd = {};
  let cur = '';
  for (const line of readFileSync(`${dir}/${name}.mtl`, 'utf8').split('\n')) {
    const [k, ...v] = line.trim().split(/\s+/);
    if (k === 'newmtl') cur = v.join(' ');
    if (k === 'Kd') kd[cur] = v.map(Number);
  }
  const obj = new OBJLoader().parse(readFileSync(`${dir}/${name}.obj`, 'utf8'));
  obj.updateMatrixWorld(true);
  const pos = [], col = [];
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    g.applyMatrix4(m.matrixWorld);
    const mats = [].concat(m.material);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
    for (const gr of groups) {
      // 원본 색은 아주 어두워(선형 값) 게임 조명에서 검게 뭉개짐 → 밝게 올림
      const c = (kd[mats[gr.materialIndex]?.name] ?? [0.05, 0.05, 0.05]).map((v) => Math.min(1, v * 2.4 + 0.02));
      for (let i = gr.start; i < gr.start + gr.count; i++) {
        pos.push(g.attributes.position.getX(i), g.attributes.position.getY(i), g.attributes.position.getZ(i));
        col.push(c[0], c[1], c[2]);
      }
    }
  });
  let geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  geo.computeBoundingBox();
  // 가장 긴 축 = 총열. +x 가 총구 쪽 (원본 배치) → +z 로 돌림
  const bb = geo.boundingBox, size = bb.getSize(new T.Vector3());
  if (size.x < size.z) throw new Error(`${name}: 예상과 다른 방향`);
  geo.rotateY(-Math.PI / 2);
  geo.computeBoundingBox();
  const s = length / (geo.boundingBox.max.z - geo.boundingBox.min.z);
  geo.scale(s, s, s);
  geo.computeBoundingBox();
  // 총구 중심: 맨 앞 1 cm 안의 정점 평균 높이
  const zMax = geo.boundingBox.max.z;
  let ys = 0, n = 0;
  const P = geo.attributes.position;
  for (let i = 0; i < P.count; i++) if (P.getZ(i) > zMax - 0.01) { ys += P.getY(i); n++; }
  geo.translate(0, -(ys / n), -zMax);
  geo = mergeVertices(geo, 1e-5);
  geo.computeBoundingBox();
  const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true }));
  mesh.name = `gun_${id}`;
  scene.add(mesh);
  info[id] = { tris: geo.index.count / 3, verts: geo.attributes.position.count, min: geo.boundingBox.min.toArray().map((v) => +v.toFixed(3)), max: geo.boundingBox.max.toArray().map((v) => +v.toFixed(3)) };
}
const buf = await new GLTFExporter().parseAsync(scene, { binary: true });
writeFileSync(out, Buffer.from(buf));
console.log(JSON.stringify(info, null, 1), (buf.byteLength / 1024).toFixed(0) + ' KB');
