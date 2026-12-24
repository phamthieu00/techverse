/**
 * Kubernetes RBAC, reduced to namespaced resources. Rules only ever add
 * permissions: there is no deny rule, so a request passes when any rule of
 * any binding for this user matches it, and is forbidden otherwise.
 */

export interface PolicyRule {
  apiGroups: string[];
  resources: string[];
  verbs: string[];
  resourceNames?: string[];
}

export interface RoleBinding {
  /** User name of the subject, e.g. `system:serviceaccount:shop:storefront`. */
  user: string;
  namespace: string;
  role: string;
  rules: PolicyRule[];
}

export interface ApiRequest {
  verb: string;
  group: string;
  resource: string;
  namespace: string;
  /** Object name, or the `metadata.name` field selector of a `list` or `watch`. */
  name?: string;
}

const matches = (allowed: string[], value: string) => allowed.includes('*') || allowed.includes(value);

export function ruleAllows(rule: PolicyRule, request: ApiRequest): boolean {
  const named = rule.resourceNames === undefined || (request.name !== undefined && rule.resourceNames.includes(request.name));
  return matches(rule.apiGroups, request.group) && matches(rule.resources, request.resource) && matches(rule.verbs, request.verb) && named;
}

export function authorize(bindings: RoleBinding[], user: string, request: ApiRequest): boolean {
  return bindings.some((binding) => binding.user === user && binding.namespace === request.namespace && binding.rules.some((rule) => ruleAllows(rule, request)));
}

/** The message of the API server's 403, as `kubectl` prints it after "Error from server (Forbidden):". */
export function forbiddenMessage(user: string, request: ApiRequest): string {
  const object = request.name === undefined ? request.resource : `${request.resource} "${request.name}"`;
  return `${object} is forbidden: User "${user}" cannot ${request.verb} resource "${request.resource}" in API group "${request.group}" in the namespace "${request.namespace}"`;
}

/** The HTTP request behind a verb. */
export function httpLine({ verb, group, resource, namespace, name }: ApiRequest): string {
  const method = verb === 'create' ? 'POST' : verb === 'delete' ? 'DELETE' : 'GET';
  const base = `${group === '' ? '/api/v1' : `/apis/${group}/v1`}/namespaces/${namespace}/${resource}`;
  if (verb === 'watch') return `${method} ${base}?watch=true${name === undefined ? '' : `&fieldSelector=metadata.name=${name}`}`;
  return `${method} ${base}${name === undefined ? '' : `/${name}`}`;
}

/** A Role's rules as YAML lines. */
export function rulesYaml(rules: PolicyRule[]): string[] {
  const list = (values: string[]) => `[${values.map((value) => `"${value}"`).join(', ')}]`;
  return [
    'rules:',
    ...rules.flatMap((rule) => [
      `- apiGroups: ${list(rule.apiGroups)}`,
      `  resources: ${list(rule.resources)}`,
      ...(rule.resourceNames === undefined ? [] : [`  resourceNames: ${list(rule.resourceNames)}`]),
      `  verbs: ${list(rule.verbs)}`,
    ]),
  ];
}

/**
 * `kubectl auth can-i --list`, without the discovery and self-review rules
 * that every account has.
 */
export function canIList(bindings: RoleBinding[], user: string, namespace: string): string[] {
  const rules = bindings.filter((binding) => binding.user === user && binding.namespace === namespace).flatMap((binding) => binding.rules);
  const rows = rules.flatMap((rule) => rule.apiGroups.flatMap((group) => rule.resources.map((resource) => [group === '' ? resource : `${resource}.${group}`, '[]', `[${(rule.resourceNames ?? []).join(' ')}]`, `[${rule.verbs.join(' ')}]`])));
  const head = ['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'];
  const table = [head, ...rows];
  const widths = head.map((_, column) => Math.max(...table.map((row) => (row[column] ?? '').length)));
  return table.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd((widths[column] ?? 0) + 3))).join(''));
}

// --- Identities and roles used in this building --------------------------------------------

export const STOREFRONT = 'system:serviceaccount:shop:storefront';

/** The parts of the built-in ClusterRoles that matter here. */
export const EDIT_RULES: PolicyRule[] = [
  { apiGroups: [''], resources: ['configmaps', 'secrets', 'services', 'pods'], verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection'] },
  { apiGroups: ['apps'], resources: ['deployments'], verbs: ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection'] },
];

/** `view` leaves Secrets out on purpose. */
export const VIEW_RULES: PolicyRule[] = [
  { apiGroups: [''], resources: ['configmaps', 'services', 'pods', 'pods/log'], verbs: ['get', 'list', 'watch'] },
  { apiGroups: ['apps'], resources: ['deployments'], verbs: ['get', 'list', 'watch'] },
];

export function bind(role: string, rules: PolicyRule[], user = STOREFRONT, namespace = 'shop'): RoleBinding {
  return { user, namespace, role, rules };
}
