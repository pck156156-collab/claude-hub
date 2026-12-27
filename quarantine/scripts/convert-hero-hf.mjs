// 주인공 새 모델: Higgsfield 이미지 → 3D(Mixamo 뼈대) 메시를 기존 주인공 뼈대(hero.glb: Hips · Abdomen · Torso · UpperArmL …)로 옮긴다.
// 동작 · 총 쥐는 손 · 장비 외형은 기존 뼈대 그대로 쓰므로 바뀌지 않는다. 메시만 바뀜.
// - 정점 위치: 뼈 마디(머리 → 꼬리)마다 새 모델 마디를 기존 마디에 맞춰 옮긴다 (가중치로 섞음 → 이음매 없음, 비율은 기존 뼈대)
// - 가중치: Mixamo 뼈 → 기존 뼈 이름으로. 손은 손바닥 · 손가락 뿌리 · 손가락 · 엄지로 나눠 총을 감싸 쥘 수 있게
// - 색: 텍스처 색을 정점 색으로 (hfcolors.py 가 뽑은 colors.bin), 영역(피부 · 셔츠 · 바지 · 안쪽 옷 · 고정)은 색 · 높이로
// 사용: node scripts/convert-hero-hf.mjs <프로젝트 루트> <새 모델 GLB> <colors.bin> <hero.glb> <출력 GLB>
const [root, hfGlb, colorsBin, heroGlb, out] = process.argv.slice(2);
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { GLTFLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);
console.warn = () => {};
const buf = (f) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const load = (f) => new GLTFLoader().parseAsync(buf(f), '');

const hero = await load(heroGlb);
const hf = await load(hfGlb);
hero.scene.updateMatrixWorld(true);
hf.scene.updateMatrixWorld(true);
const meshes = (s) => { const a = []; s.traverse((o) => { if (o.isSkinnedMesh) a.push(o); }); return a; };
const hm = meshes(hero.scene), fm = meshes(hf.scene)[0];
const joints = (m) => new Map(m.skeleton.bones.map((b, i) => [b.name, new T.Vector3().setFromMatrixPosition(new T.Matrix4().copy(m.skeleton.boneInverses[i]).invert())]));
const H = joints(hm[0]), F = joints(fm);
const L = (a, b, t) => new T.Vector3().lerpVectors(a, b, t);
// 새 모델 뼈 → [새 마디 머리, 꼬리, 기존 마디 머리, 꼬리, 기존 뼈]
const seg = {};
const fingerTip = (s) => H.get(`Fingers${s}`).clone().add(H.get(`Fingers${s}`).clone().sub(H.get(`MiddleHand${s}`)).multiplyScalar(0.5));
const torsoMid = L(H.get('Torso'), H.get('Neck'), 0.5);
Object.assign(seg, {
  Hips: [F.get('Hips'), F.get('Spine'), H.get('Hips'), H.get('Abdomen'), 'Hips'],
  Spine: [F.get('Spine'), F.get('Spine1'), H.get('Abdomen'), H.get('Torso'), 'Abdomen'],
  Spine1: [F.get('Spine1'), F.get('Spine2'), H.get('Torso'), torsoMid, 'Torso'],
  Spine2: [F.get('Spine2'), F.get('Neck'), torsoMid, H.get('Neck'), 'Torso'],
  Neck: [F.get('Neck'), F.get('Head'), H.get('Neck'), H.get('Head'), 'Neck'],
});
for (const n of ['Head', 'HeadTop_End', 'headfront']) if (F.has(n)) seg[n] = [F.get('Head'), F.get('HeadTop_End'), H.get('Head'), H.get('Head').clone().add(F.get('HeadTop_End').clone().sub(F.get('Head'))), 'Head'];
for (const [s, S] of [['Left', 'L'], ['Right', 'R']]) {
  const footTip = (b) => H.get(`Foot${S}`).clone().add(F.get(`${s}ToeBase`).clone().sub(F.get(`${s}Foot`)));
  Object.assign(seg, {
    [`${s}Shoulder`]: [F.get(`${s}Shoulder`), F.get(`${s}Arm`), H.get(`Shoulder${S}`), H.get(`UpperArm${S}`), `Shoulder${S}`],
    [`${s}Arm`]: [F.get(`${s}Arm`), F.get(`${s}ForeArm`), H.get(`UpperArm${S}`), H.get(`LowerArm${S}`), `UpperArm${S}`],
    [`${s}ForeArm`]: [F.get(`${s}ForeArm`), F.get(`${s}Hand`), H.get(`LowerArm${S}`), H.get(`Palm${S}`), `LowerArm${S}`],
    [`${s}Hand`]: [F.get(`${s}Hand`), F.get(`${s}HandMiddle4`) ?? F.get(`${s}Hand`).clone().add(F.get(`${s}Hand`).clone().sub(F.get(`${s}ForeArm`)).multiplyScalar(0.7)), H.get(`Palm${S}`), fingerTip(S), `Palm${S}`],
    [`${s}UpLeg`]: [F.get(`${s}UpLeg`), F.get(`${s}Leg`), H.get(`UpperLeg${S}`), H.get(`LowerLeg${S}`), `UpperLeg${S}`],
    [`${s}Leg`]: [F.get(`${s}Leg`), F.get(`${s}Foot`), H.get(`LowerLeg${S}`), H.get(`Foot${S}`), `LowerLeg${S}`],
    [`${s}Foot`]: [F.get(`${s}Foot`), F.get(`${s}ToeBase`), H.get(`Foot${S}`), footTip(), `Foot${S}`],
  });
  for (const n of [`${s}ToeBase`, `${s}Toe_End`]) if (F.has(n)) seg[n] = seg[`${s}Foot`];
  if (F.has(`${s}HandMiddle4`)) seg[`${s}HandMiddle4`] = seg[`${s}Hand`];
}
const side = (v) => Math.sign(v.x);
console.log('왼쪽 부호: 새', side(F.get('LeftArm')), '기존', side(H.get('UpperArmL')), '키: 새', F.get('Head').y.toFixed(2), '기존', H.get('Head').y.toFixed(2));
if (side(F.get('LeftArm')) !== side(H.get('UpperArmL'))) throw new Error('좌우가 반대');

