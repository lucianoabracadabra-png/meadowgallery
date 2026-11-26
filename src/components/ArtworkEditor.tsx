import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock, RotateCcw, RotateCw, Unlock } from 'lucide-react';
import {
  MAX_DIMENSION_CM,
  MIN_DIMENSION_CM,
  synchronizeEditSettings,
} from '../core/artworkGeometry';
import type {
  AspectPreset,
  ArtworkEditSettings,
  ArtworkMedium,
  ArtworkOrientation,
  ArtworkRecord,
} from '../types/exhibition';

interface ArtworkEditorProps {
  artwork: ArtworkRecord;
  onSave: (
    id: string,
    patch: { title: string; artist: string; editPatch: ArtworkEditSettings },
  ) => Promise<void>;
  onCancel: () => void;
}

const PRESET_LIST: Array<{ id: AspectPreset; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '1:1', label: '1:1' },
  { id: '3:2', label: '3:2' },
  { id: '4:3', label: '4:3' },
  { id: '5:4', label: '5:4' },
  { id: '16:9', label: '16:9' },
  { id: '21:9', label: '21:9' },
  { id: 'custom', label: 'Custom' },
];

export const ArtworkEditor: React.FC<ArtworkEditorProps> = ({
  artwork,
  onSave,
  onCancel,
}) => {
  const [title, setTitle] = useState(artwork.title);
  const [artist, setArtist] = useState(artwork.artist);
  const [edit, setEdit] = useState<ArtworkEditSettings>(() => ({ ...artwork.edit }));
  const [widthInput, setWidthInput] = useState(String(artwork.edit.widthCm));
  const [heightInput, setHeightInput] = useState(String(artwork.edit.heightCm));
  const [saving, setSaving] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [imgLoaded, setImgLoaded] = useState(false);

  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  useEffect(() => {
    setImgLoaded(false);
    if (!artwork.sourceUrl) return;
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      setImgLoaded(true);
    };
    img.src = artwork.sourceUrl;
  }, [artwork.sourceUrl]);

  // Draw live non-destructive crop preview
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img || !imgLoaded) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const boxW = canvas.width;
    const boxH = canvas.height;
    ctx.clearRect(0, 0, boxW, boxH);
    ctx.fillStyle = '#EAE5DC';
    ctx.fillRect(0, 0, boxW, boxH);

    // Compute rotated intermediate preview
    const rad = (edit.rotationDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const nw = artwork.naturalWidth;
    const nh = artwork.naturalHeight;
    const rotW = nw * cos + nh * sin;
    const rotH = nw * sin + nh * cos;

    const cropW = edit.crop.width * rotW;
    const cropH = edit.crop.height * rotH;
    const cropAspect = cropW / Math.max(1, cropH);

    // Fit cropped frame nicely inside preview box with margin
    const maxW = boxW - 36;
    const maxH = boxH - 36;
    let drawW = maxW;
    let drawH = drawW / cropAspect;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * cropAspect;
    }

    const frameX = (boxW - drawW) / 2;
    const frameY = (boxH - drawH) / 2;

    // Render cropped region onto canvas
    ctx.save();
    ctx.beginPath();
    ctx.rect(frameX, frameY, drawW, drawH);
    ctx.clip();

    const scaleToPreview = drawW / cropW;
    const cropCenterX = (edit.crop.x + edit.crop.width * 0.5) * rotW;
    const cropCenterY = (edit.crop.y + edit.crop.height * 0.5) * rotH;

    ctx.translate(
      frameX + drawW * 0.5 - (cropCenterX - rotW * 0.5) * scaleToPreview,
      frameY + drawH * 0.5 - (cropCenterY - rotH * 0.5) * scaleToPreview,
    );
    ctx.rotate(rad);
    ctx.drawImage(
      img,
      (-nw * scaleToPreview) / 2,
      (-nh * scaleToPreview) / 2,
      nw * scaleToPreview,
      nh * scaleToPreview,
    );
    ctx.restore();

    // Subtle hairline gallery mat border
    ctx.strokeStyle = 'rgba(28, 25, 23, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(frameX, frameY, drawW, drawH);
  }, [edit, imgLoaded, artwork.naturalWidth, artwork.naturalHeight]);

  const applyEditPatch = (patch: Partial<ArtworkEditSettings>) => {
    setEdit((prev) => {
      const next = synchronizeEditSettings(
        prev,
        patch,
        artwork.naturalWidth,
        artwork.naturalHeight,
      );
      setWidthInput(String(next.widthCm));
      setHeightInput(String(next.heightCm));
      return next;
    });
  };

  const handleWidthBlur = () => {
    const parsed = parseFloat(widthInput);
    if (!Number.isFinite(parsed)) {
      setWidthInput(String(edit.widthCm));
      return;
    }
    applyEditPatch({ widthCm: parsed });
  };

  const handleHeightBlur = () => {
    const parsed = parseFloat(heightInput);
    if (!Number.isFinite(parsed)) {
      setHeightInput(String(edit.heightCm));
      return;
    }
    applyEditPatch({ heightCm: parsed });
  };

  const handleReset = () => {
    applyEditPatch({
      aspectPreset: 'original',
      zoom: 1,
      panX: 0,
      panY: 0,
      rotationDeg: 0,
      lockAspect: true,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    const sensitivity = 0.006 / Math.max(1, edit.zoom * 0.5);
    applyEditPatch({
      panX: edit.panX - dx * sensitivity,
      panY: edit.panY - dy * sensitivity,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let finalEdit = edit;
    const parsedW = parseFloat(widthInput);
    const parsedH = parseFloat(heightInput);
    if (Number.isFinite(parsedW) && Math.abs(parsedW - finalEdit.widthCm) > 0.01) {
      finalEdit = synchronizeEditSettings(
        finalEdit,
        { widthCm: parsedW },
        artwork.naturalWidth,
        artwork.naturalHeight,
      );
    } else if (Number.isFinite(parsedH) && Math.abs(parsedH - finalEdit.heightCm) > 0.01) {
      finalEdit = synchronizeEditSettings(
        finalEdit,
        { heightCm: parsedH },
        artwork.naturalWidth,
        artwork.naturalHeight,
      );
    }

    setSaving(true);
    try {
      await onSave(artwork.id, {
        title: title.trim() || 'Untitled Study',
        artist: artist.trim() || 'Exhibition Artist',
        editPatch: finalEdit,
      });
    } finally {
      setSaving(false);
    }
  };

  const isSquare = edit.aspectPreset === '1:1';

  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#E2DDD3]">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-[#44403C] hover:text-[#1C1917] rounded-md hover:bg-[#EFEAE0] transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Exhibition
        </button>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="px-3.5 py-2 text-sm font-medium text-[#57534E] hover:text-[#1C1917] border border-[#D8D2C7] rounded-md hover:bg-[#EFEAE0] transition-colors whitespace-nowrap shrink-0"
          >
            Reset Edits
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-medium text-[#FAF8F4] bg-[#2F4528] hover:bg-[#24371E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {saving ? 'Applying...' : 'Apply Changes'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-5 overflow-y-auto gallery-scroll pr-1">
        {/* Live Crop & Framing Canvas */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          <div className="bg-[#EFEAE0] border border-[#E2DDD3] rounded-lg overflow-hidden">
            <canvas
              ref={previewCanvasRef}
              width={640}
              height={460}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              aria-label="Interactive artwork crop preview. Drag to reposition."
              className="w-full h-auto block cursor-grab active:cursor-grabbing touch-none"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] font-mono-tabular">
            <span>Drag preview to pan</span>
            <span>
              {(edit.widthCm / 100).toFixed(2)} m × {(edit.heightCm / 100).toFixed(2)} m in gallery
              <span aria-hidden="true"> · </span>
              Source {artwork.naturalWidth} × {artwork.naturalHeight} px
            </span>
          </div>
        </div>

        {/* Non-destructive Edit Controls */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="art-title-input" className="block text-xs font-medium text-[#57534E] mb-1">
                Artwork Title
              </label>
              <input
                id="art-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#D8D2C7] rounded-md text-[#1C1917] focus:outline-none focus:border-[#2F4528]"
              />
            </div>
            <div>
              <label htmlFor="art-artist-input" className="block text-xs font-medium text-[#57534E] mb-1">
                Artist / Attribution
              </label>
              <input
                id="art-artist-input"
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#D8D2C7] rounded-md text-[#1C1917] focus:outline-none focus:border-[#2F4528]"
              />
            </div>
          </div>

          {/* Medium */}
          <div>
            <span className="block text-xs font-medium text-[#57534E] mb-1.5">
              Presentation Medium
            </span>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#EFEAE0] rounded-lg">
              {(['canvas', 'photo'] as ArtworkMedium[]).map((med) => (
                <button
                  key={med}
                  type="button"
                  onClick={() => applyEditPatch({ medium: med })}
                  className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    edit.medium === med
                      ? 'bg-white text-[#1C1917] shadow-xs'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {med === 'canvas' ? 'Stretched Canvas' : 'Photographic Print'}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio Presets */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-[#57534E]">Aspect Ratio Preset</span>
              <div className="flex items-center gap-1 p-0.5 bg-[#EFEAE0] rounded-md">
                {(['landscape', 'portrait'] as ArtworkOrientation[]).map((orient) => (
                  <button
                    key={orient}
                    type="button"
                    disabled={isSquare}
                    onClick={() => applyEditPatch({ orientation: orient })}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors capitalize whitespace-nowrap ${
                      edit.orientation === orient && !isSquare
                        ? 'bg-white text-[#1C1917] shadow-xs'
                        : 'text-[#57534E] hover:text-[#1C1917] disabled:opacity-40'
                    }`}
                  >
                    {orient}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {PRESET_LIST.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyEditPatch({ aspectPreset: preset.id })}
                  className={`px-2.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                    edit.aspectPreset === preset.id
                      ? 'bg-[#2F4528] text-[#FAF8F4] border-[#2F4528]'
                      : 'bg-white text-[#44403C] border-[#D8D2C7] hover:bg-[#F5F2EB]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Physical Dimensions in cm */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-[#57534E]">
                Physical Dimensions (cm)
              </span>
              <button
                type="button"
                onClick={() => applyEditPatch({ lockAspect: !edit.lockAspect })}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2F4528] hover:underline"
              >
                {edit.lockAspect ? (
                  <>
                    <Lock className="w-3.5 h-3.5" /> Aspect Locked
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> Free Dimensions
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="dim-width-cm" className="block text-[11px] text-[#78716C] mb-1">
                  Width (cm)
                </label>
                <input
                  id="dim-width-cm"
                  type="number"
                  min={MIN_DIMENSION_CM}
                  max={MAX_DIMENSION_CM}
                  step="any"
                  value={widthInput}
                  onChange={(e) => setWidthInput(e.target.value)}
                  onBlur={handleWidthBlur}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleWidthBlur())}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-[#D8D2C7] rounded-md text-[#1C1917] focus:outline-none focus:border-[#2F4528]"
                />
              </div>
              <div>
                <label htmlFor="dim-height-cm" className="block text-[11px] text-[#78716C] mb-1">
                  Height (cm)
                </label>
                <input
                  id="dim-height-cm"
                  type="number"
                  min={MIN_DIMENSION_CM}
                  max={MAX_DIMENSION_CM}
                  step="any"
                  value={heightInput}
                  onChange={(e) => setHeightInput(e.target.value)}
                  onBlur={handleHeightBlur}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleHeightBlur())}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-[#D8D2C7] rounded-md text-[#1C1917] focus:outline-none focus:border-[#2F4528]"
                />
              </div>
            </div>
          </div>

          {/* Zoom, Pan & Rotation */}
          <div className="space-y-3 pt-1 border-t border-[#E2DDD3]">
            <div>
              <div className="flex justify-between text-xs text-[#57534E] mb-1">
                <label htmlFor="zoom-slider">Zoom</label>
                <span className="font-mono-tabular">{edit.zoom.toFixed(2)}×</span>
              </div>
              <input
                id="zoom-slider"
                type="range"
                min="1"
                max="4"
                step="0.02"
                value={edit.zoom}
                onChange={(e) => applyEditPatch({ zoom: parseFloat(e.target.value) })}
                className="w-full accent-[#2F4528]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex justify-between text-xs text-[#57534E] mb-1">
                  <label htmlFor="panx-slider">Horizontal</label>
                  <span className="font-mono-tabular">{Math.round(edit.panX * 100)}%</span>
                </div>
                <input
                  id="panx-slider"
                  type="range"
                  min="-1"
                  max="1"
                  step="0.02"
                  value={edit.panX}
                  onChange={(e) => applyEditPatch({ panX: parseFloat(e.target.value) })}
                  className="w-full accent-[#2F4528]"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs text-[#57534E] mb-1">
                  <label htmlFor="pany-slider">Vertical</label>
                  <span className="font-mono-tabular">{Math.round(edit.panY * 100)}%</span>
                </div>
                <input
                  id="pany-slider"
                  type="range"
                  min="-1"
                  max="1"
                  step="0.02"
                  value={edit.panY}
                  onChange={(e) => applyEditPatch({ panY: parseFloat(e.target.value) })}
                  className="w-full accent-[#2F4528]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#57534E] mb-1">
                <label htmlFor="rotate-slider">Rotation</label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Rotate 90 degrees left"
                    onClick={() => {
                      const next = ((edit.rotationDeg - 90 + 180) % 360) - 180;
                      applyEditPatch({ rotationDeg: next });
                    }}
                    className="p-1.5 rounded border border-[#D8D2C7] bg-white hover:bg-[#EFEAE0]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono-tabular w-12 text-center">
                    {Math.round(edit.rotationDeg)}°
                  </span>
                  <button
                    type="button"
                    aria-label="Rotate 90 degrees right"
                    onClick={() => {
                      const next = ((edit.rotationDeg + 90 + 180) % 360) - 180;
                      applyEditPatch({ rotationDeg: next });
                    }}
                    className="p-1.5 rounded border border-[#D8D2C7] bg-white hover:bg-[#EFEAE0]"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <input
                id="rotate-slider"
                type="range"
                min="-180"
                max="180"
                step="1"
                value={edit.rotationDeg}
                onChange={(e) => applyEditPatch({ rotationDeg: parseFloat(e.target.value) })}
                className="w-full accent-[#2F4528]"
              />
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};
