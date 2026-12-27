// Higgsfield 리깅 동작(GLB, 뼈 이름 Hips/Spine02/Spine01/Spine/neck/Head/LeftArm…) → 주인공 뼈대(hero.glb)용 동작 GLB
// 사용: node scripts/convert-hero-anim-hf.mjs <프로젝트 루트> <주인공 hero.glb> <출력 GLB> <게임이름=파일.glb[:부분]> ...
//   부분: LU(다리+상체, 기본) · L(다리만) · U(상체만). 예) run=charge.glb:LU run2=charge.glb:L
// - 방식은 convert-anims.mjs 와 같음: 뼈 방향(Y 축) 보정 회전 + 세계 회전 차이 → 주인공 지역 회전
// - 루트 이동(앞으로 나아간 거리)은 빼서 제자리 반복 동작으로, 걸음 주기 시작은 왼발이 가장 앞으로 나간 순간
// - 손가락 뼈가 없는 리그라 손가락은 게임 코드(쥐기)가 그대로 맡는다
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , root, heroGlb, out, ...specs] = process.argv;
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { GLTFLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);
console.warn = () => {};
const buf = (f) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

/** 주인공 뼈 ← Higgsfield 뼈 (부모가 먼저) */
const MAP = [
  ['Body', 'Hips'], ['Hips', 'Hips'], ['Abdomen', 'Spine01'], ['Torso', 'Spine'], ['Neck', 'neck'], ['Head', 'Head'],
  ...['L', 'R'].flatMap((s) => {
    const S = s === 'L' ? 'Left' : 'Right';
    return [[`Shoulder${s}`, `${S}Shoulder`], [`UpperArm${s}`, `${S}Arm`], [`LowerArm${s}`, `${S}ForeArm`], [`Palm${s}`, `${S}Hand`],
      [`UpperLeg${s}`, `${S}UpLeg`], [`LowerLeg${s}`, `${S}Leg`], [`Foot${s}`, `${S}Foot`]];
  }),
];
const LEG = new Set(['Body', 'UpperLegL', 'LowerLegL', 'FootL', 'UpperLegR', 'LowerLegR', 'FootR']);
const FPS = 30;

const hero = await new GLTFLoader().parseAsync(buf(heroGlb), '');
hero.scene.updateMatrixWorld(true);
const hb = (n) => { const o = hero.scene.getObjectByName(n); if (!o) throw new Error('주인공 뼈 없음 ' + n); return o; };
const restH = new Map();
for (const [m] of MAP) { const o = hb(m); restH.set(m, { q: o.getWorldQuaternion(new T.Quaternion()), p: o.getWorldPosition(new T.Vector3()) }); }
const yAxis = (q) => new T.Vector3(0, 1, 0).applyQuaternion(q);
const heroHip = restH.get('Body').p.y;

