import { describe, expect, it } from 'vitest';
import { openLab } from '../lab';
import { deployment, podsOf, rolledOut, serving, tagOf } from '../room/checks';
import { typeIn } from '../room/solve';

const IMAGE = 'registry.paperboat.example/shop/api';

describe('kubectl get', () => {
  const lab = openLab();
  const type = (line: string) => typeIn(lab, line);

  it('prints in every usual format', () => {
    expect(type("kubectl get deploy api -o jsonpath='{.spec.template.spec.containers[0].image}'")).toBe(`${IMAGE}:1.8.2`);
    expect(type('kubectl get pods -l app=api -o name').split('\n')).toHaveLength(3);
    expect(type('kubectl get deploy api -o yaml')).toContain('kind: Deployment');
    expect(JSON.parse(type('kubectl get svc api -o json'))).toMatchObject({ kind: 'Service', spec: { ports: [{ port: 80 }] } });
    expect(type('kubectl get pods -n kube-system -o custom-columns=NAME:.metadata.name,NODE:.spec.nodeName')).toMatch(/^NAME +NODE\n/);
    expect(type('kubectl get pods -l app=api -o wide')).toMatch(/NOMINATED NODE +READINESS GATES/);
    expect(type("kubectl get deploy api -o go-template='{{.metadata.name}} {{.spec.replicas}}'")).toBe('api 3');
    expect(type(`kubectl get pods -l app=api -o go-template='{{range .items}}{{.status.phase}}{{"\\n"}}{{end}}'`)).toBe('Running\nRunning\nRunning');
    expect(type("kubectl get deploy api -o go-template='{{.metadata'")).toContain('unclosed action');
  });

  it('selects, sorts and pipes', () => {
    expect(type('kubectl get pods -A --no-headers | grep -c kube-apiserver')).toBe('3');
    expect(type("kubectl get pods -l 'app in (web,worker)' --no-headers | wc -l").trim()).toBe('5');
    expect(type('kubectl get pods --field-selector=status.phase!=Running').split('\n').slice(1).every((row) => row.includes('Completed'))).toBe(true);
    const ages = type("kubectl get pods --sort-by=.metadata.creationTimestamp -o jsonpath='{.items[*].metadata.creationTimestamp}'").split(' ');
    expect(ages).toEqual([...ages].sort());
  });

  it('answers mistakes in the words of kubectl', () => {
    expect(type('kubectl get pod nope')).toBe('Error from server (NotFound): pods "nope" not found');
    expect(type('kubectl get pots')).toBe('error: the server doesn\'t have a resource type "pots"');
    expect(type('kubectl get pods --nope')).toContain('unknown flag: --nope');
    expect(type('kubectl scale deploy/web --replicas=1 --current-replicas=9')).toBe('error: Expected replicas to be 9, was 3');
    expect(type('kubectl set image deploy/api wrong=nginx:1.29-alpine')).toContain('unable to find container named "wrong"');
    expect(type('kubectl expose cm api-config --port=80')).toBe('error: cannot expose a ConfigMap');
    expect(type('kubectl nonsense')).toContain('unknown command "nonsense"');
  });

  it('explains and lists what the cluster knows', () => {
    expect(type('kubectl explain deployment.spec.strategy.rollingUpdate')).toContain('maxSurge');
    expect(type('kubectl explain endpointslices.endpoints.conditions')).toContain('ready');
    expect(type('kubectl api-resources')).toMatch(/networkpolicies +netpol/);
    expect(type('kubectl auth can-i delete pods --as=system:serviceaccount:shop:default')).toBe('no');
    expect(type('kubectl auth can-i delete pods')).toBe('yes');
  });
});

describe('kubectl create, change and delete', () => {
  it('writes a manifest that can be applied', () => {
    const lab = openLab();
    typeIn(lab, 'kubectl create ns lab', 'kubectl create deployment hello -n lab --image=nginx:1.29-alpine --replicas=2 --dry-run=client -o yaml > hello.yaml');
    expect(deployment(lab, 'hello', 'lab')).toBeUndefined();
    expect(typeIn(lab, 'kubectl apply -f hello.yaml')).toBe('deployment.apps/hello created');
    typeIn(lab, 'kubectl expose deploy hello -n lab --port=80', 'kubectl rollout status deploy/hello -n lab');
    expect(rolledOut(lab, 'hello', 'lab')).toBe(true);
    expect(typeIn(lab, 'kubectl run ask -n lab --rm -i --image=busybox:1.37 --restart=Never -- wget -qO- http://hello')).toContain('Welcome to nginx');
    typeIn(lab, 'kubectl delete ns lab', 'sleep 60');
    expect(typeIn(lab, 'kubectl get deploy -n lab')).toContain('No resources found');
  });

  it('labels, annotates, patches and edits', () => {
    const lab = openLab();
    typeIn(lab, 'kubectl label deploy web tier=front', 'kubectl annotate deploy web note=hi', `kubectl patch deploy web -p '{"spec":{"replicas":4}}'`);
    expect(deployment(lab, 'web')).toMatchObject({ metadata: { labels: { tier: 'front' }, annotations: { note: 'hi' } }, spec: { replicas: 4 } });
    typeIn(lab, 'kubectl label deploy web tier-', `kubectl patch deploy web --type=json -p '[{"op":"replace","path":"/spec/replicas","value":2}]'`);
    expect(deployment(lab, 'web')?.metadata.labels).not.toHaveProperty('tier');
    expect(deployment(lab, 'web')?.spec.replicas).toBe(2);
    typeIn(lab, 'kubectl edit deploy web');
    const text = lab.session.editor?.text ?? '';
    lab.session.send({ kind: 'save', text: text.replace('replicas: 2', 'replicas: 3') });
    expect(deployment(lab, 'web')?.spec.replicas).toBe(3);
  });

  it('refuses a manifest that the API server would refuse', () => {
    const lab = openLab();
    const apply = (yaml: string) => typeIn(lab, "cat > bad.yaml <<'EOF'", ...yaml.split('\n'), 'EOF', 'kubectl apply -f bad.yaml');
    expect(apply('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: x\nspec:\n  selector:\n    matchLabels: {app: x}\n  template:\n    metadata:\n      labels: {app: y}\n    spec:\n      containers:\n      - {name: x, image: nginx:1.29-alpine}')).toContain('`selector` does not match template `labels`');
    expect(apply('apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: Bad_Name')).toContain('Invalid value: "Bad_Name"');
    expect(apply('kind: ConfigMap\nmetadata: {name: x}')).toContain('apiVersion not set');
  });
});

