import {
  ChevronDown,
  ChevronUp,
  Compass,
  FlipHorizontal2,
  Layers,
  RotateCcw,
  Ruler,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { GroomSculptConfig, GroomSculptToolId } from '../mesh2hair';

interface SculptAssetShelfProps {
  open: boolean;
  sculpt: GroomSculptConfig;
  hasSculptEdits: boolean;
  deletedStrands: number;
  disabledByPhysics: boolean;
  onToggleOpen: () => void;
  onSelectTool: (tool: GroomSculptToolId) => void;
  onExitSculpt: () => void;
  onUpdateSculpt: (patch: Partial<GroomSculptConfig>) => void;
  onResetSculpt: () => void;
}

/**
 * Handcrafted Blender 4.3+ Asset Shelf style sculptural brush preview illustrations.
 * Matte 3D-shaded SVG icons with crisp color coding so every groom brush is recognizable at a glance.
 */
function BrushCardArt({ tool }: { tool: GroomSculptToolId }) {
  switch (tool) {
    case 'comb':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <linearGradient id="combHair" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fbbf24" />
              <stop offset="55%" stopColor="#f58220" />
              <stop offset="100%" stopColor="#9a3412" />
            </linearGradient>
            <linearGradient id="combTool" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f8fafc" />
              <stop offset="100%" stopColor="#94a3b8" />
            </linearGradient>
          </defs>
          {/* Flowing combed hair strands */}
          <path
            d="M10 12 C24 12, 34 22, 54 19"
            stroke="url(#combHair)"
            strokeWidth="4.2"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M8 23 C24 23, 36 33, 55 29"
            stroke="url(#combHair)"
            strokeWidth="4.6"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M11 34 C26 34, 37 43, 53 40"
            stroke="url(#combHair)"
            strokeWidth="3.8"
            strokeLinecap="round"
            fill="none"
            opacity="0.85"
          />
          {/* Comb spine & teeth */}
          <g transform="translate(21, 7) rotate(22)">
            <rect
              x="0"
              y="0"
              width="24"
              height="6"
              rx="2.5"
              fill="url(#combTool)"
            />
            <line x1="4" y1="6" x2="4" y2="16" stroke="#e2e8f0" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="9" y1="6" x2="9" y2="16" stroke="#e2e8f0" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="14" y1="6" x2="14" y2="16" stroke="#e2e8f0" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="19" y1="6" x2="19" y2="16" stroke="#e2e8f0" strokeWidth="2.2" strokeLinecap="round" />
          </g>
        </svg>
      );

    case 'cut':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <linearGradient id="cutStrand" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fde68a" />
              <stop offset="100%" stopColor="#b45309" />
            </linearGradient>
            <linearGradient id="cutBlade" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="100%" stopColor="#e11d48" />
            </linearGradient>
          </defs>
          {/* Upper intact hair lock */}
          <path d="M18 7 C17 16, 19 22, 20 27" stroke="url(#cutStrand)" strokeWidth="4" strokeLinecap="round" fill="none" />
          <path d="M27 6 C27 16, 28 22, 29 27" stroke="url(#cutStrand)" strokeWidth="4.5" strokeLinecap="round" fill="none" />
          <path d="M36 7 C37 16, 36 22, 37 27" stroke="url(#cutStrand)" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          {/* Lower severed tips dropping slightly */}
          <path d="M21 35 C22 41, 24 46, 26 50" stroke="#78350f" strokeWidth="3.4" strokeLinecap="round" fill="none" opacity="0.55" />
          <path d="M30 35 C31 41, 33 46, 35 50" stroke="#78350f" strokeWidth="3.8" strokeLinecap="round" fill="none" opacity="0.55" />
          <path d="M38 35 C39 41, 41 46, 43 49" stroke="#78350f" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.55" />
          {/* Glowing dashed scissor cut line */}
          <line
            x1="8"
            y1="31"
            x2="56"
            y2="31"
            stroke="#fb7185"
            strokeWidth="2.2"
            strokeDasharray="4 3"
            strokeLinecap="round"
          />
          {/* Crisp studio shears */}
          <g transform="translate(38, 17)">
            <line x1="2" y1="14" x2="16" y2="4" stroke="url(#cutBlade)" strokeWidth="3" strokeLinecap="round" />
            <line x1="2" y1="14" x2="16" y2="23" stroke="#f43f5e" strokeWidth="3" strokeLinecap="round" />
            <circle cx="17" cy="4" r="3.6" stroke="#fda4af" strokeWidth="2" fill="#181b22" />
            <circle cx="17" cy="23" r="3.6" stroke="#fda4af" strokeWidth="2" fill="#181b22" />
            <circle cx="7" cy="14" r="1.6" fill="#fff" />
          </g>
        </svg>
      );

    case 'delete':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <radialGradient id="delGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="32" cy="28" r="22" fill="url(#delGlow)" />
          {/* Fading erased hair strands */}
          <path d="M18 10 C19 22, 21 34, 24 47" stroke="#fda4af" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.42" strokeDasharray="3 4" />
          <path d="M32 8 C32 22, 33 34, 34 48" stroke="#fda4af" strokeWidth="3.8" strokeLinecap="round" fill="none" opacity="0.52" strokeDasharray="4 3" />
          <path d="M45 11 C44 22, 43 34, 41 47" stroke="#fda4af" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.42" strokeDasharray="3 4" />
          {/* Bold sculptor delete badge */}
          <circle cx="32" cy="28" r="14" fill="#2b161c" stroke="#fb7185" strokeWidth="2.4" />
          <line x1="26" y1="22" x2="38" y2="34" stroke="#fda4af" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="38" y1="22" x2="26" y2="34" stroke="#fda4af" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );

    case 'smooth':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <linearGradient id="smoothGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="50%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#bae6fd" />
            </linearGradient>
          </defs>
          {/* Kinked left fading into silky smooth curves on right */}
          <path
            d="M8 15 L15 11 L21 18 C28 14, 38 15, 55 15"
            stroke="url(#smoothGrad)"
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <path
            d="M8 28 L15 23 L21 32 C28 28, 38 28, 56 28"
            stroke="url(#smoothGrad)"
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <path
            d="M9 41 L16 37 L22 44 C29 41, 39 41, 55 41"
            stroke="url(#smoothGrad)"
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
            opacity="0.85"
          />
          <circle cx="46" cy="28" r="10" fill="none" stroke="#bae6fd" strokeWidth="1.6" strokeDasharray="3 2.5" opacity="0.7" />
        </svg>
      );

    case 'pinch':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <linearGradient id="pinchGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6ee7b7" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
          </defs>
          {/* Strands converging neatly into a sculpted lock tip */}
          <path d="M14 9 C18 24, 27 34, 32 48" stroke="url(#pinchGrad)" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          <path d="M25 8 C27 22, 30 34, 32 48" stroke="url(#pinchGrad)" strokeWidth="4.2" strokeLinecap="round" fill="none" />
          <path d="M39 8 C37 22, 34 34, 32 48" stroke="url(#pinchGrad)" strokeWidth="4.2" strokeLinecap="round" fill="none" />
          <path d="M50 9 C46 24, 37 34, 32 48" stroke="url(#pinchGrad)" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          {/* Inward pinch arrows */}
          <path d="M9 32 L19 32 M15 28 L19 32 L15 36" stroke="#a7f3d0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M55 32 L45 32 M49 28 L45 32 L49 36" stroke="#a7f3d0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      );

    case 'growShrink':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <linearGradient id="lenGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c4b5fd" />
              <stop offset="100%" stopColor="#7c3aed" />
            </linearGradient>
          </defs>
          <path d="M18 9 C18 22, 19 32, 20 41" stroke="url(#lenGrad)" strokeWidth="3.8" strokeLinecap="round" fill="none" />
          <path d="M29 8 C29 22, 29 34, 29 47" stroke="url(#lenGrad)" strokeWidth="4.6" strokeLinecap="round" fill="none" />
          <path d="M40 9 C40 20, 39 30, 38 38" stroke="url(#lenGrad)" strokeWidth="3.6" strokeLinecap="round" fill="none" opacity="0.85" />
          {/* Vertical double length arrow */}
          <path
            d="M51 14 L51 44 M46 19 L51 14 L56 19 M46 39 L51 44 L56 39"
            stroke="#ddd6fe"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      );

    case 'puff':
      return (
        <svg viewBox="0 0 64 56" className="w-full h-full">
          <defs>
            <radialGradient id="puffDome" cx="50%" cy="65%" r="55%">
              <stop offset="0%" stopColor="#fed7aa" />
              <stop offset="60%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#c2410c" stopOpacity="0.4" />
            </radialGradient>
          </defs>
          {/* Lifting crown volume arc */}
          <path
            d="M11 42 C14 21, 50 21, 53 42"
            fill="url(#puffDome)"
            opacity="0.35"
          />
          <path d="M12 43 C15 24, 49 24, 52 43" stroke="#fdba74" strokeWidth="4" strokeLinecap="round" fill="none" />
          <path d="M17 45 C20 31, 44 31, 47 45" stroke="#fb923c" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.85" />
          {/* Upward volume lift arrows */}
          <path d="M32 23 L32 9 M27 14 L32 9 L37 14" stroke="#ffedd5" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M19 27 L14 17" stroke="#fed7aa" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
          <path d="M45 27 L50 17" stroke="#fed7aa" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
        </svg>
      );
  }
}

