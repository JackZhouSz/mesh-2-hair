import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Upload, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { ExampleModelId } from '../types';

export interface PipelineStageImages {
  step1ChromaKeyGlb: string;
  step2SemanticZones: string;
  step3StrandsGroom: string;
  step4PhysicsExport: string;
}

export interface PipelineSplashModalProps {
  open: boolean;
  hasLoadedModel: boolean;
  images: PipelineStageImages;
  onUploadFile: (file: File) => void;
  onSelectExample: (exampleId: ExampleModelId) => void;
  onDismiss: () => void;
}

function StageImageFrame({
  src,
  alt,
  stepNum,
  cropBottomUi = false,
}: {
  src: string;
  alt: string;
  stepNum: string;
  cropBottomUi?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative w-full aspect-4/3 bg-[#121419] overflow-hidden border-b border-white/8">
      {!failed && src ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="eager"
          onError={() => setFailed(true)}
          className={`w-full h-full object-cover select-none ${
            cropBottomUi
              ? 'object-[center_26%] scale-[1.09]'
              : 'object-center'
          }`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-linear-to-b from-[#1a1e26] to-[#121419] text-[#8a92a0] p-4">
          <svg
            viewBox="0 0 64 64"
            className="w-12 h-12"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="32" cy="28" r="14" fill="#28c748" opacity="0.85" />
            <path
              d="M16 29C16 17 23 11 32 11C41 11 48 17 48 29C46 21 40 17 32 17C24 17 18 21 16 29Z"
              fill="#f58220"
            />
            <path
              d="M20 52C22 44 26 41 32 41C38 41 42 44 44 52"
              stroke="#555e6e"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          <span className="text-xs font-mono tabular-nums text-[#c5cbd6]">
            {stepNum}
          </span>
        </div>
      )}
    </div>
  );
}

function FemaleBustThumbnailSvg() {
  return (
    <svg
      viewBox="0 0 56 56"
      className="w-12 h-12 rounded-md bg-[#121419] border border-white/10 shrink-0"
      fill="none"
      aria-hidden="true"
    >
      {/* Long flowing chestnut hair back volume */}
      <path
        d="M14 25C14 13 20 8 28 8C36 8 42 13 42 25C43 35 45 43 47 49H9C11 43 13 35 14 25Z"
        fill="#6e4126"
      />
      {/* Chroma-key green neck & face */}
      <path d="M23 36H33V48H23V36Z" fill="#23b344" />
      <ellipse cx="28" cy="26" rx="9.2" ry="11.2" fill="#29cc4f" />
      {/* Sculpted front parting locks */}
      <path
        d="M18 27C18 16 22 12 28 12C34 12 38 16 38 27C36.5 19.5 32.8 16.5 28 16C23.2 16.5 19.5 19.5 18 27Z"
        fill="#8c5432"
      />
      <path
        d="M18.2 24C16.5 31 16.5 39 14.5 47M37.8 24C39.5 31 39.5 39 41.5 47"
        stroke="#9e623d"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MaleBustThumbnailSvg() {
  return (
    <svg
      viewBox="0 0 56 56"
      className="w-12 h-12 rounded-md bg-[#121419] border border-white/10 shrink-0"
      fill="none"
      aria-hidden="true"
    >
      {/* Chroma-key green shoulders, neck & head */}
      <path
        d="M13 50C15 43 21 41 28 41C35 41 41 43 43 50H13Z"
        fill="#1fa33d"
      />
      <rect x="23" y="35" width="10" height="9" fill="#23b344" />
      <ellipse cx="28" cy="26.5" rx="9.8" ry="11.6" fill="#29cc4f" />
      {/* Short voluminous swept dark-brown hair */}
      <path
        d="M17.5 23.5C17 14 21.8 8.5 28.5 8.5C35.8 8.5 40 13.5 39 23.5C37.4 17.5 33.8 15 28 15.2C22.4 15.4 19.2 18 17.5 23.5Z"
        fill="#6b4228"
      />
      {/* Jaw stubble tint */}
      <path
        d="M19.5 29.5C20.2 35.2 23.8 38.2 28 38.2C32.2 38.2 35.8 35.2 36.5 29.5"
        stroke="#4f3928"
        strokeWidth="2.2"
        strokeDasharray="1.5 1.5"
      />
      {/* Volumetric sculpted mustache */}
      <path
        d="M22.5 31.2C24.2 29.6 26.4 29.6 28 30.5C29.6 29.6 31.8 29.6 33.5 31.2C31.8 32.5 29.6 32.4 28 31.7C26.4 32.4 24.2 32.5 22.5 31.2Z"
        fill="#7c4c2d"
      />
    </svg>
  );
}

export function PipelineSplashModal({
  open,
  hasLoadedModel,
  images,
  onUploadFile,
  onSelectExample,
  onDismiss,
}: PipelineSplashModalProps) {
  const { locale, enabledLocales, setLocale, t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onDismiss]);

  if (!open) return null;

  const stages = [
    {
      num: '01',
      title: t.splash.stages.step1Title,
      desc: t.splash.stages.step1Desc,
      alt: t.splash.stages.step1Alt,
      src: images.step1ChromaKeyGlb,
      cropBottomUi: false,
    },
    {
      num: '02',
      title: t.splash.stages.step2Title,
      desc: t.splash.stages.step2Desc,
      alt: t.splash.stages.step2Alt,
      src: images.step2SemanticZones,
      cropBottomUi: false,
    },
    {
      num: '03',
      title: t.splash.stages.step3Title,
      desc: t.splash.stages.step3Desc,
      alt: t.splash.stages.step3Alt,
      src: images.step3StrandsGroom,
      cropBottomUi: true,
    },
    {
      num: '04',
      title: t.splash.stages.step4Title,
      desc: t.splash.stages.step4Desc,
      alt: t.splash.stages.step4Alt,
      src: images.step4PhysicsExport,
      cropBottomUi: false,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mesh2hair-splash-title"
      className="absolute inset-0 z-40 bg-[#0e1014]/94 flex items-center justify-center p-4 md:p-6 overflow-y-auto"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file && /\.(glb|gltf)$/i.test(file.name)) {
          onUploadFile(file);
        }
      }}
    >
      <div className="w-full max-w-[1180px] my-auto rounded-xl bg-[#16181e] border border-white/12 p-5 md:p-7 flex flex-col gap-6">
        {/* Top Header Row: Title, Subtitle, Language Switcher & Hide Action */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5 max-w-2xl">
            <h1
              id="mesh2hair-splash-title"
              className="text-xl md:text-2xl font-semibold tracking-tight text-white text-balance"
            >
              {t.splash.title}
            </h1>
            <p className="text-xs md:text-sm text-[#9aa1ae] leading-relaxed">
              {t.splash.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 self-start">
            {enabledLocales.length > 1 && (
              <div
                className="flex items-center p-0.5 bg-[#101216] border border-white/10 rounded-md text-[11px] font-mono"
                title={t.topBar.languageTooltip}
              >
                {enabledLocales.map((lang) => {
                  const active = locale === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setLocale(lang)}
                      className={`px-2.5 py-1 rounded transition-colors uppercase cursor-pointer ${
                        active
                          ? 'bg-[#2a2f3a] text-white font-semibold'
                          : 'text-[#8e96a4] hover:text-white'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={onDismiss}
              className="px-3.5 py-1.5 rounded-md bg-[#222630] hover:bg-[#2c313d] border border-white/10 text-xs font-medium text-[#e6e8ec] hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>
                {hasLoadedModel ? t.splash.closeBtn : t.splash.hideAndTestBtn}
              </span>
              <X className="w-3.5 h-3.5 text-[#9aa1ae]" />
            </button>
          </div>
        </div>

        {/* 4-Stage Visual Pipeline Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {stages.map((stage) => (
            <article
              key={stage.num}
              className="rounded-lg bg-[#1b1e25] border border-white/8 overflow-hidden flex flex-col"
            >
              <StageImageFrame
                src={stage.src}
                alt={stage.alt}
                stepNum={stage.num}
                cropBottomUi={stage.cropBottomUi}
              />
              <div className="p-3.5 flex flex-col gap-1.5 flex-1">
                <h2 className="text-xs md:text-[13px] font-semibold text-white leading-snug tabular-nums">
                  {stage.title}
                </h2>
                <p className="text-xs text-[#9aa1ae] leading-relaxed">
                  {stage.desc}
                </p>
              </div>
            </article>
          ))}
        </div>

        {/* Bottom Interactive Entry Section: Primary .GLB Dropzone + Default Test Models */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch pt-1 border-t border-white/8">
          {/* Primary Dropzone: Drop or Choose Chroma-Keyed .GLB */}
          <div
            onClick={() => fileInputRef.current?.click()}
            className={`lg:col-span-6 rounded-lg border-2 border-dashed p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors cursor-pointer ${
              isDraggingFile
                ? 'border-[#f58220] bg-[#241d16]'
                : 'border-white/16 bg-[#13151a] hover:border-[#f58220]/70 hover:bg-[#191c23]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onUploadFile(file);
                }
                e.currentTarget.value = '';
              }}
            />

            <div className="flex flex-col gap-1 min-w-0">
              <div className="text-sm font-semibold text-white">
                {t.splash.dropzoneTitle}
              </div>
              <p className="text-xs text-[#9aa1ae] leading-relaxed">
                {t.splash.dropzoneHint}
              </p>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="px-4 py-2.5 rounded-md bg-[#f58220] hover:bg-[#ff9438] text-[#15171b] text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.splash.selectFileBtn}</span>
            </button>
          </div>

          {/* Built-in Default Test Models */}
          <div className="lg:col-span-6 flex flex-col justify-between gap-2.5">
            <div className="text-xs text-[#9aa1ae]">
              {t.splash.samplesHeading}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onSelectExample('femaleLong')}
                className="p-3 rounded-lg bg-[#1b1e25] hover:bg-[#232731] border border-white/10 hover:border-[#f58220]/60 text-left flex items-center gap-3 transition-colors cursor-pointer group"
              >
                <FemaleBustThumbnailSvg />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white truncate flex items-center justify-between gap-1">
                    <span className="truncate">
                      {t.splash.femaleSampleTitle}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#8e96a4] group-hover:text-[#f58220] shrink-0 transition-colors" />
                  </div>
                  <div className="text-[11px] text-[#9aa1ae] mt-0.5 line-clamp-2 leading-snug">
                    {t.splash.femaleSampleMeta}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSelectExample('tripoMale')}
                className="p-3 rounded-lg bg-[#1b1e25] hover:bg-[#232731] border border-white/10 hover:border-[#f58220]/60 text-left flex items-center gap-3 transition-colors cursor-pointer group"
              >
                <MaleBustThumbnailSvg />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-white truncate flex items-center justify-between gap-1">
                    <span className="truncate">{t.splash.maleSampleTitle}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#8e96a4] group-hover:text-[#f58220] shrink-0 transition-colors" />
                  </div>
                  <div className="text-[11px] text-[#9aa1ae] mt-0.5 line-clamp-2 leading-snug">
                    {t.splash.maleSampleMeta}
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
