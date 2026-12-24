/** What `kubectl api-resources` lists. */
export interface Kind {
  kind: string;
  plural: string;
  short: string[];
  apiVersion: string;
  namespaced: boolean;
  /** Older versions of the API that no longer exist, with a hint for the learner. */
  removed?: string[];
}

const kind = (name: string, plural: string, short: string, apiVersion: string, namespaced = true, removed: string[] = []): Kind => ({
  kind: name,
  plural,
  short: short === '' ? [] : short.split(' '),
  apiVersion,
  namespaced,
  removed,
});

export const KINDS: readonly Kind[] = [
  kind('ConfigMap', 'configmaps', 'cm', 'v1'),
  kind('Endpoints', 'endpoints', 'ep', 'v1'),
  kind('Event', 'events', 'ev', 'v1'),
  kind('LimitRange', 'limitranges', 'limits', 'v1'),
  kind('Namespace', 'namespaces', 'ns', 'v1', false),
  kind('Node', 'nodes', 'no', 'v1', false),
  kind('PersistentVolumeClaim', 'persistentvolumeclaims', 'pvc', 'v1'),
  kind('PersistentVolume', 'persistentvolumes', 'pv', 'v1', false),
  kind('Pod', 'pods', 'po', 'v1'),
  kind('ResourceQuota', 'resourcequotas', 'quota', 'v1'),
  kind('Secret', 'secrets', '', 'v1'),
  kind('ServiceAccount', 'serviceaccounts', 'sa', 'v1'),
  kind('Service', 'services', 'svc', 'v1'),
  kind('DaemonSet', 'daemonsets', 'ds', 'apps/v1', true, ['extensions/v1beta1', 'apps/v1beta2']),
  kind('Deployment', 'deployments', 'deploy', 'apps/v1', true, ['extensions/v1beta1', 'apps/v1beta1', 'apps/v1beta2']),
  kind('ReplicaSet', 'replicasets', 'rs', 'apps/v1'),
  kind('StatefulSet', 'statefulsets', 'sts', 'apps/v1', true, ['apps/v1beta1']),
  kind('HorizontalPodAutoscaler', 'horizontalpodautoscalers', 'hpa', 'autoscaling/v2', true, ['autoscaling/v2beta2']),
  kind('CronJob', 'cronjobs', 'cj', 'batch/v1', true, ['batch/v1beta1']),
  kind('Job', 'jobs', '', 'batch/v1'),
  kind('EndpointSlice', 'endpointslices', '', 'discovery.k8s.io/v1'),
  kind('IngressClass', 'ingressclasses', '', 'networking.k8s.io/v1', false),
  kind('Ingress', 'ingresses', 'ing', 'networking.k8s.io/v1', true, ['extensions/v1beta1', 'networking.k8s.io/v1beta1']),
  kind('NetworkPolicy', 'networkpolicies', 'netpol', 'networking.k8s.io/v1'),
  kind('PodDisruptionBudget', 'poddisruptionbudgets', 'pdb', 'policy/v1', true, ['policy/v1beta1']),
  kind('ClusterRoleBinding', 'clusterrolebindings', '', 'rbac.authorization.k8s.io/v1', false),
  kind('ClusterRole', 'clusterroles', '', 'rbac.authorization.k8s.io/v1', false),
  kind('RoleBinding', 'rolebindings', '', 'rbac.authorization.k8s.io/v1'),
  kind('Role', 'roles', '', 'rbac.authorization.k8s.io/v1'),
  kind('PriorityClass', 'priorityclasses', 'pc', 'scheduling.k8s.io/v1', false),
  kind('StorageClass', 'storageclasses', 'sc', 'storage.k8s.io/v1', false),
  kind('CustomResourceDefinition', 'customresourcedefinitions', 'crd crds', 'apiextensions.k8s.io/v1', false),
  kind('Certificate', 'certificates', 'cert certs', 'cert-manager.io/v1'),
  kind('ClusterIssuer', 'clusterissuers', '', 'cert-manager.io/v1', false),
];

const BY_NAME = new Map<string, Kind>();
for (const entry of KINDS) {
  const group = entry.apiVersion.includes('/') ? entry.apiVersion.split('/')[0] : '';
  for (const name of [entry.plural, entry.kind.toLowerCase(), ...entry.short]) {
    BY_NAME.set(name, entry);
    if (group) {
      BY_NAME.set(`${name}.${group}`, entry);
      BY_NAME.set(`${name}.${entry.apiVersion.split('/')[1]}.${group}`, entry);
    }
  }
}

/** Finds a kind the way kubectl does: `deploy`, `deployment`, `deployments.apps`, `Deployment`. */
export const kindNamed = (name: string): Kind | undefined => BY_NAME.get(name.toLowerCase());
export const kindOf = (name: string): Kind | undefined => KINDS.find((entry) => entry.kind === name);

/** `deployment.apps`, `pod`, `ingress.networking.k8s.io`: how kubectl names what it changed. */
export function resourceName(name: string): string {
  const found = kindOf(name);
  const group = found?.apiVersion.includes('/') ? `.${found.apiVersion.split('/')[0]}` : '';
  return `${name.toLowerCase()}${group}`;
}

/** `kubectl get all` means these. */
export const ALL_KINDS = ['Pod', 'Service', 'DaemonSet', 'Deployment', 'ReplicaSet', 'StatefulSet', 'HorizontalPodAutoscaler', 'CronJob', 'Job'];
