# 보스 뼈대 넣기 (Blender bpy): python rig.py -- <BindHunter.fbx> <출력 boss.glb>  (BOSS_TEX=텍스처 폴더: boss_color.jpg · boss_normal.jpg)
import bpy, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from joints import J, PARENT
from mathutils import Vector
fbx, out = sys.argv[-2], sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx)
mesh = [o for o in bpy.context.scene.objects if o.type == 'MESH'][0]
for o in list(bpy.context.scene.objects):
    if o is not mesh: bpy.data.objects.remove(o)
bpy.context.view_layer.objects.active = mesh; mesh.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
mesh.name = 'BossBody'
# 아주 가까운 정점 병합 (열 가중치 계산이 끊긴 면에서 실패하지 않게)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=0.0005); bpy.ops.object.mode_set(mode='OBJECT')
arm_data = bpy.data.armatures.new('BossRig'); arm = bpy.data.objects.new('BossRig', arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='EDIT')
ends = {'LeftHand_End', 'RightHand_End', 'LeftToe_End', 'RightToe_End'}
child = {}
for k, p in PARENT.items(): child.setdefault(p, []).append(k)
eb = {}
order = ['Hips']
i = 0
while i < len(order):
    for c in child.get(order[i], []): order.append(c)
    i += 1
for name in order:
    if name in ends: continue
    b = arm_data.edit_bones.new(name)
    b.head = Vector(J[name])
    kids = [c for c in child.get(name, [])]
    main = {'Hips': 'Spine', 'Spine2': 'Neck'}.get(name) or (kids[0] if kids else None)
    if name == 'HeadTop_End': b.tail = b.head + Vector((0, 0, 0.12))
    elif main: b.tail = Vector(J[main])
    if (b.tail - b.head).length < 1e-3: b.tail = b.head + Vector((0, 0, 0.1))
    if name in PARENT: b.parent = eb[PARENT[name]]
    eb[name] = b
bpy.ops.object.mode_set(mode='OBJECT')
# HeadTop_End 은 변형에 쓰지 않음
arm_data.bones['HeadTop_End'].use_deform = False
mesh.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
vg = mesh.vertex_groups
empty = sum(1 for v in mesh.data.vertices if not any(g.weight > 1e-4 for g in v.groups))
print('verts', len(mesh.data.vertices), 'unweighted', empty, 'groups', len(vg))
# 가중치가 안 붙은 정점(떨어진 조각: 발톱 · 이빨 등)은 가장 가까운 가중치 정점을 따라감
from mathutils import kdtree
W = [{g.group: g.weight for g in v.groups if g.weight > 1e-4} for v in mesh.data.vertices]
good = [i for i, w in enumerate(W) if w]
kd = kdtree.KDTree(len(good))
for n, i in enumerate(good): kd.insert(mesh.data.vertices[i].co, n)
kd.balance()
fixed = 0
for i, w in enumerate(W):
    if w: continue
    _, n, _ = kd.find(mesh.data.vertices[i].co)
    for g, wt in W[good[n]].items(): vg[g].add([i], wt, 'REPLACE')
    fixed += 1
print('filled', fixed)
# 가중치 다듬기: 사타구니 · 어깨처럼 뼈 둘 사이가 찢어지지 않게 부드럽게
bpy.ops.object.select_all(action='DESELECT'); mesh.select_set(True); bpy.context.view_layer.objects.active = mesh
bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=4, expand=0.0)
bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
bpy.ops.object.mode_set(mode='OBJECT')
# 재질: 색(AO 섞음) + 노멀
mat = bpy.data.materials.new('BossSkin'); mat.use_nodes = True
nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']
tc = nt.nodes.new('ShaderNodeTexImage'); tc.image = bpy.data.images.load('' + os.environ.get('BOSS_TEX', 'tex') + '/boss_color.jpg')
nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = bpy.data.images.load('' + os.environ.get('BOSS_TEX', 'tex') + '/boss_normal.jpg'); tn.image.colorspace_settings.name = 'Non-Color'
nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
bsdf.inputs['Roughness'].default_value = 0.85; bsdf.inputs['Metallic'].default_value = 0
mesh.data.materials.clear(); mesh.data.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_image_format='JPEG', export_animations=False, export_skins=True, export_yup=True, export_apply=False, export_texcoords=True, export_normals=True)
print('written', os.path.getsize(out))
