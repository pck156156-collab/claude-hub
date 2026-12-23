# 캐주얼 남자 모델(3ds Max biped 뼈대 FBX, 색 팔레트 텍스처) → 게임용 GLB
# - 뼈대를 Animated Men 과 같은 이름 · 구조로 바꾼다 (Bone → Body → Hips → Abdomen → Torso …, 발은 Bone 아래)
#   그래서 주인공 코드(절차적 리그 · 소총 동작 변환 · 래그돌 · 장비 외형)를 그대로 쓴다
# - 텍스처 색을 면마다 읽어 재질로 나눈다: Skin · Shirt · Pants · Tee(안쪽 티셔츠) · 그 밖 고정색
# python casual.py -- <lpMale_rig_tpose.fbx> <peopleColors.png> <출력 hero.glb>
import bpy, sys, collections, mathutils
fbx, png, out = sys.argv[-3], sys.argv[-2], sys.argv[-1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx)
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
me = [o for o in bpy.data.objects if o.type == 'MESH'][0]

# ── 이 파일은 메시가 누워 있고(키 방향 = Y) 뼈대는 서 있다(Z). 가중치는 맞으므로 메시만 X 축 +90도로 세워 뼈대에 맞춘다
for o in bpy.data.objects: o.animation_data_clear()
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
# ── 변환 정리: 부모 empty 를 떼고 회전 · 크기를 적용
for o in (me, arm):
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
for o in (arm, me):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

ext = [max(v.co[k] for v in me.data.vertices) - min(v.co[k] for v in me.data.vertices) for k in range(3)]
print('extent', ext)
if ext[1] > ext[2]:
    for o in (me,):
        o.rotation_euler = (1.5707963, 0, 0)
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
# 정면이 -Y(Blender) 가 되게: 발가락 뼈가 발목보다 +Y 쪽이면 180도 돌림
B = arm.data.bones
front_pos = B['bip L Toe0'].head_local.y > B['bip L Foot'].head_local.y
print('toe', B['bip L Toe0'].head_local.y, 'foot', B['bip L Foot'].head_local.y, 'front +Y' if front_pos else 'front -Y')
if front_pos:
    for o in (arm, me):
        o.rotation_euler = (0, 0, 3.14159265)
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
# 왼쪽 확인: bip L 이 +X 쪽이어야 함
print('L hand x', arm.data.bones['bip L Hand'].head_local.x)

# ── 발가락 가중치를 발로 합치기
def merge_group(src, dst):
    s = me.vertex_groups.get(src); d = me.vertex_groups.get(dst)
    if not s: return
    for v in me.data.vertices:
        for g in v.groups:
            if g.group == s.index and g.weight > 0:
                d.add([v.index], g.weight, 'ADD')
    me.vertex_groups.remove(s)
for s in ('L', 'R'): merge_group(f'bip {s} Toe0', f'bip {s} Foot')

# ── 뼈대 편집
bpy.context.view_layer.objects.active = arm
bpy.ops.object.select_all(action='DESELECT'); arm.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm.data.edit_bones
# 뼈 방향(head → tail)을 다음 관절 쪽으로: 동작 변환이 뼈 방향(Y 축)으로 휴식 자세 차이를 맞추므로
# biped 가 가진 제멋대로 방향(골반이 옆을 보는 등)이면 몸이 눕는다
def aim(name, target, roll_ref=None):
    b = eb[name]; t = target.copy() if isinstance(target, mathutils.Vector) else eb[target].head.copy()
    if (t - b.head).length < 1e-4: return
    b.tail = t
    b.align_roll(mathutils.Vector((0, -1, 0)) if roll_ref is None else roll_ref)
up = mathutils.Vector((0, 0, 0.12))
aim('bip Pelvis', eb['bip Pelvis'].head + up)
aim('bip Spine', 'bip Spine1'); aim('bip Spine1', 'bip Neck'); aim('bip Neck', 'bip Head'); aim('bip Head', 'bip HeadNub')
for s in ('L', 'R'):
    aim(f'bip {s} Clavicle', f'bip {s} UpperArm'); aim(f'bip {s} UpperArm', f'bip {s} Forearm'); aim(f'bip {s} Forearm', f'bip {s} Hand')
    aim(f'bip {s} Hand', f'bip {s} Finger1'); aim(f'bip {s} Finger1', f'bip {s} Finger11'); aim(f'bip {s} Finger11', f'bip {s} Finger1Nub')
    aim(f'bip {s} Finger0', f'bip {s} Finger01'); aim(f'bip {s} Finger01', f'bip {s} Finger0Nub')
    aim(f'bip {s} Thigh', f'bip {s} Calf', mathutils.Vector((0, -1, 0))); aim(f'bip {s} Calf', f'bip {s} Foot', mathutils.Vector((0, -1, 0)))
    aim(f'bip {s} Foot', f'bip {s} Toe0', mathutils.Vector((0, 0, 1)))
