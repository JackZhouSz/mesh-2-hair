import { useRef, useState } from 'react';
import { Focus, Home, Layers } from 'lucide-react';
import type { CameraBasisState, CameraPreset } from '../types';

export interface AxisGizmoLabels {
  sphereTitle?: string;
  toOrthoTitle?: string;
  toPerspTitle?: string;
  frameSelectedTitle?: string;
  homeTitle?: string;
}

export interface AxisGizmoProps {
  basis: CameraBasisState;
  labels?: AxisGizmoLabels;
  onSelectPreset: (preset: CameraPreset) => void;
  onOrbitDrag: (dx: number, dy: number) => void;
  onToggleProjection: () => void;
  onFrameSelected: () => void;
}

interface AxisPoint {
  id: string;
  label: string;
  preset: CameraPreset;
  oppositePreset: CameraPreset;
  color: string;
  positive: boolean;
  vec: [number, number, number];
}

const AXIS_POINTS: AxisPoint[] = [
  {
    id: 'px',
    label: 'X',
    preset: 'right',
    oppositePreset: 'left',
    color: '#e05263',
    positive: true,
    vec: [1, 0, 0],
  },
  {
    id: 'nx',
    label: '-X',
    preset: 'left',
    oppositePreset: 'right',
    color: '#e05263',
    positive: false,
    vec: [-1, 0, 0],
  },
  {
    id: 'py',
    label: 'Y',
    preset: 'top',
    oppositePreset: 'bottom',
    color: '#70b844',
    positive: true,
    vec: [0, 1, 0],
  },
  {
    id: 'ny',
    label: '-Y',
    preset: 'bottom',
    oppositePreset: 'top',
    color: '#70b844',
    positive: false,
    vec: [0, -1, 0],
  },
  {
    id: 'pz',
    label: 'Z',
    preset: 'front',
    oppositePreset: 'back',
    color: '#448aff',
    positive: true,
    vec: [0, 0, 1],
  },
  {
    id: 'nz',
    label: '-Z',
    preset: 'back',
    oppositePreset: 'front',
    color: '#448aff',
    positive: false,
    vec: [0, 0, -1],
  },
];

const DRAG_THRESHOLD_PX = 4.5;

