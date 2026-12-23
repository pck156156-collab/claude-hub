import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { J, Ragdoll, ZOMBIE_RAG } from '../../src/enemies/Ragdoll';

/** Zombie 모델과 같은 이름의 사람 모양 뼈대 (키 약 1.75 m) */
function skeleton(): THREE.Object3D {
  const root = new THREE.Object3D();
  const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); return b;
  };
  const hips = bone('Hips', root, 0, 0.95);
  const spine2 = bone('Spine2', bone('Spine1', bone('Spine', hips, 0, 0.1), 0, 0.12), 0, 0.12);
  const neck = bone('Neck', spine2, 0, 0.2);
  bone('HeadTop_End', bone('Head', neck, 0, 0.1), 0, 0.2);
  for (const [side, s] of [['Left', 1], ['Right', -1]] as const) {
    bone(`${side}Hand`, bone(`${side}ForeArm`, bone(`${side}Arm`, bone(`${side}Shoulder`, spine2, s * 0.08, 0.15), s * 0.12, 0), s * 0.28, 0), s * 0.26, 0);
    bone(`${side}Foot`, bone(`${side}Leg`, bone(`${side}UpLeg`, hips, s * 0.1, -0.05), 0, -0.43), 0, -0.42);
  }
  root.updateMatrixWorld(true);
  return root;
}

describe('래그돌', () => {
  it('뼈 이름이 없으면 만들지 않는다', () => {
    expect(Ragdoll.create(new THREE.Object3D(), ZOMBIE_RAG)).toBeNull();
  });

  it('맞은 방향으로 넘어져 바닥에 눕고 멈춘다 (관절 길이 유지)', () => {
    const root = skeleton();
    const rag = Ragdoll.create(root, ZOMBIE_RAG)!;
    expect(rag).not.toBeNull();
    // 위쪽은 -z 로 밀고 발은 그대로
    rag.start((j, out) => out.set(0, 0, j === J.LFt || j === J.RFt ? 0 : -2), 1.75);
    for (let i = 0; i < 60 * 6 && !rag.sleeping; i++) rag.step(1 / 60);
    expect(rag.sleeping).toBe(true);
    const head = rag.p(J.Top, new THREE.Vector3());
    expect(head.y).toBeLessThan(0.4); // 누웠다
    expect(head.z).toBeLessThan(-0.8); // 맞은 방향(뒤)으로 넘어졌다
    expect(rag.lowest()).toBeGreaterThan(0.03); // 바닥을 뚫지 않음
    expect(rag.maxStretch()).toBeLessThan(0.12);
    // 뼈에 옮기면 머리 끝 뼈가 시뮬레이션 점 근처에 온다
    rag.apply();
    const top = root.getObjectByName('HeadTop_End')!.getWorldPosition(new THREE.Vector3());
    expect(top.distanceTo(head)).toBeLessThan(0.15);
  });

  it('장애물 밀어내기 함수가 점을 옮긴다', () => {
    const rag = Ragdoll.create(skeleton(), ZOMBIE_RAG)!;
    rag.start((_, out) => out.set(0, 0, -3), 1.75);
    // z < -0.5 는 벽: 넘어가지 못하게
    for (let i = 0; i < 240; i++) rag.step(1 / 60, (p) => { if (p.z < -0.5) p.z = -0.5; });
    expect(rag.p(J.Top, new THREE.Vector3()).z).toBeGreaterThan(-0.55);
  });
});
