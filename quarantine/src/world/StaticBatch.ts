import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface Bucket {
  material: THREE.Material;
  geometries: THREE.BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
}

/** 색만 다른 무늬 없는 재질을 하나로 합칠 때 쓰는 꼭짓점 색 재질 (거칠기 · 금속 · 면 방향별 하나씩 공유) */
const vcMats = new Map<string, THREE.MeshStandardMaterial>();
function plainColor(m: THREE.Material): m is THREE.MeshStandardMaterial {
  const t = m as THREE.MeshStandardMaterial;
  return t.type === 'MeshStandardMaterial' && !t.map && !t.normalMap && !t.roughnessMap && !t.emissiveMap && !t.alphaMap && !t.transparent
    && t.alphaTest === 0 && t.emissive.r + t.emissive.g + t.emissive.b === 0 && !t.vertexColors && t.onBeforeCompile === THREE.Material.prototype.onBeforeCompile;
}

/**
 * 움직이지 않는 소품을 재질별로 하나의 메시로 합친다 → 드로우콜 감소.
 * add() 로 위치가 적용된 지오메트리를 모은 뒤 build() 로 씬에 추가한다.
 */
export class StaticBatch {
  private buckets = new Map<string, Bucket>();
  /**
   * @param mergeColors 무늬 없는 단색 재질들을 꼭짓점 색 하나의 재질로 합친다 (장식: 잡초 · 자갈 · 깡통 등 색마다 따로 그리던 것 → 한 번).
   */
  constructor(private readonly mergeColors = false) {}
  private readonly tmp = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  /**
   * geometry 는 복제되어 변환이 적용된다 (원본은 재사용 가능).
   * 모든 지오메트리는 같은 속성 구성(position/normal/uv)이어야 한다.
   */
  add(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1,
    shadows: { cast?: boolean; receive?: boolean } = {},
  ): void {
    this.e.set(rx, ry, rz);
    this.q.setFromEuler(this.e);
    this.tmp.compose(this.p.set(x, y, z), this.q, this.s.set(sx, sy, sz));
    this.addMatrix(geometry, material, this.tmp, shadows);
  }

  addMatrix(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4, shadows: { cast?: boolean; receive?: boolean } = {}): void {
    const cast = shadows.cast ?? true;
    const receive = shadows.receive ?? true;
    let key = `${material.uuid}|${cast}|${receive}`;
    let col: THREE.Color | null = null;
    if (this.mergeColors && plainColor(material)) {
      // 작은 장식이라 거칠기 · 금속 차이는 눈에 거의 안 보임 → 몇 단계로 묶어 그리는 수를 줄임
      const rough = material.roughness > 0.7 ? 0.9 : 0.55, metal = material.metalness > 0.35 ? 0.6 : 0;
      const mk = `${rough}|${metal}|${material.side}`;
      let vm = vcMats.get(mk);
      if (!vm) { vm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: metal, side: material.side }); vm.name = 'decor-vc'; vcMats.set(mk, vm); }
      col = material.color;
      material = vm;
      key = `vc|${mk}|${cast}|${receive}`;
    }
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { material, geometries: [], castShadow: cast, receiveShadow: receive }));
    const g = normalize(geometry.clone());
    if (col) {
      const n = g.getAttribute('position').count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    g.applyMatrix4(matrix);
    b.geometries.push(g);
  }

  /**
   * @param cell 0 보다 크면: 삼각형이 minTris 넘는 재질 묶음을 cell(m) 격자 구역별로 나눠 합친다 →
   *   카메라에 안 보이는 구역은 통째로 건너뜀 (맵 전체를 한 덩어리로 그리던 것 → 보이는 구역만). 비주얼 개편 6단계
   */
  build(parent: THREE.Object3D, name = 'static', cell = 0, minTris = 3000): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    const groups: { b: Bucket; geos: THREE.BufferGeometry[] }[] = [];
    for (const b of this.buckets.values()) {
      let tris = 0;
      for (const g of b.geometries) tris += g.getAttribute('position').count / 3;
      if (cell <= 0 || tris <= minTris) { groups.push({ b, geos: b.geometries }); continue; }
      const cells = new Map<string, THREE.BufferGeometry[]>();
      const c = new THREE.Vector3();
      for (const g of b.geometries) {
        if (!g.boundingBox) g.computeBoundingBox();
        g.boundingBox!.getCenter(c);
        const k = `${Math.floor(c.x / cell)},${Math.floor(c.z / cell)}`;
        let l = cells.get(k);
        if (!l) cells.set(k, (l = []));
        l.push(g);
      }
      for (const l of cells.values()) groups.push({ b, geos: l });
    }
    for (const { b, geos } of groups) {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.name = name;
      mesh.castShadow = b.castShadow;
      mesh.receiveShadow = b.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

/** 병합 가능하도록 index 를 풀고 uv 가 없으면 채운다 */
function normalize(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  if (!ng.getAttribute('uv')) {
    const count = ng.getAttribute('position').count;
    ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!ng.getAttribute('normal')) ng.computeVertexNormals();
  for (const name of Object.keys(ng.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') ng.deleteAttribute(name);
  }
  ng.morphAttributes = {};
  ng.clearGroups();
  return ng;
}

/**
 * 면 방향에 따라 월드 크기 기준 UV 를 부여한다 (텍스처가 늘어나지 않도록).
 * tile: 텍스처 한 장이 덮는 월드 크기.
 */
export function worldUV(g: THREE.BufferGeometry, tileU: number, tileV = tileU, offsetY = 0): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i) + offsetY;
    const z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    if (ny > 0.7) uv.setXY(i, x / tileU, z / tileV);
    else if (nx > 0.7) uv.setXY(i, z / tileU, y / tileV);
    else uv.setXY(i, x / tileU, y / tileV);
  }
  uv.needsUpdate = true;
  return g;
}
