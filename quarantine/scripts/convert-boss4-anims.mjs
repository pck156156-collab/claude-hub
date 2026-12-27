// 4차 보스 새 동작: Mixamo 동작(FBX, Without Skin · In Place 권장) 여러 개 → 보스 모델(boss.glb) 뼈대 → boss4/anims.glb 하나로
// 기존 보스 동작 · 일반 좀비 · 주인공 동작에는 손대지 않는다. 폴더에 있는 파일만 변환 (없는 동작은 게임이 임시 동작을 계속 씀)
// 사용: node scripts/convert-boss4-anims.mjs <프로젝트 루트> <FBX 폴더> <boss.glb> <출력 GLB>
//   FBX 파일 이름 = 아래 CLIPS 의 파일 이름 (예: boss_slam.fbx). 같은 폴더의 hits.json 에 타격 시각(초)을 적으면 함께 저장
//   예: { "boss_slam": 1.2, "reaper_slash1": 0.45 }  (없으면 동작 길이의 55% 를 타격 시각으로)
//   구간 자르기: { "boss_slam": { "start": 0.9, "end": 2.6, "hit": 1.78, "flatY": false } } (hit 은 원본 기준 초, flatY = 엉덩이 높이 변화 없앰)
// 원본 FBX 는 저장소에 넣지 않는다 (Mixamo 약관: 원본 재배포 금지). 옮긴 동작 데이터만 쓴다
const [root, dir, bossGlb, out] = process.argv.slice(2);
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { GLTFLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js').href);
const { FBXLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/FBXLoader.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);
console.warn = () => {};
const buf = (f) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const BONES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map((b) => s + b))];
/** 게임 이름 ← [원본 파일, 반복 여부] */
const ALL = {
  BossSlam: 'boss_slam', BossChargePrep: 'boss_charge_prep', BossChargeRecover: 'boss_charge_recover', BossRoar: 'boss_roar',
  ReaperSlash1: 'reaper_slash1', ReaperSlash2: 'reaper_slash2', ReaperSlash3: 'reaper_slash3',
  ReaperLeapPrep: 'reaper_leap_prep', ReaperLeap: 'reaper_leap', ReaperLand: 'reaper_land',
  PlagueSpit: 'plague_spit', PlaguePool: 'plague_pool',
};
// FBX(Mixamo) 또는 GLB(Higgsfield 리깅 + 동작 라이브러리, 'mixamorig:' 뼈 이름) 둘 다 받음
const srcFile = (f) => (existsSync(`${dir}/${f}.fbx`) ? `${dir}/${f}.fbx` : existsSync(`${dir}/${f}.glb`) ? `${dir}/${f}.glb` : null);
const CLIPS = Object.fromEntries(Object.entries(ALL).filter(([, f]) => srcFile(f)).map(([n, f]) => [n, [f, false]]));
if (!Object.keys(CLIPS).length) throw new Error('변환할 FBX 가 없음. 파일 이름: ' + Object.values(ALL).join(', '));
const hitsIn = existsSync(`${dir}/hits.json`) ? JSON.parse(readFileSync(`${dir}/hits.json`, 'utf8')) : {};
const hits = {};
const FPS = 18;

// GLTFLoader 는 텍스처를 읽으려 하므로 이미지 없이 뼈대만 쓴다
const boss = await new GLTFLoader().parseAsync(buf(bossGlb), '').catch(async () => null);
if (!boss) throw new Error('boss.glb 읽기 실패');
boss.scene.updateMatrixWorld(true);
const tb = (n) => { const o = boss.scene.getObjectByName(n); if (!o) throw new Error('뼈 없음 ' + n); return o; };
const rest = new Map();
for (const m of BONES) { const o = tb(m); rest.set(m, { q: o.getWorldQuaternion(new T.Quaternion()), p: o.getWorldPosition(new T.Vector3()) }); }
const yAxis = (q) => new T.Vector3(0, 1, 0).applyQuaternion(q);
const bossHip = rest.get('Hips').p.y;
const box = new T.Box3().setFromObject(boss.scene);
const bossH = box.max.y - box.min.y;

