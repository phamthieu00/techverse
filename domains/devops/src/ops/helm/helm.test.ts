import { describe, expect, it } from 'vitest';
import { openLab } from '../lab';
import { deployment, serving } from '../room/checks';
import { typeIn } from '../room/solve';

describe('helm', () => {
  it('lists what the platform has installed', () => {
    const out = typeIn(openLab(), 'helm list -A');
    expect(out).toMatch(/^NAME\s+NAMESPACE\s+REVISION/);
    expect(out).toMatch(/redis\s+shop\s+1\s/);
    expect(out).toMatch(/redis\s+staging\s+1\s/);
  });

  it('upgrades, remembers every revision and rolls back', () => {
    const lab = openLab();
    const chart = /\s(\S+\/redis)\s/.exec(`\n${typeIn(lab, 'helm search repo redis')} `)?.[1] ?? '';
    expect(chart).not.toBe('');
    const revision = () => Number(typeIn(lab, "helm list -n shop -o json | jq '.[0].revision | tonumber'"));
    const start = revision();
    expect(typeIn(lab, `helm upgrade redis ${chart} -n shop --reuse-values --set maxmemory=64mb --dry-run=client`)).toContain('MANIFEST');
    expect(revision()).toBe(start);
    typeIn(lab, `helm upgrade redis ${chart} -n shop --reuse-values --set maxmemory=64mb`);
    expect(revision()).toBe(start + 1);
    expect(typeIn(lab, 'helm get values redis -n shop')).toContain('maxmemory: 64mb');
    expect(typeIn(lab, 'helm history redis -n shop')).toContain('superseded');
    expect(typeIn(lab, `helm rollback redis ${start} -n shop`)).toContain('Rollback was a success');
    expect(typeIn(lab, 'helm get values redis -n shop')).not.toContain('64mb');
    expect(revision()).toBe(start + 2);
    expect(serving(lab, 30)).toBe(true);
  });

  it('hands its answers to other programs', () => {
    const lab = openLab();
    expect(JSON.parse(typeIn(lab, 'helm history redis -n shop -o json'))).toMatchObject([{ revision: 1, status: 'deployed' }]);
    expect(typeIn(lab, 'helm list -n shop -o yaml')).toContain('name: redis');
    expect(typeIn(lab, 'helm list -o picture')).toContain('invalid format type');
  });

  it('refuses a name in use, and takes everything of a release away', () => {
    const lab = openLab();
    const chart = /\s(\S+\/redis)\s/.exec(`\n${typeIn(lab, 'helm search repo redis')} `)?.[1] ?? '';
    expect(typeIn(lab, `helm install redis ${chart} -n shop`)).toContain('cannot reuse a name that is still in use');
    typeIn(lab, `helm install spare ${chart} -n lab --create-namespace`, 'sleep 30');
    expect(typeIn(lab, 'kubectl get all -n lab')).toContain('spare');
    expect(typeIn(lab, 'helm uninstall spare -n lab')).toContain('release "spare" uninstalled');
    typeIn(lab, 'sleep 60');
    expect(typeIn(lab, 'kubectl get all -n lab')).toContain('No resources found');
    expect(deployment(lab, 'redis')).toBeDefined();
  });
});
