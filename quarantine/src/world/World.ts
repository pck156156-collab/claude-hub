import { gearModelsDone, propModel } from '../player/GearModels';
import * as THREE from 'three';
/** 비주얼 개편 6단계 (모바일 최적화) 이전: ?perf6=old */
export const PERF6 = typeof location === 'undefined' || !/[?&]perf6=old\b/.test(location.search);
import { RENDER_CONFIG, WORLD_CONFIG } from '../config/GameConfig';
import { Random } from '../core/random';
import { CollisionWorld } from './Collision';
import { PropFactory } from './props';
import { groundScatter } from './scatter';
import { MAPS, MapDef } from './maps/MapDefs';
import { buildFactory } from './maps/Factory';
import { buildHospital } from './maps/Hospital';
import { SPECIAL_EVENTS } from './SpecialEvents';
/** ?decor=old: 장식 단색 재질 합치기 끔 */
const DECOR_OLD = typeof location !== 'undefined' && /[?&]decor=old\b/.test(location.search);
import { StaticBatch, worldUV } from './StaticBatch';
import { contactShadowTexture, decalTexture, facadeTexture, noiseDecal, setTextureSink, shutterTexture } from './textures';
import { DECAL_OLD } from './scatter';
import { WEATHER_OFF, weatherTree } from '../render/Weathering';

interface FacadeMats { trim: THREE.MeshStandardMaterial; plinth: THREE.MeshStandardMaterial; metal: THREE.MeshStandardMaterial; ac: THREE.MeshStandardMaterial; shutter: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial }
import { pbrMaterial, setPbrDetail } from './pbrTextures';

/** 카메라 시야를 가릴 수 있는 건물. GameCamera 가 투명도를 조절한다. */
export interface Occluder {
  box: THREE.Box3;
  materials: THREE.MeshStandardMaterial[];
  opacity: number;
}

const HALF = WORLD_CONFIG.size / 2;
const ROAD = WORLD_CONFIG.roadWidth / 2;
const WALK = ROAD + WORLD_CONFIG.sidewalkWidth;

/**
 * 테스트 맵: 교차로가 있는 폐허 도시 블록 (100×100).
 * - 모든 바닥은 y=0 평면 (캐릭터 발 높이와 정확히 일치)
 * - 건물 · 차량 · 장애물은 CollisionWorld 에 충돌체로 등록
 * - 중앙 교차로와 도로는 넓게 비워 이동 공간을 확보
 */
export class World {
  readonly root = new THREE.Group();
  readonly collision: CollisionWorld;
  readonly occluders: Occluder[] = [];
  readonly sun: THREE.DirectionalLight;
  readonly spawnPoint = new THREE.Vector3(0, 0, 4);
  /** 맵 정의 (9단계) */
  readonly def: MapDef;
  /** 환경 이벤트 발생 지점 (x, z, 방향) — 맵 빌더가 등록 */
  readonly eventSites: { x: number; z: number; yaw: number }[] = [];
  readonly rng = new Random(WORLD_CONFIG.seed);
  readonly batch = new StaticBatch();
  readonly props: PropFactory;
  readonly disposables: { dispose(): void }[] = [];
  /** 판정 없는 장식(잔해 · 쓰레기 · 얼룩)을 24m 구역별로 묶은 것 → 품질에 따라 표시 거리 조절 */
  private readonly decorCells = new Map<string, { batch: StaticBatch; group: THREE.Group; x: number; z: number }>();
  private readonly skyline = new THREE.Group();
  private decorDistance = 80;
  private decorTimer = 0;
  /** 불타는 드럼통 (따뜻한 조명 · 불꽃) */
  private readonly fires: { x: number; z: number; flames: THREE.Mesh[]; light: THREE.PointLight | null; seed: number }[] = [];
  private clock = 0;
  /** 공중에 떠도는 재 · 먼지 */
  private ash: THREE.Points | null = null;
  private ashVel: Float32Array | null = null;
  /** 지금 보이는 장식 구역 수 (테스트 · 디버그) */
  visibleDecorCells = 0;

  /**
   * @param reserved 소품을 두지 않을 자리 (x, z, 반경): 시작 지점 · 표적 위치 등
   */
  /**
   * @param collision 공유 충돌 세계 (맵이 바뀌면 비우고 다시 채운다 → 투사체 · AI 가 같은 객체를 계속 참조)
   * @param def 맵 정의 (없으면 폐허 도시)
   * @param reserved 소품을 두지 않을 자리 (x, z, 반경)
   */
  constructor(private readonly scene: THREE.Scene, collision: CollisionWorld = new CollisionWorld(), def: MapDef = MAPS.city, private readonly reserved: [number, number, number][] = []) {
    this.def = def;
    this.collision = collision;
    this.root.name = `world-${def.id}`;
    scene.add(this.root);
    this.collision.clear();
    this.collision.bound = def.size / 2 - WORLD_CONFIG.boundaryThickness;
    this.spawnPoint.set(def.spawn[0], 0, def.spawn[1]);
    // 이 맵이 만드는 모든 캔버스 텍스처를 기록 (정리 시 빠짐없이 해제)
    setTextureSink(this.textures);
    this.props = new PropFactory(this.batch, this.collision, this.rng);

    this.sun = this.buildLighting(scene);
    if (def.id === 'city') {
      this.buildGround();
      this.buildMarkings();
      this.buildBoundary();
      this.buildBuildings();
      this.buildStreetFurniture();
      this.buildObstacles();
      this.buildDecals();
      groundScatter(this, { litter: 760, edge: 3200, clusters: 300, puddles: 16, oil: 12, grime: 110, crackWeeds: 260 });
      this.buildSkyline();
    } else if (def.id === 'factory') {
      buildFactory(this);
    } else {
      buildHospital(this);
    }

    this.placeHfProps();
    // 6단계: 큰 소품 묶음은 20m 구역별로 (보이는 구역만 그림). ?perf6=old 는 맵 전체 한 덩어리
    this.batch.build(this.root, 'props', PERF6 ? 20 : 0);
    for (const [key, c] of this.decorCells) { c.group.name = `decor-${key}`; c.batch.build(c.group, 'decor'); this.root.add(c.group); }
    // 비주얼 개편 2단계: 벽 · 바닥 · 소품 재질에 풍화 (작은 바닥 장식 · 먼 실루엣은 제외)
    for (const ch of this.root.children) if (!ch.name.startsWith('decor-')) weatherTree(ch);
    this.skyline.name = 'skyline';
    this.root.add(this.skyline);
    this.buildAsh();
    setTextureSink(null);
  }

