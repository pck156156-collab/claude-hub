# 보스(BlindHunter) 관절 위치 (Blender 좌표, m: x=캐릭터 왼쪽, -y=앞, z=위)
J = {
 'Hips': (0, 0.02, 1.05), 'Spine': (0, 0.03, 1.27), 'Spine1': (0, 0.06, 1.52), 'Spine2': (0, 0.1, 1.8),
 'Neck': (0, 0.0, 2.16), 'Head': (0, -0.14, 2.34), 'HeadTop_End': (0, -0.16, 2.8),
 'LeftShoulder': (0.14, 0.06, 2.06), 'LeftArm': (0.55, 0.02, 2.0), 'LeftForeArm': (0.92, -0.08, 1.63), 'LeftHand': (1.17, -0.2, 1.33), 'LeftHand_End': (1.36, -0.28, 1.02),
 'LeftUpLeg': (0.2, 0.03, 1.0), 'LeftLeg': (0.22, -0.02, 0.58), 'LeftFoot': (0.22, 0.08, 0.13), 'LeftToeBase': (0.25, -0.2, 0.04), 'LeftToe_End': (0.27, -0.38, 0.03),
}
for k, v in list(J.items()):
    if k.startswith('Left'): J['Right' + k[4:]] = (-v[0], v[1], v[2])
PARENT = {'Spine': 'Hips', 'Spine1': 'Spine', 'Spine2': 'Spine1', 'Neck': 'Spine2', 'Head': 'Neck', 'HeadTop_End': 'Head'}
for s in ('Left', 'Right'):
    PARENT.update({s+'Shoulder': 'Spine2', s+'Arm': s+'Shoulder', s+'ForeArm': s+'Arm', s+'Hand': s+'ForeArm', s+'Hand_End': s+'Hand',
                   s+'UpLeg': 'Hips', s+'Leg': s+'UpLeg', s+'Foot': s+'Leg', s+'ToeBase': s+'Foot', s+'Toe_End': s+'ToeBase'})