describe('kubectl rollout', () => {
  it('releases, looks back and returns', () => {
    const lab = openLab();
    typeIn(lab, `kubectl set image deploy/api api=${IMAGE}:1.8.1`);
    expect(typeIn(lab, 'kubectl rollout status deploy/api')).toContain('successfully rolled out');
    expect(tagOf(lab, 'api')).toBe('1.8.1');
    expect(serving(lab, 60)).toBe(true);
    expect(typeIn(lab, 'kubectl rollout history deploy/api')).toMatch(/\n3 /);
    expect(typeIn(lab, 'kubectl rollout history deploy/api --revision=3')).toContain(`${IMAGE}:1.8.1`);
    typeIn(lab, 'kubectl rollout undo deploy/api', 'kubectl rollout status deploy/api');
    expect(tagOf(lab, 'api')).toBe('1.8.2');
    typeIn(lab, 'kubectl rollout undo deploy/api --to-revision=3');
    expect(tagOf(lab, 'api')).toBe('1.8.1');
    expect(typeIn(lab, 'kubectl rollout undo deploy/api --to-revision=99')).toContain('unable to find specified revision 99');
  });

  it('collects changes while it is paused', () => {
    const lab = openLab();
    const sets = () => lab.cluster.api.list('ReplicaSet', 'shop').filter((set) => set.metadata.name.startsWith('api-')).length;
    const before = sets();
    typeIn(lab, 'kubectl rollout pause deploy/api', `kubectl set image deploy/api api=${IMAGE}:1.8.1`, 'kubectl set env deploy/api LOG_LEVEL=debug', 'sleep 60');
    expect(sets()).toBe(before);
    typeIn(lab, 'kubectl rollout resume deploy/api', 'kubectl rollout status deploy/api');
    expect(sets()).toBe(before + 1);
    expect(rolledOut(lab, 'api')).toBe(true);
  });

  it('restarts every pod without losing a customer', () => {
    const lab = openLab();
    const names = () => podsOf(lab, { app: 'api' }).map((pod) => pod.metadata.name);
    const before = names();
    typeIn(lab, 'kubectl rollout restart deploy/api', 'kubectl rollout status deploy/api', 'sleep 40');
    expect(names().filter((name) => before.includes(name))).toEqual([]);
    expect(names()).toHaveLength(3);
    expect(serving(lab, 120)).toBe(true);
  });
});

describe('kubectl inside pods and on nodes', () => {
  it('reads logs, runs programs and forwards a port', () => {
    const lab = openLab();
    expect(typeIn(lab, 'kubectl logs deploy/api --tail=3').split('\n').filter((line) => line !== '').length).toBeGreaterThanOrEqual(3);
    expect(typeIn(lab, 'kubectl exec deploy/api -- env')).toContain('DB_HOST=postgres');
    typeIn(lab, 'kubectl exec -it postgres-0 -- sh');
    expect(lab.session.frames).toHaveLength(2);
    typeIn(lab, 'exit');
    expect(lab.session.frames).toHaveLength(1);
    typeIn(lab, 'kubectl port-forward svc/api 8080:80 &');
    expect(typeIn(lab, 'curl -s -o /dev/null -w "%{http_code}" localhost:8080/api/products')).toContain('200');
  });

  it('drains a node and brings it back', () => {
    const lab = openLab();
    expect(typeIn(lab, 'kubectl drain worker-2')).toContain('--ignore-daemonsets');
    typeIn(lab, 'kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data', 'sleep 60');
    const left = lab.cluster.api.list('Pod').filter((pod) => pod.spec.nodeName === 'worker-2');
    expect(left.every((pod) => pod.metadata.ownerReferences?.some((owner) => owner.kind === 'DaemonSet'))).toBe(true);
    expect(typeIn(lab, 'kubectl get node worker-2')).toContain('Ready,SchedulingDisabled');
    expect(serving(lab, 60)).toBe(true);
    typeIn(lab, 'kubectl uncordon worker-2');
    expect(typeIn(lab, 'kubectl get node worker-2')).not.toContain('SchedulingDisabled');
  });
});
