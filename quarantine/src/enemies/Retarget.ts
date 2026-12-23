/**
 * 실행 중 동작 옮기기: 한 뼈대(Mixamo 이름)의 동작을 다른 뼈대(같은 이름, 다른 비율 · 축)로.
 * 파일을 더 싣지 않고 보스 좀비 동작을 일반 좀비 10종에 나눠 쓰려고 쓴다.
 *
 * 뼈마다 "쉬는 자세의 뼈 방향"을 맞추는 회전 O 를 구해 두고, 원본의 월드 회전 변화량을 그대로 얹는다:
 *   대상 월드 = 원본(t) · 원본 쉬는 자세⁻¹ · O · 대상 쉬는 자세
 * 뼈 방향은 축이 아니라 다음 뼈 위치로 잰다 (3ds Max Biped 는 X 축, Mixamo 는 Y 축이 뼈 방향).
 */
import * as THREE from 'three';

const SIDES = ['Left', 'Right'] as const;
/** 옮기는 뼈 (부모가 먼저) */
export const RETARGET_BONES = [
  'Hips', 'Spine', 'Spine2', 'Neck', 'Head',
  ...SIDES.flatMap((s) => [`${s}Shoulder`, `${s}Arm`, `${s}ForeArm`, `${s}Hand`]),
  ...SIDES.flatMap((s) => [`${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`]),
];
/** 뼈 방향을 재는 다음 뼈 (없으면 부모의 맞춤 회전을 그대로) */
const AIM: Record<string, string> = {
  Hips: 'Spine2', Spine: 'Neck', Spine2: 'Neck', Neck: 'Head', Head: 'HeadTop_End',
  ...Object.fromEntries(SIDES.flatMap((s) => [
    [`${s}Shoulder`, `${s}Arm`], [`${s}Arm`, `${s}ForeArm`], [`${s}ForeArm`, `${s}Hand`],
    [`${s}UpLeg`, `${s}Leg`], [`${s}Leg`, `${s}Foot`], [`${s}Foot`, `${s}ToeBase`],
  ])),
};

interface Rest { q: THREE.Quaternion; p: THREE.Vector3 }

function restOf(root: THREE.Object3D, names: Iterable<string>): Map<string, Rest> {
  root.updateMatrixWorld(true);
  const m = new Map<string, Rest>();
  for (const n of names) {
    const o = root.getObjectByName(n);
    if (o) m.set(n, { q: o.getWorldQuaternion(new THREE.Quaternion()), p: o.getWorldPosition(new THREE.Vector3()) });
  }
  return m;
}