  /** 이 맵이 만든 텍스처 (정리용) */
  private readonly textures: THREE.Texture[] = [];

  /** 정리 전에 이 맵의 텍스처 목록 복사 (맵 전환 직후 한 번 더 해제하는 데 사용) */
  ownedTextures(): THREE.Texture[] {
    return this.textures.slice();
  }

  /** (x, z) 가 속한 장식 구역 묶음 */
  decorBatch(x: number, z: number): StaticBatch {
    const cx = Math.floor(x / 24);
    const cz = Math.floor(z / 24);
    const key = `${cx},${cz}`;
    let c = this.decorCells.get(key);
    if (!c) { c = { batch: new StaticBatch(!DECOR_OLD), group: new THREE.Group(), x: (cx + 0.5) * 24, z: (cz + 0.5) * 24 }; this.decorCells.set(key, c); }
    return c.batch;
  }

  /**
   * 매 프레임 (시각 전용): 불꽃 흔들림 · 불빛 깜빡임 · 재 날림 · 장식 표시 거리.
   * 충돌 · 판정에는 영향 없음
   */
  update(dt: number, focus: THREE.Vector3): void {
    this.clock += dt;
    const t = this.clock;
    for (const f of this.fires) {
      const n = Math.sin(t * 11 + f.seed) * 0.5 + Math.sin(t * 23 + f.seed * 2) * 0.3 + Math.sin(t * 5.3 + f.seed) * 0.2;
      f.flames.forEach((m, i) => {
        m.scale.set(1 + n * 0.08, 1 + n * 0.25 + i * 0.05, 1 + n * 0.08);
        m.rotation.y = t * (1.5 + i) + f.seed;
      });
      if (f.light) f.light.intensity = 9 + n * 3;
    }
    if (this.ash && this.ashVel) {
      const pos = this.ash.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a = pos.array as Float32Array;
      for (let i = 0; i < pos.count; i++) {
        a[i * 3] += (this.ashVel[i * 3] + Math.sin(t * 0.7 + i) * 0.15) * dt;
        a[i * 3 + 1] += this.ashVel[i * 3 + 1] * dt;
        a[i * 3 + 2] += this.ashVel[i * 3 + 2] * dt;
        // 초점 주변 상자 안에서 순환
        if (a[i * 3 + 1] < 0) a[i * 3 + 1] += 7;
        if (a[i * 3] - focus.x > 18) a[i * 3] -= 36; else if (a[i * 3] - focus.x < -18) a[i * 3] += 36;
        if (a[i * 3 + 2] - focus.z > 18) a[i * 3 + 2] -= 36; else if (a[i * 3 + 2] - focus.z < -18) a[i * 3 + 2] += 36;
      }
      pos.needsUpdate = true;
    }
    this.decorTimer -= dt;
    if (this.decorTimer <= 0) {
      this.decorTimer = 0.4;
      let n = 0;
      const r = this.decorDistance + 17; // 구역 대각선 반 만큼 여유
      for (const c of this.decorCells.values()) {
        c.group.visible = this.decorDistance > 0 && Math.hypot(c.x - focus.x, c.z - focus.z) < r;
        if (c.group.visible) n++;
      }
      this.visibleDecorCells = n;
    }
  }

