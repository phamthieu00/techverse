import type { Draft } from '../cluster/api';
import type { Cluster } from '../cluster/cluster';
import type { Container } from '../cluster/types';

/** Everything a production cluster needs besides the application: network, DNS, storage, metrics, ingress, certificates, monitoring. */
const K8S = 'registry.k8s.io';
const V = 'v1.36.3';

/** The files kubeadm leaves on a control plane node. */
export function controlPlaneFiles(name: string, ip: string): Record<string, string> {
  const pod = (component: string, image: string, command: string[], cpu: string, probe: number, files: string[]) => `apiVersion: v1
kind: Pod
metadata:
  name: ${component}
  namespace: kube-system
  labels:
    component: ${component}
    tier: control-plane
spec:
  priorityClassName: system-node-critical
  hostNetwork: true
  containers:
    - name: ${component}
      image: ${image}
      command:
${command.map((part) => `        - ${part}`).join('\n')}
      livenessProbe:
        httpGet:
          path: /livez
          port: ${probe}
        initialDelaySeconds: 10
        failureThreshold: 8
      resources:
        requests:
          cpu: ${cpu}
      volumeMounts:
${files.map((_, index) => `        - name: file-${index}\n          mountPath: ${files[index]}\n          readOnly: true`).join('\n')}
  volumes:
${files.map((path, index) => `    - name: file-${index}\n      hostPath:\n        path: ${path}`).join('\n')}
`;
  const conf = (user: string) => `apiVersion: v1\nkind: Config\nclusters:\n  - name: kubernetes\n    cluster:\n      server: https://10.20.0.10:6443\nusers:\n  - name: ${user}\n    user:\n      client-certificate-data: UEFQRVJCT0FU\ncurrent-context: ${user}@kubernetes\n`;
  return {
    '/etc/kubernetes/manifests/etcd.yaml': pod('etcd', `${K8S}/etcd:3.6.6-0`, ['etcd', `--name=${name}`, `--listen-client-urls=https://127.0.0.1:2379,https://${ip}:2379`, '--data-dir=/var/lib/etcd', '--snapshot-count=10000'], '100m', 2381, ['/etc/kubernetes/pki/etcd']),
    '/etc/kubernetes/manifests/kube-apiserver.yaml': pod('kube-apiserver', `${K8S}/kube-apiserver:${V}`, ['kube-apiserver', `--advertise-address=${ip}`, '--authorization-mode=Node,RBAC', '--etcd-servers=https://127.0.0.1:2379', '--service-cluster-ip-range=10.96.0.0/12'], '250m', 6443, ['/etc/kubernetes/pki']),
    '/etc/kubernetes/manifests/kube-controller-manager.yaml': pod('kube-controller-manager', `${K8S}/kube-controller-manager:${V}`, ['kube-controller-manager', '--kubeconfig=/etc/kubernetes/controller-manager.conf', '--leader-elect=true', '--cluster-cidr=10.244.0.0/16'], '200m', 10257, ['/etc/kubernetes/controller-manager.conf']),
    '/etc/kubernetes/manifests/kube-scheduler.yaml': pod('kube-scheduler', `${K8S}/kube-scheduler:${V}`, ['kube-scheduler', '--authentication-kubeconfig=/etc/kubernetes/scheduler.conf', '--authorization-kubeconfig=/etc/kubernetes/scheduler.conf', '--bind-address=127.0.0.1', '--kubeconfig=/etc/kubernetes/scheduler.conf', '--leader-elect=true'], '100m', 10259, ['/etc/kubernetes/scheduler.conf']),
    '/etc/kubernetes/admin.conf': conf('kubernetes-admin'),
    '/etc/kubernetes/scheduler.conf': conf('system:kube-scheduler'),
    '/etc/kubernetes/controller-manager.conf': conf('system:kube-controller-manager'),
    '/etc/kubernetes/kubelet.conf': conf(`system:node:${name}`),
    '/etc/kubernetes/pki/ca.crt': '-----BEGIN CERTIFICATE-----\nUGFwZXJib2F0IENB\n-----END CERTIFICATE-----\n',
    '/etc/kubernetes/pki/etcd/ca.crt': '-----BEGIN CERTIFICATE-----\nZXRjZCBDQQ==\n-----END CERTIFICATE-----\n',
    '/etc/kubernetes/pki/etcd/server.crt': '-----BEGIN CERTIFICATE-----\nZXRjZCBzZXJ2ZXI=\n-----END CERTIFICATE-----\n',
    '/etc/kubernetes/pki/etcd/server.key': '-----BEGIN PRIVATE KEY-----\n(lab key)\n-----END PRIVATE KEY-----\n',
  };
}