const g = fm.geometry;
const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
const n = pos.count;
const fNames = fm.skeleton.bones.map((b) => b.name);
const hNames = hm[0].skeleton.bones.map((b) => b.name);
const col = new Float32Array(buf(colorsBin));
if (col.length !== n * 3) throw new Error('색 개수가 다름');
const outPos = new Float32Array(n * 3), outNor = new Float32Array(n * 3);
const outIdx = new Uint16Array(n * 4), outW = new Float32Array(n * 4);
const v = new T.Vector3(), nv = new T.Vector3(), acc = new T.Vector3(), nacc = new T.Vector3(), tmp = new T.Vector3(), q = new T.Quaternion();
const fBind = fm.bindMatrix, hBindInv = new T.Matrix4().copy(hm[0].bindMatrix).invert();
const nm3 = new T.Matrix3().getNormalMatrix(fBind), hn3 = new T.Matrix3().getNormalMatrix(hBindInv);
const segQ = new Map(), segS = new Map();
for (const [k, [a, b, a2, b2]] of Object.entries(seg)) {
  const d = b.clone().sub(a), d2 = b2.clone().sub(a2);
  segQ.set(k, new T.Quaternion().setFromUnitVectors(d.clone().normalize(), d2.clone().normalize()));
  segS.set(k, d2.length() / Math.max(1e-4, d.length()));
}
const world = new Float32Array(n * 3);
for (let i = 0; i < n; i++) {
  v.fromBufferAttribute(pos, i).applyMatrix4(fBind);
  nv.fromBufferAttribute(nor, i).applyMatrix3(nm3).normalize();
  acc.set(0, 0, 0); nacc.set(0, 0, 0);
  const wts = new Map();
  let ws = 0;
  for (let k = 0; k < 4; k++) {
    const w = sw.getComponent(i, k); if (w <= 0) continue;
    const name = fNames[si.getComponent(i, k)];
    const s = seg[name]; if (!s) throw new Error('뼈 짝 없음: ' + name);
    const [a, b, a2] = s;
    const dir = b.clone().sub(a).normalize();
    tmp.copy(v).sub(a);
    const along = tmp.dot(dir);
    const perp = tmp.clone().addScaledVector(dir, -along);
    // 마디 방향으로만 길이 비 (굵기는 새 모델 그대로)
    const moved = dir.clone().multiplyScalar(along * segS.get(name)).add(perp).applyQuaternion(segQ.get(name)).add(a2);
    acc.addScaledVector(moved, w);
    nacc.addScaledVector(nv.clone().applyQuaternion(segQ.get(name)), w);
    wts.set(s[4], (wts.get(s[4]) ?? 0) + w);
    ws += w;
  }
  acc.divideScalar(ws); nacc.normalize();
  acc.toArray(world, i * 3);
  // 손: 손바닥 · 손가락 뿌리 · 손가락 · 엄지로 나눔
  for (const S of ['L', 'R']) {
    const pw = wts.get(`Palm${S}`) ?? 0;
    if (pw <= 0) continue;
    const P0 = H.get(`Palm${S}`), M = H.get(`MiddleHand${S}`), Fg = H.get(`Fingers${S}`), T1 = H.get(`Thumb1${S}`), T2 = H.get(`Thumb2${S}`);
    const axis = M.clone().sub(P0); const palmLen = axis.length(); axis.normalize();
    const t = acc.clone().sub(P0).dot(axis) / palmLen;
    // 엄지: 엄지 마디에 더 가까우면
    const dSeg = (p, a, b) => { const ab = b.clone().sub(a); const u = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / ab.lengthSq())); return a.clone().addScaledVector(ab, u).distanceTo(p); };
    const tTip = T2.clone().add(T2.clone().sub(T1).multiplyScalar(0.8));
    const dThumb = dSeg(acc, T1, tTip), dMain = dSeg(acc, P0, fingerTip(S));
    wts.delete(`Palm${S}`);
    const put = (nm, w) => wts.set(nm, (wts.get(nm) ?? 0) + w * pw);
    if (dThumb < dMain * 0.8 && t > 0.15) {
      const ut = acc.clone().sub(T1).dot(T2.clone().sub(T1).normalize()) / T1.distanceTo(T2);
      if (ut < 0.6) put(`Thumb1${S}`, 1); else put(`Thumb2${S}`, 1);
    } else {
      const fl = M.distanceTo(Fg);
      const tf = acc.clone().sub(M).dot(axis) / Math.max(1e-4, fl);
      if (t < 0.8) put(`Palm${S}`, 1);
      else if (t < 1.05) { const u = (t - 0.8) / 0.25; put(`Palm${S}`, 1 - u); put(`MiddleHand${S}`, u); }
      else if (tf < 1) { const u = Math.max(0, Math.min(1, tf)); put(`MiddleHand${S}`, 1 - u * 0.5); put(`Fingers${S}`, u * 0.5); }
      else put(`Fingers${S}`, 1);
    }
  }
  const top = [...wts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
  const tw = top.reduce((s2, e) => s2 + e[1], 0);
  top.forEach(([nm, w], k) => { const hi = hNames.indexOf(nm); if (hi < 0) throw new Error('기존 뼈 없음: ' + nm); outIdx[i * 4 + k] = hi; outW[i * 4 + k] = w / tw; });
  acc.applyMatrix4(hBindInv).toArray(outPos, i * 3);
  nacc.applyMatrix3(hn3).normalize().toArray(outNor, i * 3);
}

