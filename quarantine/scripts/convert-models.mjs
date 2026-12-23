// Quaternius FBX → 게임용 GLB (필요한 동작만, 텍스처 제외, 키 프레임 축소)
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , root, outDir, assets] = process.argv;
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } readAsDataURL(b) { b.arrayBuffer().then((r) => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { FBXLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/FBXLoader.js').href);
const { mergeVertices } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);
const warn = console.warn; console.warn = () => {};
const load = (f) => { const b = readFileSync(f); return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), ''); };

/** 키 프레임을 fps 로 다시 샘플 (용량 축소) */
function resample(clip, fps, rootObj) {
  const tracks = clip.tracks.map((tr) => {
    const n = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(n), size = tr.getValueSize(), vals = new Float32Array(n * size);
    const interp = tr.createInterpolant();
    for (let i = 0; i < n; i++) { const t = Math.min(clip.duration, i / fps); times[i] = t; vals.set(interp.evaluate(t), i * size); }
    const Ctor = tr.constructor;
    const flat = vals.every((v, i) => Math.abs(v - vals[i % size]) < 1e-4);
    if (flat) {
      // 값이 뼈의 기본 자세와 같으면 트랙 자체가 필요 없다
      const [node, prop] = [tr.name.slice(0, tr.name.lastIndexOf('.')), tr.name.slice(tr.name.lastIndexOf('.') + 1)];
      const o = rootObj?.getObjectByName(node);
      if (o && o[prop]) { const cur = o[prop].toArray(); if (cur.every((v, i) => Math.abs(v - vals[i]) < 1e-4)) return null; }
      return new Ctor(tr.name, [0, clip.duration], [...vals.slice(0, size), ...vals.slice(0, size)]);
    }
    return new Ctor(tr.name, times, vals);
  }).filter((tr) => tr && !(/\.scale$/.test(tr.name) && tr.times.length === 2 && tr.values.every((v) => Math.abs(v - 1) < 1e-4)));
  return new T.AnimationClip(clip.name.replace(/^.*\|/, ''), clip.duration, tracks);
}
/** 재질별 삼각형을 한 덩어리로 모은다 (조각난 그룹 → 재질당 1 그룹) */
function regroup(g) {
  const src = g.index ? g.toNonIndexed() : g;
  if (!g.groups.length) return src;
  const byMat = new Map();
  for (const gr of g.groups) { if (!byMat.has(gr.materialIndex)) byMat.set(gr.materialIndex, []); byMat.get(gr.materialIndex).push(gr); }
  const out = new T.BufferGeometry();
  const order = [];
  for (const [mi, grs] of [...byMat].sort((a, b) => a[0] - b[0])) { const start = order.length; for (const gr of grs) for (let i = gr.start; i < gr.start + gr.count; i++) order.push(i); out.addGroup(start, order.length - start, mi); }
  for (const [name, attr] of Object.entries(src.attributes)) {
    const n = attr.itemSize, arr = new attr.array.constructor(order.length * n);
    order.forEach((vi, k) => { for (let c = 0; c < n; c++) arr[k * n + c] = attr.array[vi * n + c]; });
    out.setAttribute(name, new T.BufferAttribute(arr, n, attr.normalized));
  }
  return out;
}
function prep(obj, height) {
  obj.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(obj);
  const h = box.max.y - box.min.y;
  obj.scale.multiplyScalar(height / h);
  obj.traverse((o) => { if (o.isMesh) { const ms = [].concat(o.material); for (const m of ms) { m.map = null; } o.geometry.deleteAttribute('normal'); o.geometry = mergeVertices(regroup(o.geometry), 1e-4); } if (o.isLight || o.isCamera) o.removeFromParent(); o.userData = {}; });
  return h;
}
async function exportGlb(objs, clips, file) {
  const scene = new T.Scene(); for (const o of objs) scene.add(o);
  const buf = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips, onlyVisible: false });
  writeFileSync(file, Buffer.from(buf)); return buf.byteLength;
}
// 좀비
const zp = `${assets}/zombie/Zombie by @Quaternius/FBX/Zombie.fbx`;
const z = load(zp); z.name = 'ZombieModel'; prep(z, 1);
const ROOTZ = z;
const zClips = z.animations.filter((c) => /Walk|Run|Bite|Idle/.test(c.name)).map((c) => resample(c, 15, z));
console.log('zombie', await exportGlb([z], zClips, `${outDir}/zombie.glb`), zClips.map((c) => c.name + ':' + c.duration.toFixed(2)).join(' '));
// 남자 (옷 4종, 동작은 첫 번째에만)
const men = ['Male_Casual', 'Male_LongSleeve', 'Male_Suit'].map((n) => { const o = load(`${assets}/men/Animated Men Characters - Feb 2019/FBX/${n}.fbx`); o.name = 'Model_' + n; prep(o, 1); return o; });
const mClips = men[0].animations.filter((c) => /Man_(Walk|Run|Death|Idle|Punch)$/.test(c.name)).map((c) => resample(c, 15, men[0]));
console.log('men', await exportGlb(men, mClips, `${outDir}/men.glb`), mClips.map((c) => c.name + ':' + c.duration.toFixed(2)).join(' '));
console.warn = warn;
