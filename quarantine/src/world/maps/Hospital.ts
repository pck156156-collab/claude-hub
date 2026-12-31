import * as THREE from 'three';
import type { World } from '../World';
import { DECAL_OLD, groundScatter } from '../scatter';
import { pbrMaterial } from '../pbrTextures';
import { clutter, deco, ground, lampPost, paint, paintMaterial, perimeter, solid, stains, tallStructure } from './common';

/**
 * 맵 3 — Abandoned Hospital (폐병원 외부, 100×100)
 *
 *   [서관 병동]   ═══ 외부 복도(지붕) ═══   [본관 병원 · 응급실 입구(캐노피)]
 *                     구급차 · 바리케이드
 *         주차장 (차량 줄 2개, 줄마다 통로)          [임시 의료 천막 구역]
 *                     파손 차량 · 바리케이드
 *
 * - 실내는 만들지 않음 (건물은 통과 불가 · 카메라 가림 처리)
 * - 주차 차량 줄 · 천막 · 바리케이드로 시야가 자주 막히고, 사방에서 적이 들어온다
 * - 감염 구역(이벤트) 지점: 천막 · 응급실 앞 · 주차장 · 복도
 */
export function buildHospital(w: World): void {
  const rng = w.rng;
  ground(w, 'asphalt', w.def.groundColor, 16);

  // ── 주차장 선 · 보도
  const white = paintMaterial(0xd2d4cc);
  const blue = paintMaterial(0x2a5a9a);
  const curb = paintMaterial(0x9a9c94, -2);
  for (const zr of [-14, -27]) {
    for (let x = -34; x <= 34; x += 3.4) paint(w, white, x, zr, 0.12, 5);
    paint(w, white, 0, zr - 2.5, 70, 0.12);
  }
  paint(w, blue, -10, -14, 3.2, 5); // 장애인 주차 칸
  // 비주얼 개편 2단계: 하얗게 뜨던 단색 보도 → 콘크리트 블록 사진 재질 (?decal=old 로 예전)
  const walk = (sx: number, sz: number) => DECAL_OLD ? curb : pbrMaterial('pavement', sx / 3, sz / 3, { roughness: 1, color: 0x939b9b, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  paint(w, walk(46, 6), 4, 22, 46, 6); // 응급실 앞 보도
  paint(w, walk(28, 3.2), -14, 20, 28, 3.2); // 외부 복도 바닥
  // 응급차 진입로 화살표 · "EMERGENCY" 띠
  const red = paintMaterial(0xa02a22);
  paint(w, red, 4, 15.5, 14, 0.5);

  // ── 외곽: 낮은 콘크리트 담 + 철망 기둥
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x7c8480, roughness: 0.95 });
  perimeter(w, wallMat, 2.2, new THREE.MeshStandardMaterial({ color: 0x3c4246, roughness: 0.5, metalness: 0.5 }));

  // ── 본관 (북쪽): 높은 병원 건물 + 응급실 출입구
  w.building(4, 36, 40, 16, 16, 0.25, ['#c4c6bc', '#8a8e88'], 600);
  // 응급실 캐노피: 기둥 4개(충돌) + 지붕(충돌 없음, 머리 위)
  const pillar = new THREE.MeshStandardMaterial({ color: DECAL_OLD ? 0xb8bab2 : 0x9fa39d, roughness: 0.85 });
  for (const [x, z] of [[-3, 23], [11, 23], [-3, 27.6], [11, 27.6]] as [number, number][]) {
    w.batch.add(new THREE.CylinderGeometry(0.28, 0.28, 4, 10), pillar, x, 2, z);
    w.collision.addCircle(x, z, 0.3, 4);
  }
  deco(w, new THREE.MeshStandardMaterial({ color: 0xd0d2ca, roughness: 0.7 }), 4, 4.15, 25.4, 15.5, 0.3, 6);
  // 응급실 간판 (빛남) · 유리문
  deco(w, new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff2010, emissiveIntensity: 1.6 }), 4, 4.6, 22.4, 6, 0.6, 0.15, 0, false);
  deco(w, new THREE.MeshStandardMaterial({ color: 0x1a262a, roughness: 0.15, metalness: 0.5 }), 4, 1.4, 27.95, 6, 2.8, 0.1, 0, false);

  // ── 서관 병동 + 외부 복도 (기둥만 충돌, 지붕은 머리 위)
  w.building(-35, 27, 15, 26, 12, 0.45, ['#b4b6ac', '#7c8078'], 601);
  for (let x = -26; x <= -6; x += 4) {
    w.batch.add(new THREE.CylinderGeometry(0.2, 0.2, 3.4, 8), pillar, x, 1.7, 18.6);
    w.collision.addCircle(x, 18.6, 0.24, 3.4);
    w.batch.add(new THREE.CylinderGeometry(0.2, 0.2, 3.4, 8), pillar, x, 1.7, 21.4);
    w.collision.addCircle(x, 21.4, 0.24, 3.4);
  }
  deco(w, new THREE.MeshStandardMaterial({ color: 0x5a6a6a, roughness: 0.8 }), -16, 3.5, 20, 22, 0.2, 3.6);

  // ── 구급차 (응급실 앞 2대 + 사고 1대)
  const ambulance = (x: number, z: number, ry: number) => {
    // Higgsfield 구급차 모델 (길이 방향 = 로컬 Z → 모델 X 축을 Z 로: ry - 90°)
    if (w.props.model('prop_ambulance', x + 0.65 * Math.sin(ry), z + 0.65 * Math.cos(ry), ry - Math.PI / 2, 5.6)) {
      w.collision.addBox(x + 0.65 * Math.sin(ry), z + 0.65 * Math.cos(ry), 2.35, 5.6, ry, 2.6);
      return;
    }
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.5 });
    const stripe = new THREE.MeshStandardMaterial({ color: 0xc02a20, roughness: 0.5 });
    const lightR = new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff1010, emissiveIntensity: 1.8 });
    const lightB = new THREE.MeshStandardMaterial({ color: 0x2040ff, emissive: 0x1030ff, emissiveIntensity: 1.8 });
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const at = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    // 화물칸 · 운전석
    let [px, pz] = at(0, -0.6);
    w.batch.add(BOX, bodyMat, px, 1.35, pz, 0, ry, 0, 2.3, 2.3, 3.8);
    [px, pz] = at(0, 1.9);
    w.batch.add(BOX, bodyMat, px, 0.95, pz, 0, ry, 0, 2.2, 1.5, 1.6);
    [px, pz] = at(0, -0.6);
    w.batch.add(BOX, stripe, px, 1.15, pz, 0, ry, 0, 2.34, 0.3, 3.82, { cast: false });
    [px, pz] = at(-0.45, 0.9);
    w.batch.add(BOX, lightR, px, 2.58, pz, 0, ry, 0, 0.6, 0.18, 0.25, { cast: false });
    [px, pz] = at(0.45, 0.9);
    w.batch.add(BOX, lightB, px, 2.58, pz, 0, ry, 0, 0.6, 0.18, 0.25, { cast: false });
    for (const [lx, lz] of [[-1, 1.8], [1, 1.8], [-1, -1.6], [1, -1.6]]) {
      [px, pz] = at(lx, lz);
      w.batch.add(new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12).rotateZ(Math.PI / 2), w.props.mats.rubber, px, 0.38, pz, 0, ry, 0);
    }
    w.collision.addBox(x + 0.65 * s, z + 0.65 * c, 2.35, 5.6, ry, 2.6);
  };
  ambulance(-1, 16.5, 0.08);
  ambulance(9.5, 17, -0.12);
  ambulance(-14, 4, 1.1); // 사고 차량

  // ── 주차장: 차량 두 줄 (줄마다 통로 3곳)
  for (const [zr, flip] of [[-14, 0], [-27, Math.PI]] as [number, number][]) {
    for (let i = 0; i < 21; i++) {
      const x = -34 + i * 3.4 + 1.7;
      if (i % 5 === 2 || rng.chance(0.28)) continue; // 통로 · 빈 칸
      w.props.car(x, zr, Math.PI / 2 + flip + rng.range(-0.12, 0.12), { wrecked: rng.chance(0.35), paint: Math.floor(rng.next() * 5) });
    }
  }
  // 버려진 차량 (도로 위 · 사고)
  w.props.car(26, 8, 0.6, { wrecked: true });
  w.props.car(-30, -4, 2.3, { wrecked: true });
  w.props.truck(36, -38, 0.2);

  // ── 임시 의료 천막 구역 (동쪽)
  const canvas = new THREE.MeshStandardMaterial({ color: DECAL_OLD ? 0xa8a88c : 0x7c7e64, roughness: 1 }); // 군용 천막 올리브빛 (하얗게 뜨지 않게)
  const cross = new THREE.MeshStandardMaterial({ color: 0xc02a20, roughness: 0.8 });
  const tent = (x: number, z: number, ry: number) => {
    solid(w, canvas, x, z, 5, 1.8, 4, ry);
    w.batch.add(new THREE.ConeGeometry(3.4, 1.4, 4).rotateY(Math.PI / 4), canvas, x, 2.5, z, 0, ry, 0, 1, 1, 0.82);
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    w.batch.add(BOX, cross, x + 2.03 * c, 1.1, z - 2.03 * s, 0, ry, 0, 0.04, 0.8, 0.25, { cast: false });
    w.batch.add(BOX, cross, x + 2.03 * c, 1.1, z - 2.03 * s, 0, ry, 0, 0.04, 0.25, 0.8, { cast: false });
  };
  tent(29, 8, 0);
  tent(37, 0, 0.1);
  tent(29, -6, -0.05);
  tent(40, 14, 0.2);
  // 들것 · 의료 상자
  const cot = new THREE.MeshStandardMaterial({ color: 0x8a9aa0, roughness: 0.6 });
  for (const [x, z] of [[33, 4], [34, -4], [25, 1]] as [number, number][]) deco(w, cot, x, 0.5, z, 0.7, 0.1, 1.9, rng.range(0, 1));
  w.props.crateStack(42, -8, 0.3, [[0, 1]]);

  // ── 바리케이드 · 모래주머니 (응급실 방어선 흔적)
  w.props.barrierLine(-24, 10, -8, 10, 3);
  w.props.barrierLine(16, 12, 22, 4, 0);
  w.props.sandbags(4, 12.5, 0, 6);
  w.props.sandbags(-20, -36, 0.3, 4.2);
  w.props.barrierLine(-44, -14, -36, -14, 0);

  // ── 높은 담 · 발전기실 (북동 모서리, 카메라 가림)
  tallStructure(w, 0x8c8a80, [[38, 0, 38, 10, 5, 8]]);

  // ── 조명 기둥 (차가운 형광빛)
  const head = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, emissive: 0xc8ecff, emissiveIntensity: 2 });
  for (const [x, z, on] of [[-18, -8, true], [14, -8, true], [-18, -33, false], [18, -33, true], [20, 18, true], [-30, 12, false]] as [number, number, boolean][]) {
    lampPost(w, x, z, 6.5, on, head, w.props.mats.metal);
  }

  // ── 감염 구역 지점
  for (const [x, z] of [[33, 3], [4, 9], [-10, -20.5], [16, -20.5], [-16, 15], [-32, -6], [22, -36]] as [number, number][]) {
    w.eventSites.push({ x, z, yaw: 0 });
  }

  stains(w, 30, ['stain', 'blood', 'stain']);
  clutter(w, 45);
  groundScatter(w, { litter: 700, edge: 3200, clusters: 240, puddles: 18, oil: 8, grime: 110, crackWeeds: 240 });
  w.buildSkyline();
}

const BOX = new THREE.BoxGeometry(1, 1, 1);
