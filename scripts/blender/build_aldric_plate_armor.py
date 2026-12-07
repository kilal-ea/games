"""
MEDIEVAL BLOOD ARENA — PHASE 2B
Aldric Late-Medieval European Plate Armor Generator for Blender (3.6 LTS / 4.x)

Usage (headless / background):
  blender --background --python scripts/blender/build_aldric_plate_armor.py

Outputs (all non-destructive; never modifies src/models/male-base-mesh-base_male.glb):
  - src/models/aldric_armor.blend
  - src/models/aldric_armored.glb
  - renders/phase2b/01_front.png .. 08_knee_foot.png

Design highlights:
  - Queries actual MakeHuman/MPFB2 skeleton world transforms and evaluated vertex BVHTree
    in Blender world space (no identity-rotation or axis-hardcode assumptions).
  - Generates anatomical BVH-conformed quad-topology armor shells with Solidify thickness,
    rolled border flanges, layered overlapping lames, beveled chamfers, and an embossed
    3D heraldic lion relief emblem on the chest.
  - Binds rigid armor components strictly to their governing anatomical bones (single-bone
    1.0 weights via Armature modifier for glTF/Three.js fidelity) and uses smooth multi-bone
    skin weights on gambeson cloth, waist tabard, leather straps, and rear cloak.
"""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
SOURCE_GLB = PROJECT_ROOT / "src" / "models" / "male-base-mesh-base_male.glb"
OUT_BLEND = PROJECT_ROOT / "src" / "models" / "aldric_armor.blend"
OUT_GLB = PROJECT_ROOT / "src" / "models" / "aldric_armored.glb"
RENDER_DIR = PROJECT_ROOT / "renders" / "phase2b"


# ---------------------------------------------------------------------------
# Blender version-safe helpers
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf_input(bsdf: bpy.types.Node, names: Sequence[str], value) -> None:
    for name in names:
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = value
            return


def select_only(objs: Sequence[bpy.types.Object], active: Optional[bpy.types.Object] = None) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    if active is not None:
        bpy.context.view_layer.objects.active = active
    elif objs:
        bpy.context.view_layer.objects.active = objs[0]


def ensure_collection(name: str, parent: Optional[bpy.types.Collection] = None) -> bpy.types.Collection:
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def move_to_collection(obj: bpy.types.Object, col: bpy.types.Collection) -> None:
    for existing in list(obj.users_collection):
        existing.objects.unlink(obj)
    col.objects.link(obj)


def set_smooth_with_weighted_normals(obj: bpy.types.Object) -> None:
    mesh = obj.data
    if hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = math.radians(38.0)
    for poly in mesh.polygons:
        poly.use_smooth = True
    wn = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
    wn.keep_sharp = True


# ---------------------------------------------------------------------------
# GLB Import & Anatomical Frame Extraction
# ---------------------------------------------------------------------------
def import_base_character(glb_path: Path) -> Tuple[bpy.types.Object, List[bpy.types.Object]]:
    if not glb_path.exists():
        raise FileNotFoundError(f"Approved base GLB not found: {glb_path}")

    bpy.ops.import_scene.gltf(filepath=str(glb_path))

    armature: Optional[bpy.types.Object] = None
    body_meshes: List[bpy.types.Object] = []

    for obj in bpy.context.scene.objects:
        if obj.type == "ARMATURE":
            armature = obj
        elif obj.type == "MESH":
            body_meshes.append(obj)

    if armature is None or not body_meshes:
        raise RuntimeError("Imported GLB did not contain both Armature and Mesh objects.")

    # Ensure primary body mesh (largest vertex count: 63,750 base skin mesh) is first
    body_meshes.sort(key=lambda o: len(o.data.vertices), reverse=True)
    return armature, body_meshes


class AnatomyContext:
    """
    Captures exact evaluated world-space BVH, skeleton world joints, and true
    character basis vectors (Left, Forward, Up) directly from the imported GLB.
    """

    def __init__(self, armature: bpy.types.Object, body_mesh: bpy.types.Object) -> None:
        self.armature = armature
        self.body_mesh = body_mesh
        self.depsgraph = bpy.context.evaluated_depsgraph_get()

        eval_obj = body_mesh.evaluated_get(self.depsgraph)
        eval_mesh = eval_obj.to_mesh()
        bm = bmesh.new()
        bm.from_mesh(eval_mesh)
        bm.transform(eval_obj.matrix_world)
        bm.normal_update()
        self.bvh = BVHTree.FromBMesh(bm)
        self.bm = bm

        # Derive true character frame directly from skeleton positions
        p_arm_l = self.bone_head_world("upperarm01.L")
        p_arm_r = self.bone_head_world("upperarm01.R")
        p_root = self.bone_head_world("root")
        p_head = self.bone_head_world("head")
        p_foot_l = self.bone_head_world("foot.L")
        p_toe_l = self.bone_head_world("toe2-2.L")

        self.left = (p_arm_l - p_arm_r).normalized()
        self.up = (p_head - p_root).normalized()
        self.up = (self.up - self.left * self.up.dot(self.left)).normalized()
        fwd_guess = (p_toe_l - p_foot_l)
        fwd_cand = self.left.cross(self.up).normalized()
        if fwd_cand.dot(fwd_guess) < 0:
            fwd_cand.negate()
        self.forward = fwd_cand
        # Re-orthogonalize left
        self.left = self.up.cross(self.forward).normalized()
        if self.left.dot(p_arm_l - p_arm_r) < 0:
            self.left.negate()

        # Filtered torso-only BVH (excludes arms/hands above hip so chest/gambeson rays never hit arms)
        bm_torso = bmesh.new()
        bm_torso.from_mesh(eval_mesh)
        bm_torso.transform(eval_obj.matrix_world)
        bm_torso.normal_update()
        z_arm_cut = p_root.dot(self.up) + 0.08
        verts_to_del = [
            v for v in bm_torso.verts
            if v.co.dot(self.up) > z_arm_cut and abs((v.co - p_root).dot(self.left)) > 0.215
        ]
        if verts_to_del:
            bmesh.ops.delete(bm_torso, geom=verts_to_del, context="VERTS")
        self.bm_torso = bm_torso
        self.torso_bvh = BVHTree.FromBMesh(bm_torso)
        eval_obj.to_mesh_clear()

        # World bounds
        verts_w = [v.co for v in bm.verts]
        self.min_z = min(v.dot(self.up) for v in verts_w)
        self.max_z = max(v.dot(self.up) for v in verts_w)

    def bone_head_world(self, bone_name: str) -> Vector:
        pbone = self.armature.pose.bones.get(bone_name)
        if pbone is None:
            raise KeyError(f"Expected MakeHuman bone missing: {bone_name}")
        return self.armature.matrix_world @ pbone.head

    def bone_tail_world(self, bone_name: str) -> Vector:
        pbone = self.armature.pose.bones.get(bone_name)
        if pbone is None:
            raise KeyError(f"Expected MakeHuman bone missing: {bone_name}")
        return self.armature.matrix_world @ pbone.tail

    def bone_frame(
        self,
        bone_name: str,
        tail_bone: Optional[str] = None,
        front_hint: Optional[Vector] = None,
    ) -> Tuple[Vector, Vector, Vector, Vector, float]:
        """
        Returns (origin, axis_along_bone, axis_front, axis_lateral, length)
        derived from actual bind-pose bone world transform (never identity assumption).
        """
        p0 = self.bone_head_world(bone_name)
        p1 = self.bone_head_world(tail_bone) if tail_bone else self.bone_tail_world(bone_name)
        vec = p1 - p0
        length = vec.length
        axis = vec.normalized() if length > 1e-5 else self.up.copy()

        # Construct stable orthogonal cross-section axes aligned toward `front_hint` (or character forward)
        hint = front_hint if front_hint is not None else self.forward
        front = hint - axis * hint.dot(axis)
        if front.length < 1e-4:
            front = self.up - axis * self.up.dot(axis)
        front.normalize()
        lat = axis.cross(front).normalized()
        front = lat.cross(axis).normalized()
        return p0, axis, front, lat, length

    def sample_ring_from_surface(
        self,
        center: Vector,
        axis: Vector,
        front: Vector,
        lat: Vector,
        angle_start: float,
        angle_end: float,
        segments: int,
        clearance: float,
        max_ray: float = 0.28,
        closed: bool = False,
        radial_mod: Optional[Callable[[float, float], float]] = None,
        use_torso_bvh: bool = False,
    ) -> List[Vector]:
        """
        Casts inward rays toward `center` around a limb/torso cross-section to find
        the exact anatomical skin position on `base_male_body`, then steps outward by
        `clearance` (plus optional anatomical shaping `radial_mod`).
        """
        bvh_tree = self.torso_bvh if use_torso_bvh else self.bvh
        pts: List[Vector] = []
        denom = segments if closed else max(1, segments - 1)
        for i in range(segments):
            frac = i / denom
            ang = angle_start + (angle_end - angle_start) * frac
            dir_out = (front * math.cos(ang) + lat * math.sin(ang)).normalized()
            ray_origin = center + dir_out * max_ray
            hit_loc, hit_norm, _, dist = bvh_tree.ray_cast(ray_origin, -dir_out, max_ray * 1.35)
            if hit_loc is not None and dist < max_ray * 1.15:
                extra = radial_mod(frac, ang) if radial_mod else 0.0
                push_dir = (hit_norm * 0.55 + dir_out * 0.45).normalized()
                pts.append(hit_loc + push_dir * (clearance + extra))
            else:
                extra = radial_mod(frac, ang) if radial_mod else 0.0
                pts.append(center + dir_out * (0.06 + clearance + extra))
        return pts

    def dispose(self) -> None:
        self.bm.free()
        self.bm_torso.free()


