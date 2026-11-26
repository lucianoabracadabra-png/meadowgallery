import React, { useEffect, useRef, useState } from 'react';
import {
  Edit3,
  ImagePlus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { QUALITY_PRESETS } from '../core/qualityManager';
import { exhibitionStore, type ExhibitionState } from '../services/exhibitionStore';
import { ArtworkEditor } from './ArtworkEditor';
import type {
  ArtworkRecord,
  PerformanceMetrics,
  QualityParameters,
  QualityProfileId,
} from '../types/exhibition';

interface ConfigurationModalProps {
  isOpen: boolean;
  onClose: () => void;
  exhibition: ExhibitionState;
  metrics: PerformanceMetrics | null;
}

type ModalTab = 'exhibition' | 'quality' | 'controls';

const QUALITY_PROFILES: Array<{
  id: QualityProfileId;
  title: string;
  description: string;
}> = [
  {
    id: 'automatic',
    title: 'Automatic',
    description: 'Continuously adapts grass, shadows, and render scale from live frame-time distributions.',
  },
  {
    id: 'ultra',
    title: 'Ultra',
    description: 'Maximum meadow density, 2048px soft shadows, extended draw distance, full resolution.',
  },
  {
    id: 'high',
    title: 'High',
    description: 'Rich grassland and shadows tuned for capable desktop and workstation GPUs.',
  },
  {
    id: 'balanced',
    title: 'Balanced',
    description: 'Targets a consistent 60 FPS on mainstream laptops with gentle environmental scaling.',
  },
  {
    id: 'compatibility',
    title: 'Compatibility',
    description: 'Optimized for integrated graphics and mobile browsers while preserving artwork clarity.',
  },
];

export const ConfigurationModal: React.FC<ConfigurationModalProps> = ({
  isOpen,
  onClose,
  exhibition,
  metrics,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('exhibition');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setEditingId(null);
      setStatusMessage(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId) setEditingId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, editingId, onClose]);

  if (!isOpen) return null;

  const editingArtwork: ArtworkRecord | undefined = editingId
    ? exhibition.artworks.find((a) => a.id === editingId)
    : undefined;

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    try {
      const added = await exhibitionStore.addFiles(files);
      if (added.length > 0) {
        setStatusMessage(
          `Added ${added.length} artwork${added.length > 1 ? 's' : ''} to the exhibition.`,
        );
      } else {
        setStatusMessage('No supported image files were selected.');
      }
    } catch {
      setStatusMessage('Failed to decode one or more selected images.');
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    await handleFiles(e.dataTransfer.files);
  };

  const handleReplaceClick = (id: string) => {
    replaceTargetIdRef.current = id;
    replaceInputRef.current?.click();
  };

  const handleReplaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = replaceTargetIdRef.current;
    e.target.value = '';
    if (file && targetId) {
      await exhibitionStore.replaceArtworkFile(targetId, file);
      setStatusMessage('Replaced artwork image while preserving easel position.');
    }
  };

  const currentMode = exhibition.qualitySettings.mode;
  const currentOverrides = exhibition.qualitySettings.manualOverrides ?? {};
  const effectiveBaseTier =
    currentMode === 'automatic' ? metrics?.activeTier ?? 'high' : currentMode;
  const effectiveParams: QualityParameters = {
    ...QUALITY_PRESETS[effectiveBaseTier],
    ...currentOverrides,
    profile: currentMode,
  };

  const updateManualOverride = (patch: Partial<Omit<QualityParameters, 'profile'>>) => {
    const nextMode: QualityProfileId =
      currentMode === 'automatic' ? effectiveBaseTier : currentMode;
    exhibitionStore.setQualitySettings({
      mode: nextMode,
      manualOverrides: {
        ...currentOverrides,
        ...patch,
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[#1C1917]/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="exhibition-modal-title"
        className="w-full max-w-5xl max-h-[90vh] flex flex-col bg-[#FAF8F4] text-[#1C1917] border border-[#DED8CC] rounded-xl shadow-2xl overflow-hidden font-ui"
      >
        {/* Modal Header */}
        <header className="flex items-center justify-between gap-4 px-5 sm:px-7 py-4 border-b border-[#E2DDD3] bg-[#F5F1E9]">
          <div className="min-w-0">
            <h2
              id="exhibition-modal-title"
              className="text-xl sm:text-2xl font-editorial font-medium tracking-tight text-[#1C1917] truncate"
            >
              Meadow Exhibition
            </h2>
            <p className="text-xs text-[#57534E] mt-0.5">
              {exhibition.artworks.length} {exhibition.artworks.length === 1 ? 'artwork' : 'artworks'} installed
              <span aria-hidden="true"> · </span>
              Open-Air Grassland Gallery
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close configuration"
            className="w-10 h-10 flex items-center justify-center rounded-lg text-[#44403C] hover:text-[#1C1917] hover:bg-[#E7E1D5] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Sub-navigation Tabs (hidden while editing individual artwork) */}
        {!editingArtwork && (
          <nav
            aria-label="Configuration sections"
            className="flex items-center gap-1 sm:gap-2 px-3 sm:px-7 pt-3 pb-2 border-b border-[#E2DDD3] overflow-x-auto"
          >
            {(
              [
                { id: 'exhibition', label: 'Exhibition' },
                { id: 'quality', label: 'Quality' },
                { id: 'controls', label: 'Controls & API' },
              ] as Array<{ id: ModalTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-[#2F4528] text-[#FAF8F4]'
                    : 'text-[#57534E] hover:text-[#1C1917] hover:bg-[#EFEAE0]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}

        {/* Main Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto gallery-scroll p-5 sm:p-7">
          {editingArtwork ? (
            <ArtworkEditor
              artwork={editingArtwork}
              onCancel={() => setEditingId(null)}
              onSave={async (id, patch) => {
                await exhibitionStore.updateArtwork(id, patch);
                setEditingId(null);
                setStatusMessage(`Updated "${patch.title}" in the exhibition.`);
              }}
            />
          ) : activeTab === 'exhibition' ? (
            <div className="space-y-6">
              {/* Upload Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex flex-col sm:flex-row items-center justify-between gap-4 p-5 rounded-lg border border-dashed transition-colors ${
                  isDragging
                    ? 'border-[#2F4528] bg-[#E8EDE4]'
                    : 'border-[#CBC4B6] bg-[#F5F1E9]'
                }`}
              >
                <div className="flex items-center gap-4 text-center sm:text-left">
                  <div className="w-11 h-11 rounded-lg bg-[#EAE4D7] flex items-center justify-center text-[#2F4528] shrink-0 hidden sm:flex">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-[#1C1917]">
                      Drag and drop paintings or photographs here
                    </p>
                    <p className="text-xs text-[#57534E] mt-0.5">
                      Supports single or batch uploads (JPEG, PNG, WebP). Each image creates a scaled wooden easel in the meadow.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      handleFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleReplaceFileChange}
                  />
                  <button
                    type="button"
                    disabled={exhibition.isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-[#FAF8F4] bg-[#2F4528] hover:bg-[#24371E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <ImagePlus className="w-4 h-4" />
                    {exhibition.isBusy ? 'Processing...' : 'Upload Artworks'}
                  </button>
                </div>
              </div>

              {statusMessage && (
                <div className="flex items-center justify-between px-4 py-2.5 text-xs bg-[#EFEAE0] border border-[#DDD7CB] rounded-md text-[#292524]">
                  <span>{statusMessage}</span>
                  <button
                    type="button"
                    onClick={() => setStatusMessage(null)}
                    className="text-[#57534E] hover:text-[#1C1917] ml-4"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Collection Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <h3 className="text-base font-editorial font-medium text-[#1C1917]">
                  Installed Works
                </h3>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => exhibitionStore.restoreSampleCollection()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#44403C] border border-[#D8D2C7] rounded-md hover:bg-[#EFEAE0] transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Restore Samples
                  </button>
                  {exhibition.artworks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        exhibitionStore.clearAll();
                        setStatusMessage('Cleared all artworks. Walk through the empty grassland or upload new works.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#7F1D1D] border border-[#E5C9C9] rounded-md hover:bg-[#FAF0F0] transition-colors whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              {/* Artworks Grid */}
              {exhibition.artworks.length === 0 ? (
                <div className="py-12 text-center border border-[#E2DDD3] rounded-lg bg-[#F5F1E9]">
                  <p className="text-sm font-medium text-[#292524]">
                    No artworks currently placed in the grassland
                  </p>
                  <p className="text-xs text-[#57534E] mt-1 max-w-md mx-auto">
                    Upload your own paintings or photographs above, or restore the sample collection to populate wooden easels across the meadow.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {exhibition.artworks.map((art) => (
                    <article
                      key={art.id}
                      className="flex flex-col bg-white border border-[#E2DDD3] rounded-lg overflow-hidden"
                    >
                      <div className="aspect-[4/3] bg-[#EAE5DC] overflow-hidden flex items-center justify-center">
                        {art.thumbnailUrl ? (
                          <img
                            src={art.thumbnailUrl}
                            alt={art.title}
                            className="w-full h-full object-contain p-2"
                          />
                        ) : (
                          <span className="text-xs text-[#78716C]">Preparing preview</span>
                        )}
                      </div>

                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-medium text-[#1C1917] truncate">
                            {art.title}
                          </h4>
                          <p className="text-xs text-[#57534E] truncate mt-0.5">
                            {art.artist}
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono-tabular">
                              {art.edit.widthCm} × {art.edit.heightCm} cm
                            </span>
                            <span aria-hidden="true"> · </span>
                            {art.edit.medium === 'canvas' ? 'Canvas' : 'Print'}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F0ECE4]">
                          <button
                            type="button"
                            onClick={() => setEditingId(art.id)}
                            aria-label={`Edit ${art.title}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#EFEAE0] rounded transition-colors whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleReplaceClick(art.id)}
                              aria-label={`Replace image for ${art.title}`}
                              className="px-2.5 py-1.5 text-xs font-medium text-[#57534E] hover:text-[#1C1917] hover:bg-[#EFEAE0] rounded transition-colors whitespace-nowrap"
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={() => exhibitionStore.removeArtwork(art.id)}
                              aria-label={`Remove ${art.title}`}
                              className="px-2.5 py-1.5 text-xs font-medium text-[#7F1D1D] hover:bg-[#FAF0F0] rounded transition-colors whitespace-nowrap"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'quality' ? (
            <div className="space-y-6">
              <div>
                <h3 className="text-base font-editorial font-medium text-[#1C1917] mb-3">
                  Rendering Quality Profile
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {QUALITY_PROFILES.map((p) => {
                    const selected = currentMode === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          exhibitionStore.setQualitySettings({
                            mode: p.id,
                            manualOverrides: undefined,
                          })
                        }
                        className={`text-left p-4 rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[#2F4528] text-[#FAF8F4] border-[#2F4528]'
                            : 'bg-white text-[#1C1917] border-[#E2DDD3] hover:bg-[#F5F1E9]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium">{p.title}</span>
                          {p.id === 'automatic' && metrics && (
                            <span
                              className={`text-[11px] font-mono-tabular ${
                                selected ? 'text-[#DCE5D8]' : 'text-[#57534E]'
                              }`}
                            >
                              Active: {metrics.activeTier}
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-xs mt-1.5 leading-relaxed ${
                            selected ? 'text-[#E7ECE4]' : 'text-[#57534E]'
                          }`}
                        >
                          {p.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fine-Grained Manual Parameters */}
              <div className="p-4 sm:p-5 bg-white border border-[#E2DDD3] rounded-lg space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-medium text-[#1C1917]">
                    Parameter Fine-Tuning
                  </h4>
                  <span className="text-xs text-[#57534E]">
                    Adjusting switches to manual control while preserving artwork sharpness
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex justify-between text-xs text-[#57534E] mb-1">
                      <label htmlFor="q-scale">Internal Resolution Scale</label>
                      <span className="font-mono-tabular">
                        {Math.round(effectiveParams.renderScale * 100)}%
                      </span>
                    </div>
                    <input
                      id="q-scale"
                      type="range"
                      min="0.6"
                      max="1.0"
                      step="0.05"
                      value={effectiveParams.renderScale}
                      onChange={(e) =>
                        updateManualOverride({ renderScale: parseFloat(e.target.value) })
                      }
                      className="w-full accent-[#2F4528]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs text-[#57534E] mb-1">
                      <label htmlFor="q-grass">Grass Blade Budget</label>
                      <span className="font-mono-tabular">
                        {effectiveParams.grassCount.toLocaleString()}
                      </span>
                    </div>
                    <input
                      id="q-grass"
                      type="range"
                      min="36000"
                      max="220000"
                      step="8000"
                      value={effectiveParams.grassCount}
                      onChange={(e) =>
                        updateManualOverride({ grassCount: parseInt(e.target.value, 10) })
                      }
                      className="w-full accent-[#2F4528]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs text-[#57534E] mb-1">
                      <label htmlFor="q-radius">Grass Draw Radius</label>
                      <span className="font-mono-tabular">{effectiveParams.grassRadius} m</span>
                    </div>
                    <input
                      id="q-radius"
                      type="range"
                      min="70"
                      max="165"
                      step="5"
                      value={effectiveParams.grassRadius}
                      onChange={(e) =>
                        updateManualOverride({ grassRadius: parseInt(e.target.value, 10) })
                      }
                      className="w-full accent-[#2F4528]"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <label htmlFor="q-shadows" className="text-xs font-medium text-[#44403C]">
                      Soft Sunlight Shadows
                    </label>
                    <input
                      id="q-shadows"
                      type="checkbox"
                      checked={effectiveParams.enableShadows}
                      onChange={(e) =>
                        updateManualOverride({ enableShadows: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#2F4528]"
                    />
                  </div>
                </div>
              </div>

              {/* Measured Frame Distribution (inside modal only) */}
              {metrics && (
                <div className="p-4 sm:p-5 bg-[#F5F1E9] border border-[#E2DDD3] rounded-lg">
                  <h4 className="text-sm font-medium text-[#1C1917] mb-3">
                    Live Frame-Time Instrumentation
                  </h4>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <dt className="text-[#57534E]">Average FPS</dt>
                      <dd className="font-mono-tabular text-sm font-medium text-[#1C1917] mt-0.5">
                        {metrics.fps} fps
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#57534E]">Median / P95</dt>
                      <dd className="font-mono-tabular text-sm font-medium text-[#1C1917] mt-0.5">
                        {metrics.medianFrameMs} / {metrics.p95FrameMs} ms
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#57534E]">1% Low / Max</dt>
                      <dd className="font-mono-tabular text-sm font-medium text-[#1C1917] mt-0.5">
                        {metrics.onePercentLowFps} fps / {metrics.maxFrameMs} ms
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#57534E]">Draw Calls / Buffer</dt>
                      <dd className="font-mono-tabular text-sm font-medium text-[#1C1917] mt-0.5">
                        {metrics.drawCalls} · {metrics.resolutionWidth}×{metrics.resolutionHeight}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <section className="p-5 bg-white border border-[#E2DDD3] rounded-lg space-y-2.5">
                  <h3 className="text-base font-editorial font-medium text-[#1C1917]">
                    Desktop Navigation
                  </h3>
                  <ul className="space-y-2 text-sm text-[#44403C]">
                    <li>
                      <strong className="font-medium text-[#1C1917]">Walk:</strong> W, A, S, D or Arrow keys
                    </li>
                    <li>
                      <strong className="font-medium text-[#1C1917]">Brisk Pace:</strong> Hold Shift while walking
                    </li>
                    <li>
                      <strong className="font-medium text-[#1C1917]">Look Around:</strong> Click the meadow to engage pointer lock, or click and drag
                    </li>
                    <li>
                      <strong className="font-medium text-[#1C1917]">Release Cursor:</strong> Press Escape anytime
                    </li>
                  </ul>
                </section>

                <section className="p-5 bg-white border border-[#E2DDD3] rounded-lg space-y-2.5">
                  <h3 className="text-base font-editorial font-medium text-[#1C1917]">
                    Mobile & Tablet Touch
                  </h3>
                  <ul className="space-y-2 text-sm text-[#44403C]">
                    <li>
                      <strong className="font-medium text-[#1C1917]">Move:</strong> Touch and slide on the left half of the screen
                    </li>
                    <li>
                      <strong className="font-medium text-[#1C1917]">Look Around:</strong> Touch and slide on the right half of the screen
                    </li>
                    <li>
                      <strong className="font-medium text-[#1C1917]">Multi-Touch:</strong> Walk and turn simultaneously in portrait or landscape
                    </li>
                  </ul>
                </section>
              </div>

              <section className="p-5 bg-[#F5F1E9] border border-[#E2DDD3] rounded-lg space-y-2">
                <h3 className="text-base font-editorial font-medium text-[#1C1917]">
                  External Application Integration
                </h3>
                <p className="text-xs text-[#57534E] leading-relaxed">
                  The exhibition data layer (<code className="font-mono-tabular">exhibitionStore</code>) is isolated from the 3D WebGL engine. Host applications can push artworks directly from a backend API without modifying scene code:
                </p>
                <pre className="p-3 bg-white border border-[#E2DDD3] rounded-md text-xs font-mono-tabular text-[#292524] overflow-x-auto">
{`import { exhibitionStore } from './services/exhibitionStore';

await exhibitionStore.importExternalArtworks([
  {
    id: 'catalog-104',
    title: 'Autumn Field Study',
    artist: 'Studio Archive',
    imageUrl: '/api/artworks/104/image',
    widthCm: 120,
    heightCm: 80,
    medium: 'canvas',
  },
]);`}
                </pre>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