const clips = [], report = {};
for (const spec of specs) {
  const [name, rest] = spec.split('=');
  const [file, parts = 'LU'] = rest.split(':');
  const src = await new GLTFLoader().parseAsync(buf(file), '');
  const clip = src.animations[0];
  if (!clip) throw new Error('동작 없음 ' + file);
  const s = src.scene;
  s.updateMatrixWorld(true);
  const sb = (n) => { const o = s.getObjectByName(n); if (!o) throw new Error('원본 뼈 없음 ' + n); return o; };
  const wq = (o) => o.getWorldQuaternion(new T.Quaternion());
  const wp = (o) => o.getWorldPosition(new T.Vector3());
  // 휴식 자세 = 동작을 적용하기 전 노드 기본값
  const restS = new Map();
  for (const [, n] of MAP) if (!restS.has(n)) { const o = sb(n); restS.set(n, { q: wq(o), p: wp(o) }); }
  const ratio = heroHip / restS.get('Hips').p.y;
  const mixer = new T.AnimationMixer(s);
  mixer.clipAction(clip).play();
  const t0 = 0, t1 = clip.duration - 1e-4;
  const at = (t) => { mixer.setTime(t); s.updateMatrixWorld(true); };
  at(t0); const pStart = wp(sb('Hips')); at(t1); const pEnd = wp(sb('Hips'));
  const travel = new T.Vector3(pEnd.x - pStart.x, 0, pEnd.z - pStart.z);
  const dist = travel.length();
  // 진행 방향이 원본 +Z 가 아니면 그만큼 돌려 주인공 정면(+Z)으로
  const fix = dist > 0.05 ? new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -Math.atan2(travel.x, travel.z)) : new T.Quaternion();
  // 뼈마다: 주인공 휴식 방향 → 원본 휴식 방향(진행 방향을 +Z 로 돌린 뒤) 보정
  const off = new Map();
  for (const [m, nm] of MAP) off.set(m, new T.Quaternion().setFromUnitVectors(yAxis(restH.get(m).q), yAxis(fix.clone().multiply(restS.get(nm).q))));
  let shift = 0;
  if (dist > 0.05) {
    const dir = travel.clone().normalize(); let best = -1e9;
    for (let k = 0; k < 60; k++) { const tt = t0 + ((t1 - t0) * k) / 60; at(tt); const d = wp(sb('LeftFoot')).sub(wp(sb('Hips'))).dot(dir); if (d > best) { best = d; shift = tt - t0; } }
  }
  const n = Math.max(2, Math.round((t1 - t0) * FPS) + 1);
  const times = new Float32Array(n), bodyP = new Float32Array(n * 3);
  const qv = new Map(MAP.map(([m]) => [m, new Float32Array(n * 4)]));
  const world = new Map();
  for (let i = 0; i < n; i++) {
    const t = t0 + ((((t1 - t0) * i) / (n - 1) + shift) % (t1 - t0 + 1e-9));
    times[i] = ((t1 - t0) * i) / (n - 1);
    at(t);
    world.clear();
    for (const [m, nm] of MAP) {
      const qs = fix.clone().multiply(wq(sb(nm)));
      const r0 = fix.clone().multiply(restS.get(nm).q);
      const delta = qs.multiply(r0.invert());
      const qw = delta.multiply(off.get(m)).multiply(restH.get(m).q);
      world.set(m, qw);
      const par = hb(m).parent;
      const pq = world.get(par.name) ?? par.getWorldQuaternion(new T.Quaternion());
      const lq = pq.clone().invert().multiply(qw);
      qv.get(m).set([lq.x, lq.y, lq.z, lq.w], i * 4);
    }
    // 몸 위치: 휴식 대비 엉덩이 이동에서 앞으로 나아간 몫을 빼고, 주인공 비율로
    const hp = wp(sb('Hips')).sub(restS.get('Hips').p);
    hp.addScaledVector(new T.Vector3().subVectors(pEnd, pStart), -(t - t0) / (t1 - t0)).sub(new T.Vector3(pStart.x - restS.get('Hips').p.x, 0, pStart.z - restS.get('Hips').p.z));
    hp.applyQuaternion(fix).multiplyScalar(ratio);
    const body = hb('Body');
    const bw = restH.get('Body').p.clone().add(hp);
    body.parent.worldToLocal(bw);
    bodyP.set([bw.x, bw.y, bw.z], i * 3);
  }
  const keep = (m) => parts.includes(LEG.has(m) ? 'L' : 'U');
  const tracks = keep('Body') ? [new T.VectorKeyframeTrack('Body.position', times, bodyP)] : [];
  for (const [m] of MAP) if (keep(m)) tracks.push(new T.QuaternionKeyframeTrack(`${m}.quaternion`, times, qv.get(m)));
  clips.push(new T.AnimationClip(name, times[n - 1], tracks));
  report[name] = { file: file.split('/').pop(), sec: +(t1 - t0).toFixed(2), srcSpeed: +(dist / clip.duration).toFixed(2), heroSpeed: +((dist * ratio) / clip.duration).toFixed(2), ratio: +ratio.toFixed(3), shift: +shift.toFixed(2) };
}
const scene = new T.Scene();
const holder = new T.Object3D(); holder.name = 'anim-holder';
for (const [m] of MAP) { const o = new T.Object3D(); o.name = m; holder.add(o); }
scene.add(holder);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips });
writeFileSync(out, Buffer.from(glb));
console.log(JSON.stringify(report), (glb.byteLength / 1024).toFixed(0) + ' KB');