# ---------------------------------------------------------------------------
# Procedural PBR Material Library (Steel, Gilt Bronze, Burgundy Cloth, Leather)
# ---------------------------------------------------------------------------
def build_materials() -> Dict[str, bpy.types.Material]:
    mats: Dict[str, bpy.types.Material] = {}

    # 1. Weathered Hammered & Brushed Knight Steel
    steel = bpy.data.materials.new("Mat_Aldric_Plate_Steel")
    steel.use_nodes = True
    nt = steel.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.94
    set_bsdf_input(bsdf, ["Specular IOR Level", "Specular"], 0.65)
    set_bsdf_input(bsdf, ["Anisotropic"], 0.35)

    texcoord = nt.nodes.new("ShaderNodeTexCoord")
    geom = nt.nodes.new("ShaderNodeNewGeometry")

    # Hammer-mark Voronoi dimples + brushed fine scratches
    hammer_vor = nt.nodes.new("ShaderNodeTexVoronoi")
    hammer_vor.feature = "SMOOTH_F1"
    hammer_vor.inputs["Scale"].default_value = 34.0
    nt.links.new(texcoord.outputs["Object"], hammer_vor.inputs["Vector"])

    scratch_mapping = nt.nodes.new("ShaderNodeMapping")
    scratch_mapping.inputs["Scale"].default_value = (18.0, 2.5, 18.0)
    nt.links.new(texcoord.outputs["Object"], scratch_mapping.inputs["Vector"])

    scratch_noise = nt.nodes.new("ShaderNodeTexNoise")
    scratch_noise.inputs["Scale"].default_value = 26.0
    scratch_noise.inputs["Detail"].default_value = 10.0
    scratch_noise.inputs["Roughness"].default_value = 0.72
    nt.links.new(scratch_mapping.outputs["Vector"], scratch_noise.inputs["Vector"])

    grime_noise = nt.nodes.new("ShaderNodeTexNoise")
    grime_noise.inputs["Scale"].default_value = 11.0
    grime_noise.inputs["Detail"].default_value = 6.0
    nt.links.new(texcoord.outputs["Object"], grime_noise.inputs["Vector"])

    # Edge wear via Pointiness (bright polished edges, darker oil-quenched recesses)
    edge_ramp = nt.nodes.new("ShaderNodeValToRGB")
    edge_ramp.color_ramp.elements[0].position = 0.44
    edge_ramp.color_ramp.elements[0].color = (0.16, 0.175, 0.195, 1.0)  # oil-darkened steel
    edge_ramp.color_ramp.elements[1].position = 0.58
    edge_ramp.color_ramp.elements[1].color = (0.56, 0.59, 0.63, 1.0)    # burnished edge highlight
    nt.links.new(geom.outputs["Pointiness"], edge_ramp.inputs["Fac"])

    mix_patina = nt.nodes.new("ShaderNodeMixRGB")
    mix_patina.blend_type = "MULTIPLY"
    mix_patina.inputs["Fac"].default_value = 0.35
    nt.links.new(edge_ramp.outputs["Color"], mix_patina.inputs["Color1"])
    nt.links.new(grime_noise.outputs["Fac"], mix_patina.inputs["Color2"])
    nt.links.new(mix_patina.outputs["Color"], bsdf.inputs["Base Color"])

    # Roughness variation (0.19 polished -> 0.44 worn recesses)
    rough_ramp = nt.nodes.new("ShaderNodeValToRGB")
    rough_ramp.color_ramp.elements[0].position = 0.25
    rough_ramp.color_ramp.elements[0].color = (0.20, 0.20, 0.20, 1.0)
    rough_ramp.color_ramp.elements[1].position = 0.78
    rough_ramp.color_ramp.elements[1].color = (0.42, 0.42, 0.42, 1.0)
    nt.links.new(scratch_noise.outputs["Fac"], rough_ramp.inputs["Fac"])
    nt.links.new(rough_ramp.outputs["Color"], bsdf.inputs["Roughness"])

    # Combine hammer dimples & fine scratches into bump
    bump_mix = nt.nodes.new("ShaderNodeMath")
    bump_mix.operation = "ADD"
    nt.links.new(hammer_vor.outputs["Distance"], bump_mix.inputs[0])

    scratch_scale = nt.nodes.new("ShaderNodeMath")
    scratch_scale.operation = "MULTIPLY"
    scratch_scale.inputs[1].default_value = 0.25
    nt.links.new(scratch_noise.outputs["Fac"], scratch_scale.inputs[0])
    nt.links.new(scratch_scale.outputs["Value"], bump_mix.inputs[1])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.08
    bump.inputs["Distance"].default_value = 0.0025
    nt.links.new(bump_mix.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["steel"] = steel

    # 2. Engraved Gilt-Bronze Trim & Lion Emblem
    brass = bpy.data.materials.new("Mat_Aldric_Gilt_Brass")
    brass.use_nodes = True
    nt_b = brass.node_tree
    bsdf_b = nt_b.nodes["Principled BSDF"]
    bsdf_b.inputs["Base Color"].default_value = (0.48, 0.34, 0.14, 1.0)
    bsdf_b.inputs["Metallic"].default_value = 0.88
    bsdf_b.inputs["Roughness"].default_value = 0.32
    mats["brass"] = brass

    # 3. Dark Burgundy Medieval Cloth (Gambeson & Waist Drape)
    cloth = bpy.data.materials.new("Mat_Aldric_Burgundy_Cloth")
    cloth.use_nodes = True
    nt_c = cloth.node_tree
    bsdf_c = nt_c.nodes["Principled BSDF"]
    bsdf_c.inputs["Metallic"].default_value = 0.0
    bsdf_c.inputs["Roughness"].default_value = 0.86
    set_bsdf_input(bsdf_c, ["Sheen Weight", "Sheen"], 0.45)

    tc_c = nt_c.nodes.new("ShaderNodeTexCoord")
    weave = nt_c.nodes.new("ShaderNodeTexWave")
    weave.wave_type = "BANDS"
    weave.inputs["Scale"].default_value = 85.0
    weave.inputs["Distortion"].default_value = 1.6
    nt_c.links.new(tc_c.outputs["Object"], weave.inputs["Vector"])

    wear_c = nt_c.nodes.new("ShaderNodeTexNoise")
    wear_c.inputs["Scale"].default_value = 9.0
    nt_c.links.new(tc_c.outputs["Object"], wear_c.inputs["Vector"])

    ramp_c = nt_c.nodes.new("ShaderNodeValToRGB")
    ramp_c.color_ramp.elements[0].position = 0.2
    ramp_c.color_ramp.elements[0].color = (0.11, 0.022, 0.025, 1.0)  # deep burgundy shadow
    ramp_c.color_ramp.elements[1].position = 0.8
    ramp_c.color_ramp.elements[1].color = (0.24, 0.045, 0.048, 1.0)  # weathered crimson weave
    nt_c.links.new(wear_c.outputs["Fac"], ramp_c.inputs["Fac"])
    nt_c.links.new(ramp_c.outputs["Color"], bsdf_c.inputs["Base Color"])

    bump_c = nt_c.nodes.new("ShaderNodeBump")
    bump_c.inputs["Strength"].default_value = 0.14
    bump_c.inputs["Distance"].default_value = 0.002
    nt_c.links.new(weave.outputs["Fac"], bump_c.inputs["Height"])
    nt_c.links.new(bump_c.outputs["Normal"], bsdf_c.inputs["Normal"])
    mats["cloth"] = cloth

    # 4. Aged Oiled Leather Straps
    leather = bpy.data.materials.new("Mat_Aldric_Leather")
    leather.use_nodes = True
    nt_l = leather.node_tree
    bsdf_l = nt_l.nodes["Principled BSDF"]
    bsdf_l.inputs["Base Color"].default_value = (0.105, 0.058, 0.034, 1.0)
    bsdf_l.inputs["Metallic"].default_value = 0.0
    bsdf_l.inputs["Roughness"].default_value = 0.56

    tc_l = nt_l.nodes.new("ShaderNodeTexCoord")
    grain = nt_l.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 72.0
    grain.inputs["Detail"].default_value = 8.0
    nt_l.links.new(tc_l.outputs["Object"], grain.inputs["Vector"])
    bump_l = nt_l.nodes.new("ShaderNodeBump")
    bump_l.inputs["Strength"].default_value = 0.12
    bump_l.inputs["Distance"].default_value = 0.0015
    nt_l.links.new(grain.outputs["Fac"], bump_l.inputs["Height"])
    nt_l.links.new(bump_l.outputs["Normal"], bsdf_l.inputs["Normal"])
    mats["leather"] = leather

    return mats


# ---------------------------------------------------------------------------
# Mesh / Rigging Builders
# ---------------------------------------------------------------------------
def create_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.data.materials.append(material)
    return obj


def add_solid_bevel_subsurf(
    obj: bpy.types.Object,
    thickness: float = 0.0032,
    offset: float = 1.0,
    subsurf_levels: int = 1,
    bevel_width: float = 0.0012,
) -> None:
    if subsurf_levels > 0:
        sub = obj.modifiers.new(name="Subsurf", type="SUBSURF")
        sub.levels = subsurf_levels
        sub.render_levels = subsurf_levels

    sol = obj.modifiers.new(name="Solidify", type="SOLIDIFY")
    sol.thickness = thickness
    sol.offset = offset
    sol.use_even_offset = True
    sol.use_rim = True

    if bevel_width > 0:
        bev = obj.modifiers.new(name="Bevel", type="BEVEL")
        bev.width = bevel_width
        bev.segments = 2
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(35.0)

    set_smooth_with_weighted_normals(obj)


def bind_rigid_to_bone(
    obj: bpy.types.Object,
    armature: bpy.types.Object,
    bone_name: str,
) -> None:
    """
    Binds every vertex of a rigid plate armor piece 100% to its governing MakeHuman bone
    via an Armature modifier, preserving exact bind-pose world coordinates and glTF SkinnedMesh fidelity.
    """
    if bone_name not in armature.data.bones:
        raise KeyError(f"Cannot bind {obj.name}: missing bone {bone_name}")
    armature.data.bones[bone_name].use_deform = True

    vg = obj.vertex_groups.new(name=bone_name)
    all_verts = [v.index for v in obj.data.vertices]
    vg.add(all_verts, 1.0, "REPLACE")

    obj.parent = armature
    obj.matrix_parent_inverse = armature.matrix_world.inverted()

    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = armature
    mod.use_vertex_groups = True


def bind_weighted_multi_bone(
    obj: bpy.types.Object,
    armature: bpy.types.Object,
    weight_fn: Callable[[Vector], Dict[str, float]],
) -> None:
    """
    Assigns smooth multi-bone vertex weights for flexible cloth, leather straps, and waist faulds.
    """
    groups: Dict[str, bpy.types.VertexGroup] = {}

    for v in obj.data.vertices:
        raw = weight_fn(v.co)
        total = sum(max(0.0, w) for w in raw.values())
        if total <= 1e-6:
            continue
        for bname, w in raw.items():
            if w <= 1e-4:
                continue
            if bname not in armature.data.bones:
                continue
            armature.data.bones[bname].use_deform = True
            if bname not in groups:
                groups[bname] = obj.vertex_groups.new(name=bname)
            groups[bname].add([v.index], max(0.0, w) / total, "REPLACE")

    obj.parent = armature
    obj.matrix_parent_inverse = armature.matrix_world.inverted()

    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = armature
    mod.use_vertex_groups = True


def transfer_weights_from_body(
    obj: bpy.types.Object,
    body_mesh: bpy.types.Object,
    armature: bpy.types.Object,
) -> None:
    """
    Transfers exact MakeHuman skin weights from `base_male_body` onto deforming undergarments.
    """
    obj.parent = armature
    obj.matrix_parent_inverse = armature.matrix_world.inverted()

    dt = obj.modifiers.new(name="TransferSkinWeights", type="DATA_TRANSFER")
    dt.object = body_mesh
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"

    select_only([obj], obj)
    bpy.ops.object.datalayout_transfer(modifier=dt.name)
    bpy.ops.object.modifier_apply(modifier=dt.name)

    arm_mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = armature
    arm_mod.use_vertex_groups = True


def loft_quad_grid(
    grid: List[List[Vector]],
    closed_u: bool = False,
    rolled_border_rows: Sequence[int] = (),
    roll_dir_out: Optional[Vector] = None,
    roll_offset: float = 0.0028,
) -> bmesh.types.BMesh:
    """
    Builds a clean quad surface mesh from a [row][col] grid of 3D points, optionally
    turning outward rolled borders along top/bottom armor edges.
    """
    bm = bmesh.new()
    vgrid: List[List[bmesh.types.BMVert]] = []
    for row in grid:
        vrow = [bm.verts.new(pt) for pt in row]
        vgrid.append(vrow)

    rows = len(vgrid)
    cols = len(vgrid[0])
    for r in range(rows - 1):
        col_limit = cols if closed_u else cols - 1
        for c in range(col_limit):
            c_next = (c + 1) % cols
            v00 = vgrid[r][c]
            v01 = vgrid[r][c_next]
            v11 = vgrid[r + 1][c_next]
            v10 = vgrid[r + 1][c]
            bm.faces.new((v00, v01, v11, v10))

    bm.normal_update()

    # Optional forged rolled border lip (extrude outward curl on specified edge rows)
    if rolled_border_rows and roll_offset > 0:
        for r_idx in rolled_border_rows:
            if 0 <= r_idx < rows:
                for v in vgrid[r_idx]:
                    out_vec = (v.normal if roll_dir_out is None else (v.normal * 0.7 + roll_dir_out * 0.3)).normalized()
                    v.co += out_vec * roll_offset

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


# ---------------------------------------------------------------------------
# 1. CHEST, TORSO, GORGET, FAULD & LION EMBLEM
# ---------------------------------------------------------------------------
def build_breastplate_and_backplate(
    anat: AnatomyContext,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> Tuple[bpy.types.Object, bpy.types.Object]:
    p_waist = anat.bone_head_world("spine04")   # ~1.12m waist
    p_chest = anat.bone_head_world("spine01")   # ~1.32m mid-chest
    p_neck = anat.bone_head_world("neck01")     # ~1.53m neck base
    z_bot = p_waist.dot(anat.up) + 0.015
    z_top = p_neck.dot(anat.up) - 0.035

    rows = 14
    cols = 18

    def build_cuirass_half(is_front: bool) -> bmesh.types.BMesh:
        grid: List[List[Vector]] = []
        ang_start = -math.pi * 0.48 if is_front else math.pi * 0.52
        ang_end = math.pi * 0.48 if is_front else math.pi * 1.48

        for r in range(rows):
            vt = r / (rows - 1)
            z = z_bot + (z_top - z_bot) * vt
            center = p_waist * (1 - vt) + p_chest * vt
            center = center + anat.up * (z - center.dot(anat.up))

            # Anatomical neckline scoop in front, higher dorsal coverage in back
            def cuirass_mod(u_frac: float, ang: float) -> float:
                u_sym = 1.0 - abs(u_frac - 0.5) * 2.0
                if is_front:
                    # Globose breastplate keel ("tapul") peaking along mid-sternum
                    keel = 0.022 * (u_sym ** 1.6) * math.sin(vt * math.pi * 0.92)
                    # Wasp-waist flare below ribcage
                    flare = 0.010 * (1.0 - min(1.0, vt / 0.25))
                    return keel + flare
                else:
                    spine_ridge = 0.008 * (u_sym ** 1.4) * math.sin(vt * math.pi)
                    return spine_ridge

            ring = anat.sample_ring_from_surface(
                center=center,
                axis=anat.up,
                front=anat.forward,
                lat=anat.left,
                angle_start=ang_start,
                angle_end=ang_end,
                segments=cols,
                clearance=0.014,
                max_ray=0.25,
                closed=False,
                radial_mod=cuirass_mod,
                use_torso_bvh=True,
            )

            # Sculpted U-neck & armhole cutout along upper rows
            for c, pt in enumerate(ring):
                u_frac = c / (cols - 1)
                center_prox = max(0.0, 1.0 - abs(u_frac - 0.5) * 2.4)
                arm_prox = max(0.0, (abs(u_frac - 0.5) * 2.0 - 0.62) / 0.38)
                if vt > 0.72:
                    t_top = (vt - 0.72) / 0.28
                    if is_front:
                        pt -= anat.up * (0.042 * (center_prox ** 1.5) * t_top)
                    else:
                        pt -= anat.up * (0.020 * (center_prox ** 1.5) * t_top)
                if vt > 0.52 and vt < 0.94:
                    arm_curve = math.sin(((vt - 0.52) / 0.42) * math.pi)
                    pt -= anat.left * (math.copysign(1.0, pt.dot(anat.left)) * 0.016 * arm_prox * arm_curve)
            grid.append(ring)

        return loft_quad_grid(
            grid,
            closed_u=False,
            rolled_border_rows=(0, rows - 1),
            roll_dir_out=anat.forward if is_front else -anat.forward,
            roll_offset=0.0036,
        )

    bm_front = build_cuirass_half(True)
    breastplate = create_mesh_object("Armor_Breastplate", bm_front, mats["steel"], col)
    add_solid_bevel_subsurf(breastplate, thickness=0.0036, offset=1.0, subsurf_levels=1, bevel_width=0.0012)
    bind_rigid_to_bone(breastplate, anat.armature, "spine02")

    bm_back = build_cuirass_half(False)
    backplate = create_mesh_object("Armor_Backplate", bm_back, mats["steel"], col)
    add_solid_bevel_subsurf(backplate, thickness=0.0032, offset=1.0, subsurf_levels=1, bevel_width=0.0012)
    bind_rigid_to_bone(backplate, anat.armature, "spine02")

    return breastplate, backplate


def build_lion_emblem(
    anat: AnatomyContext,
    breastplate: bpy.types.Object,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> bpy.types.Object:
    """
    Constructs a multi-part 3D heraldic rampant lion relief crest medallion projected onto
    the center sternum of Armor_Breastplate.
    """
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_bp = breastplate.evaluated_get(depsgraph)
    bp_mesh = eval_bp.to_mesh()
    bm_bp = bmesh.new()
    bm_bp.from_mesh(bp_mesh)
    bm_bp.transform(eval_bp.matrix_world)
    bm_bp.normal_update()
    bp_bvh = BVHTree.FromBMesh(bm_bp)
    eval_bp.to_mesh_clear()

    p_chest = anat.bone_head_world("spine01") + anat.up * 0.035
    crest_center, crest_norm, _, _ = bp_bvh.ray_cast(p_chest + anat.forward * 0.35, -anat.forward, 0.5)
    if crest_center is None:
        crest_center = p_chest + anat.forward * 0.165
        crest_norm = anat.forward.copy()

    # Local tangent basis on chest sternum
    nrm = crest_norm.normalized()
    up_t = (anat.up - nrm * anat.up.dot(nrm)).normalized()
    lat_t = up_t.cross(nrm).normalized()

    def project_onto_cuirass(local_u: float, local_v: float, relief_h: float) -> Vector:
        probe = crest_center + lat_t * local_u + up_t * local_v + nrm * 0.08
        hit, hn, _, _ = bp_bvh.ray_cast(probe, -nrm, 0.18)
        if hit is not None:
            return hit + hn.normalized() * relief_h
        return crest_center + lat_t * local_u + up_t * local_v + nrm * relief_h

    bm = bmesh.new()

    # 1. Beveled heraldic outer ring + inner recessed shield field
    ring_segs = 32
    r_inner, r_outer = 0.039, 0.046
    for i in range(ring_segs):
        a0 = (i / ring_segs) * math.tau
        a1 = ((i + 1) / ring_segs) * math.tau
        v_in0 = bm.verts.new(project_onto_cuirass(math.cos(a0) * r_inner, math.sin(a0) * r_inner * 1.15, 0.0018))
        v_in1 = bm.verts.new(project_onto_cuirass(math.cos(a1) * r_inner, math.sin(a1) * r_inner * 1.15, 0.0018))
        v_out0 = bm.verts.new(project_onto_cuirass(math.cos(a0) * r_outer, math.sin(a0) * r_outer * 1.15, 0.0042))
        v_out1 = bm.verts.new(project_onto_cuirass(math.cos(a1) * r_outer, math.sin(a1) * r_outer * 1.15, 0.0042))
        bm.faces.new((v_in0, v_out0, v_out1, v_in1))

    # 2. Rampant Lion Relief Curves (curved spine/haunches, crowned mane, raised forepaws, S-tail)
    lion_strokes = [
        # Spine + torso + hind leg striding down-left
        [(-0.012, -0.028, 0.0038), (-0.008, -0.012, 0.0048), (-0.002, 0.004, 0.0052), (0.004, 0.018, 0.0050)],
        # Chest & mane silhouette
        [(0.002, 0.002, 0.0050), (0.010, 0.016, 0.0054), (0.008, 0.028, 0.0056), (0.000, 0.032, 0.0052)],
        # Crowned head / muzzle
        [(0.008, 0.026, 0.0058), (0.018, 0.028, 0.0052), (0.022, 0.023, 0.0046)],
        # Raised upper & lower forepaws
        [(0.008, 0.016, 0.0046), (0.020, 0.020, 0.0044), (0.028, 0.018, 0.0038)],
        [(0.007, 0.008, 0.0046), (0.021, 0.009, 0.0042), (0.027, 0.005, 0.0036)],
        # Rear planted paw
        [(-0.008, -0.012, 0.0044), (0.005, -0.024, 0.0042), (0.015, -0.030, 0.0038)],
        # Heraldic S-curved tail
        [(-0.011, -0.015, 0.0040), (-0.022, -0.004, 0.0042), (-0.025, 0.012, 0.0042), (-0.017, 0.024, 0.0044)],
    ]
    stroke_half_w = 0.0032
    for path in lion_strokes:
        prev_l = prev_r = prev_c = None
        for idx, (su, sv, sh) in enumerate(path):
            if idx < len(path) - 1:
                du, dv = path[idx + 1][0] - su, path[idx + 1][1] - sv
            else:
                du, dv = su - path[idx - 1][0], sv - path[idx - 1][1]
            ln = max(1e-5, math.hypot(du, dv))
            pu, pv = -dv / ln * stroke_half_w, du / ln * stroke_half_w

            vl = bm.verts.new(project_onto_cuirass(su + pu, sv + pv, 0.0014))
            vc = bm.verts.new(project_onto_cuirass(su, sv, sh))
            vr = bm.verts.new(project_onto_cuirass(su - pu, sv - pv, 0.0014))
            if prev_c is not None:
                bm.faces.new((prev_l, prev_c, vc, vl))
                bm.faces.new((prev_c, prev_r, vr, vc))
            prev_l, prev_c, prev_r = vl, vc, vr

    bm_bp.free()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    emblem = create_mesh_object("Armor_Lion_Emblem", bm, mats["brass"], col)
    add_solid_bevel_subsurf(emblem, thickness=0.0015, offset=1.0, subsurf_levels=1, bevel_width=0.0)
    bind_rigid_to_bone(emblem, anat.armature, "spine02")
    return emblem


def build_gorget_and_faulds(
    anat: AnatomyContext,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []

    # Gorget: 2-piece collar ring around lower neck + upper clavicles
    p_collar_bot = anat.bone_head_world("spine01") + anat.up * 0.145
    p_collar_top = anat.bone_head_world("neck02") + anat.up * 0.015
    grid_g: List[List[Vector]] = []
    for r in range(6):
        vt = r / 5.0
        center = p_collar_bot.lerp(p_collar_top, vt)
        clearance = 0.013 + (1.0 - vt) * 0.012
        ring = anat.sample_ring_from_surface(
            center=center,
            axis=anat.up,
            front=anat.forward,
            lat=anat.left,
            angle_start=0.0,
            angle_end=math.tau,
            segments=24,
            clearance=clearance,
            max_ray=0.20,
            closed=True,
            use_torso_bvh=True,
        )
        grid_g.append(ring)
    bm_g = loft_quad_grid(grid_g, closed_u=True, rolled_border_rows=(5,), roll_offset=0.0024)
    gorget = create_mesh_object("Armor_Gorget", bm_g, mats["steel"], col)
    add_solid_bevel_subsurf(gorget, thickness=0.0028, offset=1.0, subsurf_levels=1, bevel_width=0.0010)
    bind_rigid_to_bone(gorget, anat.armature, "spine01")
    objs.append(gorget)

    # Articulated Waist Fauld (4 overlapping horizontal hoops flaring over upper hips)
    p_waist_top = anat.bone_head_world("spine04") + anat.up * 0.035
    p_hip = anat.bone_head_world("root") - anat.up * 0.045
    lames = 4
    for i in range(lames):
        t0 = i / lames
        t1 = min(1.0, (i + 1.18) / lames)
        grid_f: List[List[Vector]] = []
        for r in range(4):
            vt = t0 + (t1 - t0) * (r / 3.0)
            c = p_waist_top.lerp(p_hip, vt)
            ring = anat.sample_ring_from_surface(
                center=c,
                axis=anat.up,
                front=anat.forward,
                lat=anat.left,
                angle_start=0.0,
                angle_end=math.tau,
                segments=28,
                clearance=0.018 + i * 0.0042 + (r / 3.0) * 0.0045,
                max_ray=0.25,
                closed=True,
                use_torso_bvh=True,
            )
            grid_f.append(ring)
        bm_f = loft_quad_grid(grid_f, closed_u=True, rolled_border_rows=(3,), roll_offset=0.0018)
        fauld = create_mesh_object(f"Armor_Fauld_Lame_{i + 1}", bm_f, mats["steel"], col)
        add_solid_bevel_subsurf(fauld, thickness=0.0026, offset=1.0, subsurf_levels=1, bevel_width=0.0008)

        # Skin across spine05 / pelvis for natural torso & hip bend
        z_mid = p_waist_top.lerp(p_hip, (t0 + t1) * 0.5).dot(anat.up)
        bind_weighted_multi_bone(
            fauld,
            anat.armature,
            lambda co, z_ref=z_mid, idx=i: {
                "spine04": max(0.0, 0.65 - idx * 0.2),
                "spine05": 0.45,
                "pelvis.L": 0.25 if co.dot(anat.left) >= 0 else 0.05,
                "pelvis.R": 0.25 if co.dot(anat.left) < 0 else 0.05,
            },
        )
        objs.append(fauld)

    return objs


# ---------------------------------------------------------------------------
# 2. SHOULDERS (PAULDRONS) & ARMS (REREBRACE, COUTER, VAMBRACE, GAUNTLETS)
# ---------------------------------------------------------------------------
def build_arm_armor_side(
    anat: AnatomyContext,
    side: str,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []

    p_sh_head, sh_axis, sh_front, sh_lat, _ = anat.bone_frame(f"shoulder01.{side}", f"upperarm01.{side}")
    p_ua_head, ua_axis, ua_front, ua_lat, ua_len = anat.bone_frame(f"upperarm01.{side}", f"lowerarm01.{side}")
    p_la_head, la_axis, la_front, la_lat, la_len = anat.bone_frame(f"lowerarm01.{side}", f"wrist.{side}")

    # A. Multi-lame Layered Pauldron (upper dome + 3 overlapping downward-articulated lames)
    pauldron_anchor = p_sh_head.lerp(p_ua_head, 0.62)
    side_sign = 1.0 if side == "L" else -1.0
    shoulder_out = (anat.up * 0.78 + anat.left * (0.62 * side_sign)).normalized()
    ang_shoulder = math.atan2(shoulder_out.dot(ua_lat), shoulder_out.dot(ua_front))

    for lame_idx in range(4):
        lame_t0 = -0.15 + lame_idx * 0.24
        lame_t1 = lame_t0 + 0.30
        grid_p: List[List[Vector]] = []
        for r in range(4):
            rt = r / 3.0
            frac_along = lame_t0 + (lame_t1 - lame_t0) * rt
            c = pauldron_anchor + ua_axis * (frac_along * 0.16)
            ring = anat.sample_ring_from_surface(
                center=c,
                axis=ua_axis,
                front=ua_front,
                lat=ua_lat,
                angle_start=ang_shoulder - math.pi * 0.56,
                angle_end=ang_shoulder + math.pi * 0.56,
                segments=12,
                clearance=0.022 + (3 - lame_idx) * 0.0045 + (1.0 - rt) * 0.004,
                max_ray=0.18,
                closed=False,
                radial_mod=lambda u_f, _a, l_idx=lame_idx: 0.010 * math.sin(u_f * math.pi) * (1.0 - l_idx * 0.15),
            )
            grid_p.append(ring)

        bm_p = loft_quad_grid(grid_p, closed_u=False, rolled_border_rows=(0, 3), roll_offset=0.0022)
        pauldron = create_mesh_object(f"Armor_Pauldron_{side}_Lame_{lame_idx + 1}", bm_p, mats["steel"], col)
        add_solid_bevel_subsurf(pauldron, thickness=0.0028, offset=1.0, subsurf_levels=1, bevel_width=0.0008)
        target_bone = f"shoulder01.{side}" if lame_idx == 0 else f"upperarm01.{side}"
        bind_rigid_to_bone(pauldron, anat.armature, target_bone)
        objs.append(pauldron)

    # B. Rerebrace (Upper Arm Cannon)
    grid_rr: List[List[Vector]] = []
    for r in range(6):
        vt = 0.24 + 0.56 * (r / 5.0)
        c = p_ua_head + ua_axis * (ua_len * vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=ua_axis,
            front=ua_front,
            lat=ua_lat,
            angle_start=0.0,
            angle_end=math.tau,
            segments=16,
            clearance=0.009,
            max_ray=0.14,
            closed=True,
        )
        grid_rr.append(ring)
    bm_rr = loft_quad_grid(grid_rr, closed_u=True, rolled_border_rows=(0, 5), roll_offset=0.0015)
    rerebrace = create_mesh_object(f"Armor_Rerebrace.{side}", bm_rr, mats["steel"], col)
    add_solid_bevel_subsurf(rerebrace, thickness=0.0024, offset=1.0, subsurf_levels=1, bevel_width=0.0007)
    bind_rigid_to_bone(rerebrace, anat.armature, f"upperarm02.{side}")
    objs.append(rerebrace)

    # C. Elbow Couter (winged elbow cop wrapping back & outer elbow while keeping crease open)
    grid_ct: List[List[Vector]] = []
    side_sign = 1.0 if side == "L" else -1.0
    ang_back = math.atan2((-anat.forward).dot(la_lat), (-anat.forward).dot(la_front))
    for r in range(6):
        vt = -0.14 + 0.28 * (r / 5.0)
        c = p_la_head + la_axis * (la_len * vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=la_axis,
            front=la_front,
            lat=la_lat,
            angle_start=ang_back - math.pi * 0.62,
            angle_end=ang_back + math.pi * 0.62,
            segments=12,
            clearance=0.015 + math.sin((r / 5.0) * math.pi) * 0.008,
            max_ray=0.15,
            closed=False,
            radial_mod=lambda u_f, _a: 0.012 * (math.sin(u_f * math.pi) ** 2),
        )
        grid_ct.append(ring)
    bm_ct = loft_quad_grid(grid_ct, closed_u=False, rolled_border_rows=(0, 5), roll_offset=0.0020)
    couter = create_mesh_object(f"Armor_Couter.{side}", bm_ct, mats["steel"], col)
    add_solid_bevel_subsurf(couter, thickness=0.0026, offset=1.0, subsurf_levels=1, bevel_width=0.0008)
    bind_rigid_to_bone(couter, anat.armature, f"lowerarm01.{side}")
    objs.append(couter)

    # D. Forearm Vambrace
    grid_vm: List[List[Vector]] = []
    for r in range(7):
        vt = 0.16 + 0.78 * (r / 6.0)
        c = p_la_head + la_axis * (la_len * vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=la_axis,
            front=la_front,
            lat=la_lat,
            angle_start=0.0,
            angle_end=math.tau,
            segments=16,
            clearance=0.008 + (r / 6.0) * 0.004,
            max_ray=0.14,
            closed=True,
        )
        grid_vm.append(ring)
    bm_vm = loft_quad_grid(grid_vm, closed_u=True, rolled_border_rows=(0, 6), roll_offset=0.0018)
    vambrace = create_mesh_object(f"Armor_Vambrace.{side}", bm_vm, mats["steel"], col)
    add_solid_bevel_subsurf(vambrace, thickness=0.0024, offset=1.0, subsurf_levels=1, bevel_width=0.0008)
    bind_rigid_to_bone(vambrace, anat.armature, f"lowerarm02.{side}")
    objs.append(vambrace)

    # E. Gauntlet Cuff + Metacarpal Backhand + Individual Articulated Finger Plates
    dorsal_hint = (anat.up * 0.68 + anat.left * (0.71 * side_sign)).normalized()
    p_wr, wr_axis, wr_front, wr_lat, wr_len = anat.bone_frame(f"wrist.{side}", f"finger3-1.{side}", front_hint=dorsal_hint)

    # Flared hourglass wrist cuff wrapping dorsal & sides of wrist
    grid_gc: List[List[Vector]] = []
    for r in range(6):
        vt = -0.04 + 0.07 * (r / 5.0)
        c = p_wr + wr_axis * vt
        flare = 0.009 + (1.0 - r / 5.0) * 0.009
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=wr_axis,
            front=wr_front,
            lat=wr_lat,
            angle_start=-math.pi * 0.52,
            angle_end=math.pi * 0.52,
            segments=10,
            clearance=flare,
            max_ray=0.11,
            closed=False,
        )
        grid_gc.append(ring)
    bm_gc = loft_quad_grid(grid_gc, closed_u=False, rolled_border_rows=(0, 5), roll_offset=0.0015)
    gauntlet_cuff = create_mesh_object(f"Armor_Gauntlet_Cuff.{side}", bm_gc, mats["steel"], col)
    add_solid_bevel_subsurf(gauntlet_cuff, thickness=0.0022, offset=1.0, subsurf_levels=1, bevel_width=0.0006)
    bind_rigid_to_bone(gauntlet_cuff, anat.armature, f"wrist.{side}")
    objs.append(gauntlet_cuff)

    # Overlapping dorsal metacarpal backhand + knuckle gadling guard
    for m_idx in range(3):
        t0 = 0.25 + m_idx * 0.24
        t1 = t0 + 0.28
        grid_mc: List[List[Vector]] = []
        for r in range(3):
            vt = t0 + (t1 - t0) * (r / 2.0)
            c = p_wr + wr_axis * (wr_len * vt)
            ring = anat.sample_ring_from_surface(
                center=c,
                axis=wr_axis,
                front=wr_front,
                lat=wr_lat,
                angle_start=-math.pi * 0.44,
                angle_end=math.pi * 0.44,
                segments=9,
                clearance=0.0055 + (2 - m_idx) * 0.0015,
                max_ray=0.09,
                closed=False,
                radial_mod=lambda u_f, _a, idx=m_idx: 0.003 * math.sin(u_f * math.pi) if idx == 2 else 0.0,
            )
            grid_mc.append(ring)
        bm_mc = loft_quad_grid(grid_mc, closed_u=False)
        mc_plate = create_mesh_object(f"Armor_Gauntlet_Metacarpal_{side}_{m_idx + 1}", bm_mc, mats["steel"], col)
        add_solid_bevel_subsurf(mc_plate, thickness=0.0018, offset=1.0, subsurf_levels=1, bevel_width=0.0004)
        bind_rigid_to_bone(mc_plate, anat.armature, f"wrist.{side}")
        objs.append(mc_plate)

    # Individual articulated phalanx plates for thumb (finger1) + 4 fingers (finger2..5)
    for f_num in range(1, 6):
        phalanx_count = 2 if f_num == 1 else 3
        thumb_hint = (dorsal_hint * 0.6 + anat.forward * 0.8).normalized() if f_num == 1 else dorsal_hint
        for ph in range(1, phalanx_count + 1):
            bname = f"finger{f_num}-{ph}.{side}"
            next_b = f"finger{f_num}-{ph + 1}.{side}" if ph < phalanx_count else None
            pf0, fax, ffront, flat, flen = anat.bone_frame(bname, next_b, front_hint=thumb_hint)
            flen = max(flen, 0.016)
            grid_f: List[List[Vector]] = []
            for r in range(3):
                vt = 0.05 + 0.90 * (r / 2.0)
                c = pf0 + fax * (flen * vt)
                ring = anat.sample_ring_from_surface(
                    center=c,
                    axis=fax,
                    front=ffront,
                    lat=flat,
                    angle_start=-math.pi * 0.42,
                    angle_end=math.pi * 0.42,
                    segments=6,
                    clearance=0.0032 + (ph % 2) * 0.0008,
                    max_ray=0.04,
                    closed=False,
                )
                grid_f.append(ring)
            bm_fp = loft_quad_grid(grid_f, closed_u=False)
            fplate = create_mesh_object(f"Armor_Gauntlet_{bname}", bm_fp, mats["steel"], col)
            add_solid_bevel_subsurf(fplate, thickness=0.0014, offset=1.0, subsurf_levels=1, bevel_width=0.0003)
            bind_rigid_to_bone(fplate, anat.armature, bname)
            objs.append(fplate)

    return objs


# ---------------------------------------------------------------------------
# 3. LEGS (CUISSE, POLEYN KNEE GUARD, GREAVE, ARTICULATED SABATON)
# ---------------------------------------------------------------------------
def build_leg_armor_side(
    anat: AnatomyContext,
    side: str,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []

    p_th_head, th_axis, th_front, th_lat, th_len = anat.bone_frame(f"upperleg02.{side}", f"lowerleg01.{side}")
    p_sh_head, sh_axis, sh_front, sh_lat, sh_len = anat.bone_frame(f"lowerleg01.{side}", f"foot.{side}")
    p_ft_head, ft_axis, ft_front, ft_lat, ft_len = anat.bone_frame(f"foot.{side}", f"toe2-1.{side}", front_hint=anat.up)

    # A. Cuisse (Contoured front & outer thigh plate, leaving inner saddle unencumbered)
    ang_fwd = math.atan2(anat.forward.dot(th_lat), anat.forward.dot(th_front))
    grid_cu: List[List[Vector]] = []
    for r in range(7):
        vt = 0.08 + 0.78 * (r / 6.0)
        c = p_th_head + th_axis * (th_len * vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=th_axis,
            front=th_front,
            lat=th_lat,
            angle_start=ang_fwd - math.pi * 0.55,
            angle_end=ang_fwd + math.pi * 0.55,
            segments=14,
            clearance=0.011,
            max_ray=0.18,
            closed=False,
        )
        grid_cu.append(ring)
    bm_cu = loft_quad_grid(grid_cu, closed_u=False, rolled_border_rows=(0, 6), roll_offset=0.0020)
    cuisse = create_mesh_object(f"Armor_Cuisse.{side}", bm_cu, mats["steel"], col)
    add_solid_bevel_subsurf(cuisse, thickness=0.0028, offset=1.0, subsurf_levels=1, bevel_width=0.0009)
    bind_rigid_to_bone(cuisse, anat.armature, f"upperleg02.{side}")
    objs.append(cuisse)

    # B. Poleyn Knee Guard (domed central knee cop + upper/lower articulation lames + outer wing)
    grid_pl: List[List[Vector]] = []
    for r in range(6):
        vt = -0.10 + 0.22 * (r / 5.0)
        c = p_sh_head + sh_axis * (sh_len * vt)
        dome = 0.014 + 0.010 * math.sin((r / 5.0) * math.pi)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=sh_axis,
            front=sh_front,
            lat=sh_lat,
            angle_start=ang_fwd - math.pi * 0.58,
            angle_end=ang_fwd + math.pi * 0.58,
            segments=12,
            clearance=dome,
            max_ray=0.16,
            closed=False,
            radial_mod=lambda u_f, _a: 0.010 * (math.sin(u_f * math.pi) ** 1.8),
        )
        grid_pl.append(ring)
    bm_pl = loft_quad_grid(grid_pl, closed_u=False, rolled_border_rows=(0, 5), roll_offset=0.0020)
    poleyn = create_mesh_object(f"Armor_Poleyn.{side}", bm_pl, mats["steel"], col)
    add_solid_bevel_subsurf(poleyn, thickness=0.0028, offset=1.0, subsurf_levels=1, bevel_width=0.0009)
    bind_rigid_to_bone(poleyn, anat.armature, f"lowerleg01.{side}")
    objs.append(poleyn)

    # C. Greave (Enclosed anatomical shin & calf armor)
    grid_gr: List[List[Vector]] = []
    for r in range(8):
        vt = 0.14 + 0.80 * (r / 7.0)
        c = p_sh_head + sh_axis * (sh_len * vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=sh_axis,
            front=sh_front,
            lat=sh_lat,
            angle_start=0.0,
            angle_end=math.tau,
            segments=18,
            clearance=0.0085,
            max_ray=0.15,
            closed=True,
        )
        grid_gr.append(ring)
    bm_gr = loft_quad_grid(grid_gr, closed_u=True, rolled_border_rows=(0, 7), roll_offset=0.0018)
    greave = create_mesh_object(f"Armor_Greave.{side}", bm_gr, mats["steel"], col)
    add_solid_bevel_subsurf(greave, thickness=0.0026, offset=1.0, subsurf_levels=1, bevel_width=0.0008)
    bind_rigid_to_bone(greave, anat.armature, f"lowerleg02.{side}")
    objs.append(greave)

    # D. Articulated Sabaton (Instep lames on foot + articulated toe cap on toe2-1)
    p_toe_mid = anat.bone_head_world(f"toe2-1.{side}")
    for s_idx in range(4):
        t0 = s_idx * 0.25
        t1 = min(1.05, t0 + 0.30)
        grid_sb: List[List[Vector]] = []
        for r in range(3):
            vt = t0 + (t1 - t0) * (r / 2.0)
            c = p_ft_head.lerp(p_toe_mid, vt)
            ring = anat.sample_ring_from_surface(
                center=c,
                axis=ft_axis,
                front=ft_front,
                lat=ft_lat,
                angle_start=-math.pi * 0.45,
                angle_end=math.pi * 0.45,
                segments=10,
                clearance=0.0065 + (3 - s_idx) * 0.0018,
                max_ray=0.12,
                closed=False,
            )
            grid_sb.append(ring)
        bm_sb = loft_quad_grid(grid_sb, closed_u=False)
        sabaton_lame = create_mesh_object(f"Armor_Sabaton_{side}_Lame_{s_idx + 1}", bm_sb, mats["steel"], col)
        add_solid_bevel_subsurf(sabaton_lame, thickness=0.0020, offset=1.0, subsurf_levels=1, bevel_width=0.0005)
        bone_target = f"foot.{side}" if s_idx < 3 else f"toe2-1.{side}"
        bind_rigid_to_bone(sabaton_lame, anat.armature, bone_target)
        objs.append(sabaton_lame)

    return objs


# ---------------------------------------------------------------------------
# 4. CLOTHING (BURGUNDY GAMBESON, WAIST TABARD, LEATHER STRAPS, REAR CLOAK)
# ---------------------------------------------------------------------------
def build_cloth_and_straps(
    anat: AnatomyContext,
    mats: Dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> List[bpy.types.Object]:
    objs: List[bpy.types.Object] = []

    # A. Dark Burgundy Arming Gambeson (underneath breastplate/fauld down to upper thigh)
    p_top = anat.bone_head_world("neck01")
    p_bot = anat.bone_head_world("root") - anat.up * 0.16
    grid_gam: List[List[Vector]] = []
    for r in range(12):
        vt = r / 11.0
        c = p_bot.lerp(p_top, vt)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=anat.up,
            front=anat.forward,
            lat=anat.left,
            angle_start=0.0,
            angle_end=math.tau,
            segments=28,
            clearance=0.0055,
            max_ray=0.25,
            closed=True,
            use_torso_bvh=True,
        )
        grid_gam.append(ring)
    bm_gam = loft_quad_grid(grid_gam, closed_u=True)
    gambeson = create_mesh_object("Cloth_Arming_Gambeson", bm_gam, mats["cloth"], col)
    add_solid_bevel_subsurf(gambeson, thickness=0.0022, offset=1.0, subsurf_levels=1, bevel_width=0.0)
    transfer_weights_from_body(gambeson, anat.body_mesh, anat.armature)
    objs.append(gambeson)

    # B. Weathered Dark Red Waist Cloth / Split Front Tabard (drapes smoothly over thigh gap)
    p_belt = anat.bone_head_world("spine05") + anat.up * 0.015
    p_knee = anat.bone_head_world("lowerleg01.L")
    z_skirt_bot = p_knee.dot(anat.up) + 0.08
    grid_tb: List[List[Vector]] = []
    for r in range(9):
        vt = r / 8.0
        c = p_belt - anat.up * (vt * (p_belt.dot(anat.up) - z_skirt_bot))
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=anat.up,
            front=anat.forward,
            lat=anat.left,
            angle_start=-math.pi * 0.36,
            angle_end=math.pi * 0.36,
            segments=16,
            clearance=0.025 + vt * 0.032,
            max_ray=0.26,
            closed=False,
            radial_mod=lambda u_f, _a, r_f=vt: 0.008 * math.sin(u_f * math.pi * 5.0) * r_f,
        )
        grid_tb.append(ring)
    bm_tb = loft_quad_grid(grid_tb, closed_u=False)
    tabard = create_mesh_object("Cloth_Waist_Tabard", bm_tb, mats["cloth"], col)
    add_solid_bevel_subsurf(tabard, thickness=0.0025, offset=0.0, subsurf_levels=1, bevel_width=0.0)
    bind_weighted_multi_bone(
        tabard,
        anat.armature,
        lambda co: {
            "spine05": 0.45,
            "pelvis.L": 0.25 if co.dot(anat.left) >= 0 else 0.05,
            "pelvis.R": 0.25 if co.dot(anat.left) < 0 else 0.05,
            "upperleg01.L": 0.25 if co.dot(anat.left) > 0.04 else 0.0,
            "upperleg01.R": 0.25 if co.dot(anat.left) < -0.04 else 0.0,
        },
    )
    objs.append(tabard)

    # Arming Gambeson Sleeves beneath pauldrons, rerebraces, couters, and vambraces
    for side in ("L", "R"):
        p_ua0, ua_ax, ua_fr, ua_lt, ua_ln = anat.bone_frame(f"upperarm01.{side}", f"lowerarm01.{side}")
        p_la0, la_ax, la_fr, la_lt, la_ln = anat.bone_frame(f"lowerarm01.{side}", f"wrist.{side}")
        sleeve_grid: List[List[Vector]] = []
        for r in range(6):
            vt = r / 5.0
            c = p_ua0 + ua_ax * (ua_ln * vt)
            sleeve_grid.append(anat.sample_ring_from_surface(c, ua_ax, ua_fr, ua_lt, 0.0, math.tau, 14, 0.0042, 0.14, closed=True))
        for r in range(1, 6):
            vt = r / 5.5
            c = p_la0 + la_ax * (la_ln * vt)
            sleeve_grid.append(anat.sample_ring_from_surface(c, la_ax, la_fr, la_lt, 0.0, math.tau, 14, 0.0040, 0.14, closed=True))
        bm_sl = loft_quad_grid(sleeve_grid, closed_u=True)
        sleeve = create_mesh_object(f"Cloth_Arming_Sleeve.{side}", bm_sl, mats["cloth"], col)
        add_solid_bevel_subsurf(sleeve, thickness=0.0018, offset=1.0, subsurf_levels=1, bevel_width=0.0)
        transfer_weights_from_body(sleeve, anat.body_mesh, anat.armature)
        objs.append(sleeve)

    # C. Aged Leather Waist Belt, Forged Brass Buckle & Shoulder Straps
    grid_belt: List[List[Vector]] = []
    for r in range(3):
        c = p_belt + anat.up * ((r - 1) * 0.022)
        ring = anat.sample_ring_from_surface(
            center=c,
            axis=anat.up,
            front=anat.forward,
            lat=anat.left,
            angle_start=0.0,
            angle_end=math.tau,
            segments=28,
            clearance=0.024,
            max_ray=0.25,
            closed=True,
            use_torso_bvh=True,
        )
        grid_belt.append(ring)
    bm_belt = loft_quad_grid(grid_belt, closed_u=True)
    belt = create_mesh_object("Strap_Leather_Waist_Belt", bm_belt, mats["leather"], col)
    add_solid_bevel_subsurf(belt, thickness=0.0045, offset=1.0, subsurf_levels=1, bevel_width=0.0008)
    bind_rigid_to_bone(belt, anat.armature, "spine05")
    objs.append(belt)

    # Forged Rectangular Brass Belt Buckle at Center Front
    b_front = anat.sample_ring_from_surface(
        center=p_belt,
        axis=anat.up,
        front=anat.forward,
        lat=anat.left,
        angle_start=-0.22,
        angle_end=0.22,
        segments=5,
        clearance=0.030,
        max_ray=0.25,
        closed=False,
        use_torso_bvh=True,
    )
    bm_bk = loft_quad_grid(
        [
            [pt - anat.up * 0.028 for pt in b_front],
            [pt + anat.up * 0.028 for pt in b_front],
        ],
        closed_u=False,
    )
    buckle = create_mesh_object("Armor_Belt_Buckle", bm_bk, mats["brass"], col)
    add_solid_bevel_subsurf(buckle, thickness=0.0040, offset=1.0, subsurf_levels=1, bevel_width=0.0010)
    bind_rigid_to_bone(buckle, anat.armature, "spine05")
    objs.append(buckle)

    # Buckled Leather Shoulder Straps linking Breastplate & Backplate over Trapezii
    for side in ("L", "R"):
        p_trap = anat.bone_head_world(f"clavicle.{side}").lerp(anat.bone_head_world(f"shoulder01.{side}"), 0.52)
        strap_grid: List[List[Vector]] = []
        for r in range(5):
            ang_sweep = (-0.32 + 0.64 * (r / 4.0)) * math.pi
            row_pts: List[Vector] = []
            for c_i in range(4):
                w_off = (c_i / 3.0 - 0.5) * 0.034
                c_probe = p_trap + anat.left * w_off + anat.forward * (0.065 * math.cos(ang_sweep)) + anat.up * (0.045 * math.sin(ang_sweep))
                hit, hn, _, _ = anat.torso_bvh.find_nearest(c_probe)
                if hit is not None:
                    row_pts.append(hit + hn.normalized() * 0.017)
                else:
                    row_pts.append(c_probe)
            strap_grid.append(row_pts)
        bm_st = loft_quad_grid(strap_grid, closed_u=False)
        strap = create_mesh_object(f"Strap_Shoulder.{side}", bm_st, mats["leather"], col)
        add_solid_bevel_subsurf(strap, thickness=0.0038, offset=1.0, subsurf_levels=1, bevel_width=0.0006)
        bind_rigid_to_bone(strap, anat.armature, "spine01")
        objs.append(strap)

    # D. Optional Rear Cloak (draped well clear behind backplate & calves for locomotion safety)
    p_sh_top = anat.bone_head_world("clavicle.L").lerp(anat.bone_head_world("clavicle.R"), 0.5) + anat.up * 0.045
    z_cloak_bot = anat.bone_head_world("lowerleg02.L").dot(anat.up) + 0.06
    cloak_h = p_sh_top.dot(anat.up) - z_cloak_bot
    grid_ck: List[List[Vector]] = []
    for r in range(11):
        vt = r / 10.0
        half_w = 0.20 + vt * 0.22
        row_pts: List[Vector] = []
        for c_i in range(13):
            uf = (c_i / 12.0) * 2.0 - 1.0
            back_pull = 0.14 + vt * 0.12 + 0.015 * math.cos(uf * math.pi * 4.0) * vt
            pt = (
                p_sh_top
                - anat.up * (vt * cloak_h)
                + anat.left * (uf * half_w)
                - anat.forward * back_pull
            )
            row_pts.append(pt)
        grid_ck.append(row_pts)
    bm_ck = loft_quad_grid(grid_ck, closed_u=False)
    cloak = create_mesh_object("Cloth_Rear_Cloak", bm_ck, mats["cloth"], col)
    add_solid_bevel_subsurf(cloak, thickness=0.0028, offset=0.0, subsurf_levels=1, bevel_width=0.0)
    z_top_ref = p_sh_top.dot(anat.up)
    bind_weighted_multi_bone(
        cloak,
        anat.armature,
        lambda co, zt=z_top_ref, h=cloak_h: {
            "spine01": max(0.1, 1.0 - (zt - co.dot(anat.up)) / max(0.01, h * 0.5)),
            "spine02": 0.45,
            "spine03": 0.25 if (zt - co.dot(anat.up)) > h * 0.3 else 0.05,
        },
    )
    objs.append(cloak)

    return objs


# ---------------------------------------------------------------------------
# 5. Studio Validation Lighting, Clearances Check, Renders & GLB Export
# ---------------------------------------------------------------------------
def validate_armor_clearances(anat: AnatomyContext, armor_objs: Sequence[bpy.types.Object]) -> None:
    print("\n=== ALDRIC PHASE 2B ARMOR CLEARANCE & TOPOLOGY DIAGNOSTIC ===")
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in armor_objs:
        eval_o = obj.evaluated_get(depsgraph)
        me = eval_o.to_mesh()
        tri_count = sum(max(0, len(p.vertices) - 2) for p in me.polygons)
        min_signed = 999.0
        for v in me.vertices:
            wco = eval_o.matrix_world @ v.co
            loc, nrm, _, dist = anat.bvh.find_nearest(wco)
            if loc is not None:
                signed = (wco - loc).dot(nrm)
                if signed < min_signed:
                    min_signed = signed
        eval_o.to_mesh_clear()
        bones = [vg.name for vg in obj.vertex_groups]
        print(f"  {obj.name:30s} | tris={tri_count:6d} | min_clearance={min_signed * 1000:+6.2f} mm | bones={bones}")


def setup_studio_and_render(anat: AnatomyContext, render_dir: Path) -> None:
    render_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene

    # Choose compatible render engine cleanly
    avail_engines = {item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        if candidate in avail_engines:
            scene.render.engine = candidate
            break

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 1280
    scene.render.image_settings.file_format = "PNG"

    # Dark neutral background world
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.045, 0.050, 0.060, 1.0)
        bg.inputs[1].default_value = 0.85

    # Neutral 3-point studio lighting
    def add_area_light(name: str, loc: Vector, target: Vector, energy: float, color: Tuple[float, float, float], size: float) -> None:
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.scene.collection.objects.link(lobj)
        lobj.location = loc
        direction = (target - loc).normalized()
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    mid_body = anat.bone_head_world("root")
    add_area_light("KeyLight", mid_body + anat.forward * 2.4 + anat.left * 1.6 + anat.up * 1.25, mid_body, 220.0, (1.0, 0.96, 0.90), 1.6)
    add_area_light("FillLight", mid_body + anat.forward * 2.2 - anat.left * 2.0 + anat.up * 0.35, mid_body, 95.0, (0.85, 0.92, 1.0), 2.2)
    add_area_light("RimLight", mid_body - anat.forward * 2.3 + anat.up * 1.15, mid_body, 175.0, (0.92, 0.96, 1.0), 1.4)

    cam_data = bpy.data.cameras.new("ValidationCam")
    cam_data.lens = 50.0
    cam_obj = bpy.data.objects.new("ValidationCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    c_full = anat.bone_head_world("root") + anat.up * 0.02
    c_chest = anat.bone_head_world("spine01") + anat.up * 0.04
    c_hand = anat.bone_head_world("wrist.L") + (anat.bone_head_world("finger3-2.L") - anat.bone_head_world("wrist.L")) * 0.5
    c_knee_foot = anat.bone_head_world("lowerleg02.L") - anat.up * 0.04

    shots = [
        ("01_front.png", c_full + anat.forward * 3.1 + anat.up * 0.08, c_full),
        ("02_back.png", c_full - anat.forward * 3.1 + anat.up * 0.08, c_full),
        ("03_left.png", c_full + anat.left * 3.1 + anat.up * 0.08, c_full),
        ("04_right.png", c_full - anat.left * 3.1 + anat.up * 0.08, c_full),
        ("05_threequarter.png", c_full + (anat.forward * 2.4 + anat.left * 1.6) + anat.up * 0.12, c_full),
        ("06_chest_shoulder.png", c_chest + anat.forward * 0.95 + anat.left * 0.25 + anat.up * 0.06, c_chest),
        ("07_gauntlet_fingers.png", c_hand + anat.forward * 0.34 + anat.left * 0.26 + anat.up * 0.14, c_hand),
        ("08_knee_foot.png", c_knee_foot + anat.forward * 0.88 + anat.left * 0.34 + anat.up * 0.06, c_knee_foot),
    ]

    for fname, cam_pos, tgt in shots:
        cam_obj.location = cam_pos
        cam_obj.rotation_euler = (tgt - cam_pos).normalized().to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(render_dir / fname)
        bpy.ops.render.render(write_still=True)


def main() -> None:
    clear_scene()
    armature, body_meshes = import_base_character(SOURCE_GLB)
    primary_body = body_meshes[0]

    anat = AnatomyContext(armature, primary_body)
    mats = build_materials()

    armor_col = ensure_collection("Aldric_Plate_Armor")
    cloth_col = ensure_collection("Aldric_Cloth_And_Straps")

    armor_objs: List[bpy.types.Object] = []

    breastplate, backplate = build_breastplate_and_backplate(anat, mats, armor_col)
    armor_objs.extend([breastplate, backplate])
    armor_objs.append(build_lion_emblem(anat, breastplate, mats, armor_col))
    armor_objs.extend(build_gorget_and_faulds(anat, mats, armor_col))

    for side in ("L", "R"):
        armor_objs.extend(build_arm_armor_side(anat, side, mats, armor_col))
        armor_objs.extend(build_leg_armor_side(anat, side, mats, armor_col))

    cloth_objs = build_cloth_and_straps(anat, mats, cloth_col)
    all_generated = armor_objs + cloth_objs

    validate_armor_clearances(anat, all_generated)

    # Save separate Blender project (original GLB untouched)
    OUT_BLEND.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))

    # Export separate game-ready armored GLB for Three.js
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_normals=True,
        export_tangents=True,
        export_skins=True,
        export_all_influences=False,
    )

    setup_studio_and_render(anat, RENDER_DIR)
    anat.dispose()
    print(f"\nCompleted: {OUT_BLEND}, {OUT_GLB}, and 8 validation renders in {RENDER_DIR}")


if __name__ == "__main__":
    main()
