import type { ComponentType, ReactNode } from 'react';
import {
  Compass,
  Grid2x2,
  Maximize2,
  Move,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ManipMode } from '../types';
import { MiniSlider } from './MiniSlider';

export interface StudioToolRailItem {
  id: string;
  title: string;
  Icon: ComponentType<{ className?: string }>;
  active?: boolean;
  /** Custom active Tailwind classes (defaults to orange highlight for modal tools) */
  activeClassName?: string;
  onClick: () => void;
}

export interface StudioToolRailLabels {
  orbit?: string;
  translate?: string;
  rotate?: string;
  scale?: string;
  resetTransform?: string;
  renderMenu?: string;
  renderDrawerTitle?: string;
  closeRenderMenu?: string;
  grid?: string;
  hideSidebar?: string;
  showSidebar?: string;
  sunAzimuth?: string;
  sunElevation?: string;
}

export interface StudioToolRailProps {
  manipMode: ManipMode;
  /** True when a plugin modal tool (brush, sculpt, edit mode) overrides Orbit LMB */
  pluginModalToolActive?: boolean;
  pluginManipTools?: StudioToolRailItem[];
  pluginOverlayTools?: StudioToolRailItem[];
  pluginRenderDrawerContent?: ReactNode;
  renderMenuOpen: boolean;
  showGrid: boolean;
  sunAzimuth: number;
  sunElevation: number;
  sidebarOpen: boolean;
  hasSidebar?: boolean;
  labels?: StudioToolRailLabels;
  onSelectManipMode: (mode: ManipMode) => void;
  onResetTransform: () => void;
  onToggleRenderMenu: () => void;
  onToggleGrid: () => void;
  onToggleSidebar: () => void;
  onUpdateSun: (patch: { sunAzimuth?: number; sunElevation?: number }) => void;
}

export function StudioToolRail({
  manipMode,
  pluginModalToolActive = false,
  pluginManipTools = [],
  pluginOverlayTools = [],
  pluginRenderDrawerContent,
  renderMenuOpen,
  showGrid,
  sunAzimuth,
  sunElevation,
  sidebarOpen,
  hasSidebar = true,
  labels,
  onSelectManipMode,
  onResetTransform,
  onToggleRenderMenu,
  onToggleGrid,
  onToggleSidebar,
  onUpdateSun,
}: StudioToolRailProps) {
  const manipTools: {
    mode: ManipMode;
    label: string;
    shortcut: string;
    Icon: typeof Compass;
  }[] = [
    {
      mode: 'orbit',
      label: labels?.orbit ?? 'Orbit',
      shortcut: 'Esc',
      Icon: Compass,
    },
    {
      mode: 'translate',
      label: labels?.translate ?? 'Move',
      shortcut: 'G',
      Icon: Move,
    },
    {
      mode: 'rotate',
      label: labels?.rotate ?? 'Rotate',
      shortcut: 'R',
      Icon: RotateCw,
    },
    {
      mode: 'scale',
      label: labels?.scale ?? 'Scale',
      shortcut: 'S',
      Icon: Maximize2,
    },
  ];

  return (
    <div className="absolute left-3 top-3 z-20 flex items-start gap-2 select-none">
      <div className="flex flex-col gap-1.5">
        {/* Core Transform + Plugin Modal Tools */}
        <div className="flex flex-col gap-1 p-1 rounded-lg bg-[#1a1c22] border border-white/10">
          {manipTools.map(({ mode, label, shortcut, Icon }) => {
            const active =
              manipMode === mode && !(mode === 'orbit' && pluginModalToolActive);
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onSelectManipMode(mode)}
                title={`${label} (${shortcut})`}
                className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#f58220] text-[#15171b]'
                    : 'text-[#b8c0cc] hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}

          {pluginManipTools.map((tool) => {
            const Icon = tool.Icon;
            const activeCls =
              tool.activeClassName ?? 'bg-[#f58220] text-[#15171b]';
            return (
              <button
                key={tool.id}
                type="button"
                onClick={tool.onClick}
                title={tool.title}
                className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  tool.active
                    ? activeCls
                    : 'text-[#b8c0cc] hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}

          {manipMode !== 'orbit' && (
            <button
              type="button"
              onClick={onResetTransform}
              title={labels?.resetTransform ?? 'Reset Transform'}
              className="w-9 h-9 rounded-md flex items-center justify-center text-[#b8c0cc] hover:bg-white/10 hover:text-white transition-colors cursor-pointer border-t border-white/10 pt-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Render & Lighting Drawer + Plugin Overlays + Grid + Inspector */}
        <div className="flex flex-col gap-1 p-1 rounded-lg bg-[#1a1c22] border border-white/10">
          <button
            type="button"
            onClick={onToggleRenderMenu}
            title={labels?.renderMenu ?? 'Render & Lighting (N)'}
            className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              renderMenuOpen
                ? 'bg-[#f58220] text-[#15171b]'
                : 'text-[#b8c0cc] hover:bg-white/10 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          {pluginOverlayTools.map((tool) => {
            const Icon = tool.Icon;
            const activeCls =
              tool.activeClassName ?? 'bg-[#2a313d] text-[#f58220]';
            return (
              <button
                key={tool.id}
                type="button"
                onClick={tool.onClick}
                title={tool.title}
                className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                  tool.active
                    ? activeCls
                    : 'text-[#b8c0cc] hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}

          <button
            type="button"
            onClick={onToggleGrid}
            title={labels?.grid ?? 'Toggle Floor Grid'}
            className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              showGrid
                ? 'bg-[#2a313d] text-white'
                : 'text-[#7c8492] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Grid2x2 className="w-4 h-4" />
          </button>

          {hasSidebar && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title={
                sidebarOpen
                  ? (labels?.hideSidebar ?? 'Hide Inspector (H)')
                  : (labels?.showSidebar ?? 'Show Inspector (H)')
              }
              className="w-9 h-9 rounded-md flex items-center justify-center text-[#b8c0cc] hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              {sidebarOpen ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Render, Shader & Studio Lighting Drawer */}
      {renderMenuOpen && (
        <div className="w-[276px] max-h-[calc(100vh-88px)] overflow-y-auto p-3.5 rounded-lg bg-[#17191e] border border-white/12 shadow-xl flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
            <span className="text-xs font-semibold text-white">
              {labels?.renderDrawerTitle ?? 'Render & Studio Lighting'}
            </span>
            <button
              type="button"
              onClick={onToggleRenderMenu}
              title={labels?.closeRenderMenu ?? 'Close'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9aa1ae] hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {pluginRenderDrawerContent}

          <MiniSlider
            label={labels?.sunAzimuth ?? 'Sun Azimuth'}
            value={sunAzimuth}
            min={-180}
            max={180}
            step={2}
            display={`${Math.round(sunAzimuth)}°`}
            onChange={(val) => onUpdateSun({ sunAzimuth: val })}
          />

          <MiniSlider
            label={labels?.sunElevation ?? 'Sun Elevation'}
            value={sunElevation}
            min={5}
            max={85}
            step={2}
            display={`${Math.round(sunElevation)}°`}
            onChange={(val) => onUpdateSun({ sunElevation: val })}
          />
        </div>
      )}
    </div>
  );
}