interface Part {
  image: string;
  cpu?: string;
  memory?: string;
  replicas?: number;
  port?: number;
  /** Path of the readiness probe. */
  ready?: string;
  labels?: Record<string, string>;
  every?: boolean;
  critical?: boolean;
  hostNetwork?: boolean;
  extra?: Partial<Container>;
  spec?: Record<string, unknown>;
}

function workload(kind: 'Deployment' | 'DaemonSet' | 'StatefulSet', namespace: string, name: string, part: Part): Draft {
  const labels = part.labels ?? { app: name };
  const container = {
    name,
    image: part.image,
    ...(part.port ? { ports: [{ name: 'main', containerPort: part.port }] } : {}),
    ...(part.port && part.ready !== undefined ? { readinessProbe: { httpGet: { path: part.ready, port: part.port } } } : {}),
    resources: { requests: { cpu: part.cpu ?? '20m', memory: part.memory ?? '64Mi' } },
    ...part.extra,
  };
  return {
    kind,
    metadata: { name, namespace, labels },
    spec: {
      ...(kind === 'DaemonSet' ? {} : { replicas: part.replicas ?? 1 }),
      ...(kind === 'StatefulSet' ? { serviceName: name } : {}),
      selector: { matchLabels: labels },
      template: { metadata: { labels }, spec: { ...(part.critical ? { priorityClassName: kind === 'DaemonSet' ? 'system-node-critical' : 'system-cluster-critical' } : {}), ...(part.every ? { tolerations: [{ operator: 'Exists' }] } : {}), ...(part.hostNetwork ? { hostNetwork: true } : {}), containers: [container], ...part.spec } },
    },
  };
}

const service = (namespace: string, name: string, selector: Record<string, string>, ports: Record<string, unknown>[], extra: Record<string, unknown> = {}): Draft => ({ kind: 'Service', metadata: { name, namespace, labels: selector }, spec: { selector, ports, ...extra } });

export const COREFILE = `.:53 {
    errors
    health {
        lameduck 5s
    }
    ready
    kubernetes cluster.local in-addr.arpa ip6.arpa {
        pods insecure
        fallthrough in-addr.arpa ip6.arpa
        ttl 30
    }
    prometheus :9153
    forward . /etc/resolv.conf {
        max_concurrent 1000
    }
    cache 30
    loop
    reload
    loadbalance
}
`;