/** 두 방향(주 방향 · 보조 방향)으로 만든 회전 */
function basis(main: THREE.Vector3, side: THREE.Vector3): THREE.Quaternion {
  const y = main.clone().normalize();
  const z = new THREE.Vector3().crossVectors(side, y).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/**
 * src 뼈대에서 재생되는 clips 를 tgt 뼈대용으로 옮긴다. 두 뿌리 모두 부모 없이(월드 = 모델 공간) 넘길 것.
 * src 는 재생에 쓰이므로 복제본을 넘긴다. 엉덩이 높이 비(대상/원본)도 돌려준다.
 */
export function retargetClips(src: THREE.Object3D, clips: THREE.AnimationClip[], tgt: THREE.Object3D, fps = 18): { clips: THREE.AnimationClip[]; hipRatio: number } {
  const names = [...RETARGET_BONES, 'HeadTop_End'];
  const rs = restOf(src, names);
  const rt = restOf(tgt, names);
  const bones = RETARGET_BONES.filter((n) => rs.has(n) && rt.has(n));
  const dir = (r: Map<string, Rest>, a: string, b: string) => r.get(b)!.p.clone().sub(r.get(a)!.p);
  // 쉬는 자세 맞춤 회전
  const O = new Map<string, THREE.Quaternion>();
  for (const n of bones) {
    if (n === 'Hips') {
      const side = (r: Map<string, Rest>) => dir(r, 'LeftUpLeg', 'RightUpLeg');
      O.set(n, basis(dir(rs, 'Hips', 'Spine2'), side(rs)).multiply(basis(dir(rt, 'Hips', 'Spine2'), side(rt)).invert()));
      continue;
    }
    const aim = AIM[n];
    if (aim && rs.has(aim) && rt.has(aim)) {
      O.set(n, new THREE.Quaternion().setFromUnitVectors(dir(rt, n, aim).normalize(), dir(rs, n, aim).normalize()));
    } else {
      const parent = tgt.getObjectByName(n)!.parent!;
      O.set(n, (O.get(parent.name) ?? new THREE.Quaternion()).clone());
    }
  }
  const sObj = new Map(bones.map((n) => [n, src.getObjectByName(n)!]));
  const tObj = new Map(bones.map((n) => [n, tgt.getObjectByName(n)!]));
  // 다리 길이 비 (모델마다 원점 · 발 높이가 달라 엉덩이 높이 대신)
  const leg = (r: Map<string, Rest>) => dir(r, 'LeftUpLeg', 'LeftLeg').length() + dir(r, 'LeftLeg', 'LeftFoot').length();
  const hipRatio = leg(rt) / Math.max(1e-4, leg(rs));
  // 옮기지 않는 부모(대상 뿌리 쪽)의 고정 월드 회전 · 행렬
  const fixedQ = new Map<string, THREE.Quaternion>();
  for (const n of bones) {
    const p = tObj.get(n)!.parent!;
    if (!bones.includes(p.name)) fixedQ.set(n, p.getWorldQuaternion(new THREE.Quaternion()));
  }
  const hipParentInv = tObj.get('Hips')!.parent!.matrixWorld.clone().invert();

  const mixer = new THREE.AnimationMixer(src);
  const out: THREE.AnimationClip[] = [];
  const qs = new THREE.Quaternion();
  const world = new Map<string, THREE.Quaternion>();
  const hp = new THREE.Vector3();
  for (const clip of clips) {
    mixer.stopAllAction();
    const act = mixer.clipAction(clip);
    act.reset().play();
    const n = Math.max(2, Math.round(clip.duration * fps) + 1);
    const times = new Float32Array(n);
    const q = new Map(bones.map((b) => [b, new Float32Array(n * 4)]));
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const t = (clip.duration * i) / (n - 1);
      times[i] = t;
      mixer.setTime(Math.min(t, clip.duration - 1e-4));
      src.updateMatrixWorld(true);
      for (const b of bones) {
        const s = sObj.get(b)!;
        s.getWorldQuaternion(qs);
        const w = qs.multiply(rs.get(b)!.q.clone().invert()).multiply(O.get(b)!).multiply(rt.get(b)!.q);
        world.set(b, w.clone());
        const pw = fixedQ.get(b) ?? world.get(tObj.get(b)!.parent!.name)!;
        const local = pw.clone().invert().multiply(w);
        local.toArray(q.get(b)!, i * 4);
      }
      s2t(sObj.get('Hips')!.getWorldPosition(hp), rs.get('Hips')!.p, rt.get('Hips')!.p, hipRatio).applyMatrix4(hipParentInv).toArray(pos, i * 3);
    }
    const tracks: THREE.KeyframeTrack[] = bones.map((b) => new THREE.QuaternionKeyframeTrack(`${tObj.get(b)!.name}.quaternion`, times, q.get(b)!));
    tracks.push(new THREE.VectorKeyframeTrack(`${tObj.get('Hips')!.name}.position`, times, pos));
    out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
  }
  mixer.stopAllAction();
  return { clips: out, hipRatio };
}

/** 원본 엉덩이 이동량을 대상 비율로 */
function s2t(p: THREE.Vector3, s0: THREE.Vector3, t0: THREE.Vector3, k: number): THREE.Vector3 {
  return p.sub(s0).multiplyScalar(k).add(t0);
}
