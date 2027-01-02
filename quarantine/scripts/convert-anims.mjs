// Mixamo 소총 애니메이션(FBX) → 주인공(Quaternius Animated Men) 뼈대용 동작 GLB
// 사용: node scripts/convert-anims.mjs <프로젝트 루트> <FBX 폴더> <주인공 GLB> <출력 GLB> [men|survivor|casual]
//   men: Quaternius Animated Men (긴소매) · survivor: Mixamo 뼈대 주인공 (뼈 이름 접두어 없음)
//   casual: 캐주얼 남자 (scripts/hero-rig/casual.py 로 Animated Men 과 같은 뼈 이름 · 구조로 바꾼 hero.glb)
// - 원본 캐릭터 메시는 버리고 동작만 옮긴다 (Mixamo 원본 파일은 저장소에 넣지 않음)
// - 휴식 자세 차이(Mixamo T 자세 ↔ 주인공 A 자세)는 뼈 방향(Y 축)을 맞추는 보정 회전으로 처리
// - 루트 이동(앞으로 걸어가는 거리)은 지우고 제자리 동작으로 만든다
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , root, dir, menGlb, out] = process.argv;
globalThis.self = globalThis;
globalThis.FileReader = class { readAsArrayBuffer(b) { b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); } };
const T = await import(pathToFileURL(root + '/node_modules/three/build/three.module.js').href);
const { GLTFLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js').href);
const { FBXLoader } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/loaders/FBXLoader.js').href);
const { GLTFExporter } = await import(pathToFileURL(root + '/node_modules/three/examples/jsm/exporters/GLTFExporter.js').href);
console.warn = () => {};
const buf = (f) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const RIG = process.argv[6] ?? 'men';
/** 주인공 뼈 ← Mixamo 뼈 (부모가 먼저 오도록) */
const MEN_MAP = [
  ['Body', 'Hips'], ['Hips', 'Hips'], ['Abdomen', 'Spine'], ['Torso', 'Spine2'], ['Neck', 'Neck'], ['Head', 'Head'],
  ...['L', 'R'].flatMap((s) => {
    const S = s === 'L' ? 'Left' : 'Right';
    return [[`Shoulder${s}`, `${S}Shoulder`], [`UpperArm${s}`, `${S}Arm`], [`LowerArm${s}`, `${S}ForeArm`], [`Palm${s}`, `${S}Hand`],
      [`MiddleHand${s}`, `${S}HandMiddle1`], [`Fingers${s}`, `${S}HandMiddle2`], [`Thumb1${s}`, `${S}HandThumb1`], [`Thumb2${s}`, `${S}HandThumb2`],
      [`UpperLeg${s}`, `${S}UpLeg`], [`LowerLeg${s}`, `${S}Leg`], [`Foot${s}`, `${S}Foot`]];
  }),
];
const SURV_MAP = [
  ['Hips', 'Hips'], ['Spine', 'Spine'], ['Spine1', 'Spine1'], ['Spine2', 'Spine2'], ['Neck', 'Neck'], ['Head', 'Head'],
  ...['Left', 'Right'].flatMap((S) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map((b) => [S + b, S + b])),
];
const MAP = RIG === 'survivor' ? SURV_MAP : MEN_MAP;
/** 몸 위치를 싣는 뼈 */
const ROOTB = RIG === 'survivor' ? 'Hips' : 'Body';
/** 게임 이름 ← [원본 파일, 자르기('stop' 멈추는 부분 · 'turn' 제자리 돌기) 또는 null, 쓰는 부분('L' 다리 · 'U' 상체), 좌우 뒤집기] */
const CLIPS = {
  idle: ['Rifle Idle', null, 'LU'], run: ['Rifle Run', null, 'LU'], run2: ['Rifle Run (1)', null, 'L'], walkFire: ['Shoot Rifle', null, 'L'],
  walkFire2: ['Firing Rifle (1)', null, 'LU'], runFire: ['Firing Rifle (2)', null, 'LU'], fire: ['Firing Rifle', null, 'U'],
  raise: ['Rifle Down To Aim', null, 'U'], stop: ['Rifle Walk To Stop', 'stop', 'LU'],
  // 2차: 8 방향 이동 (다리만) · 뒤로 · 멈춤 · 제자리 돌기
  fl: ['Run Forward Left', null, 'L'], l: ['Run Left', null, 'L'], bl: ['Run Backward Left', null, 'L'], b: ['Sprint Backward', null, 'L'],
  br: ['Run Backward Right', null, 'L'], r: ['Run Right', null, 'L'], fr: ['Sprint Forward Right', null, 'L'],
  runBack: ['Run Backwards', null, 'L'], walkBack: ['Walk Backward', null, 'L'], bRun: ['Backwards Rifle Run', null, 'LU'], bWalk: ['Backwards Rifle Walk', null, 'LU'],
  turnL: ['Rifle Turn', 'turn', 'L'], turnR: ['Rifle Turn', 'turn', 'L', true],
  runStop: ['Rifle Run To Stop', 'stop', 'LU'], backRunStop: ['Rifle Backward Run To Stop', 'stop', 'LU'], backWalkStop: ['Rifle Backward Walk To Stop', 'stop', 'LU'],
};
// mx6: 비주얼 개편 애니메이션 — Pro Rifle Pack 8 방향 걷기 · 달리기 · 질주 (상체 · 하체 한 세트) · 대기 · 제자리 90° 돌기
//   사용: node scripts/convert-anims.mjs . <FBX 폴더> src/assets/models/hero.glb src/assets/models/hero-anims-mx6.glb casual mx6
const DIR8 = (g, m) => Object.fromEntries(Object.entries(m).map(([d, f]) => [`${g}_${d}`, [f, null, 'LU']]));
const CLIPS6 = {
  ...DIR8('w', { f: 'walk forward', fl: 'walk forward left', fr: 'walk forward right', l: 'walk left', r: 'walk right', b: 'Walk Backward', bl: 'walk backward left', br: 'walk backward right' }),
  ...DIR8('r', { f: 'run forward', fl: 'Run Forward Left', fr: 'run forward right', l: 'Run Left', r: 'Run Right', b: 'run backward', bl: 'Run Backward Left', br: 'Run Backward Right' }),
  ...DIR8('s', { f: 'sprint forward', fl: 'sprint forward left', fr: 'Sprint Forward Right', l: 'sprint left', r: 'sprint right', b: 'Sprint Backward', bl: 'sprint backward left', br: 'sprint backward right' }),
  idleA: ['idle aiming', null, 'LU'], idleN: ['idle', null, 'LU'],
  // 권총 (C3~C5): 앞 · 뒤 걷기 · 달리기, 옆걸음(왼 = strafe, 오른 = strafe (2)), 대기
  p_idle: ['pistol idle', null, 'S'], p_wf: ['pistol walk', null, 'S'], p_wb: ['pistol walk backward', null, 'S'],
  p_rf: ['pistol run', null, 'S'], p_rb: ['pistol run backward', null, 'S'], p_sl: ['pistol strafe', null, 'S'], p_sr: ['pistol strafe (2)', null, 'S'],
  // 재장전 몸 동작 (C7): 엉덩이 회전 · 배 · 가슴만 — 팔은 직접 만든 재장전 손 동작, 다리는 이동 동작 그대로
  rl_body: ['Reloading', null, 'S'],
  t90L: ['turn 90 left', 'turn', 'LU'], t90R: ['turn 90 right', 'turn', 'LU'],
};
const SET6 = process.argv[7] === 'mx6';
if (SET6) { for (const k of Object.keys(CLIPS)) delete CLIPS[k]; Object.assign(CLIPS, CLIPS6); }
const LEG = RIG === 'survivor'
  ? new Set(['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'])
  : new Set(['Body', 'UpperLegL', 'LowerLegL', 'FootL', 'UpperLegR', 'LowerLegR', 'FootR']);
const swapLR = (n) => n.replace(/^Left/, '\0').replace(/^Right/, 'Left').replace(/^\0/, 'Right');
const mirQ = (q) => new T.Quaternion(q.x, -q.y, -q.z, q.w);
const FPS = process.argv[7] === 'mx6' ? 30 : 20;

// ── 주인공 뼈대 (휴식 자세)
const men = await new GLTFLoader().parseAsync(buf(menGlb), '');
// 게임과 같은 템플릿(긴소매)의 뼈대. 게임(ZombieModels)처럼 뼈 이름의 _숫자 꼬리를 뗀다
const menRoot = RIG === 'men' ? men.scene.getObjectByName('Model_Male_LongSleeve') : men.scene;
if (RIG === 'men') menRoot.traverse((o) => { if (!o.isMesh && o !== menRoot) o.name = o.name.replace(/_\d+$/, ''); });
men.scene.updateMatrixWorld(true);
const mb = (n) => { const o = menRoot.getObjectByName(n); if (!o) throw new Error('뼈 없음 ' + n); return o; };
const restMen = new Map();
for (const [m] of MAP) { const o = mb(m); restMen.set(m, { q: o.getWorldQuaternion(new T.Quaternion()), p: o.getWorldPosition(new T.Vector3()), lq: o.quaternion.clone(), lp: o.position.clone() }); }
const yAxis = (q) => new T.Vector3(0, 1, 0).applyQuaternion(q);
const menHip = restMen.get(ROOTB).p.y;

const files = readdirSync(dir).filter((f) => f.endsWith('.fbx'));
const clips = [];
const report = {};
for (const [name, [file, cut, parts, mirror]] of Object.entries(CLIPS)) {
  const f = files.find((x) => x === file + '.fbx');
  if (!f) throw new Error('파일 없음 ' + file);
  const src = new FBXLoader().parse(buf(`${dir}/${f}`), '');
  const clip = src.animations[0];
  if (!clip || !clip.tracks.length) throw new Error('동작 없음 ' + file);
  const sb0 = (n) => src.getObjectByName('mixamorig' + n);
  // 좌우 뒤집기: 반대쪽 뼈를 읽어 X 축 거울상으로
  const sb = (n) => sb0(mirror ? swapLR(n) : n);
  const wq = (o) => { const q = o.getWorldQuaternion(new T.Quaternion()); return mirror ? mirQ(q) : q; };
  const wp = (o) => { const p = o.getWorldPosition(new T.Vector3()); if (mirror) p.x = -p.x; return p; };
  src.updateMatrixWorld(true);
  // 휴식 자세: 동작을 적용하기 전 (FBX 기본 = T 자세)
  const restSrc = new Map();
  for (const [, s] of MAP) if (!restSrc.has(s)) { const o = sb(s); restSrc.set(s, { q: wq(o), p: wp(o) }); }
  const srcHip = restSrc.get('Hips').p.y;
  const ratio = menHip / srcHip;
  // 뼈마다: 주인공 휴식 방향 → Mixamo 휴식 방향 보정 (세계 좌표)
  const off = new Map();
  for (const [m, s] of MAP) off.set(m, new T.Quaternion().setFromUnitVectors(yAxis(restMen.get(m).q), yAxis(restSrc.get(s).q)));

  const mixer = new T.AnimationMixer(src);
  const act = mixer.clipAction(clip); act.setLoop(T.LoopOnce, 1); act.clampWhenFinished = true; act.play();
  let t0 = 0, t1 = clip.duration;
  // 걷다 멈춤: 엉덩이 앞 속도가 걷기 속도의 절반 아래로 떨어지기 조금 전부터 끝까지
  const hipAt = (t) => { mixer.setTime(t); src.updateMatrixWorld(true); return wp(sb('Hips')); };
  if (cut === 'stop') {
    // 멈춤: 남은 이동 거리(수평)가 0.2 m 이하가 되는 곳부터. 게임 속 주인공은 바로 서므로
    // 그 앞 구간을 쓰면 시작할 때 몸이 앞뒤로 크게 튀었다가 미끄러져 돌아온다
    const end = hipAt(clip.duration - 1e-4);
    for (let t = 0; t < clip.duration - 0.3; t += 0.02) {
      const h = hipAt(t);
      if (Math.hypot(h.x - end.x, h.z - end.z) <= 20) { t0 = t; break; }
    }
  }
  t1 -= 1e-4;
  const n = Math.max(2, Math.round((t1 - t0) * (name === 'idle' ? 12 : name === 'p_idle' || name === 'rl_body' ? 8 : name.startsWith('p_') ? 15 : FPS)) + 1);
  const times = new Float32Array(n);
  const qv = new Map(MAP.map(([m]) => [m, new Float32Array(n * 4)]));
  const bodyP = new Float32Array(n * 3);
  const pStart = hipAt(t0), pEnd = hipAt(t1);
  const loop = cut === null && name !== 'raise';
  // 제자리 돌기: 엉덩이가 도는 각도(시작 기준)를 빼서 몸은 정면 그대로, 발만 디디게
  const yawAt = (t) => { mixer.setTime(t); src.updateMatrixWorld(true); const v = new T.Vector3(0, 0, 1).applyQuaternion(wq(sb('Hips'))); return Math.atan2(v.x, v.z); };
  const yaw0 = yawAt(t0);
  let totalYaw = 0;
  const world = new Map();
  // 이동 반복 동작은 걸음 주기 시작을 맞춘다: 왼발이 가는 방향으로 가장 멀리 나간 순간을 0 으로.
  // 방향이 다른 동작끼리 섞거나 넘어갈 때 다리가 꼬이지 않게
  let shift = 0;
  const travel = new T.Vector3(pEnd.x - pStart.x, 0, pEnd.z - pStart.z);
  if (loop && travel.length() > 30) {
    travel.normalize();
    let best = -1e9;
    for (let k = 0; k < 60; k++) {
      const tt = t0 + ((t1 - t0) * k) / 60;
      mixer.setTime(tt); src.updateMatrixWorld(true);
      const d = wp(sb('LeftFoot')).sub(wp(sb('Hips'))).dot(travel);
      if (d > best) { best = d; shift = tt - t0; }
    }
  }
  for (let i = 0; i < n; i++) {
    const t = t0 + ((((t1 - t0) * i) / (n - 1) + shift) % (t1 - t0 + 1e-9));
    times[i] = ((t1 - t0) * i) / (n - 1);
    mixer.setTime(t);
    src.updateMatrixWorld(true);
    world.clear();
    let unYaw = null;
    if (cut === 'turn') {
      const v = new T.Vector3(0, 0, 1).applyQuaternion(wq(sb('Hips')));
      let y = Math.atan2(v.x, v.z) - yaw0; y = Math.atan2(Math.sin(y), Math.cos(y));
      totalYaw = y;
      unYaw = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -y);
    }
    for (const [m, s] of MAP) {
      const so = sb(s);
      const qs = wq(so);
      if (unYaw) qs.premultiply(unYaw);
      // 원하는 세계 회전 = (Mixamo 현재 · Mixamo 휴식⁻¹) · 보정 · 주인공 휴식
      const delta = qs.multiply(restSrc.get(s).q.clone().invert());
      const qw = delta.multiply(off.get(m)).multiply(restMen.get(m).q);
      world.set(m, qw);
      // 부모의 세계 회전 (부모가 매핑돼 있으면 그 값, 아니면 휴식 자세)
      const o = mb(m);
      const par = o.parent;
      const pq = world.get(par.name) ?? par.getWorldQuaternion(new T.Quaternion());
      const lq = pq.clone().invert().multiply(qw);
      qv.get(m).set([lq.x, lq.y, lq.z, lq.w], i * 4);
    }
    // 몸 위치: 엉덩이 이동(휴식 기준)을 주인공 비율로. 반복 동작은 앞으로 나아간 거리만큼 빼서 제자리로
    const hp = wp(sb('Hips')).sub(restSrc.get('Hips').p);
    if (cut === 'turn') { hp.x = 0; hp.z = 0; }
    else if (loop) hp.addScaledVector(new T.Vector3().subVectors(pEnd, pStart), -(t - t0) / (t1 - t0)).sub(new T.Vector3(pStart.x - restSrc.get('Hips').p.x, 0, pStart.z - restSrc.get('Hips').p.z));
    else { const e = new T.Vector3().subVectors(pEnd, restSrc.get('Hips').p); hp.x -= e.x; hp.z -= e.z; }
    hp.multiplyScalar(ratio);
    const body = mb(ROOTB);
    const bw = restMen.get(ROOTB).p.clone().add(hp);
    body.parent.worldToLocal(bw);
    bodyP.set([bw.x, bw.y, bw.z], i * 3);
  }
  // 'S': 엉덩이 회전 · 배 · 가슴만 (권총 상체 동작 — 다리 · 팔은 쓰지 않아 파일을 줄임)
  const SPINE = new Set([ROOTB, 'Abdomen', 'Torso']);
  const keep = (m) => parts === 'S' ? SPINE.has(m) : parts.includes(LEG.has(m) ? 'L' : 'U');
  const tracks = keep(ROOTB) && parts !== 'S' ? [new T.VectorKeyframeTrack(`${ROOTB}.position`, times, bodyP)] : [];
  for (const [m] of MAP) if (keep(m)) tracks.push(new T.QuaternionKeyframeTrack(`${m}.quaternion`, times, qv.get(m)));
  const c = new T.AnimationClip(name, times[n - 1], tracks);
  clips.push(c);
  const dist = pEnd.distanceTo(pStart) / 100;
  report[name] = { shift: +shift.toFixed(2), yaw: +(totalYaw * 57.3).toFixed(0), file, sec: +(t1 - t0).toFixed(2), from: +t0.toFixed(2), speed: +(dist / clip.duration).toFixed(2), menSpeed: +((dist * ratio * 100) / clip.duration).toFixed(3) };
}
// 동작만 담은 GLB (뼈 이름으로 연결되므로 빈 노드 하나에 붙여 내보냄)
const scene = new T.Scene();
const holder = new T.Object3D(); holder.name = 'anim-holder';
// GLTFExporter 는 트랙 대상 노드가 있어야 하므로 이름만 같은 빈 노드를 만든다
for (const [m] of MAP) { const o = new T.Object3D(); o.name = m; holder.add(o); }
scene.add(holder);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips });
writeFileSync(out, Buffer.from(glb));
console.log(JSON.stringify(report), (glb.byteLength / 1024).toFixed(0) + ' KB');