export function platformObjects(): Draft[] {
  const dns = { 'k8s-app': 'kube-dns' };
  const spread = (app: string) => ({ topologySpreadConstraints: [{ maxSkew: 1, topologyKey: 'kubernetes.io/hostname', whenUnsatisfiable: 'ScheduleAnyway', labelSelector: { matchLabels: { app } } }] });
  return [
    ...['kube-system', 'kube-node-lease', 'kube-public', 'traefik', 'metallb-system', 'cert-manager', 'monitoring'].map((name): Draft => ({ kind: 'Namespace', metadata: { name } })),
    { kind: 'PriorityClass', metadata: { name: 'system-node-critical' }, value: 2_000_001_000 },
    { kind: 'PriorityClass', metadata: { name: 'system-cluster-critical' }, value: 2_000_000_000 },
    { kind: 'PriorityClass', metadata: { name: 'shop-critical' }, value: 100_000 },
    { kind: 'StorageClass', metadata: { name: 'fast-ssd', annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } }, provisioner: 'csi.paperboat.example', reclaimPolicy: 'Delete', volumeBindingMode: 'WaitForFirstConsumer', allowVolumeExpansion: true },
    { kind: 'StorageClass', metadata: { name: 'archive-hdd' }, provisioner: 'csi.paperboat.example', reclaimPolicy: 'Retain', volumeBindingMode: 'Immediate', allowVolumeExpansion: true },
    { kind: 'IngressClass', metadata: { name: 'traefik' }, spec: { controller: 'traefik.io/ingress-controller' } },
    service('default', 'kubernetes', {}, [{ name: 'https', port: 443, targetPort: 6443 }], { clusterIP: '10.96.0.1' }),

    { kind: 'ConfigMap', metadata: { name: 'coredns', namespace: 'kube-system' }, data: { Corefile: COREFILE } },
    workload('Deployment', 'kube-system', 'coredns', { image: `${K8S}/coredns/coredns:v1.13.2`, replicas: 2, cpu: '100m', memory: '70Mi', labels: dns, critical: true, port: 8181, ready: '/ready', extra: { args: ['-conf', '/etc/coredns/Corefile'], ports: [{ name: 'dns', containerPort: 53, protocol: 'UDP' }, { name: 'main', containerPort: 8181 }], livenessProbe: { httpGet: { path: '/health', port: 8080 }, initialDelaySeconds: 60, failureThreshold: 5 }, volumeMounts: [{ name: 'config-volume', mountPath: '/etc/coredns', readOnly: true }] }, spec: { volumes: [{ name: 'config-volume', configMap: { name: 'coredns' } }], tolerations: [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }], topologySpreadConstraints: [{ maxSkew: 1, topologyKey: 'kubernetes.io/hostname', whenUnsatisfiable: 'ScheduleAnyway', labelSelector: { matchLabels: dns } }] } }),
    service('kube-system', 'kube-dns', dns, [{ name: 'dns', port: 53, targetPort: 53, protocol: 'UDP' }, { name: 'dns-tcp', port: 53, targetPort: 53 }], { clusterIP: '10.96.0.10' }),
    workload('DaemonSet', 'kube-system', 'kube-proxy', { image: `${K8S}/kube-proxy:${V}`, labels: { 'k8s-app': 'kube-proxy' }, every: true, critical: true, hostNetwork: true, port: 10256 }),
    workload('DaemonSet', 'kube-system', 'calico-node', { image: 'quay.io/calico/node:v3.31.3', labels: { 'k8s-app': 'calico-node' }, every: true, critical: true, hostNetwork: true, cpu: '150m', memory: '128Mi', port: 9099 }),
    workload('Deployment', 'kube-system', 'calico-kube-controllers', { image: 'quay.io/calico/kube-controllers:v3.31.3', labels: { 'k8s-app': 'calico-kube-controllers' }, critical: true, port: 9099 }),
    workload('Deployment', 'kube-system', 'metrics-server', { image: `${K8S}/metrics-server/metrics-server:v0.8.1`, labels: { 'k8s-app': 'metrics-server' }, critical: true, cpu: '100m', memory: '200Mi', port: 10250, ready: '/readyz', extra: { args: ['--secure-port=10250', '--kubelet-preferred-address-types=InternalIP'] } }),
    service('kube-system', 'metrics-server', { 'k8s-app': 'metrics-server' }, [{ name: 'https', port: 443, targetPort: 10250 }]),
    workload('Deployment', 'kube-system', 'csi-controller', { image: 'registry.paperboat.example/platform/csi-driver:v1.14.0', replicas: 2, critical: true, port: 9808, ready: '/healthz', spec: { imagePullSecrets: [{ name: 'regcred' }] } }),
    workload('DaemonSet', 'kube-system', 'csi-node', { image: 'registry.paperboat.example/platform/csi-driver:v1.14.0', critical: true, port: 9808, spec: { imagePullSecrets: [{ name: 'regcred' }] } }),

    workload('Deployment', 'metallb-system', 'controller', { image: 'quay.io/metallb/controller:v0.15.3', port: 7472 }),
    workload('DaemonSet', 'metallb-system', 'speaker', { image: 'quay.io/metallb/speaker:v0.15.3', port: 7472, hostNetwork: true }),

    workload('Deployment', 'traefik', 'traefik', { image: 'traefik:v3.6.4', replicas: 2, cpu: '200m', memory: '128Mi', port: 8080, ready: '/ping', extra: { ports: [{ name: 'main', containerPort: 8080 }, { name: 'web', containerPort: 8000 }, { name: 'websecure', containerPort: 8443 }] }, spec: spread('traefik') }),
    service('traefik', 'traefik', { app: 'traefik' }, [{ name: 'web', port: 80, targetPort: 'web' }, { name: 'websecure', port: 443, targetPort: 'websecure' }], { type: 'LoadBalancer' }),
    { kind: 'PodDisruptionBudget', metadata: { name: 'traefik', namespace: 'traefik' }, spec: { minAvailable: 1, selector: { matchLabels: { app: 'traefik' } } } },

    workload('Deployment', 'cert-manager', 'cert-manager', { image: 'quay.io/jetstack/cert-manager-controller:v1.19.2', port: 9402 }),
    workload('Deployment', 'cert-manager', 'cert-manager-webhook', { image: 'quay.io/jetstack/cert-manager-webhook:v1.19.2', port: 10250 }),
    workload('Deployment', 'cert-manager', 'cert-manager-cainjector', { image: 'quay.io/jetstack/cert-manager-cainjector:v1.19.2', port: 9402 }),
    { kind: 'CustomResourceDefinition', metadata: { name: 'certificates.cert-manager.io' }, spec: { group: 'cert-manager.io', scope: 'Namespaced', names: { kind: 'Certificate', plural: 'certificates' } } },
    { kind: 'CustomResourceDefinition', metadata: { name: 'clusterissuers.cert-manager.io' }, spec: { group: 'cert-manager.io', scope: 'Cluster', names: { kind: 'ClusterIssuer', plural: 'clusterissuers' } } },
    { kind: 'ClusterIssuer', metadata: { name: 'letsencrypt-prod' }, spec: { acme: { server: 'https://acme-v02.api.letsencrypt.org/directory', privateKeySecretRef: { name: 'letsencrypt-prod' } } } },

    { ...workload('StatefulSet', 'monitoring', 'prometheus', { image: 'quay.io/prometheus/prometheus:v3.8.1', cpu: '300m', memory: '1Gi', port: 9090, ready: '/-/ready' }) },
    service('monitoring', 'prometheus', { app: 'prometheus' }, [{ name: 'web', port: 9090 }]),
    workload('Deployment', 'monitoring', 'alertmanager', { image: 'quay.io/prometheus/alertmanager:v0.30.0', port: 9093, ready: '/-/ready' }),
    service('monitoring', 'alertmanager', { app: 'alertmanager' }, [{ name: 'web', port: 9093 }]),
    workload('Deployment', 'monitoring', 'grafana', { image: 'grafana/grafana:12.3.1', cpu: '100m', memory: '128Mi', port: 3000 }),
    service('monitoring', 'grafana', { app: 'grafana' }, [{ name: 'web', port: 80, targetPort: 3000 }]),
    workload('DaemonSet', 'monitoring', 'node-exporter', { image: 'quay.io/prometheus/node-exporter:v1.10.2', every: true, hostNetwork: true, port: 9100 }),
    workload('Deployment', 'monitoring', 'kube-state-metrics', { image: `${K8S}/kube-state-metrics/kube-state-metrics:v2.18.0`, port: 8080 }),

    ...(['cluster-admin', 'admin', 'edit', 'view'] as const).map((name): Draft => ({ kind: 'ClusterRole', metadata: { name }, rules: [name === 'cluster-admin' ? { apiGroups: ['*'], resources: ['*'], verbs: ['*'] } : { apiGroups: ['', 'apps', 'batch', 'networking.k8s.io', 'autoscaling', 'policy'], resources: name === 'view' ? ['pods', 'pods/log', 'services', 'configmaps', 'deployments', 'replicasets', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'ingresses', 'events', 'persistentvolumeclaims', 'horizontalpodautoscalers'] : ['*'], verbs: name === 'view' ? ['get', 'list', 'watch'] : ['*'] }] })),
    { kind: 'ClusterRoleBinding', metadata: { name: 'ops-admins' }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' }, subjects: [{ kind: 'User', name: 'ops' }] },
  ];
}