  private buildAsh(): void {
    const n = 140;
    const pos = new Float32Array(n * 3);
    this.ashVel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = this.rng.range(-18, 18);
      pos[i * 3 + 1] = this.rng.range(0, 7);
      pos[i * 3 + 2] = this.rng.range(-18, 18);
      this.ashVel[i * 3] = this.rng.range(0.2, 0.6);
      this.ashVel[i * 3 + 1] = -this.rng.range(0.15, 0.45);
      this.ashVel[i * 3 + 2] = this.rng.range(-0.15, 0.25);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: this.def.lighting.particles, size: 0.06, transparent: true, opacity: 0.55, depthWrite: false });
    this.ash = new THREE.Points(g, m);
    this.ash.frustumCulled = false;
    this.ash.name = 'ash';
    this.root.add(this.ash);
  }

  /** 불타는 드럼통: 드럼 위 불꽃(가산 혼합 원뿔 3개) + 따뜻한 점광원 (품질에 따라 수 조절) */
  addFire(x: number, z: number): void {
    const mats = [0xff6a1a, 0xffa030, 0xffe080].map((c, i) => new THREE.MeshBasicMaterial({
      color: c, transparent: true, opacity: 0.85 - i * 0.15, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    const geo = new THREE.ConeGeometry(0.26, 0.7, 7, 1, true).translate(0, 0.35, 0);
    this.disposables.push(geo, ...mats);
    const flames: THREE.Mesh[] = [];
    mats.forEach((mat, i) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, 0.9, z);
      m.scale.setScalar(1 - i * 0.25);
      m.renderOrder = 5;
      this.root.add(m);
      flames.push(m);
    });
    const light = this.fires.length < 4 ? new THREE.PointLight(0xff8a3a, 10, 9, 1.8) : null;
    if (light) { light.position.set(x, 1.6, z); this.root.add(light); }
    this.fires.push({ x, z, flames, light, seed: this.fires.length * 1.7 });
  }

  /** 그림자 카메라를 플레이어 주변에 맞춘다 (텍셀 단위로 맞춰 그림자 떨림 방지) */
  updateShadow(focus: THREE.Vector3): void {
    const r = RENDER_CONFIG.shadowRadius;
    const texel = (r * 2) / RENDER_CONFIG.shadowMapSize;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    const dir = this.sunDirection;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + dir.x * 60, dir.y * 60, fz + dir.z * 60);
    this.sun.target.updateMatrixWorld();
  }

  /** 맵 정리: 메시 · 재질 · 텍스처 · 조명 · 충돌 데이터 제거 (다른 맵을 불러오기 전에 호출) */
  dispose(): void {
    if (this.envMap) { this.envMap.dispose(); this.envMap = null; this.sceneRef.environment = null; this.sceneRef.environmentIntensity = 1; }
    this.root.traverse((o) => {
      // 메시 · 점(재) · 선 모두: 지오메트리 · 재질 · 텍스처 정리
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) {
        // 5차 소품 모델: 지오메트리 · 재질은 맵끼리 공유 → 해제하지 않음
        if (o.userData.shared) return;
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (mat.userData.shared) continue; // 소품 모델 재질 (맵끼리 공유)
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      }
    });
    for (const d of this.disposables) d.dispose();
    this.props.dispose();
    for (const t of this.textures) t.dispose();
    this.textures.length = 0;
    this.root.removeFromParent();
    this.collision.clear();
    this.occluders.length = 0;
    this.eventSites.length = 0;
  }

  /** 5차: Higgsfield 환경 소품 자리 (충돌은 맵을 만들 때 바로, 모양은 모델을 불러온 뒤 attachHfProps) */
  private readonly hfSlots: { name: string; x: number; z: number; ry: number; len: number; w: number; h: number; mesh: THREE.Object3D | null }[] = [];

  /** 맵별 소품 1종을 빈 자리 몇 곳에 (기존 배치의 난수를 쓰지 않아 다른 소품 위치는 그대로) */
  private placeHfProps(): void {
    const spec = ({
      city: { name: 'prop_dumpster', len: 1.9, w: 1.1, h: 1.35, n: 4 },
      factory: { name: 'prop_generator', len: 2.1, w: 1.1, h: 1.35, n: 4 },
      hospital: { name: 'prop_gurney', len: 2.0, w: 0.75, h: 1.0, n: 4 },
    } as const)[this.def.id];
    if (!spec) return;
    const rng = new Random(0x5eed + this.def.id.length * 977);
    const half = this.def.size / 2 - 6, sp = this.spawnPoint;
    const placed: [number, number][] = [];
    for (let tries = 0; tries < 400 && placed.length < spec.n; tries++) {
      const x = rng.range(-half, half), z = rng.range(-half, half);
      if (Math.hypot(x - sp.x, z - sp.z) < 12) continue;
      if (this.reserved.some(([rx, rz, rr]) => Math.hypot(x - rx, z - rz) < rr + 2)) continue;
      if (placed.some(([px, pz]) => Math.hypot(x - px, z - pz) < 18)) continue;
      if (this.collision.overlapsCircle(x, z, spec.len * 0.5 + 1.4)) continue;
      const ry = rng.range(0, Math.PI * 2);
      placed.push([x, z]);
      this.collision.addBox(x, z, spec.len, spec.w, ry, spec.h).surface = 'metal';
      this.hfSlots.push({ name: spec.name, x, z, ry, len: spec.len, w: spec.w, h: spec.h, mesh: null });
    }
    this.attachHfProps();
  }

  /** 소품 모델을 자리에 붙인다 (모델이 아직이면 다음에, 못 읽었으면 단순한 상자) */
  attachHfProps(): void {
    if (!gearModelsDone()) return;
    for (const s of this.hfSlots) {
      if (s.mesh) continue;
      const gm = propModel(s.name);
      let obj: THREE.Object3D;
      if (gm) {
        const g = gm.geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        const bb = g.boundingBox!, sz = new THREE.Vector3(), c = new THREE.Vector3();
        bb.getSize(sz); bb.getCenter(c);
        // 가장 긴 수평 축을 길이에 맞춤 (비율 유지), 바닥을 땅에
        const longX = sz.x >= sz.z, k = s.len / (longX ? sz.x : sz.z);
        const m = new THREE.Mesh(g, gm.material);
        m.userData.shared = true;
        m.castShadow = true; m.receiveShadow = true;
        m.position.set(-c.x * k, -bb.min.y * k, -c.z * k);
        m.scale.setScalar(k);
        obj = new THREE.Group();
        if (!longX) m.rotation.y = Math.PI / 2, m.position.set(-c.z * k, -bb.min.y * k, c.x * k);
        obj.add(m);
      } else {
        obj = new THREE.Mesh(new THREE.BoxGeometry(s.len, s.h, s.w), new THREE.MeshStandardMaterial({ color: 0x3a3d3a, roughness: 0.9 }));
        obj.position.y = s.h / 2;
        (obj as THREE.Mesh).castShadow = true;
      }
      const holder = new THREE.Group();
      holder.name = 'hf-prop';
      holder.position.set(s.x, 0, s.z);
      holder.rotation.y = s.ry;
      holder.add(obj);
      this.root.add(holder);
      s.mesh = holder;
    }
  }

  /** 5차 소품 개수 (테스트) */
  get hfPropCount(): number { return this.hfSlots.filter((s) => s.mesh).length; }

  /** 해 질 녘: 낮게 깔린 해 (그림자가 길어지되, 화면을 덮을 만큼 길지는 않게) */
  private get sunDirection(): THREE.Vector3 {
    const d = this.def.lighting.sunDir;
    return this._sunDir.set(d[0], d[1], d[2]).normalize();
  }
  private readonly _sunDir = new THREE.Vector3();

  /**
   * 해 질 녘 폐허 도시 조명:
   * - 하늘: 위는 차가운 청회색 → 지평선은 탁한 주황 (화면 고정 그라데이션)
   * - 환경광: 차가운 하늘빛 + 따뜻한 지면 반사 (적 · 투사체가 잘 보이도록 충분히 밝게)
   * - 해: 낮고 따뜻한 주황빛, 그림자 있음
   * - 안개: 지평선 색과 맞춰 먼 곳만 흐리게
   */
  private hemi: THREE.HemisphereLight | null = null;
  /** 장비 화면: 캐릭터가 잘 보이도록 주변광을 올린다 (빛 개수는 그대로 → 셰이더 재컴파일 없음). 0 = 원래 */
  setShowcase(k: number): void {
    this.showcaseK = k;
    this.applyLights();
  }
  private showcaseK = 0;
  private dimK = 0;

  /**
   * 특수 이벤트 '정전': 0 = 원래, 1 = 환경광 · 해를 SPECIAL_EVENTS.blackout.light 배로.
   * 빛 개수 · 종류는 그대로 (세기만) → 셰이더 재컴파일 없음, 저사양 비용 없음
   */
  setDim(k: number): void {
    this.dimK = Math.max(0, Math.min(1, k));
    this.applyLights();
  }

  private envMap: THREE.WebGLRenderTarget | null = null;
  private envI = 0;
  private sceneRef!: THREE.Scene;
  /** 환경광 지도 설정 (Game 이 렌더러로 만들어 넘김). null 이면 끔 */
  setEnvironment(rt: THREE.WebGLRenderTarget | null, intensity: number): void {
    this.envMap?.dispose();
    this.envMap = rt; this.envI = intensity;
    this.sceneRef.environment = rt ? rt.texture : null;
    if (!rt) this.sceneRef.environmentIntensity = 1;
    this.applyLights();
  }

  private applyLights(): void {
    if (!this.hemi) return;
    const L = this.def.lighting, k = this.showcaseK;
    const dim = 1 - (1 - SPECIAL_EVENTS.blackout.light) * this.dimK;
    this.hemi.intensity = L.hemiIntensity * (1 + 1.6 * k) * dim;
    // 바닥 반사색(붉은 흙빛)이 커진 주변광에서 장비 아랫면을 붉게 물들이지 않도록 회색 쪽으로
    this.hemi.groundColor.setHex(L.hemiGround).lerp(_gray, 0.7 * k);
    this.hemi.color.setHex(L.hemiSky).lerp(_white, 0.35 * k);
    this.sun.intensity = L.sunIntensity * (1 + 0.6 * k) * dim;
    // 환경광 지도를 쓰면 주변광의 일부를 그쪽으로 (같은 밝기 · 방향이 있는 부드러운 음영)
    if (this.envMap) {
      this.hemi.intensity *= 1 - ENV_SHARE;
      this.sceneRef.environmentIntensity = this.envI * (1 + 1.2 * k) * dim;
    }
  }

  /**
   * 특수 이벤트 '감염 안개': 0 = 원래 안개, 1 = 가까운 거리부터 녹회색 안개 (화면 표현만 — 판정 · 충돌 무관).
   * 같은 Fog 객체의 값만 바꾼다 (후처리 · 새 셰이더 없음)
   */
  setFogEvent(k: number, camDist = 17.5): void {
    const fog = this.scene.fog as THREE.Fog | null;
    if (!fog) return;
    const L = this.def.lighting, F = SPECIAL_EVENTS.fog;
    const t = Math.max(0, Math.min(1, k));
    const near = Math.max(1, camDist + F.nearOff), far = camDist + F.farOff;
    fog.near = L.fogNear + (near - L.fogNear) * t;
    fog.far = L.fogFar + (far - L.fogFar) * t;
    fog.color.setHex(L.fog).lerp(_fogTint.setHex(F.color), t);
  }

  private buildLighting(scene: THREE.Scene): THREE.DirectionalLight {
    const L = this.def.lighting;
    this.sceneRef = scene;
    const sky = skyTexture(L.sky);
    scene.background = sky;
    this.disposables.push(sky);
    scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);
    const hemi = new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiIntensity);
    this.hemi = hemi;
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(L.sun, L.sunIntensity);
    sun.castShadow = true;
    sun.shadow.mapSize.set(RENDER_CONFIG.shadowMapSize, RENDER_CONFIG.shadowMapSize);
    const r = RENDER_CONFIG.shadowRadius;
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 140 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    scene.add(sun, sun.target);
    this.disposables.push({ dispose: () => { scene.remove(hemi, sun, sun.target); sun.dispose(); hemi.dispose(); } });
    return sun;
  }

  private buildGround(): void {
    // 보도: 콘크리트 블록 사진 재질 (CC0). 블록 한 장 약 1 m → 텍스처 한 장 4 m
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160).rotateX(-Math.PI / 2),
      pbrMaterial('pavement', 160 / 4, 160 / 4, { roughness: 1, color: 0xd2d0ca, normalScale: new THREE.Vector2(1.2, 1.2) }),
    );
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.root.add(ground);

    // 도로: 갈라진 아스팔트 사진 재질 (CC0). UV 는 아래에서 월드 좌표 / 6 m
    const asphaltMat = pbrMaterial('asphalt', 1, 1, {
      roughness: 1, color: 0xb4b4b4, normalScale: new THREE.Vector2(1.4, 1.4),
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    // 도로 두 개 (X축 · Z축), 외곽 벽 밖까지 이어진다
    const L = 160;
    const roadX = new THREE.PlaneGeometry(L, ROAD * 2).rotateX(-Math.PI / 2);
    const roadZ = new THREE.PlaneGeometry(ROAD * 2, L).rotateX(-Math.PI / 2);
    for (const g of [roadX, roadZ]) {
      const pos = g.getAttribute('position');
      const uv = g.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
    }
    for (const g of [roadX, roadZ]) {
      const m = new THREE.Mesh(g, asphaltMat);
      m.position.y = 0.004;
      m.receiveShadow = true;
      m.name = 'road';
      this.root.add(m);
    }

    // 연석 (도로와 보도 경계, 바닥과 같은 높이에 칠한 띠)
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x8f8b83, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const strip = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (const s of [-1, 1]) {
      for (const [a, b] of [[-L / 2, -ROAD], [ROAD, L / 2]]) {
        const len = b - a;
        const c = (a + b) / 2;
        this.batch.add(strip, curbMat, c, 0.006, s * (ROAD + 0.2), 0, 0, 0, len, 1, 0.4, { cast: false });
        this.batch.add(strip, curbMat, s * (ROAD + 0.2), 0.006, c, 0, 0, 0, 0.4, 1, len, { cast: false });
      }
    }
  }

  private buildMarkings(): void {
    const white = new THREE.MeshStandardMaterial({ color: 0xd6d3c8, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xc89a2a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    white.userData.paint = yellow.userData.paint = true;
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const y = 0.008;
    const L = 80;
    const rng = this.rng;
    const mark = (mat: THREE.Material, x: number, z: number, w: number, d: number) => {
      // 일부 차선은 닳아서 끊어져 있다
      if (rng.chance(0.08)) return;
      this.batch.add(plane, mat, x, y, z, 0, 0, 0, w, 1, d, { cast: false });
    };
    for (const axis of [0, 1]) {
      for (const dir of [-1, 1]) {
        // 교차로(중앙 ±WALK) 밖 구간
        const start = WALK + 1;
        // 중앙 이중 황색선
        for (let t = start; t < L; t += 4) {
          for (const off of [-0.18, 0.18]) {
            const along = dir * (t + 2);
            if (axis === 0) mark(yellow, along, off, 4, 0.14);
            else mark(yellow, off, along, 0.14, 4);
          }
        }
        // 차로 점선 (양쪽)
        for (let t = start; t < L; t += 5) {
          for (const off of [-ROAD / 2, ROAD / 2]) {
            const along = dir * (t + 1.5);
            if (axis === 0) mark(white, along, off, 3, 0.14);
            else mark(white, off, along, 0.14, 3);
          }
        }
        // 가장자리 실선
        for (let t = start; t < L; t += 4) {
          for (const off of [-(ROAD - 0.4), ROAD - 0.4]) {
            const along = dir * (t + 2);
            if (axis === 0) mark(white, along, off, 4, 0.14);
            else mark(white, off, along, 0.14, 4);
          }
        }
        // 횡단보도
        const cw = WALK - 1.2;
        for (let k = -ROAD + 0.9; k < ROAD - 0.5; k += 1.1) {
          if (axis === 0) mark(white, dir * cw, k, 2.2, 0.55);
          else mark(white, k, dir * cw, 0.55, 2.2);
        }
        // 정지선
        if (axis === 0) mark(white, dir * (cw + 1.6), -dir * ROAD / 2, 0.35, ROAD - 0.6);
        else mark(white, dir * ROAD / 2, dir * (cw + 1.6), ROAD - 0.6, 0.35);
      }
    }
  }

  /** 맵 외곽: 콘크리트 장벽 + 철조망 기둥. 실제 이동 제한은 CollisionWorld.bound 가 담당 */
  private buildBoundary(): void {
    // 외곽 벽: 벽돌 사진 재질 (CC0)
    const wallMat = pbrMaterial('brick', 1.4, 0.6, { roughness: 1, color: 0xb8b0a8 });
    const metal = this.props.mats.metal;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const post = new THREE.CylinderGeometry(0.05, 0.05, 1.4, 6);
    const wire = new THREE.CylinderGeometry(0.015, 0.015, 1, 4).rotateZ(Math.PI / 2);
    const t = WORLD_CONFIG.boundaryThickness;
    const H = WORLD_CONFIG.boundaryHeight;
    const seg = 4;
    for (let side = 0; side < 4; side++) {
      for (let a = -HALF; a < HALF; a += seg) {
        const c = a + seg / 2;
        const h = H + this.rng.range(-0.25, 0.1);
        // 도로가 나가는 자리는 무너진 바리케이드
        const onRoad = Math.abs(c) < ROAD + 1;
        const hh = onRoad ? 1.4 : h;
        const [x, z, w, d] = side === 0 ? [c, -HALF + t / 2, seg - 0.06, t] : side === 1 ? [c, HALF - t / 2, seg - 0.06, t]
          : side === 2 ? [-HALF + t / 2, c, t, seg - 0.06] : [HALF - t / 2, c, t, seg - 0.06];
        this.batch.add(box, onRoad ? this.props.mats.hazard : wallMat, x, hh / 2, z, 0, 0, 0, w, hh, d);
        if (!onRoad) {
          for (const k of [-1.9, 0]) {
            const px = side < 2 ? x + k : x;
            const pz = side < 2 ? z : z + k;
            this.batch.add(post, metal, px, h + 0.7, pz, 0, 0, 0, 1, 1, 1, { cast: false });
          }
          for (const wy of [0.35, 0.8, 1.25]) {
            this.batch.add(wire, metal, x, h + wy, z, 0, side < 2 ? 0 : Math.PI / 2, 0, seg, 1, 1, { cast: false });
          }
        }
      }
    }
  }

  private buildBuildings(): void {
    const palette: [string, string][] = [
      ['#7d7468', '#57504a'], ['#6a6f73', '#45494d'], ['#8a7058', '#5a4636'], ['#6d6a5e', '#4a473e'], ['#5f5a55', '#3d3a37'],
    ];
    const defs: { x: number; z: number; w: number; d: number; h: number; damage: number }[] = [
      { x: 35, z: 36, w: 20, d: 14, h: 15, damage: 0.5 },
      { x: 15, z: 41, w: 9, d: 10, h: 8, damage: 0.3 },
      { x: -37, z: 31, w: 14, d: 20, h: 19, damage: 0.7 },
      { x: -38, z: -38, w: 16, d: 14, h: 12, damage: 0.4 },
      { x: -18, z: -42, w: 10, d: 8, h: 7, damage: 0.8 },
      { x: 37, z: -30, w: 14, d: 18, h: 17, damage: 0.6 },
      { x: 18, z: -42, w: 10, d: 7, h: 6, damage: 0.2 },
    ];
    defs.forEach((d, i) => this.building(d.x, d.z, d.w, d.d, d.h, d.damage, palette[i % palette.length], 100 + i));

    // 무너진 건물 터 (낮은 벽과 잔해) — 시야를 가리지 않는 엄폐 지형
    this.ruin(-20, 30, 12, 9);
    this.ruin(24, -20, 9, 8);
  }

  /**
   * 파손된 건물: 폭 방향을 여러 기둥으로 나눠 높이를 다르게 → 무너진 윤곽.
   * 각 건물은 자기 재질을 가져서 카메라를 가릴 때 개별로 반투명 처리된다.
   */
  building(x: number, z: number, w: number, d: number, h: number, damage: number, colors: [string, string], seed: number): void {
    const rng = new Random(seed);
    const facade = facadeTexture(seed, colors[0], colors[1]);
    const facadeMat = new THREE.MeshStandardMaterial({
      map: facade.map, emissiveMap: facade.emissive, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.92,
    });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x55524c, roughness: 1 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 1 });
    const batch = new StaticBatch();
    // 벽 디테일 재질 (건물마다 따로: 카메라를 가릴 때 이 건물만 반투명)
    const trimCol = new THREE.Color(colors[1]);
    const D: FacadeMats = {
      trim: new THREE.MeshStandardMaterial({ color: trimCol.clone().multiplyScalar(1.6), roughness: 0.9 }),
      plinth: new THREE.MeshStandardMaterial({ color: trimCol.clone().multiplyScalar(0.7), roughness: 0.95 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x4a4d4f, roughness: 0.6, metalness: 0.5 }),
      ac: new THREE.MeshStandardMaterial({ color: 0x9a9b96, roughness: 0.7, metalness: 0.2 }),
      shutter: new THREE.MeshStandardMaterial({ map: shutterTexture(seed), roughness: 0.7, metalness: 0.4 }),
      dark: darkMat,
    };
    const tile = 12; // 텍스처 한 장 = 가로 4칸 · 세로 4층 = 12단위

    const alongX = w >= d;
    const span = alongX ? w : d;
    const cols = Math.max(2, Math.round(span / 3));
    const colW = span / cols;
    // 한쪽 끝이 크게 무너진 형태: 손상도에 따라 높이를 깎는다
    const collapseSide = rng.chance(0.5) ? 1 : -1;
    let maxH = 0;
    for (let i = 0; i < cols; i++) {
      const t = i / (cols - 1);
      const edge = collapseSide > 0 ? t : 1 - t;
      const loss = damage * Math.pow(edge, 1.6) * h * 0.75 + (rng.chance(damage * 0.5) ? rng.range(0, 3) : 0);
      const ch = Math.max(3, Math.round((h - loss) * 2) / 2);
      maxH = Math.max(maxH, ch);
      const offset = -span / 2 + colW * (i + 0.5);
      const cx = alongX ? x + offset : x;
      const cz = alongX ? z : z + offset;
      const cw = alongX ? colW + 0.01 : w;
      const cd = alongX ? d : colW + 0.01;
      const g = new THREE.BoxGeometry(cw, ch, cd).translate(cx, ch / 2, cz);
      worldUV(g, tile, tile);
      batch.addMatrix(g, facadeMat, new THREE.Matrix4());
      // 지붕 마감 / 부서진 단면
      const broken = ch < h - 0.5;
      batch.add(new THREE.BoxGeometry(1, 1, 1), broken ? darkMat : roofMat, cx, ch + 0.12, cz, 0, 0, 0, cw + (broken ? 0 : 0.3), 0.25, cd + (broken ? 0 : 0.3));
      // 바깥 벽면 디테일: 긴 면 두 개 + 양 끝 기둥의 옆면
      const faces: [number, number, number, number, number][] = alongX
        ? [[cx, z + d / 2, 0, 1, cw], [cx, z - d / 2, 0, -1, cw]]
        : [[x + w / 2, cz, 1, 0, cd], [x - w / 2, cz, -1, 0, cd]];
      if (i === 0) faces.push(alongX ? [x - span / 2, z, -1, 0, d] : [x, z - span / 2, 0, -1, w]);
      if (i === cols - 1) faces.push(alongX ? [x + span / 2, z, 1, 0, d] : [x, z + span / 2, 0, 1, w]);
      for (const [fx, fz, nx, nz, L] of faces) this.facadeDetail(batch, D, fx, fz, nx, nz, L, ch, rng, i === Math.floor(cols / 2));
      // 모서리 기둥 (양 끝 기둥의 바깥 모서리 두 개)
      if (i === 0 || i === cols - 1) {
        const e = i === 0 ? -1 : 1;
        for (const sd of [1, -1]) {
          const px = alongX ? x + e * span / 2 : x + sd * w / 2;
          const pz = alongX ? z + sd * d / 2 : z + e * span / 2;
          batch.add(this.detailBox, D.plinth, px, ch / 2, pz, 0, 0, 0, 0.42, ch + 0.05, 0.42, { cast: false });
        }
      }
      if (broken) {
        // 철근
        for (let k = 0; k < 3; k++) {
          batch.add(new THREE.CylinderGeometry(0.035, 0.035, 1, 4), this.props.mats.rust,
            cx + rng.range(-cw / 2, cw / 2) * 0.9, ch + 0.5, cz + rng.range(-cd / 2, cd / 2) * 0.9,
            rng.range(-0.4, 0.4), 0, rng.range(-0.4, 0.4), 1, rng.range(0.6, 1.3), 1, { cast: false });
        }
      } else if (rng.chance(0.25)) {
        // 옥상 설비
        batch.add(new THREE.BoxGeometry(1, 1, 1), this.props.mats.metal, cx, ch + 0.7, cz, 0, 0, 0, 1.4, 1, 1.2);
      }
    }
    batch.build(this.root, 'building');

    // 무너진 쪽 바닥에 잔해
    const ex = alongX ? x + (collapseSide * span) / 2 : x;
    const ez = alongX ? z : z + (collapseSide * span) / 2;
    const toCenter = Math.hypot(ex, ez);
    const inward = 2.2;
    this.props.rubble(ex - (ex / toCenter) * inward, ez - (ez / toCenter) * inward, 2.2 + damage * 1.5, 18 + Math.round(damage * 20));

    this.collision.addBox(x, z, w, d, 0, maxH);
    this.occluders.push({
      box: new THREE.Box3(new THREE.Vector3(x - w / 2, 0, z - d / 2), new THREE.Vector3(x + w / 2, maxH + 0.4, z + d / 2)),
      materials: [facadeMat, roofMat, darkMat, D.trim, D.plinth, D.metal, D.ac, D.shutter],
      opacity: 1,
    });
  }

  /**
   * 벽 한 면의 입체 디테일 (외벽 텍스처의 창 배치에 맞춤: 창은 3 m 간격 · 층 높이 3 m, 창 가운데 = 3k + 1.5):
   * 바닥 띠(기단) · 층 띠 · 창턱 · 창 위 인방 · 에어컨 실외기 · 빗물 홈통 · (가운데 기둥) 1층 문 · 셔터 · 벽 밑 그늘
   * (fx, fz) 면의 가운데, (nx, nz) 바깥 방향, L 면 길이, H 높이
   */
  private facadeDetail(B: StaticBatch, M: FacadeMats, fx: number, fz: number, nx: number, nz: number, L: number, H: number, rng: Random, entrance: boolean): void {
    const box = this.detailBox;
    const ax = nz !== 0; // 면이 X 방향으로 뻗음
    const ry = ax ? 0 : Math.PI / 2;
    // 면 위 좌표 u(면 방향 월드 좌표) · 바깥으로 o 만큼 나온 자리
    const at = (u: number, o: number): [number, number] => (ax ? [u, fz + nz * o] : [fx + nx * o, u]);
    const u0 = (ax ? fx : fz) - L / 2, u1 = u0 + L;
    const add = (mat: THREE.Material, u: number, y: number, o: number, len: number, h: number, dep: number, cast = false) => {
      const [px, pz] = at(u, o);
      B.add(box, mat, px, y, pz, 0, ry, 0, len, h, dep, { cast });
    };
    // 기단 (바닥 띠) · 층 띠
    add(M.plinth, (u0 + u1) / 2, 0.35, 0.06, L + 0.02, 0.7, 0.14);
    for (let y = 3; y < H - 0.4; y += 3) add(M.trim, (u0 + u1) / 2, y, 0.06, L + 0.02, 0.2, 0.14);
    // 옥상 난간 띠
    add(M.trim, (u0 + u1) / 2, H - 0.15, 0.08, L + 0.16, 0.3, 0.2);
    // 창 (텍스처와 같은 자리): 창턱 · 인방 · 가끔 실외기
    const k0 = Math.ceil((u0 + 0.4 - 1.5) / 3), k1 = Math.floor((u1 - 0.4 - 1.5) / 3);
    const doorK = entrance ? Math.round((((u0 + u1) / 2) - 1.5) / 3) : -9999;
    for (let k = k0; k <= k1; k++) {
      const u = 3 * k + 1.5;
      for (let f = 0; 3 * f + 2.6 < H; f++) {
        const base = 3 * f;
        if (f === 0 && k === doorK) continue;
        add(M.trim, u, base + 0.68, 0.14, 2.2, 0.14, 0.3);
        add(M.trim, u, base + 2.5, 0.08, 2.15, 0.16, 0.18);
        if (f > 0 && rng.chance(0.08)) {
          add(M.ac, u + rng.range(-0.4, 0.4), base + 0.38, 0.27, 0.78, 0.52, 0.5, true);
          add(M.dark, u, base + 0.38, 0.53, 0.5, 0.36, 0.02);
        }
      }
    }
    // 1층 출입구: 문(어두운 틀 안) 또는 녹슨 셔터
    if (entrance && doorK >= k0 - 1 && doorK <= k1 + 1) {
      const u = 3 * doorK + 1.5;
      if (rng.chance(0.5)) {
        add(M.plinth, u, 1.25, 0.08, 1.7, 2.5, 0.16);
        add(M.dark, u, 1.15, 0.17, 1.3, 2.25, 0.02);
        add(M.trim, u, 2.62, 0.25, 2.2, 0.12, 0.5, true);
      } else {
        add(M.shutter, u, 1.3, 0.05, 2.6, 2.6, 0.08);
        add(M.metal, u, 2.68, 0.12, 2.8, 0.24, 0.24, true);
      }
    }
    // 빗물 홈통 (면 끝 가까이, 위에서 바닥까지)
    if (L > 4 && rng.chance(0.6)) {
      const u = rng.chance(0.5) ? u0 + 0.3 : u1 - 0.3;
      const [px, pz] = at(u, 0.12);
      B.add(this.pipeGeo, M.metal, px, H / 2, pz, 0, 0, 0, 1, H, 1, { cast: false });
      for (let y = 1.5; y < H; y += 3) add(M.metal, u, y, 0.06, 0.1, 0.06, 0.14);
    }
    // 벽 밑 그늘 (땅에 닿는 곳이 어두워 건물이 바닥에 붙어 보이게)
    const [gx, gz] = at((u0 + u1) / 2, 0.7);
    B.add(this.contactGeo, this.contactMat, gx, 0.008, gz, 0, ax ? (nz > 0 ? 0 : Math.PI) : (nx > 0 ? Math.PI / 2 : -Math.PI / 2), 0, L + 1.2, 1, 1.4, { cast: false });
  }

  private readonly detailBox = new THREE.BoxGeometry(1, 1, 1);
  private readonly pipeGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 6);
  private readonly contactGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private readonly contactMat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });

  /** 무너진 건물 터: 높이가 제각각인 벽 조각 + 잔해 */
  ruin(x: number, z: number, w: number, d: number): void {
    const mat = this.props.mats.concrete;
    const box = new THREE.BoxGeometry(1, 1, 1);
    const walls: [number, number, number, number][] = [
      [x, z - d / 2, w, 0.4], [x, z + d / 2, w, 0.4], [x - w / 2, z, 0.4, d], [x + w / 2, z, 0.4, d],
    ];
    for (const [cx, cz, ww, dd] of walls) {
      const horizontal = ww > dd;
      const len = horizontal ? ww : dd;
      const pieces = Math.round(len / 1.5);
      for (let i = 0; i < pieces; i++) {
        if (this.rng.chance(0.35)) continue; // 뚫린 부분
        const h = this.rng.range(0.6, 2.4);
        const off = -len / 2 + (i + 0.5) * (len / pieces);
        const px = horizontal ? cx + off : cx;
        const pz = horizontal ? cz : cz + off;
        const pw = horizontal ? len / pieces : 0.4;
        const pd = horizontal ? 0.4 : len / pieces;
        // 비주얼 개편 2단계: 반듯한 상자가 줄지어 선 느낌 → 조각마다 살짝 기울고 어긋남 (충돌 상자는 그대로)
        // (맵 난수는 건드리지 않음 — 이후 배치가 바뀌지 않게 위치로 만든 값)
        const hh = (k: number) => { const v = Math.sin(px * 12.9898 + pz * 78.233 + k) * 43758.5453; return v - Math.floor(v) - 0.5; };
        const tilt = WEATHER_OFF ? 0 : hh(1) * 0.1, yaw = WEATHER_OFF ? 0 : hh(2) * 0.12;
        this.batch.add(box, mat, px, h / 2, pz, horizontal ? 0 : tilt, yaw, horizontal ? tilt : 0, pw, h, pd);
        this.collision.addBox(px, pz, pw, pd, 0, h);
      }
    }
    this.props.rubble(x + 1, z - 0.5, 2.5, 26);
    this.props.rubble(x - 2.5, z + 2, 1.6, 12, true);
  }

  private streetLights: THREE.PointLight[] = [];

  /** 그림자 없는 점광원 (가로등 · 작업등). 품질 설정의 가로등 수만큼만 켜진다 */
  addLamp(x: number, y: number, z: number, color = this.def.lighting.lamp, intensity = 18, distance = 13): void {
    const l = new THREE.PointLight(color, intensity, distance, 1.6);
    l.position.set(x, y, z);
    this.root.add(l);
    this.streetLights.push(l);
  }

  /** 그래픽 품질 적용: 그림자 해상도(0 = 끔) · 가로등 점광원 수. 오브젝트는 다시 만들지 않는다 */
  /**
   * @param decor 장식 표시 거리 (0 = 장식 · 먼 실루엣 · 재 숨김)
   * @param fireLights 불타는 드럼통 점광원 수
   */
  setQuality(shadowMapSize: number, streetLights: number, decor = 80, fireLights = 3, pbrDetail = true): void {
    setPbrDetail(this.root, pbrDetail);
    this.decorDistance = decor;
    this.decorTimer = 0;
    this.skyline.visible = decor > 0;
    if (this.ash) this.ash.visible = decor > 0;
    let lit = 0;
    for (const f of this.fires) if (f.light) f.light.visible = lit++ < fireLights;
    const enabled = shadowMapSize > 0;
    this.sun.castShadow = enabled;
    if (enabled && this.sun.shadow.mapSize.x !== shadowMapSize) {
      this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.streetLights.forEach((l, i) => (l.visible = i < streetLights));
  }

  private buildStreetFurniture(): void {
    // 도로를 따라 양쪽 보도에 가로등. 일부는 꺼지거나 기울어짐
    const states: ('on' | 'off' | 'broken')[] = ['on', 'off', 'broken', 'on', 'off', 'off', 'on', 'broken'];
    let k = 0;
    const lightPositions: THREE.Vector3[] = [];
    for (const along of [-40, -24, 24, 40]) {
      for (const side of [-1, 1]) {
        const off = side * (ROAD + 1.0);
        const state = states[k++ % states.length];
        // X축 도로
        const p1 = this.props.streetLight(along, off, side > 0 ? -Math.PI / 2 : Math.PI / 2, state);
        // 전기 스파크: 파손 · 꺼진 가로등 밑동 (도로 쪽으로 1.2m)
        if (state !== 'on') this.eventSites.push({ x: along, z: off - Math.sign(off) * 1.2, yaw: 0 });
        if (p1) lightPositions.push(p1);
        const state2 = states[(k + 3) % states.length];
        // Z축 도로
        const p2 = this.props.streetLight(off, along, side > 0 ? Math.PI : 0, state2);
        if (state2 !== 'on') this.eventSites.push({ x: off - Math.sign(off) * 1.2, z: along, yaw: 0 });
        if (p2) lightPositions.push(p2);
      }
    }
    // 그림자 없는 점광원 (성능상 일부만)
    for (const p of lightPositions.slice(0, RENDER_CONFIG.streetLightCount)) {
      const l = new THREE.PointLight(0xffc27a, 18, 13, 1.6);
      l.position.copy(p);
      this.root.add(l);
      this.streetLights.push(l);
    }
  }

  /** 차량 · 방호벽 · 드럼통 · 상자 배치. 중앙 교차로와 표적 주변은 비워 둔다 */
  private buildObstacles(): void {
    const p = this.props;
    // 도로 위 버려진 차량 (차선 방향을 따라 약간 틀어짐)
    p.car(-30, -2.8, 0.12, { paint: 0 });
    p.car(-17, 3.2, Math.PI + 0.3, { wrecked: true });
    p.car(28, 2.6, Math.PI - 0.08);
    p.car(38, -3.4, 0.5, { wrecked: true, paint: 4 });
    p.car(-3, 29, Math.PI / 2 + 0.2);
    p.car(3.4, -27, -Math.PI / 2 - 0.35, { wrecked: true });
    p.car(-2.6, -40, Math.PI / 2);
    p.truck(2.4, 40, Math.PI / 2 + 0.06);

    // 주차장 (좌하단 블록)
    for (let i = 0; i < 4; i++) {
      if (i === 2) continue;
      p.car(-34 + i * 3.4, -22, Math.PI / 2 + this.rng.range(-0.1, 0.1), { wrecked: this.rng.chance(0.5) });
    }
    p.car(-14, -27, 0.9, { wrecked: true });

    // 검문소: 교차로 북동쪽 방호벽 라인 (중간에 틈)
    p.barrierLine(11, 7.5, 23, 7.5, 3);
    p.barrierLine(-24, -8, -12, -8, 0);
    p.barrierLine(-8, -23, -8, -33, 0);
    p.barrierLine(8, 22, 8, 32, 3);
    p.sandbags(17, -11, 0.1, 4.2);
    p.sandbags(-12, 15, Math.PI / 2, 3.6);

    // 드럼통
    const burning = [p.drumCluster(20, 26, 4), p.drumCluster(-27, 18, 3), p.drumCluster(28, -13, 3), p.drumCluster(-29, -30, 4)];
    for (const placed of burning) if (placed.length) this.addFire(placed[0][0], placed[0][1]);
    p.drumCluster(12, -33, 2);
    p.drum(-10, 10, true);

    // 상자 더미
    p.crateStack(25, 21, 0.2, [[0, 1, 2], [0, 1]]);
    p.crateStack(-30, 12, -0.3, [[0, 1], [0]]);
    p.crateStack(30, -20, 0, [[0, 1, 2], [1]]);
    p.crateStack(-24, -15, 0.6, [[0]]);
    p.crateStack(14, 30, 1.2, [[0, 1]]);
    p.pallet(-26, 12, 0.4);
    p.pallet(23, -24, 1.1);

    // 흩어진 작은 잔해 (충돌 없음)
    for (let i = 0; i < 70; i++) {
      const x = this.rng.range(-46, 46);
      const z = this.rng.range(-46, 46);
      if (this.isReserved(x, z, 1) || this.collision.overlapsCircle(x, z, 0.8)) continue;
      p.withBatch(this.decorBatch(x, z), () => p.clutter(x, z));
    }
  }

  isReserved(x: number, z: number, margin: number): boolean {
    if (Math.hypot(x - this.spawnPoint.x, z - this.spawnPoint.z) < 5 + margin) return true;
    return this.reserved.some(([rx, rz, r]) => Math.hypot(x - rx, z - rz) < r + margin);
  }

  private buildDecals(): void {
    const kinds: ('stain' | 'scorch' | 'blood')[] = ['stain', 'scorch', 'blood'];
    const mats = kinds.map((k, i) => new THREE.MeshStandardMaterial({
      map: DECAL_OLD ? decalTexture(k) : noiseDecal(k === 'stain' ? 'stain' : k, 13 + i * 7), transparent: true, depthWrite: false, roughness: k === 'stain' ? 0.25 : 0.9,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }));
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 26; i++) {
      const k = i % 3;
      const s = this.rng.range(1.2, k === 1 ? 3.2 : 2.6);
      const dx = this.rng.range(-46, 46);
      const dz = this.rng.range(-46, 46);
      this.decorBatch(dx, dz).add(plane, mats[k], dx, 0.01, dz, 0, this.rng.range(0, 6.28), 0, s, 1, s, { cast: false });
    }
  }

  /** 맵 밖 먼 건물 실루엣 (충돌 없음, 안개 속 배경) */
  buildSkyline(): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3e4245, roughness: 1 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    const skyBatch = new StaticBatch();
    for (let i = 0; i < 40; i++) {
      const side = i % 4;
      const a = this.rng.range(-70, 70);
      const off = this.rng.range(HALF + 6, HALF + 22);
      if (Math.abs(a) < ROAD + 2) continue;
      const [x, z] = side === 0 ? [a, -off] : side === 1 ? [a, off] : side === 2 ? [-off, a] : [off, a];
      const w = this.rng.range(6, 14);
      const h = this.rng.range(8, 30);
      skyBatch.add(box, mat, x, h / 2, z, 0, 0, 0, w, h, this.rng.range(6, 14), { cast: false, receive: false });
    }
    skyBatch.build(this.skyline, 'skyline');
  }
}

/** 하늘 그라데이션 (화면 고정 배경): 위 차가운 청회색 → 지평선 주황빛 */
function skyTexture(stops: [string, string, string, string]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, stops[0]);
  grad.addColorStop(0.55, stops[1]);
  grad.addColorStop(0.85, stops[2]);
  grad.addColorStop(1, stops[3]);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 환경광 지도가 가져가는 주변광 몫 */
const ENV_SHARE = 0.45;
const _gray = new THREE.Color(0x8a8a8a);
const _white = new THREE.Color(0xffffff);
const _fogTint = new THREE.Color();
