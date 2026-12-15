import { useState, type ReactNode, type RefObject } from 'react';
import type {
  CameraBasisState,
  CameraPreset,
  ManipMode,
} from '../types';
import { AxisGizmo, type AxisGizmoLabels } from './AxisGizmo';
import {
  StudioToolRail,
  type StudioToolRailItem,
  type StudioToolRailLabels,
} from './StudioToolRail';
import { StudioTopBar, type StudioTopBarTabItem } from './StudioTopBar';

export interface StudioWorkspaceShellProps {
  /** Ref attached to the isolated WebGPU canvas mount div */
  canvasContainerRef: RefObject<HTMLDivElement | null>;

  // TopBar configuration
  brandTitle: string;
  onBrandClick?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoTitle?: string;
  redoTitle?: string;
  onUndo: () => void;
  onRedo: () => void;
  topBarTabs?: StudioTopBarTabItem[];
  topBarRightExtra?: ReactNode;
  uploadLabel?: string;
  onUploadFile?: (file: File) => void;

  // ToolRail & Camera Gizmo configuration
  manipMode: ManipMode;
  pluginModalToolActive?: boolean;
  pluginManipTools?: StudioToolRailItem[];
  pluginOverlayTools?: StudioToolRailItem[];
  pluginRenderDrawerContent?: ReactNode;
  renderMenuOpen: boolean;
  showGrid: boolean;
  sunAzimuth: number;
  sunElevation: number;
  sidebarOpen: boolean;
  toolRailLabels?: StudioToolRailLabels;
  axisGizmoLabels?: AxisGizmoLabels;
  cameraBasis: CameraBasisState;
  onSelectManipMode: (mode: ManipMode) => void;
  onResetTransform: () => void;
  onToggleRenderMenu: () => void;
  onToggleGrid: () => void;
  onToggleSidebar: () => void;
  onUpdateSun: (patch: { sunAzimuth?: number; sunElevation?: number }) => void;
  onSelectCameraPreset: (preset: CameraPreset) => void;
  onOrbitDrag: (dx: number, dy: number) => void;
  onToggleProjection: () => void;
  onFrameSelected: () => void;

  // Plugin Viewport HUD & Inspector Slots
  viewportOverlaySlot?: ReactNode;
  topCenterHudSlot?: ReactNode;
  bottomCenterHudSlot?: ReactNode;
  bottomLeftHintSlot?: ReactNode;
  inspectorSidebarSlot?: ReactNode;
  workspaceModalSlot?: ReactNode;

  // Status & Drag-and-Drop overlays
  loading?: boolean;
  loadingLabel?: string;
  errorMsg?: string | null;
  closeErrorLabel?: string;
  onClearError?: () => void;
  dropPromptLabel?: string;
}

/**
 * Complete Blender-like 3D Workspace Shell supporting WebGPU canvas isolation,
 * drag-and-drop GLB ingestion, core transform/navigation controls, and plugin UI slots.
 */
