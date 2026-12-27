// Higgsfield 리깅 동작(GLB, 뼈 이름 Hips/Spine02/Spine01/Spine/neck/Head/LeftArm…) → 주인공 뼈대(hero.glb)용 동작 GLB
// 사용: node scripts/convert-hero-anim-hf.mjs <프로젝트 루트> <주인공 hero.glb> <출력 GLB> <게임이름=파일.glb[:부분]> ...
//   부분 글자: L(다리) · U(상체) (기본 LU) + 선택 H(골반 기울기 절반) · R(거꾸로 재생) · M(좌우 대칭: 왼쪽 동작 → 오른쪽) · F(진행 방향을 정면으로 돌림) · T(제자리 돌기: 몸 방향 고정)
//   예) run2=charge.glb:LF  r=walkLeft.glb:LM  turnR=turnLeft.glb:LMT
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
const SRC = new Map(MAP);
const opp = (m) => (/[LR]$/.test(m) && m !== 'Body' ? m.slice(0, -1) + (m.endsWith('L') ? 'R' : 'L') : m);
/** 거울(x → -x) 대칭 회전 */
const mirQ = (q) => q.set(q.x, -q.y, -q.z, q.w);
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
  const [file, parts0 = 'LU'] = rest.split(':');
  const parts = /[LU]/.test(parts0) ? parts0 : parts0 + 'LU';
  const HALF = parts.includes('H');
  // S: 첫 자세를 그대로 두고 숨쉬기만 (대기 자세 만들기)
  const STILL = parts.includes('S');
  // Y각도: 다리(허벅지 · 정강이 · 발)만 그 각도로 돌려 같은 달리기를 대각선 · 옆으로 (골반 · 상체는 정면 그대로)
  const ym = parts0.match(/Y(-?\d+)/);
  const legRot = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), ym ? (+ym[1] * Math.PI) / 180 : 0);
  const MIR = parts.includes('M'), FWD = parts.includes('F'), TURN = parts.includes('T'), REV = parts.includes('R');
  const srcOf = (m) => SRC.get(MIR ? opp(m) : m);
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
  const at = (t) => { mixer.setTime(REV ? clip.duration - 1e-4 - t : t); s.updateMatrixWorld(true); };
  at(t0); const pStart = wp(sb('Hips')); at(t1); const pEnd = wp(sb('Hips'));
  const travel = new T.Vector3(pEnd.x - pStart.x, 0, pEnd.z - pStart.z);
  // 제자리 동작(루트 이동 없음)이면 디딘 발(낮은 발)이 엉덩이 기준으로 뒤로 가는 속도로 진행 속도 · 방향 추정
  const K = 120, dt = (t1 - t0) / K; const gv = new T.Vector3();
  {
    const smp = [];
    for (let k = 0; k <= K; k++) { at(t0 + dt * k); const h = wp(sb('Hips')); smp.push({ L: wp(sb('LeftFoot')).sub(h), R: wp(sb('RightFoot')).sub(h), hy: h.y }); }
    let cnt = 0;
    for (const f of ['L', 'R']) {
      const ys = smp.map((o) => o[f].y + o.hy); const lo = Math.min(...ys);
      for (let k = 1; k <= K; k++) if (ys[k] < lo + 0.035 && ys[k - 1] < lo + 0.035) { gv.x -= smp[k][f].x - smp[k - 1][f].x; gv.z -= smp[k][f].z - smp[k - 1][f].z; cnt++; }
    }
    if (cnt) gv.divideScalar(cnt * dt);
  }
  if (STILL) { travel.set(0, 0, 0); gv.set(0, 0, 0); pEnd.copy(pStart); }
  else if (travel.length() < 0.05 * clip.duration) { travel.copy(gv).multiplyScalar(clip.duration); pEnd.copy(pStart); }
  const dist = travel.length();
  const inPlace = pEnd.equals(pStart);
  // 진행 방향이 원본 +Z 가 아니면 그만큼 돌려 주인공 정면(+Z)으로
  const fix = FWD && !inPlace && dist > 0.05 ? new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -Math.atan2(travel.x, travel.z)) : new T.Quaternion();
  // 뼈마다: 주인공 휴식 방향 → 원본 휴식 방향(진행 방향을 +Z 로 돌린 뒤) 보정
  const off = new Map();
  for (const [m] of MAP) {
    const v = yAxis(fix.clone().multiply(restS.get(srcOf(m)).q));
    if (MIR) v.x = -v.x;
    off.set(m, new T.Quaternion().setFromUnitVectors(yAxis(restH.get(m).q), v));
  }
  let shift = 0;
  if (dist > 0.05 && !TURN) {
    // 걸음 주기 시작: (주인공) 왼발이 가는 방향으로 가장 멀리 나간 순간. 대칭이면 원본 오른발
    const dir = travel.clone().normalize(); let best = -1e9;
    const foot = MIR ? 'RightFoot' : 'LeftFoot';
    for (let k = 0; k < 60; k++) { const tt = t0 + ((t1 - t0) * k) / 60; at(tt); const d = wp(sb(foot)).sub(wp(sb('Hips'))).dot(dir); if (d > best) { best = d; shift = tt - t0; } }
  }
  const hipYaw = () => { const v = new T.Vector3(0, 0, 1).applyQuaternion(wq(sb('Hips'))); return Math.atan2(v.x, v.z); };
  at(t0); const yaw0 = hipYaw(); let totalYaw = 0;
  const n = Math.max(2, Math.round((t1 - t0) * FPS) + 1);
  const times = new Float32Array(n), bodyP = new Float32Array(n * 3);
  const qv = new Map(MAP.map(([m]) => [m, new Float32Array(n * 4)]));
  const world = new Map();
  for (let i = 0; i < n; i++) {
    const t = t0 + ((((t1 - t0) * i) / (n - 1) + shift) % (t1 - t0 + 1e-9));
    times[i] = ((t1 - t0) * i) / (n - 1);
    at(STILL ? t0 : t);
    world.clear();
    let unYaw = null;
    if (TURN) { let y = hipYaw() - yaw0; y = Math.atan2(Math.sin(y), Math.cos(y)); totalYaw = y; unYaw = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -y); }
    for (const [m] of MAP) {
      const nm = srcOf(m);
      const qs = fix.clone().multiply(wq(sb(nm)));
      if (unYaw) qs.premultiply(unYaw);
      const r0 = fix.clone().multiply(restS.get(nm).q);
      const delta = qs.multiply(r0.invert());
      if (MIR) mirQ(delta);
      // H: 골반(몸) 기울기를 절반으로 (뒤로 달리기에서 앞으로 숙인 몸이 어색해서)
      if (HALF && (m === 'Body' || m === 'Hips')) delta.slerp(new T.Quaternion(), 0.5);
      const qw = delta.multiply(off.get(m)).multiply(restH.get(m).q);
      if (ym && /^(UpperLeg|LowerLeg|Foot)/.test(m)) qw.premultiply(legRot);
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
    if (MIR) hp.x = -hp.x;
    if (TURN) { hp.x = 0; hp.z = 0; }
    if (STILL) hp.y += (-0.006 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)))) / 2 / ratio;
    if (ym) { const y0 = hp.y; hp.y = 0; hp.applyQuaternion(legRot); hp.y = y0; }
    const body = hb('Body');
    const bw = restH.get('Body').p.clone().add(hp);
    body.parent.worldToLocal(bw);
    bodyP.set([bw.x, bw.y, bw.z], i * 3);
  }
  // 반복 동작은 고리 모양으로 한 번 부드럽게 (1-2-1): 모션 캡처의 잔떨림 · 프레임 사이 튐을 줄인다
  if (!TURN && n > 4) {
    const N = n - 1;
    const sm = (arr, w) => {
      const src = arr.slice();
      for (let i = 0; i < N; i++) {
        const a = (i - 1 + N) % N, b = (i + 1) % N;
        for (let c = 0; c < w; c++) {
          let va = src[a * w + c], vb = src[b * w + c];
          if (w === 4) { const dA = src.slice(a * 4, a * 4 + 4).reduce((s2, v, k) => s2 + v * src[i * 4 + k], 0); const dB = src.slice(b * 4, b * 4 + 4).reduce((s2, v, k) => s2 + v * src[i * 4 + k], 0); if (dA < 0) va = -va; if (dB < 0) vb = -vb; }
          arr[i * w + c] = (va + 2 * src[i * w + c] + vb) / 4;
        }
        if (w === 4) { const l = Math.hypot(arr[i * 4], arr[i * 4 + 1], arr[i * 4 + 2], arr[i * 4 + 3]); for (let c = 0; c < 4; c++) arr[i * 4 + c] /= l; }
      }
      for (let c = 0; c < w; c++) arr[N * w + c] = arr[c];
    };
    for (const v of qv.values()) sm(v, 4);
    sm(bodyP, 3);
  }
  const keep = (m) => parts.includes(LEG.has(m) ? 'L' : 'U');
  const tracks = keep('Body') ? [new T.VectorKeyframeTrack('Body.position', times, bodyP)] : [];
  for (const [m] of MAP) if (keep(m)) tracks.push(new T.QuaternionKeyframeTrack(`${m}.quaternion`, times, qv.get(m)));
  clips.push(new T.AnimationClip(name, times[n - 1], tracks));
  report[name] = { file: file.split('/').pop(), sec: +(t1 - t0).toFixed(2), srcSpeed: +(dist / clip.duration).toFixed(2), footSpeed: +gv.length().toFixed(2), inPlace, heroSpeed: +((dist * ratio) / clip.duration).toFixed(2), ratio: +ratio.toFixed(3), shift: +shift.toFixed(2), dir: Math.round((Math.atan2(travel.x, travel.z) * 180) / Math.PI) * (MIR ? -1 : 1), yaw: Math.round((totalYaw * 180) / Math.PI) };
}
// 제자리 돌기: 시작 · 끝 자세를 대기(idle) 첫 자세로 이어 붙임 → 대기 ↔ 돌기가 섞일 때 발이 끌리지 않게
const idleClip = clips.find((c) => c.name === 'idle');
if (idleClip) {
  const ss = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  for (const c of clips) {
    if (!/^turn/.test(c.name)) continue;
    for (const tr of c.tracks) {
      const it = idleClip.tracks.find((x) => x.name === tr.name); if (!it) continue;
      const w = tr.values.length / tr.times.length, D = c.duration;
      for (let i = 0; i < tr.times.length; i++) {
        const u = tr.times[i] / D, k = Math.max(1 - ss(u / 0.25), ss((u - 0.6) / 0.4));
        if (w === 4) {
          const a = new T.Quaternion().fromArray(tr.values, i * 4), b = new T.Quaternion().fromArray(it.values, 0);
          a.slerp(b, k).toArray(tr.values, i * 4);
        } else for (let j = 0; j < w; j++) tr.values[i * w + j] += (it.values[j] - tr.values[i * w + j]) * k;
      }
    }
  }
}
const scene = new T.Scene();
const holder = new T.Object3D(); holder.name = 'anim-holder';
for (const [m] of MAP) { const o = new T.Object3D(); o.name = m; holder.add(o); }
scene.add(holder);
const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips });
writeFileSync(out, Buffer.from(glb));
console.log(JSON.stringify(report), (glb.byteLength / 1024).toFixed(0) + ' KB');
