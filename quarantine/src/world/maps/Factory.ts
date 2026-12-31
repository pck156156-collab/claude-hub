import { propMaterial, propUnit } from '../../player/GearModels';
import * as THREE from 'three';
import type { World } from '../World';
import { groundScatter } from '../scatter';
import { clutter, deco, ground, lampPost, paint, paintMaterial, perimeter, rustMat, solid, stains, tallStructure } from './common';

/**
 * 맵 2 — Abandoned Factory (폐공장, 100×100)
 *
 *            [창고 W3]      파이프 랙(북)      [창고 W4]
 *               ┌── 컨테이너 줄 ──┐ ┌── 컨테이너 줄 ──┐
 *    파이프 ── 컨테이너 │   중앙 작업장 (탱크 · 발전기)  │ 컨테이너 ── 적재 구역
 *               └── 컨테이너 줄 ──┘ └── 컨테이너 줄 ──┘
 *            [창고 W1]      파이프 랙(남)      [창고 W2]
 *
 * - 중앙 작업장(약 20×20)은 비워 두고, 사방 컨테이너 줄 사이에 2.5~3m 좁은 통로와 6m 이상 넓은 외곽 순환로
 * - 모든 구역은 둘 이상의 길로 연결 (막다른 방 없음). 창고는 통과 불가 · 카메라 가림 처리
 * - 증기 분출 지점: 파이프 랙의 밸브 (통로를 가로지르는 방향)
 */
