import { useMemo, useState } from 'react';
import type { UnitContent, UnitMeta } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { RichText, cx } from '@techverse/ui';
import { completeLesson } from './bus';
import { TEXT } from './text';
import { TraceViewer } from './TraceViewer';

export interface VisualizationViewProps {
  unit: UnitMeta;
  content: Extract<UnitContent, { kind: 'visualization' }>;
  reducedMotion: boolean;
}

/** Visualization mode: pick a scenario, then watch the mechanism it computes. */
export function VisualizationView({ unit, content, reducedMotion }: VisualizationViewProps) {
  const t = useT();
  const [scenarioId, setScenarioId] = useState(content.scenarios[0]?.id);
  const scenario = content.scenarios.find((entry) => entry.id === scenarioId) ?? content.scenarios[0];
  // Scenarios are deterministic, so building one again yields the same trace.
  const trace = useMemo(() => scenario?.build(), [scenario]);

  if (!scenario || !trace) return null;

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[820px] text-[15px] leading-7 text-ink-dim"><RichText text={t(content.intro)} /></p>

      {content.scenarios.length > 1 && (
        <div role="radiogroup" aria-label={t(TEXT.scenario)} className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {content.scenarios.map((entry) => {
            const active = entry.id === scenario.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setScenarioId(entry.id)}
                className={cx(
                  'rounded-2xl border px-3.5 py-2.5 text-left transition-colors',
                  active ? 'border-fiber/70 bg-fiber/10' : 'border-line bg-night-900/60 hover:border-fiber/40',
                )}
              >
                <span className={cx('block font-display text-sm font-semibold', active ? 'text-ink' : 'text-ink-dim')}>{t(entry.label)}</span>
                {entry.description && <span className="mt-0.5 block text-xs leading-relaxed text-ink-mute"><RichText text={t(entry.description)} /></span>}
              </button>
            );
          })}
        </div>
      )}

      <TraceViewer
        key={scenario.id}
        trace={trace}
        unitId={unit.id}
        scenarioId={scenario.id}
        defaultView={content.view}
        reducedMotion={reducedMotion}
        onFinish={() => completeLesson(unit)}
      />
    </div>
  );
}
