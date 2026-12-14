# `@vibegameengine/studio-engine` — WebGPU 3D Viewport & Workspace Sub-Package

`@vibegameengine/studio-engine` is the internal WebGPU Blender-like 3D viewport and UI workspace dependency powering [`vibegameengine/mesh-2-hair`](../../README.md). Built exclusively on **Three.js WebGPU (`three/webgpu` & `three/tsl`)** and React, it contains zero domain-specific hair coupling and can also be reused as a 3D DCC host in other projects.

## Core Capabilities

- **100% WebGPU Rendering Pipeline (`StudioViewportEngine`)**:
  - Uses `THREE.WebGPURenderer` (`three/webgpu`) with asynchronous `await renderer.init()`, automatic GPU `device.lost` recovery, and transparent NodeMaterial WebGL2 fallback when hardware WebGPU is unavailable.
  - Procedural `PMREMGenerator` + `RoomEnvironment` reflections, 3-point warm/cool studio lighting rig with live sun azimuth/elevation, floor grid + contact shadow, and native WebGPU `THREE.ClippingGroup` 50/50 split comparison planes.
  - Coalesced on-demand `requestRender()` frame scheduling that automatically promotes to a smooth continuous loop whenever an active plugin returns `true` from `onTick(dt)`.
- **Blender-Style Viewport Navigation & Manipulation**:
  - Perspective / Orthographic camera rig (`5`), smooth damped Numpad view presets (`1`, `3`, `7`, `9`, `0`, `F`), interactive 3D SVG `AxisGizmo`, and `TransformControls` (`Orbit`, `Move`, `Rotate`, `Scale`) with custom plugin anchor attachment (`attachCustomGizmo`).
- **Extensible Plugin System (`StudioPlugin<TApi>`)**:
  - Lifecycle hooks for GLB/Object3D asset ingestion (`onModelLoaded`), per-frame simulation ticks (`onTick`), capture-phase viewport modal tools (`onPointerDown` / `onPointerMove` / `onPointerUp`), custom gizmo anchors (`onTransformGizmoChange` / `onTransformGizmoCommit`), lighting updates (`onSunDirectionChange`), and clean resource disposal.
- **Composable Workspace UI Shell (`StudioWorkspaceShell`)**:
  - Includes `StudioTopBar`, `StudioToolRail`, `AxisGizmo`, `useStudioHistory` (undo/redo envelope with slider drag coalescing), and declarative UI slots for plugin tool buttons, viewport inspection bars, bottom shelves, 2D cursor overlays, and right inspector panels.

## Usage

```tsx
import {
  StudioViewportEngine,
  StudioWorkspaceShell,
  type StudioPlugin,
} from '@vibegameengine/studio-engine';
```

## License

[MIT](../../LICENSE) © VibeGameEngine
