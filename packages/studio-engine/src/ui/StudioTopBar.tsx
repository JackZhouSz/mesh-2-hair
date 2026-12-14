import { useRef, type ReactNode } from 'react';
import { Redo2, Undo2 } from 'lucide-react';

export interface StudioTopBarTabItem {
  id: string;
  label: string;
  active: boolean;
  /** Tailwind border color class for active bottom border (defaults to 'border-[#f58220]') */
  activeBorderClassName?: string;
  onClick: () => void;
}

export interface StudioTopBarProps {
  brandTitle: string;
  onBrandClick?: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoTitle?: string;
  redoTitle?: string;
  onUndo: () => void;
  onRedo: () => void;
  centerTabs?: StudioTopBarTabItem[];
  rightExtra?: ReactNode;
  uploadLabel?: string;
  uploadAccept?: string;
  onUploadFile?: (file: File) => void;
}

export function StudioTopBar({
  brandTitle,
  onBrandClick,
  canUndo,
  canRedo,
  undoTitle = 'Undo (Ctrl+Z)',
  redoTitle = 'Redo (Ctrl+Y)',
  onUndo,
  onRedo,
  centerTabs = [],
  rightExtra,
  uploadLabel = 'Upload GLB',
  uploadAccept = '.glb,.gltf',
  onUploadFile,
}: StudioTopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="h-12 flex items-center justify-between gap-6 px-5 bg-[#15171b] border-b border-white/10 select-none shrink-0 z-30">
      <div className="flex items-center gap-3 shrink-0">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onBrandClick?.();
          }}
          className="text-base font-bold tracking-tight text-[#f3f4f6] whitespace-nowrap shrink-0"
        >
          {brandTitle}
        </a>

        <div className="h-4 w-px bg-white/12" aria-hidden="true" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title={undoTitle}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#c5cbd6] hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title={redoTitle}
            className="w-7 h-7 rounded-md flex items-center justify-center text-[#c5cbd6] hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {centerTabs.length > 0 && (
        <nav className="flex items-center gap-6 text-xs font-medium overflow-x-auto">
          {centerTabs.map((tab) => {
            const activeBorder =
              tab.activeBorderClassName ?? 'border-[#f58220]';
            return (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onClick}
                className={`py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  tab.active
                    ? `text-white ${activeBorder}`
                    : 'text-[#9aa1ae] border-transparent hover:text-[#e6e8ec]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      )}

      <div className="flex items-center gap-2.5 shrink-0">
        {rightExtra}

        {onUploadFile && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={uploadAccept}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onUploadFile(file);
                }
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-1.5 text-xs font-semibold text-[#15171b] bg-[#f58220] hover:bg-[#ff9438] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {uploadLabel}
            </button>
          </>
        )}
      </div>
    </header>
  );
}