const clips = [];
const report = {};
for (const [name, [file, loop]] of Object.entries(CLIPS)) {
  const path = srcFile(file);
  let src, clip;
  if (path.endsWith('.glb')) { const g = await new GLTFLoader().parseAsync(buf(path), ''); src = g.scene; clip = g.animations[0]; }
  else { src = new FBXLoader().parse(buf(path), ''); clip = src.animations[0]; }
  if (!clip) throw new Error('동작 없음 ' + path);
  // Meshy 뼈 이름 (척추 순서가 Mixamo 와 반대: Spine02 → Spine01 → Spine)
  const MESHY = { Spine: 'Spine02', Spine1: 'Spine01', Spine2: 'Spine', Neck: 'neck' };
  const sb = (n) => src.getObjectByName('mixamorig' + n) ?? src.getObjectByName(MESHY[n] ?? n);
  src.updateMatrixWorld(true);
  const restSrc = new Map();
  for (const m of BONES) { const o = sb(m); restSrc.set(m, { q: o.getWorldQuaternion(new T.Quaternion()), p: o.getWorldPosition(new T.Vector3()) }); }
  const ratio = bossHip / restSrc.get('Hips').p.y;
  const off = new Map();
  for (const m of BONES) off.set(m, new T.Quaternion().setFromUnitVectors(yAxis(rest.get(m).q), yAxis(restSrc.get(m).q)));
  const mixer = new T.AnimationMixer(src);
  const act = mixer.clipAction(clip); act.setLoop(T.LoopOnce, 1); act.clampWhenFinished = true; act.play();
  const opt = typeof hitsIn[file] === 'object' ? hitsIn[file] : {};
  const t0 = opt.start ?? 0, t1 = Math.min(clip.duration - 1e-4, opt.end ?? 1e9);
  const hipAt = (t) => { mixer.setTime(t); src.updateMatrixWorld(true); return sb('Hips').getWorldPosition(new T.Vector3()); };
  const pStart = hipAt(t0), pEnd = hipAt(t1);
  const n = Math.max(2, Math.round((t1 - t0) * (name === 'BossIdle' ? 12 : FPS)) + 1);
  const times = new Float32Array(n);
  const qv = new Map(BONES.map((m) => [m, new Float32Array(n * 4)]));
  const hipP = new Float32Array(n * 3);
  const world = new Map();
  for (let i = 0; i < n; i++) {
    const t = t0 + ((t1 - t0) * i) / (n - 1);
    times[i] = t - t0;
    mixer.setTime(t); src.updateMatrixWorld(true);
    world.clear();
    for (const m of BONES) {
      const qs = sb(m).getWorldQuaternion(new T.Quaternion());
      const qw = qs.multiply(restSrc.get(m).q.clone().invert()).multiply(off.get(m)).multiply(rest.get(m).q);
      world.set(m, qw);
      const par = tb(m).parent;
      const pq = world.get(par.name) ?? par.getWorldQuaternion(new T.Quaternion());
      const lq = pq.clone().invert().multiply(qw);
      qv.get(m).set([lq.x, lq.y, lq.z, lq.w], i * 4);
    }
    // 엉덩이 위치: 제자리 (반복 동작은 앞으로 간 거리를 빼고, 한 번 동작은 시작 위치 기준)
    const hp = sb('Hips').getWorldPosition(new T.Vector3());
    if (loop) hp.addScaledVector(new T.Vector3().subVectors(pEnd, pStart), -(t - t0) / (t1 - t0));
    hp.x -= pStart.x - restSrc.get('Hips').p.x; hp.z -= pStart.z - restSrc.get('Hips').p.z;
    hp.sub(restSrc.get('Hips').p).multiplyScalar(ratio);
    hp.x = 0; hp.z = 0; // 제자리: 몸통 앞으로 내딛기는 없애고 높이 변화만
    if (opt.flatY) hp.y = 0;
    const w = rest.get('Hips').p.clone().add(hp);
    tb('Hips').parent.worldToLocal(w);
    hipP.set([w.x, w.y, w.z], i * 3);
  }
  const tracks = [new T.VectorKeyframeTrack('Hips.position', times, hipP)];
  for (const m of BONES) tracks.push(new T.QuaternionKeyframeTrack(`${m}.quaternion`, times, qv.get(m)));
  clips.push(new T.AnimationClip(name, times[n - 1], tracks));
  hits[name] = typeof hitsIn[file] === 'number' ? hitsIn[file] : typeof opt.hit === 'number' ? +(opt.hit - t0).toFixed(2) : +(times[n - 1] * 0.55).toFixed(2);
  const dist = Math.hypot(pEnd.x - pStart.x, pEnd.z - pStart.z) * ratio;
  report[name] = { sec: +(t1 - t0).toFixed(2), speed: +(dist / clip.duration).toFixed(2), perHeight: +(dist / clip.duration / bossH).toFixed(3) };
}
const scene = new T.Scene();
scene.userData.hits = hits;
const holder = new T.Object3D(); holder.name = 'boss-anim-holder';
for (const m of BONES) { const o = new T.Object3D(); o.name = m; holder.add(o); }
scene.add(holder);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips });
writeFileSync(out, Buffer.from(glb));
console.log(JSON.stringify(report), JSON.stringify(hits), 'bossH', bossH.toFixed(2), (glb.byteLength / 1024).toFixed(0) + ' KB');
