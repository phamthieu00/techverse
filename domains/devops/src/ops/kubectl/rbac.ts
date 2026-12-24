import type { Cluster } from '../cluster/cluster';
import { kindNamed } from '../cluster/kinds';
import type { PolicyRule } from '../cluster/types';

/** Decides like the RBAC authorizer: some rule of some role bound to the user has to allow it. */
export function allowed(cluster: Cluster, user: string, verb: string, resource: string, namespace: string | undefined): boolean {
  const { api } = cluster;
  const account = /^system:serviceaccount:([^:]+):(.+)$/.exec(user);
  const isUser = (subjects: { kind: string; name: string; namespace?: string }[] | undefined, home?: string) =>
    (subjects ?? []).some((subject) => (account ? subject.kind === 'ServiceAccount' && subject.name === account[2] && (subject.namespace ?? home) === account[1] : subject.kind === 'User' && subject.name === user));
  const [name, sub] = resource.split('/');
  const kind = kindNamed(name);
  const wanted = sub ? `${kind?.plural ?? name}/${sub}` : (kind?.plural ?? name);
  const group = kind?.apiVersion.includes('/') ? kind.apiVersion.split('/')[0] : '';
  const grants = (rules: PolicyRule[] | undefined) =>
    (rules ?? []).some((rule) => [verb, '*'].some((entry) => rule.verbs.includes(entry)) && [wanted, '*'].some((entry) => rule.resources?.includes(entry)) && [group, '*'].some((entry) => rule.apiGroups?.includes(entry)));
  for (const binding of api.list('ClusterRoleBinding')) if (isUser(binding.subjects) && grants(api.get('ClusterRole', binding.roleRef.name)?.rules)) return true;
  if (namespace === undefined) return false;
  return api.list('RoleBinding', namespace).some((binding) => isUser(binding.subjects, namespace) && grants(binding.roleRef.kind === 'ClusterRole' ? api.get('ClusterRole', binding.roleRef.name)?.rules : api.get('Role', binding.roleRef.name, namespace)?.rules));
}
