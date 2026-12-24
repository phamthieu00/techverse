import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BrowserRouter, useLocation, useNavigate } from 'react-router';
import type { Building } from '@techverse/domain-contracts';
import { detectLocale, LocaleProvider, useT, type Locale } from '@techverse/i18n';
import {
  completeMission,
  domainMastery,
  isBuildingComplete,
  missionStatus,
  startMission,
  useProgress,
  useReducedMotionPreference,
  type SyncClient,
} from '@techverse/learning-engine';
import { WorldMap, type MissionRoute, type SiteTone, type WorldMapHandle } from '@techverse/world-map';
import { Boundary } from './components/Boundary';
import { DomainPanel } from './components/DomainPanel';
import { TopBar, Welcome, ZoomControls } from './components/Hud';
import { MissionsPanel } from './components/MissionsPanel';
import { BridgeCard, NotFound, PlannedCard } from './components/Overlays';
import { SearchPalette } from './components/SearchPalette';
import { SettingsDialog } from './components/SettingsDialog';
import { drivers, registry } from './registry';
import { parseRoute, paths } from './route';
import { buildSearchIndex, type SearchEntry } from './search';
import { TEXT } from './text';

const BuildingShell = lazy(() => import('./BuildingView'));
const SEARCH_INDEX = buildSearchIndex(registry);
const BRIDGES = registry.bridges();
const FLAGSHIP = registry.missions[0];

type DialogName = 'search' | 'missions' | 'settings' | null;

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
/** Viewport size as a stable string snapshot, so the map can leave room for the side panel. */
function useViewport(): { width: number; height: number } {
  const snapshot = useSyncExternalStore(
    subscribeResize,
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => '1280x800',
  );
  const [width = 1280, height = 800] = snapshot.split('x').map(Number);
  return { width, height };
}