// 영역: 색(sRGB) + 높이. 0 피부 · 1 셔츠 · 2 바지 · 4 안쪽 옷 · 3 고정(머리카락 · 신발 · 벨트 · 눈 등)
const hsv = (r, gg, b) => { const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn; let h = 0; if (d > 1e-5) h = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4; return [(h * 60 + 360) % 360, mx > 0 ? d / mx : 0, mx]; };
const waist = H.get('Hips').y + 0.06, chest = H.get('Neck').y;
const region = new Uint8Array(n);
const idx = g.index.array;
for (let i = 0; i < n; i++) {
  const [h, s, val] = hsv(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]);
  const y = world[i * 3 + 1];
  let r = 3;
  if (h >= 5 && h <= 45 && s >= 0.18 && s <= 0.75 && val >= 0.38 && y > 0.9) r = 0;
  else if (h >= 180 && h <= 250 && val >= 0.42 && s >= 0.08 && y > waist - 0.15) r = 1;
  else if (h >= 190 && h <= 260 && val < 0.42 && s >= 0.15 && y >= waist && y < chest) r = 4;
  else if ((h >= 190 && h <= 260 || s < 0.2) && val < 0.42 && y < waist + 0.05 && y > 0.1) r = 2;
  region[i] = r;
}
// 삼각형 단위로 정리 (한 삼각형 = 한 영역): 꼭짓점 다수결
const names = ['Skin', 'Shirt', 'Pants', 'Fixed_hf', 'Tee'];
const tris = [[], [], [], [], []];
for (let t = 0; t < idx.length; t += 3) {
  const a = region[idx[t]], b = region[idx[t + 1]], c = region[idx[t + 2]];
  const r = a === b || a === c ? a : b === c ? b : a;
  tris[r].push(idx[t], idx[t + 1], idx[t + 2]);
}
const linear = new T.Color();
// 피부 · 셔츠 · 바지 · 안쪽 옷 색은 기존 주인공과 같게 (텍스처 음영만 새 모델에서). 평균은 userData.mean 에
const oldCol = {};
for (const m of hm) { const mt = Array.isArray(m.material) ? m.material[0] : m.material; oldCol[mt.name] = mt.color.clone(); }
const parent = hm[0].parent, skel = hm[0].skeleton, bindM = hm[0].bindMatrix.clone();
for (const m of hm) m.removeFromParent();
const counts = {};
for (let r = 0; r < 5; r++) {
  if (!tris[r].length) continue;
  // 영역별로 정점을 새로 (조각마다 따로)
  const map = new Map(); const list = [];
  for (const k of tris[r]) { if (!map.has(k)) { map.set(k, list.length); list.push(k); } }
  const P = new Float32Array(list.length * 3), N = new Float32Array(list.length * 3), C = new Float32Array(list.length * 3), J = new Uint16Array(list.length * 4), W = new Float32Array(list.length * 4);
  const mean = [0, 0, 0];
  list.forEach((k, i) => {
    for (let c = 0; c < 3; c++) { P[i * 3 + c] = outPos[k * 3 + c]; N[i * 3 + c] = outNor[k * 3 + c]; }
    linear.setRGB(col[k * 3], col[k * 3 + 1], col[k * 3 + 2], T.SRGBColorSpace);
    C[i * 3] = linear.r; C[i * 3 + 1] = linear.g; C[i * 3 + 2] = linear.b;
    mean[0] += linear.r; mean[1] += linear.g; mean[2] += linear.b;
    for (let c = 0; c < 4; c++) { J[i * 4 + c] = outIdx[k * 4 + c]; W[i * 4 + c] = outW[k * 4 + c]; }
  });
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(P, 3));
  geo.setAttribute('normal', new T.BufferAttribute(N, 3));
  geo.setAttribute('color', new T.BufferAttribute(C, 3));
  geo.setAttribute('skinIndex', new T.BufferAttribute(J, 4));
  geo.setAttribute('skinWeight', new T.BufferAttribute(W, 4));
  geo.setIndex(tris[r].map((k) => map.get(k)));
  const mat = new T.MeshStandardMaterial({ name: names[r], vertexColors: true });
  mat.color.setRGB(mean[0] / list.length, mean[1] / list.length, mean[2] / list.length);
  mat.userData.mean = mat.color.toArray();
  if (oldCol[names[r]]) mat.color.copy(oldCol[names[r]]);
  const sm = new T.SkinnedMesh(geo, mat);
  sm.name = 'Mesh';
  parent.add(sm);
  sm.bind(skel, bindM);
  counts[names[r]] = tris[r].length / 3;
}
console.log('삼각형', JSON.stringify(counts));
hero.scene.userData.heroHf = true;
const glb = await new GLTFExporter().parseAsync(hero.scene, { binary: true });
writeFileSync(out, Buffer.from(glb));
console.log(out, Math.round(glb.byteLength / 1024), 'KB');
