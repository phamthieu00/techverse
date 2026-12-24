import { describe, expect, it } from 'vitest';
import { openLab, pass } from '../lab';
import { ordersIn, quiet, serving } from '../room/checks';
import { typeIn } from '../room/solve';

describe('the production cluster on a good day', () => {
  const lab = openLab();
  const { api } = lab.cluster;

  it('has every part of a real one', () => {
    const roles = api.list('Node').map((node) => Object.keys(node.metadata.labels ?? {}).some((label) => label.includes('control-plane')));
    expect(roles.filter(Boolean)).toHaveLength(3);
    expect(roles.filter((control) => !control)).toHaveLength(4);
    const names = api.list('Pod').map((pod) => `${pod.metadata.namespace}/${pod.metadata.name}`).join('\n');
    for (const part of ['etcd-cp-3', 'kube-apiserver-cp-1', 'kube-scheduler-cp-2', 'kube-controller-manager-cp-1', 'coredns-', 'kube-proxy-', 'calico-node-', 'metrics-server-', 'csi-controller-']) expect(names).toContain(`kube-system/${part}`);
    for (const part of ['traefik/traefik-', 'metallb-system/speaker-', 'cert-manager/cert-manager-', 'monitoring/prometheus-', 'shop/api-', 'shop/postgres-0', 'staging/']) expect(names).toContain(part);
  });

  it('runs every pod, serves every customer and stays that way', () => {
    const unready = () => api.list('Pod').filter((pod) => pod.status.phase !== 'Succeeded' && !lab.cluster.isReady(pod)).map((pod) => pod.metadata.name);
    expect(unready()).toEqual([]);
    pass(lab, 900);
    expect(unready()).toEqual([]);
    expect(serving(lab, 600)).toBe(true);
    expect(quiet(lab)).toBe(true);
    expect(ordersIn(lab)).toBeGreaterThanOrEqual(20_417);
  });

  it('is described completely by the files on the bastion', () => {
    expect(typeIn(lab, 'kubectl diff -f shop/k8s/')).toBe('');
    expect(typeIn(lab, 'kubectl apply -f shop/k8s/').split('\n').filter((line) => !line.endsWith(' unchanged'))).toEqual([]);
  });

  it('is the same every time', () => {
    const [first, second] = [openLab(), openLab()].map((other) => typeIn(other, 'kubectl get pods -A -o wide', 'sleep 300', 'kubectl top pods -A'));
    expect(first).toBe(second);
  });
});
