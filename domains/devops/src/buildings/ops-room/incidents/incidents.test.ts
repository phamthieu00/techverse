import { describe, expect, it } from 'vitest';
import { openLab, pass, type OpsLab } from '../../../ops/lab';
import { dataSafe, ordersIn } from '../../../ops/room/checks';
import { typeIn } from '../../../ops/room/solve';
import { pager, pagesOf, ring } from '../pager';
import { AREAS, choices, INCIDENTS, type Incident } from '.';

const onCall = (incident: Incident): OpsLab => {
  const lab = openLab({ extra: (entry) => ({ pager: pager(entry) }) });
  ring(lab, incident);
  return lab;
};
const byId = (id: string): Incident => INCIDENTS.find((incident) => incident.id === id) as Incident;

describe.each(INCIDENTS.map((incident) => [incident.id, incident] as const))('%s', (_id, incident) => {
  it('is broken, stays broken, and is repaired by its worked solution', () => {
    const lab = onCall(incident);
    expect(incident.fixed(lab), 'broken at first').toBe(false);
    typeIn(lab, ...incident.find, `pager cause ${choices(incident).answer}`, 'sleep 60');
    expect(incident.fixed(lab), 'does not heal by itself').toBe(false);
    const out = typeIn(lab, ...incident.fix, 'pager resolve');
    expect(pagesOf(lab)[0], out.slice(-1500)).toMatchObject({ closed: true });
  });
});

describe('the collection', () => {
  it('covers every area and mixes the causes', () => {
    expect(new Set(INCIDENTS.map((incident) => incident.area))).toEqual(new Set(Object.keys(AREAS)));
    expect(new Set(INCIDENTS.map((incident) => incident.id)).size).toBe(INCIDENTS.length);
    expect(new Set(INCIDENTS.map((incident) => choices(incident).answer))).toEqual(new Set([1, 2, 3, 4]));
  });
});

describe('the pager', () => {
  it('does not close what is still broken, and counts a wrong cause', () => {
    const lab = onCall(byId('missing-env'));
    const { answer } = choices(byId('missing-env'));
    typeIn(lab, 'pager ack', `pager cause ${(answer % 4) + 1}`);
    expect([...lab.world.facts].some((fact) => fact.startsWith('wrong:'))).toBe(true);
    typeIn(lab, `pager cause ${answer}`, 'pager resolve');
    expect(pagesOf(lab)[0]).toMatchObject({ acked: true, closed: false });
  });
});

describe('other ways to the same end', () => {
  const heals = (id: string, ...lines: string[]) => {
    const incident = byId(id);
    const lab = onCall(incident);
    const out = typeIn(lab, ...lines, 'sleep 60');
    expect(incident.fixed(lab), out.slice(-1500)).toBe(true);
    return lab;
  };

  it('count as well', () => {
    heals('missing-env', 'kubectl rollout undo deploy/api', 'kubectl rollout status deploy/api');
    heals('missing-env', 'kubectl set env deploy/api CHECKOUT_TIMEOUT_MS=3000', 'kubectl rollout status deploy/api');
    heals('image-typo', `kubectl patch deploy web -p '{"spec":{"template":{"spec":{"containers":[{"name":"web","image":"registry.paperboat.example/shop/web:3.5.0"}]}}}}'`, 'kubectl rollout status deploy/web');
    heals('selector', 'kubectl label pods -l app=api track=stable');
    heals('target-port', `kubectl patch svc payments --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":"http"}]'`);
    heals('ingress-port', 'kubectl apply -f shop/k8s/');
  });

  it('do not count when they throw the data of the customers away', () => {
    const incident = byId('volume-full');
    const lab = onCall(incident);
    const before = ordersIn(lab);
    typeIn(lab, 'kubectl scale sts/postgres --replicas=0', 'sleep 30', 'kubectl delete pvc data-postgres-0', 'kubectl scale sts/postgres --replicas=1');
    pass(lab, 120);
    expect(before).toBeGreaterThan(20_000);
    expect(dataSafe(lab)).toBe(false);
    expect(incident.fixed(lab)).toBe(false);
  });
});
