import { useCallback, useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { ConfigurationModal } from './components/ConfigurationModal';
import { DeveloperDiagnosticsPanel } from './components/DeveloperDiagnosticsPanel';
import { GalleryEngine } from './engine/GalleryEngine';
import { DEFAULT_VEGETATION_DIAGNOSTICS } from './engine/grassSystem';
import { exhibitionStore, type ExhibitionState } from './services/exhibitionStore';
import type {
  PerformanceMetrics,
  VegetationDiagnosticsConfig,
  VegetationStats,
} from './types/exhibition';

function hasDiagnosticsQueryParam(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('diagnostics') === '1';
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GalleryEngine | null>(null);
  const modalOpenRef = useRef(false);
  const diagOpenRef = useRef(hasDiagnosticsQueryParam());

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState<boolean>(() => hasDiagnosticsQueryParam());
  const [diagnostics, setDiagnostics] = useState<VegetationDiagnosticsConfig>(() => ({
    ...DEFAULT_VEGETATION_DIAGNOSTICS,
  }));
  const [vegetationStats, setVegetationStats] = useState<VegetationStats | null>(null);
  const [activeStressTarget, setActiveStressTarget] = useState<number | null>(null);
  const [environmentInfo, setEnvironmentInfo] = useState<{
    isSoftwareGl: boolean;
    rendererString: string;
  }>({ isSoftwareGl: false, rendererString: '' });
  const [contextLost, setContextLost] = useState(false);
  const [exhibition, setExhibition] = useState<ExhibitionState>(() =>
    exhibitionStore.getState(),
  );
  const [metrics, setMetrics] = useState<PerformanceMetrics | null>(null);

  useEffect(() => {
    modalOpenRef.current = isModalOpen;
    engineRef.current?.setNavigationEnabled(!isModalOpen);
    if (isModalOpen && engineRef.current) {
      setMetrics(engineRef.current.getMetrics());
    }
  }, [isModalOpen]);

  useEffect(() => {
    diagOpenRef.current = showDiagnostics;
    if (showDiagnostics && engineRef.current) {
      setMetrics(engineRef.current.getMetrics());
      setVegetationStats(engineRef.current.getVegetationStats());
      setDiagnostics(engineRef.current.getDiagnostics());
      setEnvironmentInfo(engineRef.current.getEnvironmentInfo());
    }
  }, [showDiagnostics]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === 'KeyD') {
        e.preventDefault();
        setShowDiagnostics((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const unsubscribe = exhibitionStore.subscribe((state) => {
      setExhibition(state);
    });

    const mountEl = canvasMountRef.current;
    if (!mountEl) return unsubscribe;

    const engine = new GalleryEngine(mountEl, {
      onContextLost: (lost) => setContextLost(lost),
      onMetricsUpdate: (nextMetrics) => {
        if (modalOpenRef.current || diagOpenRef.current) {
          setMetrics(nextMetrics);
        }
      },
      onVegetationStatsUpdate: (nextStats) => {
        if (diagOpenRef.current) {
          setVegetationStats(nextStats);
        }
      },
      onDiagnosticsUpdate: (nextDiag) => {
        setDiagnostics(nextDiag);
      },
    });
    engineRef.current = engine;
    setEnvironmentInfo(engine.getEnvironmentInfo());

    return () => {
      unsubscribe();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleUpdateDiagnostics = useCallback((patch: Partial<VegetationDiagnosticsConfig>) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setDiagnostics(patch);
    setDiagnostics(engine.getDiagnostics());
  }, []);

  const handleResetDiagnostics = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setDiagnostics({ ...DEFAULT_VEGETATION_DIAGNOSTICS });
    engine.setStressTestTargetBlades(null);
    setActiveStressTarget(null);
    setDiagnostics(engine.getDiagnostics());
  }, []);

  const handleSetStressTest = useCallback((targetBlades: number | null) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setStressTestTargetBlades(targetBlades);
    setActiveStressTarget(targetBlades);
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#dfe6e3]">
      {/* Dedicated isolated WebGL canvas container */}
      <div
        ref={canvasMountRef}
        className="w-full h-full"
        aria-label="Interactive 3D open-air meadow art gallery"
      />

      {/* Only one persistent interface button: discreet settings icon */}
      <button
        type="button"
        onClick={() => setIsModalOpen(true)}
        aria-label="Exhibition settings"
        title="Exhibition settings"
        className="fixed top-4 right-4 z-20 w-11 h-11 flex items-center justify-center rounded-full bg-[#FAF8F4]/90 text-[#292524] border border-[#1C1917]/15 shadow-sm hover:bg-[#FAF8F4] hover:text-[#1C1917] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F4528] transition-colors"
      >
        <Settings className="w-5 h-5" />
      </button>

      {/* Hidden developer-only vegetation & terrain diagnostics */}
      {showDiagnostics && (
        <DeveloperDiagnosticsPanel
          diagnostics={diagnostics}
          stats={vegetationStats}
          metrics={metrics}
          environmentInfo={environmentInfo}
          activeStressTarget={activeStressTarget}
          onUpdate={handleUpdateDiagnostics}
          onReset={handleResetDiagnostics}
          onSetStressTest={handleSetStressTest}
          onClose={() => setShowDiagnostics(false)}
        />
      )}

      {/* Graceful WebGL context-lost recovery notice */}
      {contextLost && (
        <div
          role="alert"
          className="fixed inset-0 z-40 flex items-center justify-center bg-[#FAF8F4]/95 p-6 text-center"
        >
          <div className="max-w-md space-y-2">
            <h2 className="text-xl font-editorial font-medium text-[#1C1917]">
              Restoring Graphics Context
            </h2>
            <p className="text-sm text-[#57534E]">
              Your browser temporarily suspended the 3D rendering context. Waiting for automatic recovery, or reload the page if needed.
            </p>
          </div>
        </div>
      )}

      {/* Single unified configuration modal */}
      <ConfigurationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        exhibition={exhibition}
        metrics={metrics}
      />
    </main>
  );
}