export function buildFactory(w: World): void {
  const rng = w.rng;
  ground(w, 'concrete', w.def.groundColor, 18);

  // ── 바닥 표시: 노란 안전선 · 적재 구역 빗금
  const yellow = paintMaterial(0xc8a028);
  const white = paintMaterial(0xb8b6ae);
  for (const s of [-1, 1]) {
    paint(w, yellow, 0, s * 10.6, 21.4, 0.25);
    paint(w, yellow, s * 10.6, 0, 0.25, 21.4);
    paint(w, white, 0, s * 26, 70, 0.18);
    paint(w, white, s * 26, 0, 0.18, 70);
  }
  for (let i = 0; i < 6; i++) paint(w, yellow, 38 + (i % 2) * 0.6, -6 + i * 2.4, 4, 0.5, 0.6);

  // ── 외곽 벽 (골함석 느낌)
  const wallMat = rustMat(301, '#5c6268', 0.85);
  (wallMat.map as THREE.Texture).repeat.set(2, 0.6);
  perimeter(w, wallMat, 3.4, rustMat(302, '#3a3e42'));

  // ── 대형 창고 4동 (모서리)
  const palette: [string, string][] = [['#6e6a62', '#4a4640'], ['#5f6468', '#3e4246'], ['#76604c', '#4e3e30'], ['#64625a', '#42403a']];
  const houses = [
    { x: -34, z: -34, w: 18, d: 15, h: 11 },
    { x: 34, z: -35, w: 18, d: 14, h: 10 },
    { x: -35, z: 35, w: 16, d: 15, h: 12 },
    { x: 33, z: 35, w: 20, d: 14, h: 9 },
  ];
  houses.forEach((b, i) => w.building(b.x, b.z, b.w, b.d, b.h, 0.15 + (i % 2) * 0.2, palette[i], 400 + i));

  // ── 컨테이너 줄: 중앙 작업장을 둘러싸는 네 줄, 줄마다 좁은 틈(2.6m)과 넓은 출입구(6m)
  const containerMats = ['#7a2e22', '#25506e', '#6e6a22', '#3a5a34', '#6a6a6a'].map((c, i) => rustMat(320 + i, c, 0.7));
  const container = (x: number, z: number, alongX: boolean, stacked: boolean) => {
    const ci = Math.floor(rng.next() * containerMats.length);
    const mat = containerMats[ci];
    const [sx, sz] = alongX ? [6, 2.4] : [2.4, 6];
    // Higgsfield 컨테이너 모델: 흑백 텍스처에 줄마다 색 (없으면 아래 상자)
    const tints = [0xb04a38, 0x4a7ea8, 0xa89a40, 0x5e8a54, 0x9a9a96];
    const cm = propMaterial('prop_container', tints[ci], true);
    if (cm && w.props.model('prop_container', x, z, alongX ? 0 : Math.PI / 2, 6, cm)) {
      w.collision.addBox(x, z, sx, sz, 0, 2.6).surface = 'metal';
      if (stacked) {
        // 2단: 투명 처리되는 별도 메시 (재질도 따로)
        const u = propUnit('prop_container')!;
        const top = propMaterial('prop_container', tints[(ci + 2) % 5], true)!.clone();
        top.userData.shared = false;
        const mesh = new THREE.Mesh(u.geometry, top);
        mesh.userData.shared = true;
        w.disposables.push(top);
        mesh.position.set(x + (alongX ? rng.range(-0.3, 0.3) : 0), 2.6, z + (alongX ? 0 : rng.range(-0.3, 0.3)));
        mesh.rotation.y = alongX ? 0.03 : Math.PI / 2 + 0.03;
        mesh.scale.setScalar(6);
        mesh.castShadow = true; mesh.receiveShadow = true;
        w.root.add(mesh);
        w.occluders.push({ box: new THREE.Box3(new THREE.Vector3(x - sx / 2, 0, z - sz / 2), new THREE.Vector3(x + sx / 2, 5.5, z + sz / 2)), materials: [top], opacity: 1 });
      }
      return;
    }
    solid(w, mat, x, z, sx, 2.6, sz, 0, 0, 'metal');
    // 골 모양 리브
    for (let k = -2; k <= 2; k++) {
      if (alongX) deco(w, mat, x + k * 1.2, 1.3, z + sz / 2 + 0.03, 0.12, 2.5, 0.06, 0, false);
      else deco(w, mat, x + sx / 2 + 0.03, 1.3, z + k * 1.2, 0.06, 2.5, 0.12, 0, false);
    }
    if (stacked) {
      // 2단 적재: 따로 반투명 처리되도록 별도 구조물
      tallStructure(w, containerMats[(Math.floor(rng.next() * 5) + 1) % 5].map as THREE.Texture, [[x + (alongX ? rng.range(-0.3, 0.3) : 0), 2.6, z + (alongX ? 0 : rng.range(-0.3, 0.3)), sx, 2.6, sz]], false);
    }
  };
  // 북 · 남 줄 (z = ±14): x = -26 ~ -5 · 5 ~ 26, 각 줄에 좁은 틈 하나
  for (const zs of [-14, 14]) {
    for (const xs of [-1, 1]) {
      const xs0 = xs * 8; // 중앙 출입구 (|x| < 5)
      container(xs0, zs, true, false);
      container(xs * 17, zs, true, zs > 0); // 8 과 17 사이 틈 = 9 - 6 = 3m
      container(xs * 23.2, zs, true, false);
    }
  }
  // 동 · 서 줄 (x = ±14)
  for (const xs of [-14, 14]) {
    for (const zs of [-1, 1]) {
      container(xs, zs * 8, false, xs < 0 && zs < 0);
      container(xs, zs * 17, false, false);
    }
  }

  // ── 중앙 작업장 설비: 저장 탱크 · 발전기 · 작업대 (가운데는 비움)
  const tankMat = rustMat(340, '#8a8a84', 0.5);
  const pipeMat = rustMat(341, '#6a5040', 0.6);
  const metal = w.props.mats.metal;
  for (const [x, z] of [[-7.5, 7], [7.5, -7]] as [number, number][]) {
    w.batch.add(new THREE.CylinderGeometry(1.4, 1.4, 4.2, 20), tankMat, x, 2.1, z);
    w.batch.add(new THREE.CylinderGeometry(1.45, 1.45, 0.2, 20), metal, x, 4.25, z);
    w.collision.addCircle(x, z, 1.45, 4.3);
  }
  solid(w, rustMat(342, '#4a5a3a'), 7, 7.5, 3, 1.8, 2, 0, 0, 'metal'); // 발전기
  deco(w, metal, 7, 2.1, 7.5, 0.4, 0.6, 0.4);
  solid(w, w.props.mats.wood, -7, -7.5, 3.2, 0.95, 1.4, 0, 0, 'wood'); // 작업대
  w.props.crateStack(-4, -8.5, 0.2, [[0]]);

  // ── 파이프 랙 (북: x = 0, z 30~44 / 남: z = -26, x -10~10 / 동 · 서 연결): 받침 기둥만 충돌, 파이프는 머리 위
  const rack = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ry = Math.atan2(x1 - x0, z1 - z0);
    const n = Math.max(2, Math.round(len / 5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      solid(w, metal, x, z, 0.45, 3.9, 0.45, ry, 0, 'metal');
    }
    for (const [h, r] of [[3.4, 0.28], [3.95, 0.2], [3.7, 0.16]] as [number, number][]) {
      const g = new THREE.CylinderGeometry(r, r, len, 10).rotateX(Math.PI / 2);
      w.batch.add(g, pipeMat, (x0 + x1) / 2, h, (z0 + z1) / 2, 0, ry, 0, 1, 1, 1, { cast: true });
    }
  };
  rack(0, 30, 0, 46);
  rack(-12, -26, 12, -26);
  rack(-46, 0, -30, 0);
  rack(30, 4, 46, 4);

  // ── 증기 밸브 (이벤트 지점): 랙의 밸브에서 통로를 가로질러 분출
  const valveMat = new THREE.MeshStandardMaterial({ color: 0xb02a1a, roughness: 0.5 });
  const valve = (x: number, z: number, yaw: number) => {
    w.batch.add(new THREE.CylinderGeometry(0.22, 0.22, 0.35, 10), valveMat, x, 3.4, z, Math.PI / 2, yaw, 0);
    w.eventSites.push({ x, z, yaw });
  };
  valve(0.6, 34, Math.PI / 2);
  valve(-0.6, 41, -Math.PI / 2);
  valve(-6, -25.4, 0);
  valve(6, -26.6, Math.PI);
  valve(-38, 0.6, 0);
  valve(38, 3.4, Math.PI);
  // 중앙 작업장 입구: 바닥에서 올라온 세로 배관에 달린 밸브
  for (const [x, z, yaw] of [[-11.4, 4, Math.PI / 2], [11.4, -4, -Math.PI / 2]] as [number, number, number][]) {
    w.batch.add(new THREE.CylinderGeometry(0.2, 0.2, 3.8, 10), pipeMat, x, 1.9, z);
    w.batch.add(new THREE.CylinderGeometry(0.16, 0.16, 1.2, 10).rotateZ(Math.PI / 2), pipeMat, x + Math.sin(yaw) * 0.5, 3.4, z, 0, yaw - Math.PI / 2, 0);
    w.collision.addCircle(x, z, 0.25, 3.8);
    valve(x + Math.sin(yaw) * 0.6, z, yaw);
  }

  // ── 화물 적재 구역 (동쪽): 팔레트 · 상자 · 지게차 형태
  w.props.pallet(36, -6, 0.1);
  w.props.pallet(39, -10, 0.4);
  w.props.crateStack(42, -14, 0, [[0, 1], [0]]);
  w.props.crateStack(24, 22, 0.3, [[0, 1, 2], [1]]);
  w.props.crateStack(-24, -21, -0.2, [[0, 1]]);
  const forklift = rustMat(350, '#c89a2a', 0.6);
  solid(w, forklift, 34, 10, 1.4, 1.6, 2.4, 0.3, 0, 'metal');
  deco(w, metal, 34.2, 2.2, 9.1, 1.2, 1.4, 0.12, 0.3);

  // ── 드럼통 · 불타는 드럼 (따뜻한 빛)
  const fires = [w.props.drumCluster(-22, 6, 3), w.props.drumCluster(22, -8, 3), w.props.drumCluster(-6, 24, 2)];
  for (const placed of fires.slice(0, 2)) if (placed.length) w.addFire(placed[0][0], placed[0][1]);
  w.props.drumCluster(44, 20, 4);

  // ── 작업등 (나트륨 주황빛)
  const lampHead = new THREE.MeshStandardMaterial({ color: 0xffd8a0, emissive: 0xffa040, emissiveIntensity: 2.2 });
  for (const [x, z, on] of [[-11, -11, true], [11, 11, true], [11, -11, false], [-11, 11, true], [26, 0, false], [-26, 0, true]] as [number, number, boolean][]) {
    lampPost(w, x, z, 6, on, lampHead, metal);
  }

  // ── 바닥 얼룩 · 잔해
  stains(w, 26, ['stain', 'stain', 'scorch']);
  clutter(w, 40);
  groundScatter(w, { litter: 560, edge: 3200, clusters: 260, puddles: 10, oil: 24, grime: 120, crackWeeds: 160, dryWeeds: true });
  w.buildSkyline();
}