export function AxisGizmo({
  basis,
  labels,
  onSelectPreset,
  onOrbitDrag,
  onToggleProjection,
  onFrameSelected,
}: AxisGizmoProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const dragRef = useRef<{
    active: boolean;
    dragging: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    pendingAxis: {
      preset: CameraPreset;
      oppositePreset: CameraPreset;
      z: number;
    } | null;
  }>({
    active: false,
    dragging: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    pendingAxis: null,
  });

  const m = basis.matrixElements;
  const cx = 48;
  const cy = 48;
  const radius = 32;

  const projected = AXIS_POINTS.map((axis) => {
    const [vx, vy, vz] = axis.vec;
    const sx = m[0] * vx + m[4] * vy + m[8] * vz;
    const sy = m[1] * vx + m[5] * vy + m[9] * vz;
    const sz = m[2] * vx + m[6] * vy + m[10] * vz;
    return {
      ...axis,
      x: cx + sx * radius,
      y: cy - sy * radius,
      z: sz,
    };
  }).sort((a, b) => a.z - b.z);

  const beginGesture = (
    e: React.PointerEvent<SVGElement>,
    pendingAxis: {
      preset: CameraPreset;
      oppositePreset: CameraPreset;
      z: number;
    } | null
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragRef.current = {
      active: true,
      dragging: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      pendingAxis,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d.active) return;

    if (!d.dragging) {
      const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
      if (dist <= DRAG_THRESHOLD_PX) return;
      d.dragging = true;
      try {
        svgRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      const totalDx = e.clientX - d.startX;
      const totalDy = e.clientY - d.startY;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      onOrbitDrag(totalDx, totalDy);
      return;
    }

    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    onOrbitDrag(dx, dy);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d.active) return;

    const wasDrag = d.dragging;
    const axis = d.pendingAxis;
    d.active = false;
    d.dragging = false;
    d.pendingAxis = null;

    if (wasDrag) {
      try {
        if (svgRef.current?.hasPointerCapture(e.pointerId)) {
          svgRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore if pointer capture already released
      }
      return;
    }

    if (axis) {
      e.stopPropagation();
      const targetPreset =
        axis.z > 0.992 ? axis.oppositePreset : axis.preset;
      onSelectPreset(targetPreset);
    }
  };

  return (
    <div className="absolute right-3 top-3 z-20 flex flex-col items-center gap-2 select-none">
      <div
        className="w-24 h-24 rounded-full bg-[#1a1c20]/80 border border-white/10 hover:border-white/25 transition-colors flex items-center justify-center"
        title={labels?.sphereTitle ?? 'Click axis to snap view · Drag to orbit'}
      >
        <svg
          ref={svgRef}
          width="96"
          height="96"
          viewBox="0 0 96 96"
          className="cursor-grab active:cursor-grabbing overflow-visible"
          onPointerDown={(e) => beginGesture(e, null)}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
        >
          {projected
            .filter((p) => p.positive)
            .map((p) => (
              <line
                key={`line-${p.id}`}
                x1={cx}
                y1={cy}
                x2={p.x}
                y2={p.y}
                stroke={p.color}
                strokeWidth={p.z >= 0 ? 2 : 1.4}
                strokeOpacity={p.z >= 0 ? 0.92 : 0.48}
                strokeLinecap="round"
                className="pointer-events-none"
              />
            ))}

          {projected.map((p) => {
            const isFront = p.z >= -0.05;
            const isHovered = hoveredId === p.id;
            const r = p.positive ? (isHovered ? 11 : 10) : isHovered ? 9 : 7.5;
            return (
              <g
                key={p.id}
                onPointerEnter={() => setHoveredId(p.id)}
                onPointerLeave={() =>
                  setHoveredId((cur) => (cur === p.id ? null : cur))
                }
                onPointerDown={(e) =>
                  beginGesture(e, {
                    preset: p.preset,
                    oppositePreset: p.oppositePreset,
                    z: p.z,
                  })
                }
                className="cursor-pointer"
              >
                <circle cx={p.x} cy={p.y} r={13} fill="transparent" />

                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={
                    p.positive
                      ? p.color
                      : isHovered
                        ? p.color
                        : '#22252b'
                  }
                  fillOpacity={
                    p.positive
                      ? isHovered || isFront
                        ? 1
                        : 0.72
                      : isHovered
                        ? 0.92
                        : 0.9
                  }
                  stroke={p.color}
                  strokeWidth={p.positive ? 0 : 1.5}
                  strokeOpacity={isHovered || isFront ? 1 : 0.55}
                />
                {(p.positive || isHovered) && (
                  <text
                    x={p.x}
                    y={p.y + 0.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#141619"
                    fontSize={p.positive ? '10' : '8.5'}
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    className="pointer-events-none"
                  >
                    {p.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={onToggleProjection}
          title={
            basis.projection === 'perspective'
              ? (labels?.toOrthoTitle ?? 'Switch to Orthographic (5)')
              : (labels?.toPerspTitle ?? 'Switch to Perspective (5)')
          }
          className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
            basis.projection === 'orthographic'
              ? 'bg-[#f58220] border-[#f58220] text-[#15171a]'
              : 'bg-[#1a1c20]/90 border-white/10 text-[#c4cbd6] hover:bg-[#272b34] hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onFrameSelected}
          title={labels?.frameSelectedTitle ?? 'Frame Selected (F)'}
          className="w-8 h-8 rounded-full bg-[#1a1c20]/90 border border-white/10 text-[#c4cbd6] hover:bg-[#272b34] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <Focus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onSelectPreset('home')}
          title={labels?.homeTitle ?? 'Home View (0)'}
          className="w-8 h-8 rounded-full bg-[#1a1c20]/90 border border-white/10 text-[#c4cbd6] hover:bg-[#272b34] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <Home className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
