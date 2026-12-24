import type { Locale } from '@techverse/i18n';
import type { Lesson, UnitContent } from './types';

/**
 * A theory unit backed by one lesson file per locale, loaded on demand.
 * Because the argument is a `Record<Locale, …>`, leaving a language out is a
 * compile error.
 *
 *   theoryUnit({
 *     en: () => import('./lessons/tcp-fundamentals.en'),
 *     vi: () => import('./lessons/tcp-fundamentals.vi'),
 *   })
 */
export function theoryUnit(files: Record<Locale, () => Promise<{ lesson: Lesson }>>): UnitContent {
  return { kind: 'theory', load: (locale) => files[locale]().then((module) => module.lesson) };
}
