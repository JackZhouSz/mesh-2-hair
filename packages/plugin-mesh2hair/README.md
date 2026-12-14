# `@vibegameengine/plugin-mesh2hair` — 3D Hair & Facial Hair Generation, Sculpt & WebGPU Physics

`@vibegameengine/plugin-mesh2hair` is the core 3D hair grooming package of [`vibegameengine/mesh-2-hair`](../../README.md). It converts single-mesh sculpted or AI-generated 3D character portraits (`.glb` / `.gltf`) into production-ready 3D strand grooms for **Unreal Engine 5 Groom (`.abc` Alembic)**, **MetaHuman**, and **Blender 4.x+**.

## Package Architecture

- **Headless 6-Stage Hair Pipeline (`Mesh2HairPipeline`, `convertMeshToHair`)**:
  - Chroma-key skin segmentation + 3-stage Linear Green-Spill Unmixing & Geodesic Chromaticity Inpainting.
  - 5-zone MetaHuman anatomical classification (`head_hair`, `mustache`, `beard`, `stubble`, `eyebrows`) with oral-cavity barrier and Dirichlet dermal skin reconstruction.
  - Geodesic Macro-Lock decomposition, FUE acute-angle under-canopy shingling, and biometric facial hair generation.
  - Binary Ogawa v1 `.abc` Alembic serializer, Blender 4.x → UE5 MetaHuman bundle (`bpy.data.hair_curves` with `FLOAT2` `groom_root_uv` and documented metadata-only `surface` / `surface_uv_map` reference), Wavefront `.obj` polylines, `mesh2hair.curves.v3` `.json`, and `.glb` mesh export — all sharing an independent `GroomExportFilter` (`All Hair`, `Scalp Only`, `Facial Only`, `Custom`).
- **Interactive Viewport Integration (`createMesh2HairStudioPlugin`, `Mesh2HairWorkspace`)**:
  - Mounts onto `@vibegameengine/studio-engine` to provide real-time 50/50 WebGPU split clipping, **Tab Growth Root Point Edit Mode**, **5-Zone Semantic Brush Painting**, **7 Blender-style Hair Curves Sculpt Brushes** (`Comb`, `Cut`, `Delete`, `Smooth`, `Pinch`, `Length`, `Puff`), and 60 Hz **Chaos / Niagara FTL-XPBD Hair Physics** with GPU TSL `textureLoad` guide skinning.

## License

[MIT](../../LICENSE) © VibeGameEngine
