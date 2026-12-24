/**
 * Where the learner is, read from the URL so that back/forward and deep links work:
 *
 *   /                                   the world
 *   /d/:domain                          an island, focused
 *   /d/:domain/b/:building              inside a building (first unfinished unit)
 *   /d/:domain/b/:building/u/:unit      a specific unit (its slug; the full id is domain.building.unit)
 */
export interface AppRoute {
  domainId: string | null;
  buildingId: string | null;
  unitSlug: string | null;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WORLD: AppRoute = { domainId: null, buildingId: null, unitSlug: null };

/** Returns null for a path that is not one of the four shapes. */
export function parseRoute(pathname: string): AppRoute | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return WORLD;
  if (!parts.every((part) => SLUG.test(part))) return null;
  const [d, domainId, b, buildingId, u, unitSlug, ...rest] = parts;
  if (d !== 'd' || !domainId || rest.length > 0) return null;
  if (b === undefined) return { ...WORLD, domainId };
  if (b !== 'b' || !buildingId) return null;
  if (u === undefined) return { domainId, buildingId, unitSlug: null };
  if (u !== 'u' || !unitSlug) return null;
  return { domainId, buildingId, unitSlug };
}

export const paths = {
  world: () => '/',
  domain: (domainId: string) => `/d/${domainId}`,
  building: (domainId: string, buildingId: string) => `/d/${domainId}/b/${buildingId}`,
  /** Accepts a full unit id (`networking.tcp-castle.tcp-fundamentals`). */
  unit: (unitId: string) => {
    const [domainId = '', buildingId = '', slug = ''] = unitId.split('.');
    return `/d/${domainId}/b/${buildingId}/u/${slug}`;
  },
};