export const MACHINES = [
  ...[1, 2, 3].map((index) => ({ name: `cp-${index}`, ip: `10.20.0.${10 + index}`, role: 'control-plane' as const, cpu: 2, memoryGi: 4 })),
  ...[1, 2, 3, 4].map((index) => ({ name: `worker-${index}`, ip: `10.20.0.${20 + index}`, role: 'worker' as const, cpu: 4, memoryGi: 8, labels: { 'topology.kubernetes.io/zone': index % 2 === 1 ? 'a' : 'b', disktype: 'ssd' } })),
];

export function addMachines(cluster: Cluster): void {
  for (const machine of MACHINES) {
    cluster.addMachine({
      ...machine,
      files: {
        ...(machine.role === 'control-plane' ? controlPlaneFiles(machine.name, machine.ip) : { '/etc/kubernetes/kubelet.conf': `apiVersion: v1\nkind: Config\ncurrent-context: system:node:${machine.name}@kubernetes\n`, '/etc/kubernetes/pki/ca.crt': '-----BEGIN CERTIFICATE-----\nUGFwZXJib2F0IENB\n-----END CERTIFICATE-----\n' }),
        '/var/lib/kubelet/config.yaml': 'apiVersion: kubelet.config.k8s.io/v1beta1\nkind: KubeletConfiguration\ncgroupDriver: systemd\nclusterDNS:\n  - 10.96.0.10\nclusterDomain: cluster.local\nevictionHard:\n  nodefs.available: "10%"\nstaticPodPath: /etc/kubernetes/manifests\n',
        '/etc/containerd/config.toml': 'version = 3\n\n[plugins."io.containerd.cri.v1.runtime".containerd.runtimes.runc.options]\n  SystemdCgroup = true\n',
      },
    });
  }
}