const TOOL_ORDER: {
  id: GroomSculptToolId;
  accent: string;
  hotkey: string;
}[] = [
  { id: 'comb', accent: '#f58220', hotkey: '1' },
  { id: 'cut', accent: '#f43f5e', hotkey: '2' },
  { id: 'delete', accent: '#fb7185', hotkey: '3' },
  { id: 'smooth', accent: '#38bdf8', hotkey: '4' },
  { id: 'pinch', accent: '#34d399', hotkey: '5' },
  { id: 'growShrink', accent: '#a78bfa', hotkey: '6' },
  { id: 'puff', accent: '#fb923c', hotkey: '7' },
];

export function SculptAssetShelf({
  open,
  sculpt,
  hasSculptEdits,
  deletedStrands,
  disabledByPhysics,
  onToggleOpen,
  onSelectTool,
  onExitSculpt,
  onUpdateSculpt,
  onResetSculpt,
}: SculptAssetShelfProps) {
  const { t, formatNumber } = useI18n();

  if (disabledByPhysics) return null;

  const isActive = sculpt.enabled;
  const showRadius = isActive && sculpt.tool !== 'cut';
  const showStrength =
    isActive && sculpt.tool !== 'cut' && sculpt.tool !== 'delete';
  const showKeepLength =
    isActive &&
    (sculpt.tool === 'comb' ||
      sculpt.tool === 'smooth' ||
      sculpt.tool === 'pinch' ||
      sculpt.tool === 'puff');
  const showInvert =
    isActive &&
    (sculpt.tool === 'pinch' ||
      sculpt.tool === 'growShrink' ||
      sculpt.tool === 'puff');

  if (!open) {
    return (
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 select-none">
        <button
          type="button"
          onClick={onToggleOpen}
          title={t.sculpt.showShelf}
          className="h-8 px-3.5 rounded-lg bg-[#181b21]/95 hover:bg-[#222630] border border-white/14 text-xs font-medium text-[#d8dde8] hover:text-white shadow-xl flex items-center gap-2 transition-colors cursor-pointer"
        >
          <Scissors className="w-3.5 h-3.5 text-[#f58220]" />
          <span>{t.sculpt.shelfTitle}</span>
          {hasSculptEdits && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#f58220]" />
          )}
          <ChevronUp className="w-3.5 h-3.5 text-[#8a92a0]" />
        </button>
      </div>
    );
  }

  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-24px)] select-none flex flex-col items-center">
      {/* Compact Blender Tool Settings Strip (appears directly above the brush cards when a brush is active or edits exist) */}
      {(isActive || hasSculptEdits) && (
        <div className="mb-1.5 px-3 py-1.5 rounded-lg bg-[#171a20]/95 border border-white/12 shadow-xl backdrop-blur-md flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px]">
          {showRadius && (
            <label className="flex items-center gap-2 text-[#c5cbd6]">
              <span className="text-[#8e96a4]">{t.sculpt.radius}</span>
              <input
                type="range"
                min={20}
                max={170}
                step={2}
                value={sculpt.radiusPx}
                onChange={(e) =>
                  onUpdateSculpt({ radiusPx: Number(e.target.value) })
                }
                className="w-20 studio-slider"
              />
              <span className="font-mono text-[#e6e8ec] tabular-nums w-9 text-right">
                {Math.round(sculpt.radiusPx)}px
              </span>
            </label>
          )}

          {showStrength && (
            <label className="flex items-center gap-2 text-[#c5cbd6]">
              <span className="text-[#8e96a4]">{t.sculpt.strength}</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={sculpt.strength}
                onChange={(e) =>
                  onUpdateSculpt({ strength: Number(e.target.value) })
                }
                className="w-16 studio-slider"
              />
              <span className="font-mono text-[#e6e8ec] tabular-nums w-8 text-right">
                {Math.round(sculpt.strength * 100)}%
              </span>
            </label>
          )}

          {isActive && (
            <div className="flex items-center p-0.5 rounded bg-[#101216] border border-white/8">
              <button
                type="button"
                onClick={() => onUpdateSculpt({ affectThrough: false })}
                title={t.sculpt.frontOnlyTitle}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  !sculpt.affectThrough
                    ? 'bg-[#2a313f] text-white'
                    : 'text-[#848c99] hover:text-white'
                }`}
              >
                {t.sculpt.frontOnly}
              </button>
              <button
                type="button"
                onClick={() => onUpdateSculpt({ affectThrough: true })}
                title={t.sculpt.xRayThroughTitle}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  sculpt.affectThrough
                    ? 'bg-[#3b261d] text-[#fb923c]'
                    : 'text-[#848c99] hover:text-white'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>{t.sculpt.xRayThrough}</span>
              </button>
            </div>
          )}

          {isActive && (
            <button
              type="button"
              onClick={() => onUpdateSculpt({ mirrorX: !sculpt.mirrorX })}
              title={t.sculpt.mirrorXTitle}
              className={`px-2 py-0.5 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                sculpt.mirrorX
                  ? 'bg-[#243040] border-[#60a5fa]/60 text-[#93c5fd]'
                  : 'bg-[#1c1f27] border-white/10 text-[#9aa1ae] hover:text-white'
              }`}
            >
              <FlipHorizontal2 className="w-3 h-3" />
              <span>{t.sculpt.mirrorX}</span>
            </button>
          )}

          {showKeepLength && (
            <button
              type="button"
              onClick={() =>
                onUpdateSculpt({ preserveLength: !sculpt.preserveLength })
              }
              title={t.sculpt.keepLengthTitle}
              className={`px-2 py-0.5 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                sculpt.preserveLength
                  ? 'bg-[#22312a] border-[#34d399]/50 text-[#6ee7b7]'
                  : 'bg-[#1c1f27] border-white/10 text-[#9aa1ae] hover:text-white'
              }`}
            >
              <Ruler className="w-3 h-3" />
              <span>{t.sculpt.keepLength}</span>
            </button>
          )}

          {showInvert && (
            <button
              type="button"
              onClick={() => onUpdateSculpt({ invert: !sculpt.invert })}
              title={t.sculpt.invertTitle}
              className={`px-2 py-0.5 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                sculpt.invert
                  ? 'bg-[#32223c] border-[#c084fc]/60 text-[#e9d5ff]'
                  : 'bg-[#1c1f27] border-white/10 text-[#9aa1ae] hover:text-white'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>{t.sculpt.invertLabel} (Alt)</span>
            </button>
          )}

          {hasSculptEdits && (
            <div className="flex items-center gap-2 pl-1 border-l border-white/10">
              {deletedStrands > 0 && (
                <span className="font-mono text-[10px] text-[#fda4af] tabular-nums">
                  −{formatNumber(deletedStrands)} {t.sculpt.deletedBadge}
                </span>
              )}
              <button
                type="button"
                onClick={onResetSculpt}
                title={t.sculpt.resetSculptTitle}
                className="px-2 py-0.5 rounded bg-[#272b35] hover:bg-[#343a47] text-[#e6e8ec] text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t.sculpt.resetSculpt}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Blender 4.3+ Sculpt Asset Shelf Container */}
      <div className="p-2 rounded-xl bg-[#16191f]/92 border border-white/12 shadow-2xl backdrop-blur-md flex items-center gap-2 overflow-x-auto max-w-full">
        {/* Compact Left Column: Orbit Exit + Collapse Handle */}
        <div className="flex flex-col gap-1.5 pr-1.5 border-r border-white/10 shrink-0">
          <button
            type="button"
            onClick={onExitSculpt}
            title={`${t.sculpt.orbitExit} (Esc)`}
            className={`w-12 h-11 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
              !isActive
                ? 'bg-[#282d38] border-white/25 text-white'
                : 'bg-[#1b1e26] border-white/8 text-[#9aa1ae] hover:bg-[#232833] hover:text-white'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span className="text-[9px] font-medium leading-none truncate max-w-[44px]">
              {t.sculpt.orbitExit}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleOpen}
            title={t.sculpt.hideShelf}
            className="w-12 h-7 rounded-md bg-[#1b1e26] hover:bg-[#252a35] border border-white/8 text-[#8a92a0] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Big Sculptural Blender 4.3+ Brush Tiles */}
        <div className="flex items-center gap-1.5">
          {TOOL_ORDER.map(({ id, accent }) => {
            const active = isActive && sculpt.tool === id;
            const meta = t.sculpt.tools[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (active) {
                    onExitSculpt();
                  } else {
                    onSelectTool(id);
                  }
                }}
                title={meta.tip}
                className={`group relative w-[78px] h-[84px] p-1.5 rounded-lg border flex flex-col items-center justify-between transition-all cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#25211d] border-[#f58220] shadow-[0_0_0_1px_rgba(245,130,32,0.45),0_6px_16px_rgba(0,0,0,0.45)] -translate-y-0.5'
                    : 'bg-[#1c1f27] border-white/8 hover:border-white/22 hover:bg-[#232732]'
                }`}
              >
                {/* Sculptural 3D-shaded thumbnail well */}
                <div
                  className={`w-full h-[52px] rounded-md overflow-hidden flex items-center justify-center p-1 transition-colors ${
                    active
                      ? 'bg-[#13151b]'
                      : 'bg-[#13161c] group-hover:bg-[#171b22]'
                  }`}
                >
                  <BrushCardArt tool={id} />
                </div>

                {/* Brush title */}
                <span
                  className={`text-[11px] font-medium leading-none truncate w-full text-center ${
                    active
                      ? 'text-white font-semibold'
                      : 'text-[#c5cbd6] group-hover:text-white'
                  }`}
                >
                  {meta.label}
                </span>

                {/* Active accent bar */}
                {active && (
                  <span
                    className="absolute top-1 right-1 w-2 h-2 rounded-full"
                    style={{ backgroundColor: accent }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
