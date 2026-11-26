import { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type {
  DiagnosticsOverlayMode,
  PerformanceMetrics,
  VegetationDiagnosticsConfig,
  VegetationStats,
} from '../types/exhibition';

interface DeveloperDiagnosticsPanelProps {
  diagnostics: VegetationDiagnosticsConfig;
  stats: VegetationStats | null;
  metrics: PerformanceMetrics | null;
  environmentInfo: { isSoftwareGl: boolean; rendererString: string };
  activeStressTarget: number | null;
  onUpdate: (patch: Partial<VegetationDiagnosticsConfig>) => void;
  onReset: () => void;
  onSetStressTest: (targetBlades: number | null) => void;
  onClose: () => void;
}

const OVERLAY_OPTIONS: Array<{ value: DiagnosticsOverlayMode; label: string }> = [
  { value: 'none', label: 'None (Natural PBR)' },
  { value: 'lod', label: 'LOD Bands (0-3)' },
  { value: 'density', label: 'Density / Biome' },
  { value: 'moisture', label: 'Soil Moisture' },
  { value: 'elevation', label: 'Terrain Elevation' },
  { value: 'slope', label: 'Terrain Slope' },
  { value: 'wind', label: 'Wind Field Intensity' },
  { value: 'chunks', label: 'Chunk Boundaries' },
];

const STRESS_PRESETS: Array<{ label: string; target: number | null }> = [
  { label: 'Auto', target: null },
  { label: '100k', target: 100_000 },
  { label: '250k', target: 250_000 },
  { label: '500k', target: 500_000 },
  { label: '1M', target: 1_000_000 },
  { label: '2M', target: 2_000_000 },
];

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function DeveloperDiagnosticsPanel({
  diagnostics,
  stats,
  metrics,
  environmentInfo,
  activeStressTarget,
  onUpdate,
  onReset,
  onSetStressTest,
  onClose,
}: DeveloperDiagnosticsPanelProps) {
  const historyRef = useRef<number[]>([]);
  const [sparklinePoints, setSparklinePoints] = useState('');

  useEffect(() => {
    if (!metrics) return;
    const next = [...historyRef.current, metrics.avgFrameMs].slice(-36);
    historyRef.current = next;
    const maxVal = Math.max(33, ...next);
    const w = 220;
    const h = 34;
    const pts = next
      .map((v, i) => {
        const x = next.length > 1 ? (i / (next.length - 1)) * w : w;
        const y = h - Math.min(1, v / maxVal) * (h - 4) - 2;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    setSparklinePoints(pts);
  }, [metrics]);

  return (
    <aside
      data-testid="developer-diagnostics-panel"
      aria-label="Developer vegetation and terrain diagnostics"
      className="fixed top-4 left-4 z-30 w-[336px] max-h-[calc(100vh-2rem)] overflow-y-auto rounded-lg border border-[#292524]/25 bg-[#181816]/95 text-[#F5F5F0] shadow-xl p-3.5 text-xs select-none"
    >
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10">
        <div>
          <h2 className="font-semibold text-[13px] tracking-tight text-white">
            Vegetation &amp; Terrain Diagnostics
          </h2>
          <p className="text-[10px] text-[#A8A29E]">
            Dev-only (?diagnostics=1 / Alt+Shift+D) •{' '}
            {environmentInfo.isSoftwareGl ? 'SwiftShader CPU-WebGL' : 'Hardware GPU'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onReset}
            aria-label="Reset diagnostics"
            title="Reset diagnostics"
            className="p-1.5 rounded border border-white/15 bg-white/5 hover:bg-white/15 text-[#E7E5E4]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close diagnostics"
            title="Close diagnostics"
            className="p-1.5 rounded border border-white/15 bg-white/5 hover:bg-white/15 text-[#E7E5E4]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Telemetry Summary */}
      <section className="py-2.5 border-b border-white/10 space-y-2">
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">Tier / FPS</div>
            <div className="font-mono font-semibold text-white">
              {metrics?.activeTier ?? '—'} • {metrics ? `${metrics.fps.toFixed(1)} fps` : '—'}
            </div>
          </div>
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">P95 / P99 Frame</div>
            <div className="font-mono font-semibold text-white">
              {metrics ? `${metrics.p95FrameMs.toFixed(1)} / ${metrics.p99FrameMs.toFixed(1)} ms` : '—'}
            </div>
          </div>
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">Visible / Submitted</div>
            <div className="font-mono font-semibold text-[#A3E635]">
              {stats ? `${formatCompact(stats.visibleBlades)} / ${formatCompact(stats.submittedBlades)}` : '—'}
            </div>
          </div>
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">Resident / Gen</div>
            <div className="font-mono font-semibold text-white">
              {stats ? `${formatCompact(stats.residentBlades)} / ${formatCompact(stats.totalGeneratedBlades)}` : '—'}
            </div>
          </div>
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">Chunks (Vis / Range)</div>
            <div className="font-mono font-semibold text-white">
              {stats ? `${stats.visibleChunks} / ${stats.totalChunksInRange}` : '—'}
            </div>
          </div>
          <div className="rounded bg-white/5 px-2 py-1">
            <div className="text-[#A8A29E] text-[10px]">Veg Calls / Tris</div>
            <div className="font-mono font-semibold text-white">
              {stats ? `${stats.vegetationDrawCalls} / ${formatCompact(stats.vegetationTriangles)}` : '—'}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-[10px] font-mono text-[#D6D3D1]">
          <span>
            LOD 0/1/2/3:{' '}
            {stats
              ? `${stats.lod0Chunks}/${stats.lod1Chunks}/${stats.lod2Chunks}/${stats.lod3Chunks}`
              : '—'}
          </span>
          <span>Prep: {stats ? `${stats.chunkPrepMs.toFixed(2)} ms` : '—'}</span>
        </div>

        {sparklinePoints && (
          <div className="rounded bg-black/40 border border-white/10 p-1">
            <svg width="220" height="34" className="w-full h-[34px] block" aria-hidden="true">
              <line x1="0" y1="17" x2="220" y2="17" stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
              <polyline
                fill="none"
                stroke="#A3E635"
                strokeWidth="1.5"
                points={sparklinePoints}
              />
            </svg>
          </div>
        )}
      </section>

      {/* Layer & Render Toggles */}
      <section className="py-2.5 border-b border-white/10 space-y-2">
        <div className="text-[11px] font-medium text-[#D6D3D1]">Visibility &amp; Layers</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px]">
          {(
            [
              ['showTerrain', 'Terrain Mesh'],
              ['showGrass', 'All Grass'],
              ['showGroundTextures', 'Ground PBR'],
              ['showLayerFine', 'Layer B: Understory'],
              ['showLayerMeadow', 'Layer C: Meadow'],
              ['showLayerTall', 'Layer D: Plumes'],
              ['showLayerFlowers', 'Layer E: Flowers'],
              ['wireframe', 'Wireframe'],
              ['showChunkBounds', 'Chunk Bounds'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={diagnostics[key]}
                onChange={(e) => onUpdate({ [key]: e.target.checked })}
                className="accent-[#84CC16]"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <label className="block space-y-1 pt-1">
          <span className="text-[11px] text-[#D6D3D1]">Diagnostic Heatmap Overlay</span>
          <select
            value={diagnostics.overlayMode}
            onChange={(e) => onUpdate({ overlayMode: e.target.value as DiagnosticsOverlayMode })}
            className="w-full rounded bg-[#272724] border border-white/15 px-2 py-1 text-[11px] text-white"
          >
            {OVERLAY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* Stress Test Blade Count Presets */}
      <section className="py-2.5 border-b border-white/10 space-y-1.5">
        <div className="text-[11px] font-medium text-[#D6D3D1]">Stress Test Target Blades</div>
        <div className="grid grid-cols-6 gap-1">
          {STRESS_PRESETS.map((preset) => {
            const active = activeStressTarget === preset.target;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onSetStressTest(preset.target)}
                className={`py-1 rounded text-[10px] font-mono border ${
                  active
                    ? 'bg-[#65A30D] border-[#A3E635] text-white'
                    : 'bg-white/5 border-white/15 text-[#D6D3D1] hover:bg-white/15'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Parametric Tuning Sliders */}
      <section className="pt-2.5 space-y-2">
        <div className="text-[11px] font-medium text-[#D6D3D1]">Live Vegetation &amp; Relief Controls</div>

        {(
          [
            ['densityMultiplier', 'Density Multiplier', 0.1, 2.5, 0.05],
            ['bladeHeightMultiplier', 'Blade Height', 0.4, 2.0, 0.05],
            ['bladeWidthMultiplier', 'Blade Width', 0.5, 2.0, 0.05],
            ['bladeCurvatureMultiplier', 'Blade Curvature', 0.1, 2.2, 0.05],
            ['colorVariation', 'Palette Variation', 0.0, 2.0, 0.05],
            ['windStrength', 'Wind Strength', 0.0, 2.5, 0.05],
            ['windSpeed', 'Wind Speed', 0.1, 2.5, 0.05],
            ['lodScaleMultiplier', 'LOD Radius Scale', 0.4, 2.0, 0.05],
            ['hillAmplitudeMultiplier', 'Hill Amplitude', 0.2, 1.8, 0.05],
            ['terrainFrequencyMultiplier', 'Terrain Frequency', 0.6, 1.5, 0.05],
            ['terrainMaterialVariation', 'Terrain PBR Contrast', 0.0, 2.0, 0.05],
          ] as const
        ).map(([key, label, min, max, step]) => (
          <label key={key} className="block space-y-0.5">
            <div className="flex justify-between text-[10px] text-[#D6D3D1]">
              <span>{label}</span>
              <span className="font-mono text-white">{diagnostics[key].toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={diagnostics[key]}
              onChange={(e) => onUpdate({ [key]: Number(e.target.value) })}
              className="w-full accent-[#84CC16] h-1.5"
            />
          </label>
        ))}

        <label className="block space-y-0.5">
          <div className="flex justify-between text-[10px] text-[#D6D3D1]">
            <span>Draw Distance Override</span>
            <span className="font-mono text-white">
              {diagnostics.drawDistanceOverride === null
                ? 'Auto'
                : `${Math.round(diagnostics.drawDistanceOverride)} m`}
            </span>
          </div>
          <input
            type="range"
            min={30}
            max={200}
            step={5}
            value={diagnostics.drawDistanceOverride ?? 120}
            onChange={(e) => onUpdate({ drawDistanceOverride: Number(e.target.value) })}
            className="w-full accent-[#84CC16] h-1.5"
          />
        </label>
      </section>
    </aside>
  );
}
