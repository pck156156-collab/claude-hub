# 주인공 모델 (Mixamo 뼈대 포함 FBX) → 게임용 GLB: 뼈 이름 앞 'mixamorig:' 제거, 눈을 머리 뼈에 묶어 몸과 합침, 텍스처 줄임
# python hero.py -- <survivor.fbx> <출력 survivor.glb>   (HERO_TEX=텍스처 폴더: hero_color.jpg · hero_eye.jpg)
import bpy, sys, os
fbx, out = sys.argv[-2], sys.argv[-1]
tex = os.environ.get('HERO_TEX', 'tex')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx)
arm = [o for o in bpy.context.scene.objects if o.type == 'ARMATURE'][0]
for b in arm.data.bones: b.name = b.name.replace('mixamorig:', '')
# 끝 뼈(_end) 는 쓰지 않음
bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='EDIT')
for eb in list(arm.data.edit_bones):
    if eb.name.endswith('_end'): arm.data.edit_bones.remove(eb)
bpy.ops.object.mode_set(mode='OBJECT')
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
body = max(meshes, key=lambda o: len(o.data.vertices))
body.name = 'SurvivorBody'
def mk(name, img, cs='sRGB'):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; bs = nt.nodes['Principled BSDF']
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(os.path.join(tex, img))
    nt.links.new(t.outputs['Color'], bs.inputs['Base Color'])
    bs.inputs['Roughness'].default_value = 0.75; bs.inputs['Metallic'].default_value = 0
    return m
mBody = mk('Skin', 'hero_color.jpg'); mEye = mk('Eye', 'hero_eye.jpg')
body.data.materials.clear(); body.data.materials.append(mBody)
eyes = [o for o in meshes if o is not body]
for e in eyes:
    print('eye parent', e.parent_type, e.parent_bone, len(e.vertex_groups))
    mw = e.matrix_world.copy(); e.parent = None; e.matrix_world = mw
    bpy.context.view_layer.objects.active = e; e.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); e.select_set(False)
    e.data.materials.clear(); e.data.materials.append(mEye)
    g = e.vertex_groups.new(name='Head'); g.add(list(range(len(e.data.vertices))), 1.0, 'REPLACE')
# 줄이기 (휴대폰): 몸 약 절반, 눈은 크게
def decimate(o, r):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = r; m.use_collapse_triangulate = True
    bpy.ops.object.modifier_move_to_index(modifier='dec', index=0)
    bpy.ops.object.modifier_apply(modifier='dec')
decimate(body, float(os.environ.get('HERO_RATIO', '0.5')))
for e in eyes: decimate(e, 0.08)
# 합치기 (몸 기준) — 몸의 변환은 그대로 두고 눈 정점을 몸 좌표로
bpy.ops.object.select_all(action='DESELECT')
for e in eyes: e.select_set(True)
body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
mods = [m for m in body.modifiers if m.type == 'ARMATURE']
print('armature mods', len(mods), 'groups', len(body.vertex_groups), 'tris', sum(len(p.vertices) - 2 for p in body.data.polygons))
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_image_format='JPEG', export_animations=False, export_skins=True, export_yup=True, export_texcoords=True, export_normals=True)
print('written', os.path.getsize(out))