export function StudioWorkspaceShell({
  canvasContainerRef,
  brandTitle,
  onBrandClick,
  canUndo,
  canRedo,
  undoTitle,
  redoTitle,
  onUndo,
  onRedo,
  topBarTabs,
  topBarRightExtra,
  uploadLabel,
  onUploadFile,
  manipMode,
  pluginModalToolActive,
  pluginManipTools,
  pluginOverlayTools,
  pluginRenderDrawerContent,
  renderMenuOpen,
  showGrid,
  sunAzimuth,
  sunElevation,
  sidebarOpen,
  toolRailLabels,
  axisGizmoLabels,
  cameraBasis,
  onSelectManipMode,
  onResetTransform,
  onToggleRenderMenu,
  onToggleGrid,
  onToggleSidebar,
  onUpdateSun,
  onSelectCameraPreset,
  onOrbitDrag,
  onToggleProjection,
  onFrameSelected,
  viewportOverlaySlot,
  topCenterHudSlot,
  bottomCenterHudSlot,
  bottomLeftHintSlot,
  inspectorSidebarSlot,
  workspaceModalSlot,
  loading = false,
  loadingLabel = 'Loading 3D Asset...',
  errorMsg = null,
  closeErrorLabel = 'Dismiss',
  onClearError,
  dropPromptLabel = 'Drop .glb / .gltf 3D Model Here',
}: StudioWorkspaceShellProps) {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <div className="w-full h-full flex flex-col bg-[#181a1e] text-[#e6e8ec] overflow-hidden relative">
      <StudioTopBar
        brandTitle={brandTitle}
        onBrandClick={onBrandClick}
        canUndo={canUndo}
        canRedo={canRedo}
        undoTitle={undoTitle}
        redoTitle={redoTitle}
        onUndo={onUndo}
        onRedo={onRedo}
        centerTabs={topBarTabs}
        rightExtra={topBarRightExtra}
        uploadLabel={uploadLabel}
        onUploadFile={onUploadFile}
      />

      <div className="flex-1 flex flex-col sm:flex-row min-h-0 relative">
        <main
          className="flex-1 relative min-w-0 min-h-0 h-full overflow-hidden"
          onDragOver={(e) => {
            e.preventDefault();
            if (onUploadFile) setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            if (!onUploadFile) return;
            const file = e.dataTransfer.files?.[0];
            if (file && /\.(glb|gltf)$/i.test(file.name)) {
              onUploadFile(file);
            }
          }}
        >
          {/* Isolated WebGPU Canvas Mount */}
          <div ref={canvasContainerRef} className="w-full h-full" />

          {/* Optional Plugin Screen-Space SVG / Cursor Overlay */}
          {viewportOverlaySlot}

          {/* Left Tool, Overlays & Render/Lighting Rail */}
          <StudioToolRail
            manipMode={manipMode}
            pluginModalToolActive={pluginModalToolActive}
            pluginManipTools={pluginManipTools}
            pluginOverlayTools={pluginOverlayTools}
            pluginRenderDrawerContent={pluginRenderDrawerContent}
            renderMenuOpen={renderMenuOpen}
            showGrid={showGrid}
            sunAzimuth={sunAzimuth}
            sunElevation={sunElevation}
            sidebarOpen={sidebarOpen}
            hasSidebar={Boolean(inspectorSidebarSlot)}
            labels={toolRailLabels}
            onSelectManipMode={onSelectManipMode}
            onResetTransform={onResetTransform}
            onToggleRenderMenu={onToggleRenderMenu}
            onToggleGrid={onToggleGrid}
            onToggleSidebar={onToggleSidebar}
            onUpdateSun={onUpdateSun}
          />

          {/* Top-Center Plugin Inspection Bar */}
          {topCenterHudSlot}

          {/* Top-Right Interactive 3D Axis Orientation Gizmo */}
          <AxisGizmo
            basis={cameraBasis}
            labels={axisGizmoLabels}
            onSelectPreset={onSelectCameraPreset}
            onOrbitDrag={onOrbitDrag}
            onToggleProjection={onToggleProjection}
            onFrameSelected={onFrameSelected}
          />

          {/* Bottom-Center Plugin Shelves / Floating Bars */}
          {bottomCenterHudSlot}

          {/* Bottom-Left Navigation & Active Tool Hints */}
          {bottomLeftHintSlot && (
            <div className="absolute left-3 bottom-3 z-10 pointer-events-none text-[11px] text-[#8a92a0] select-none hidden xl:block">
              {bottomLeftHintSlot}
            </div>
          )}

          {loading && (
            <div className="absolute inset-0 z-30 bg-[#181a1e]/75 flex items-center justify-center pointer-events-none">
              <div className="px-5 py-3.5 rounded-lg bg-[#1e2128] border border-white/10 text-xs font-medium text-white">
                {loadingLabel}
              </div>
            </div>
          )}

          {errorMsg && !loading && (
            <div className="absolute top-3 left-16 z-30 px-3.5 py-2 rounded-md bg-[#3a1d22] border border-[#b84a58]/50 text-xs text-[#ffd7dc] flex items-center gap-3">
              <span>{errorMsg}</span>
              {onClearError && (
                <button
                  type="button"
                  onClick={onClearError}
                  className="text-white/80 hover:text-white underline cursor-pointer"
                >
                  {closeErrorLabel}
                </button>
              )}
            </div>
          )}

          {isDragOver && (
            <div className="absolute inset-3 z-30 rounded-xl border-2 border-dashed border-[#f58220] bg-[#181a1e]/80 flex items-center justify-center pointer-events-none">
              <span className="text-sm font-semibold text-white">
                {dropPromptLabel}
              </span>
            </div>
          )}
        </main>

        {sidebarOpen && inspectorSidebarSlot}
      </div>

      {workspaceModalSlot}
    </div>
  );
}