for b in list(eb):
    if b.name.endswith('Nub') or 'Toe0' in b.name: eb.remove(b)
pel = eb['bip Pelvis']
root = eb.new('Bone'); root.head = (0, 0, 0); root.tail = (0, 0, 0.1)
body = eb.new('Body'); body.head = pel.head.copy(); body.tail = pel.head + mathutils.Vector((0, 0, 0.1)); body.parent = root
pel.parent = body
for s in ('L', 'R'):
    eb[f'bip {s} Thigh'].parent = body
    eb[f'bip {s} Clavicle'].parent = eb['bip Spine1']
    eb[f'bip {s} Foot'].parent = root
bpy.ops.object.mode_set(mode='OBJECT')
NAMES = {'bip Pelvis': 'Hips', 'bip Spine': 'Abdomen', 'bip Spine1': 'Torso', 'bip Neck': 'Neck', 'bip Head': 'Head'}
for s in ('L', 'R'):
    NAMES.update({f'bip {s} Clavicle': f'Shoulder{s}', f'bip {s} UpperArm': f'UpperArm{s}', f'bip {s} Forearm': f'LowerArm{s}', f'bip {s} Hand': f'Palm{s}',
                  f'bip {s} Finger1': f'MiddleHand{s}', f'bip {s} Finger11': f'Fingers{s}', f'bip {s} Finger0': f'Thumb1{s}', f'bip {s} Finger01': f'Thumb2{s}',
                  f'bip {s} Thigh': f'UpperLeg{s}', f'bip {s} Calf': f'LowerLeg{s}', f'bip {s} Foot': f'Foot{s}'})
for a, b in NAMES.items():
    arm.data.bones[a].name = b
    g = me.vertex_groups.get(a)
    if g: g.name = b
print('bones', [b.name for b in arm.data.bones])
print('groups', [g.name for g in me.vertex_groups])

# ── 면 색 → 재질 (영역)
img = bpy.data.images.load(png); W, H = img.size; px = list(img.pixels)
uv = me.data.uv_layers.active.data
SKIN = {(253, 196, 164), (252, 188, 153), (251, 180, 142), (251, 194, 175), (249, 165, 144)}
SHIRT = {(155, 184, 220), (120, 160, 208)}
PANTS = {(6, 30, 50)}
TEE = {(5, 45, 76)}
mats = {}
def mat(name, rgb):
    if name not in mats:
        m = bpy.data.materials.new(name); m.use_nodes = True
        bs = m.node_tree.nodes['Principled BSDF']
        lin = [((c / 255 + 0.055) / 1.055) ** 2.4 if c / 255 > 0.04045 else c / 255 / 12.92 for c in rgb]
        bs.inputs['Base Color'].default_value = (*lin, 1); bs.inputs['Roughness'].default_value = 0.85
        me.data.materials.append(m); mats[name] = len(me.data.materials) - 1
    return mats[name]
me.data.materials.clear()
names = [g.name for g in me.vertex_groups]
stat = collections.Counter()
for p in me.data.polygons:
    u = sum(uv[l].uv[0] for l in p.loop_indices) / p.loop_total; v = sum(uv[l].uv[1] for l in p.loop_indices) / p.loop_total
    i = (min(H - 1, int(v * H)) * W + min(W - 1, int(u * W))) * 4
    c = tuple(round(px[i + k] * 255) for k in range(3))
    bc = collections.Counter()
    for vi in p.vertices:
        g = max(me.data.vertices[vi].groups, key=lambda g: g.weight, default=None)
        if g: bc[names[g.group]] += 1
    bone = bc.most_common(1)[0][0] if bc else ''
    if c in SKIN: k = ('Skin', (253, 196, 164))
    elif c in SHIRT: k = ('Shirt', (155, 184, 220))
    elif c in PANTS or (c == (8, 14, 19) and ('Leg' in bone)): k = ('Pants', (6, 30, 50))
    elif c in TEE: k = ('Tee', c)
    else: k = ('Fixed_%02x%02x%02x' % c, c)
    p.material_index = mat(*k); stat[k[0]] += 1
print('regions', dict(stat))
me.data.uv_layers.remove(me.data.uv_layers[0])
me.name = 'HeroBody'
me.parent = arm; me.matrix_parent_inverse.identity()
if not any(m.type == 'ARMATURE' for m in me.modifiers): me.modifiers.new('Armature', 'ARMATURE').object = arm
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_animations=False, export_skins=True, export_yup=True, export_texcoords=False, export_normals=True, export_morph=False)
import os; print('written', os.path.getsize(out))
