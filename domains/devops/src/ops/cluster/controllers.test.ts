import { describe, expect, it } from 'vitest';
import { openLab, pass, type OpsLab } from '../lab';
import { deployment, envOf, podsOf, serving } from '../room/checks';
import { typeIn } from '../room/solve';

const IMAGE = 'registry.paperboat.example/shop/api';
const available = (lab: OpsLab, name = 'api') => deployment(lab, name)?.status.availableReplicas ?? 0;
const endpoints = (lab: OpsLab, name: string) => typeIn(lab, `kubectl get endpointslices -l kubernetes.io/service-name=${name} -o jsonpath='{.items[*].endpoints[?(@.conditions.ready==true)].addresses[0]}'`).split(' ').filter(Boolean);

describe('a rolling update', () => {
  it('never has fewer ready pods than allowed, even when the new version is broken', () => {
    const lab = openLab();
    typeIn(lab, `kubectl set image deploy/api api=${IMAGE}:1.9.0`);
    for (let second = 0; second < 180; second += 3) {
      pass(lab, 3);
      expect(available(lab)).toBeGreaterThanOrEqual(3);
      expect(podsOf(lab, { app: 'api' }).length).toBeLessThanOrEqual(4);
    }
    expect(deployment(lab, 'api')?.status.conditions?.find((condition) => condition.type === 'Progressing')?.reason).toBe('ProgressDeadlineExceeded');
    expect(serving(lab, 120)).toBe(true);
  });

  it('costs customers with Recreate, and none with a rolling update', () => {
    const release = (...before: string[]) => {
      const lab = openLab();
      typeIn(lab, ...before, `kubectl set image deploy/api api=${IMAGE}:1.8.1`, 'sleep 40');
      return lab.cluster.success(40);
    };
    expect(release()).toBe(1);
    expect(release(`kubectl patch deploy api -p '{"spec":{"strategy":{"type":"Recreate","rollingUpdate":null}}}'`)).toBeLessThan(1);
  });
});

describe('configuration', () => {
  it('reaches a container only when it starts', () => {
    const lab = openLab();
    typeIn(lab, `kubectl patch configmap api-config -p '{"data":{"LOG_LEVEL":"debug"}}'`, 'sleep 120');
    expect(podsOf(lab, { app: 'api' }).map((pod) => envOf(lab, pod).LOG_LEVEL)).not.toContain('debug');
    typeIn(lab, 'kubectl rollout restart deploy/api', 'kubectl rollout status deploy/api');
    expect(new Set(podsOf(lab, { app: 'api' }).map((pod) => envOf(lab, pod).LOG_LEVEL))).toEqual(new Set(['debug']));
  });
});

describe('services', () => {
  it('send to ready pods only, and to nobody without a matching label', () => {
    const lab = openLab();
    expect(endpoints(lab, 'web')).toHaveLength(3);
    typeIn(lab, 'kubectl scale deploy/web --replicas=5', 'sleep 60');
    expect(endpoints(lab, 'web')).toHaveLength(5);
    typeIn(lab, `kubectl patch deploy web -p '{"spec":{"template":{"spec":{"containers":[{"name":"web","readinessProbe":{"httpGet":{"path":"/nope","port":8080}}}]}}}}'`, 'sleep 60');
    expect(endpoints(lab, 'web')).toHaveLength(4);
    expect(typeIn(lab, "kubectl get endpointslices -l kubernetes.io/service-name=web -o jsonpath='{.items[*].endpoints[*].conditions.ready}'").split(' ')).toContain('false');
    typeIn(lab, `kubectl patch svc web -p '{"spec":{"selector":{"app":"nobody"}}}'`, 'sleep 5');
    expect(endpoints(lab, 'web')).toEqual([]);
    expect(typeIn(lab, 'curl -s -o /dev/null -w "%{http_code}" https://shop.paperboat.example/')).toBe('503');
  });

  it('are under the hand of the autoscaler where there is one', () => {
    const lab = openLab();
    typeIn(lab, 'kubectl scale deploy/api --replicas=6', 'sleep 90');
    expect(deployment(lab, 'api')?.spec.replicas).toBe(3);
  });

  it('are closed by a network policy unless one opens them', () => {
    const lab = openLab();
    const ask = 'kubectl run ask --rm -i --image=busybox:1.37 --restart=Never -- wget -qO- -T 3 http://payments:8080/healthz';
    expect(typeIn(lab, ask)).toContain('timed out');
    typeIn(lab, 'kubectl delete networkpolicy default-deny allow-api-to-payments');
    expect(typeIn(lab, ask)).not.toContain('timed out');
  });
});

describe('things that go away', () => {
  it('moves pods off a dead node, after the usual wait', () => {
    const lab = openLab();
    const [victim] = podsOf(lab, { app: 'web' });
    const node = victim.spec.nodeName;
    typeIn(lab, `ssh ${node}`, 'sudo systemctl stop kubelet', 'exit', 'sleep 60');
    expect(typeIn(lab, `kubectl get node ${node}`)).toContain('NotReady');
    expect(podsOf(lab, { app: 'web' }).some((pod) => pod.metadata.uid === victim.metadata.uid)).toBe(true);
    pass(lab, 420);
    const alive = podsOf(lab, { app: 'web' }).filter((pod) => lab.cluster.isReady(pod));
    expect(alive).toHaveLength(3);
    expect(alive.map((pod) => pod.spec.nodeName)).not.toContain(node);
  });

  it('keeps the disk of a StatefulSet when its pod is replaced', () => {
    const lab = openLab();
    const count = () => typeIn(lab, 'kubectl exec postgres-0 -- psql -U shop -d shop -tAc "SELECT count(*) FROM orders"').trim();
    const before = Number(count());
    typeIn(lab, 'kubectl delete pod postgres-0', 'sleep 60');
    expect(Number(count())).toBeGreaterThanOrEqual(before);
    expect(before).toBeGreaterThanOrEqual(20_417);
  });

  it('keeps the minimum of the autoscaler', () => {
    const lab = openLab();
    typeIn(lab, `kubectl patch hpa api -p '{"spec":{"minReplicas":5}}'`, 'sleep 90');
    expect(deployment(lab, 'api')?.spec.replicas).toBe(5);
    expect(available(lab)).toBe(5);
  });

  it('runs a CronJob on time and a Job once', () => {
    const lab = openLab();
    typeIn(lab, `kubectl create cronjob tick --image=busybox:1.37 --schedule='*/1 * * * *' -- echo hello`, 'sleep 130');
    const jobs = lab.cluster.api.list('Job', 'shop').filter((job) => job.metadata.name.startsWith('tick-'));
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    expect(jobs[0].status.succeeded).toBe(1);
    expect(typeIn(lab, `kubectl logs job/${jobs[0].metadata.name}`)).toBe('hello');
  });
});
