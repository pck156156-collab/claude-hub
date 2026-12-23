# Polyart 좀비 10종 (3ds Max Biped 뼈대 FBX) → 게임용 GLB 하나
# - 뼈 이름을 Mixamo 식으로 (래그돌 · 동작 옮기기가 같은 이름을 씀), 손가락 · 턱 등 나머지는 그대로
# - 머리카락 · 모자 조각을 몸 메시에 합쳐 좀비마다 메시 하나, 자세는 바인드(T) 자세로, 원본 동작은 버림
# 사용: blender 파이썬으로  polyart.py -- <원본 FBX> <텍스처 PNG> <출력 GLB>
import bpy, sys, re
src, tex, out = sys.argv[-3:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src)
for o in list(bpy.data.objects):
    if o.name == 'Line001' or o.name.startswith('bip Footsteps'):
        bpy.data.objects.remove(o)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)

MAP = {'Pelvis': 'Hips', 'Neck': 'Neck', 'Head': 'Head', 'HeadNub': 'HeadTop_End'}
for s, S in (('L', 'Left'), ('R', 'Right')):
    MAP.update({f'{s} Clavicle': f'{S}Shoulder', f'{s} UpperArm': f'{S}Arm', f'{s} Forearm': f'{S}ForeArm', f'{s} Hand': f'{S}Hand',
                f'{s} Thigh': f'{S}UpLeg', f'{s} Calf': f'{S}Leg', f'{s} Foot': f'{S}Foot', f'{s} Toe0': f'{S}ToeBase'})

img = bpy.data.images.load(tex)
for m in bpy.data.materials:
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img; t.interpolation = 'Closest'
    nt.links.new(t.outputs[0], bsdf.inputs[0])
    bsdf.inputs['Roughness'].default_value = 0.9
    bsdf.inputs['Metallic'].default_value = 0.0

arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
for arm in arms:
    arm.animation_data_clear()
    suffix = arm.name != 'bip'
    bones = arm.data.bones
    # 척추는 이름 번호가 뼈대마다 이어져 있어 위계로 찾는다
    pelvis = next(b for b in bones if 'Pelvis' in b.name)
    spine = next(c for c in pelvis.children if 'Spine' in c.name)
    spine1 = next(c for c in spine.children if 'Spine' in c.name)
    special = {spine.name: 'Spine', spine1.name: 'Spine2'}
    names = {}
    for b in bones:
        if b.name in special:
            names[b.name] = special[b.name]; continue
        base = b.name[:-3] if suffix and re.search(r'\d{3}$', b.name) else b.name
        base = base[4:] if base.startswith('bip ') else base
        names[b.name] = MAP.get(base, 'PZ_' + base.replace(' ', '_') if base != 'bip' else 'PZRoot')
    for b in list(bones):
        b.name = names[b.name]  # 메시 정점 그룹 이름도 같이 바뀜
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0); pb.rotation_quaternion = (1, 0, 0, 0); pb.rotation_euler = (0, 0, 0); pb.scale = (1, 1, 1)

bpy.context.view_layer.update()
# 바인드 자세가 바닥에 누워 있다 (3ds Max 축): 머리 → +Z, 왼쪽 → +X 가 되도록 뼈대째 세운다 (Blender 정면 = -Y)
import mathutils
for arm in arms:
    mw = arm.matrix_world
    bp = lambda n: mw @ arm.data.bones[n].head_local
    up = (bp('Head') - bp('Hips')).normalized()
    left = (bp('LeftUpLeg') - bp('RightUpLeg'))
    left = (left - up * left.dot(up)).normalized()
    fwd = up.cross(left)
    cur = mathutils.Matrix((left, fwd, up)).transposed()  # 열: 왼쪽 · (앞 반대) · 위
    R = cur.inverted().to_4x4()
    arm.matrix_world = R @ mw
bpy.context.view_layer.update()
order = ['lpFemale_zombie_A', 'lpFemale_zombie_B', 'lpFemale_zombie_C', 'lpFemale_zombie_D', 'lpFemale_zombie_E',
         'lpMale_zombie_A', 'lpMale_zombie_B', 'lpMale_zombie_C', 'lpMale_zombie_D', 'lpMale_zombie_E']
for i, name in enumerate(order):
    body = bpy.data.objects[name]
    arm = body.parent
    parts = [o for o in bpy.data.objects if o.type == 'MESH' and o is not body and o.parent is arm]
    if parts:
        bpy.ops.object.select_all(action='DESELECT')
        for p in parts: p.select_set(True)
        body.select_set(True)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.join()
    body.name = f'PZ{i}'
    arm.name = f'PZRig{i}'
    print('ZOMBIE', i, name, 'tris', sum(len(p.vertices) - 2 for p in body.data.polygons), 'groups', len(body.vertex_groups))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_animations=False, export_apply=False, export_normals=False, export_tangents=False)