function Shell({ sync }: { sync: SyncClient | null }) {
  const t = useT();
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotionPreference();
  const units = useProgress((state) => state.units);
  const missionRecords = useProgress((state) => state.missions);
  const activeMissionId = useProgress((state) => state.activeMissionId);
  const setActiveMission = useProgress((state) => state.setActiveMission);
  const map = useRef<WorldMapHandle>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [bridgeId, setBridgeId] = useState<string | null>(null);
  const viewport = useViewport();
  const wide = viewport.width >= 768;

  // --- Where are we? -----------------------------------------------------------------------
  const route = parseRoute(location.pathname);
  const domain = route?.domainId ? registry.domain(route.domainId) : undefined;
  const place = domain && route?.buildingId ? registry.building(domain.id, route.buildingId) : undefined;
  const building: Building | undefined = place?.building;
  const unitId = building && route?.unitSlug ? `${domain?.id}.${building.id}.${route.unitSlug}` : undefined;
  const invalid =
    route === null ||
    (route.domainId !== null && !domain) ||
    (route.buildingId !== null && !building) ||
    (unitId !== undefined && !building?.units.some((unit) => unit.id === unitId));
  const inside = !invalid && building?.status === 'open';
  const bridge = BRIDGES.find((candidate) => candidate.id === bridgeId) ?? null;

  useEffect(() => {
    const unitTitle = unitId ? registry.unit(unitId)?.unit.title : undefined;
    const label = unitTitle ?? building?.name ?? domain?.name;
    document.title = label ? `${t(label)} · ${t(TEXT.brand)}` : `${t(TEXT.brand)} — ${t(TEXT.motto)}`;
  }, [t, unitId, building, domain]);

  // --- Navigation --------------------------------------------------------------------------
  const go = useCallback((path: string) => void navigate(path), [navigate]);
  const closeDialog = useCallback(() => setDialog(null), []);
  const openUnit = useCallback(
    (id: string) => {
      setDialog(null);
      go(paths.unit(id));
    },
    [go],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName));
      if ((event.key === 'k' || event.key === 'K') && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setDialog('search');
      } else if (event.key === '/' && !typing) {
        event.preventDefault();
        setDialog('search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // --- Progress shown on the map -------------------------------------------------------------
  const progress = useMemo(() => Object.fromEntries(registry.domains.map((entry) => [entry.id, domainMastery(entry, units).value])), [units]);
  const buildingTone = useCallback(
    (_: string, site: Building): SiteTone => (site.status === 'planned' ? 'planned' : isBuildingComplete(site, units) ? 'completed' : 'open'),
    [units],
  );

  const activeMission = activeMissionId ? registry.mission(activeMissionId) : undefined;
  const activeStatus = activeMission ? missionStatus(activeMission, units) : undefined;
  const missionRoute: MissionRoute | null = activeMission && activeStatus ? { domainIds: activeMission.steps.map((step) => step.domainId), done: activeStatus.steps.map((step) => step.done) } : null;

  // A mission is derived from units; record its completion once, the first time it is seen complete.
  useEffect(() => {
    for (const mission of registry.missions) {
      if (missionRecords[mission.id]?.completedAt) continue;
      if (missionStatus(mission, units).complete) completeMission(mission.id);
    }
  }, [units, missionRecords]);

  const follow = (missionId: string | null) => {
    if (missionId && !missionRecords[missionId]) startMission(missionId);
    setActiveMission(missionId);
  };

  const pick = (entry: SearchEntry) => {
    if (entry.kind === 'mission') {
      setDialog('missions');
      return;
    }
    setDialog(null);
    go(entry.path);
  };

  // --- Layout ---------------------------------------------------------------------------------
  const panelOpen = Boolean(domain) && !invalid && !inside;
  const insets = panelOpen ? (wide ? { right: 480, top: 72 } : { bottom: Math.round(viewport.height * 0.55), top: 64 }) : { top: 64 };

  return (
    <div className="relative h-full w-full overflow-hidden">
      <WorldMap
        ref={map}
        domains={registry.domains}
        bridges={BRIDGES}
        focusedDomainId={invalid ? null : (domain?.id ?? null)}
        selectedBridgeId={bridgeId}
        progress={progress}
        buildingTone={buildingTone}
        missionRoute={missionRoute}
        insets={insets}
        reducedMotion={reducedMotion}
        hidden={inside}
        onSelectDomain={(id) => go(id ? paths.domain(id) : paths.world())}
        onEnterBuilding={(domainId, buildingId) => go(paths.building(domainId, buildingId))}
        onSelectBridge={setBridgeId}
      />

      {!inside && (
        <>
          <TopBar
            missionLabel={activeMission && activeStatus ? `${t(activeMission.title)} · ${activeStatus.done}/${activeStatus.total}` : null}
            onHome={() => go(paths.world())}
            onSearch={() => setDialog('search')}
            onMissions={() => setDialog('missions')}
            onSettings={() => setDialog('settings')}
          />

          {panelOpen && domain && (
            <aside className={wide ? 'pointer-events-none absolute bottom-4 right-4 top-20 z-20 flex w-[408px] flex-col' : 'pointer-events-none absolute inset-x-2 bottom-2 z-20 flex max-h-[52vh] flex-col'}>
              <DomainPanel
                domain={domain}
                bridges={BRIDGES.filter((candidate) => candidate.from.id === domain.id || candidate.to.id === domain.id)}
                onEnterBuilding={(id) => go(paths.building(domain.id, id))}
                onOpenUnit={(unit) => openUnit(unit.id)}
                onSelectBridge={setBridgeId}
                onClose={() => go(paths.world())}
              />
            </aside>
          )}

          {bridge && (
            <div className={`pointer-events-none absolute z-30 flex justify-center ${panelOpen && wide ? 'bottom-4 left-4' : 'inset-x-0 bottom-4'}`}>
              <BridgeCard
                bridge={bridge}
                onClose={() => setBridgeId(null)}
                onVisit={(id) => {
                  setBridgeId(null);
                  go(paths.domain(id));
                }}
              />
            </div>
          )}

          {!domain && !bridge && !invalid && FLAGSHIP && (
            // On a wide screen the card stands in the empty corner of the map, so that it covers no island.
            <div className="pointer-events-none absolute bottom-4 left-4 z-20 lg:right-16 lg:left-auto">
              <Welcome onStart={() => go(paths.domain('networking'))} onMission={() => setDialog('missions')} />
            </div>
          )}

          {(wide || !panelOpen) && (
            <div className="pointer-events-none absolute bottom-4 right-4 z-10" style={panelOpen ? { right: 440 } : undefined}>
              <ZoomControls onZoomIn={() => map.current?.zoomIn()} onZoomOut={() => map.current?.zoomOut()} onReset={() => go(paths.world())} />
            </div>
          )}

          {invalid && <NotFound onHome={() => go(paths.world())} />}
        </>
      )}

      {inside && domain && building && (
        <div className="absolute inset-0 z-40 overflow-hidden bg-night-950">
          <Boundary key={building.id}>
            <Suspense fallback={<p className="p-8 text-sm text-ink-mute">…</p>}>
              <BuildingShell
                domain={domain}
                building={building}
                {...(unitId ? { unitId } : {})}
                onSelectUnit={(unit) => go(paths.unit(unit.id))}
                onExit={() => go(paths.domain(domain.id))}
                drivers={drivers}
                reducedMotion={reducedMotion}
              />
            </Suspense>
          </Boundary>
        </div>
      )}

      {!invalid && domain && building?.status === 'planned' && <PlannedCard domain={domain} building={building} onClose={() => go(paths.domain(domain.id))} />}

      {dialog === 'search' && <SearchPalette index={SEARCH_INDEX} onPick={pick} onClose={closeDialog} />}
      {dialog === 'missions' && <MissionsPanel registry={registry} activeMissionId={activeMissionId} onFollow={follow} onOpenUnit={openUnit} onClose={closeDialog} />}
      {dialog === 'settings' && <SettingsDialog sync={sync} onClose={closeDialog} />}
    </div>
  );
}

const browserLocale = (): Locale => detectLocale(typeof navigator === 'undefined' ? [] : navigator.languages);

export function App({ sync }: { sync: SyncClient | null }) {
  const localeChosen = useProgress((state) => state.localeChosen);
  const saved = useProgress((state) => state.preferences.locale);
  const setLocale = useProgress((state) => state.setLocale);
  // Until the learner picks a language, follow the browser's.
  const locale = localeChosen ? saved : browserLocale();

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <LocaleProvider locale={locale} onLocaleChange={setLocale}>
      <Boundary>
        <BrowserRouter>
          <Shell sync={sync} />
        </BrowserRouter>
      </Boundary>
    </LocaleProvider>
  );
}
