extends SceneTree

# Headless import and replay only. No game state or network connections.
func _initialize() -> void:
    call_deferred("check")

func fail(message: String) -> void:
    printerr(message)
    quit(1)

func box(size: Vector3) -> CollisionShape3D:
    var collision := CollisionShape3D.new()
    var shape := BoxShape3D.new()
    shape.size = size
    collision.shape = shape
    return collision

func replay(parent: Node3D, cart: Node3D, frames: Array) -> float:
    var player := AnimationPlayer.new()
    parent.add_child(player)
    var clip := Animation.new()
    clip.length = frames.back().time
    var move := clip.add_track(Animation.TYPE_POSITION_3D)
    var turn := clip.add_track(Animation.TYPE_ROTATION_3D)
    clip.track_set_path(move, NodePath("Cart"))
    clip.track_set_path(turn, NodePath("Cart"))
    for f in frames:
        clip.position_track_insert_key(move, f.time, Vector3(f.x, 0, f.z))
        clip.rotation_track_insert_key(turn, f.time, Quaternion(Vector3.UP, f.yaw))
    var library := AnimationLibrary.new()
    library.add_animation("road", clip)
    player.add_animation_library("", library)
    player.play("road")
    var error := 0.0
    for f in frames:
        player.seek(f.time, true)
        var expected := Transform3D(Basis(Vector3.UP, f.yaw), Vector3(f.x, 0, f.z))
        # A second point one metre ahead catches a missing heading track.
        for point in [Vector3.ZERO, Vector3.BACK]:
            error = maxf(error, (cart.transform * point).distance_to(expected * point))
    player.stop()
    return error

func check() -> void:
    var trace = JSON.parse_string(FileAccess.get_file_as_string("res://road.json"))
    var doc := GLTFDocument.new()
    var state := GLTFState.new()
    if doc.append_from_file("res://cart.glb", state) != OK:
        fail("Cannot import cart GLB")
        return
    var cart := doc.generate_scene(state) as Node3D
    if cart == null:
        fail("No 3D scene returned")
        return
    var world := Node3D.new()
    root.add_child(world)
    cart.name = "Cart"
    world.add_child(cart)
    var parts := cart.find_children("*", "MeshInstance3D", true, false)
    var bones := 0
    for skeleton in cart.find_children("*", "Skeleton3D", true, false):
        bones += skeleton.get_bone_count()
    var clips := 0
    for player in cart.find_children("*", "AnimationPlayer", true, false):
        clips += player.get_animation_list().size()
    var triangles := 0
    var bounds := AABB()
    for part in parts:
        var mesh: Mesh = part.mesh
        var aabb: AABB = part.global_transform * mesh.get_aabb()
        bounds = bounds.merge(aabb) if bounds.has_volume() else aabb
        for i in mesh.get_surface_count():
            var arrays := mesh.surface_get_arrays(i)
            var indices = arrays[Mesh.ARRAY_INDEX]
            triangles += (indices.size() if indices != null else arrays[Mesh.ARRAY_VERTEX].size()) / 3
    var error := replay(world, cart, trace.frames)
    var floor_body := StaticBody3D.new()
    floor_body.add_child(box(Vector3(8, 0.2, 8)))
    floor_body.position.y = -0.1
    world.add_child(floor_body)
    var crate := RigidBody3D.new()
    crate.add_child(box(Vector3(0.4, 0.32, 0.4)))
    crate.position.y = 1.6
    world.add_child(crate)
    for i in 180:
        await physics_frame
    var gap := crate.position.y - 0.16
    var tolerance: float = ProjectSettings.get_setting("physics/jolt_physics_3d/simulation/penetration_slop")
    print("PROBE " + JSON.stringify({
        "engine": Engine.get_version_info().string, "physics": ProjectSettings.get_setting("physics/3d/physics_engine"),
        "parts": parts.size(), "triangles": triangles, "imported_bones": bones, "imported_clips": clips,
        "dimensions_m": [bounds.size.x, bounds.size.y, bounds.size.z],
        "frames": trace.frames.size(), "max_path_error_m": error, "crate_bottom_y_m": gap, "tolerance_m": tolerance,
        "crate_vertical_speed": crate.linear_velocity.y,
    }))
    if parts.size() != trace.meshes or triangles != trace.triangles or error > 0.001 or absf(crate.linear_velocity.y) > 0.01:
        fail("Scene, path or falling box failed validation")
        return
    quit(0)
