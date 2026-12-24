import { pathOf, type Result } from '@techverse/practice-room';
import { ApiError, type Draft } from '../cluster/api';
import type { Container, Service } from '../cluster/types';
import { clone, encode } from '../cluster/units';
import { KubectlError, type Call, type Verb } from './call';
import { toJson, toYaml } from './output';
import { resourceName } from '../cluster/kinds';
import { createFromFiles } from './resources';
import { findOne } from './select';

/** The commands that build an object from flags: `create …`, `run`, `expose`, `autoscale`. */

/** Stores a draft, or prints it with `--dry-run=client -o yaml`. */
export function submit(call: Call, draft: Draft, verb = 'created'): Result {
  const kind = call.kind(draft.kind);
  const full: Draft = { apiVersion: kind.apiVersion, ...draft };
  if (kind.namespaced) full.metadata = { ...full.metadata, namespace: call.namespace };
  const name = `${resourceName(draft.kind)}/${draft.metadata.name}`;
  const format = call.flags.value('output');
  if (call.dryRun === 'client') return { out: format === 'yaml' ? toYaml(full) : format === 'json' ? toJson(full) : `${name} ${verb} (dry run)\n` };
  call.authorize('create', kind.plural, full.metadata.namespace);
  const object = call.dryRun === 'server' ? call.api.admit(full) : call.api.create(full);
  if (format === 'yaml') return { out: toYaml(object) };
  if (format === 'json') return { out: toJson(object) };
  return { out: format === 'name' ? `${name}\n` : `${name} ${verb}${call.dryRun === 'server' ? ' (server dry run)' : ''}\n` };
}

function one(_call: Call, args: string[], what: string): string {
  if (args.length !== 1) throw new KubectlError(`exactly one NAME is required, got ${args.length}\nSee 'kubectl create ${what} -h' for help and examples`);
  return args[0];
}

const required = (call: Call, flag: string): string => {
  const value = call.flags.value(flag);
  if (value === undefined) throw new KubectlError(`required flag(s) "${flag}" not set`);
  return value;
};

/** `--from-literal`, `--from-file`, `--from-env-file` as one map. */
function dataOf(call: Call): Record<string, string> {
  const { ctx, flags } = call;
  const data: Record<string, string> = {};
  const read = (path: string) => {
    const full = pathOf(ctx, path);
    if (!ctx.host.fs.exists(full)) throw new KubectlError(`open ${path}: no such file or directory`);
    return ctx.host.fs.read(full);
  };
  const put = (key: string, value: string) => {
    if (key in data) throw new KubectlError(`cannot add key ${key}, another key by that name already exists in Data for ConfigMap`);
    data[key] = value;
  };
  for (const literal of flags.list('from-literal')) {
    if (!literal.includes('=')) throw new KubectlError(`invalid literal source ${literal}, expected key=value`);
    put(literal.slice(0, literal.indexOf('=')), literal.slice(literal.indexOf('=') + 1));
  }
  for (const file of flags.list('from-file')) {
    const [key, path] = file.includes('=') ? [file.slice(0, file.indexOf('=')), file.slice(file.indexOf('=') + 1)] : [file.split('/').pop() ?? file, file];
    const full = pathOf(ctx, path);
    if (ctx.host.fs.exists(full) && ctx.host.fs.stat(full).type === 'dir') for (const [name, node] of ctx.host.fs.list(full)) if (node.type === 'file') put(name, node.content);
    if (!ctx.host.fs.exists(full) || ctx.host.fs.stat(full).type === 'file') put(key, read(path));
  }
  for (const file of flags.list('from-env-file')) for (const line of read(file).split('\n')) if (/^\s*[\w.-]+=/.test(line)) put(line.trim().slice(0, line.trim().indexOf('=')), line.trim().slice(line.trim().indexOf('=') + 1));
  return data;
}

const MAKERS: Record<string, (call: Call, args: string[]) => Draft> = {
  namespace: (call, args) => ({ kind: 'Namespace', metadata: { name: one(call, args, 'namespace') } }),
  configmap: (call, args) => ({ kind: 'ConfigMap', metadata: { name: one(call, args, 'configmap') }, data: dataOf(call) }),
  serviceaccount: (call, args) => ({ kind: 'ServiceAccount', metadata: { name: one(call, args, 'serviceaccount') } }),
  secret(call, [type, ...args]) {
    const name = one(call, args, `secret ${type ?? ''}`);
    if (type === 'generic') return { kind: 'Secret', type: call.flags.value('type') ?? 'Opaque', metadata: { name }, data: Object.fromEntries(Object.entries(dataOf(call)).map(([key, value]) => [key, encode(value)])) };
    if (type === 'docker-registry') {
      const [host, username, password] = [call.flags.value('docker-server') ?? 'https://index.docker.io/v1/', required(call, 'docker-username'), required(call, 'docker-password')];
      return { kind: 'Secret', type: 'kubernetes.io/dockerconfigjson', metadata: { name }, data: { '.dockerconfigjson': encode(JSON.stringify({ auths: { [host]: { username, password, auth: btoa(`${username}:${password}`) } } })) } };
    }
    if (type === 'tls') {
      const read = (flag: string) => {
        const path = pathOf(call.ctx, required(call, flag));
        if (!call.ctx.host.fs.exists(path)) throw new KubectlError(`open ${path}: no such file or directory`);
        return encode(call.ctx.host.fs.read(path));
      };
      return { kind: 'Secret', type: 'kubernetes.io/tls', metadata: { name }, data: { 'tls.crt': read('cert'), 'tls.key': read('key') } };
    }
    throw new KubectlError(`Create a secret with specified type: docker-registry, generic or tls. "${type ?? ''}" is none of them.`);
  },
  deployment(call, args) {
    const name = one(call, args, 'deployment');
    const image = required(call, 'image');
    const port = call.flags.value('port');
    const container = { name: image.split('/').pop()?.split(':')[0].replace(/[^a-z0-9-]/g, '-') ?? name, image, ...(port ? { ports: [{ containerPort: Number(port) }] } : {}), ...(call.flags.after.length > 0 ? { command: call.flags.after } : {}) };
    return { kind: 'Deployment', metadata: { name, labels: { app: name } }, spec: { replicas: Number(call.flags.value('replicas') ?? 1), selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers: [container] } } } };
  },
  job(call, args) {
    const name = one(call, args, 'job');
    const from = call.flags.value('from');
    if (from) {
      const [type, cron] = from.split('/');
      if (!cron || call.kind(type).kind !== 'CronJob') throw new KubectlError(`from must be an existing cronjob`);
      const source = call.api.get('CronJob', cron, call.namespace);
      if (!source) throw new KubectlError(`cronjobs.batch "${cron}" not found`, { plain: false });
      return { kind: 'Job', metadata: { name, annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' }, ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: cron, uid: source.metadata.uid, controller: true }] }, spec: clone(source.spec.jobTemplate.spec) as unknown as Record<string, unknown> };
    }
    return { kind: 'Job', metadata: { name }, spec: { template: { spec: { restartPolicy: 'Never', containers: [{ name, image: required(call, 'image'), ...(call.flags.after.length > 0 ? { command: call.flags.after } : {}) }] } } } };
  },
  cronjob(call, args) {
    const name = one(call, args, 'cronjob');
    return { kind: 'CronJob', metadata: { name }, spec: { schedule: required(call, 'schedule'), jobTemplate: { spec: { template: { spec: { restartPolicy: call.flags.value('restart') ?? 'OnFailure', containers: [{ name, image: required(call, 'image'), ...(call.flags.after.length > 0 ? { command: call.flags.after } : {}) }] } } } } } };
  },
  service(call, [type, ...args]) {
    const name = one(call, args, `service ${type ?? ''}`);
    const kinds: Record<string, string> = { clusterip: 'ClusterIP', nodeport: 'NodePort', loadbalancer: 'LoadBalancer', externalname: 'ExternalName' };
    if (!type || !kinds[type]) throw new KubectlError('Create a service using a specified subcommand: clusterip, externalname, loadbalancer, nodeport.');
    if (type === 'externalname') return { kind: 'Service', metadata: { name, labels: { app: name } }, spec: { type: 'ExternalName', externalName: required(call, 'external-name') } };
    const ports = call.flags.list('tcp').flatMap((entry) => entry.split(',')).map((entry) => {
      const [port, target = port] = entry.split(':');
      return { name: entry.replace(':', '-'), port: Number(port), targetPort: /^\d+$/.test(target) ? Number(target) : target, protocol: 'TCP' };
    });
    if (ports.length === 0) throw new KubectlError('at least one tcp port specifier must be provided');
    return { kind: 'Service', metadata: { name, labels: { app: name } }, spec: { type: kinds[type], selector: { app: name }, ports, ...(call.flags.value('clusterip') === 'None' ? { clusterIP: 'None' } : {}) } };
  },
  ingress(call, args) {
    const rules = call.flags.list('rule').map((rule) => {
      const match = /^([^/=]*)(\/[^=]*)=([^:]+):([^,]+)(?:,tls(?:=(.+))?)?$/.exec(rule);
      if (!match) throw new KubectlError(`rule ${rule} is invalid and should be in format host/path=svcname:svcport[,tls[=secret]]`);
      const [, host, path, service, port, secret] = match;
      return { host, path: path.replace(/\*$/, ''), prefix: path.endsWith('*'), service, port, secret: rule.includes(',tls') ? (secret ?? '') : undefined };
    });
    if (rules.length === 0) throw new KubectlError('not enough information provided: every ingress has to either specify a default-backend (which catches all traffic) or a list of rules (which catch specific paths)');
    const hosts = [...new Set(rules.map((rule) => rule.host))];
    const tls = rules.filter((rule) => rule.secret !== undefined);
    return {
      kind: 'Ingress',
      metadata: { name: one(call, args, 'ingress') },
      spec: {
        ...(call.flags.value('class') ? { ingressClassName: call.flags.value('class') } : {}),
        rules: hosts.map((host) => ({ ...(host ? { host } : {}), http: { paths: rules.filter((rule) => rule.host === host).map((rule) => ({ path: rule.path, pathType: rule.prefix ? 'Prefix' : 'Exact', backend: { service: { name: rule.service, port: /^\d+$/.test(rule.port) ? { number: Number(rule.port) } : { name: rule.port } } } })) } })),
        ...(tls.length > 0 ? { tls: tls.map((rule) => ({ hosts: [rule.host], ...(rule.secret ? { secretName: rule.secret } : {}) })) } : {}),
      },
    };
  },
  role: (call, args) => roleDraft(call, 'Role', one(call, args, 'role')),
  clusterrole: (call, args) => roleDraft(call, 'ClusterRole', one(call, args, 'clusterrole')),
  rolebinding: (call, args) => bindingDraft(call, 'RoleBinding', one(call, args, 'rolebinding')),
  clusterrolebinding: (call, args) => bindingDraft(call, 'ClusterRoleBinding', one(call, args, 'clusterrolebinding')),
  quota: (call, args) => ({ kind: 'ResourceQuota', metadata: { name: one(call, args, 'quota') }, spec: { hard: pairsOf(call.flags.value('hard')) } }),
  poddisruptionbudget: (call, args) => {
    const count = (name: string) => {
      const value = call.flags.value(name);
      return value === undefined ? undefined : value.endsWith('%') ? value : Number(value);
    };
    const [least, most] = [count('min-available'), count('max-unavailable')];
    return { kind: 'PodDisruptionBudget', metadata: { name: one(call, args, 'pdb') }, spec: { ...(least !== undefined ? { minAvailable: least } : {}), ...(most !== undefined ? { maxUnavailable: most } : {}), selector: { matchLabels: pairsOf(required(call, 'selector')) } } };
  },
  priorityclass: (call, args) => ({ kind: 'PriorityClass', metadata: { name: one(call, args, 'priorityclass') }, value: Number(required(call, 'value')) }),
};
const ALIASES: Record<string, string> = { ns: 'namespace', cm: 'configmap', sa: 'serviceaccount', deploy: 'deployment', cj: 'cronjob', svc: 'service', ing: 'ingress', pdb: 'poddisruptionbudget', pc: 'priorityclass', resourcequota: 'quota' };

export const pairsOf = (text: string | undefined): Record<string, string> => Object.fromEntries((text ?? '').split(',').filter(Boolean).map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));

function roleDraft(call: Call, kind: string, name: string): Draft {
  const resources = call.flags.list('resource').flatMap((entry) => entry.split(','));
  const verbs = call.flags.list('verb').flatMap((entry) => entry.split(','));
  if (verbs.length === 0) throw new KubectlError('at least one verb must be specified');
  if (resources.length === 0) throw new KubectlError('one or more resources must be specified');
  const groups = new Map<string, string[]>();
  for (const entry of resources) {
    const [type, sub] = entry.split('/');
    const found = call.kind(type);
    const group = found.apiVersion.includes('/') ? found.apiVersion.split('/')[0] : '';
    groups.set(group, [...(groups.get(group) ?? []), `${found.plural}${sub ? `/${sub}` : ''}`]);
  }
  return { kind, metadata: { name }, rules: [...groups].map(([group, list]) => ({ apiGroups: [group], resources: list, verbs })) };
}

function bindingDraft(call: Call, kind: string, name: string): Draft {
  const [role, clusterRole] = [call.flags.value('role'), call.flags.value('clusterrole')];
  if ((role === undefined) === (clusterRole === undefined)) throw new KubectlError('exactly one of clusterrole or role must be specified');
  const accounts = call.flags.list('serviceaccount').map((entry) => {
    const [namespace, account] = entry.split(':');
    if (!account) throw new KubectlError('serviceaccount must be <namespace>:<name>');
    return { kind: 'ServiceAccount', name: account, namespace };
  });
  return { kind, metadata: { name }, roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: clusterRole ? 'ClusterRole' : 'Role', name: clusterRole ?? role ?? '' }, subjects: [...call.flags.list('user').map((user) => ({ apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: user })), ...accounts] };
}

const create: Verb = {
  usage: 'kubectl create (-f FILENAME | TYPE NAME [flags])',
  examples: ['kubectl create deployment hello --image=nginx:1.29-alpine --replicas=2', 'kubectl create configmap app --from-literal=LOG_LEVEL=debug', 'kubectl create secret generic db --from-literal=password=…', 'kubectl create job backup-now --from=cronjob/db-backup', 'kubectl create deployment hello --image=nginx --dry-run=client -o yaml > hello.yaml'],
  value: 'filename|f kustomize|k output|o image replicas|r port from-literal from-file from-env-file type docker-server docker-username docker-password docker-email cert key schedule restart from tcp external-name clusterip rule class verb resource role clusterrole serviceaccount user hard min-available max-unavailable selector|l value',
  bool: 'dry-run validate recursive|R save-config edit',
  run(call) {
    const [type, ...args] = call.args;
    if (call.flags.list('filename').length + call.flags.list('kustomize').length > 0) return createFromFiles(call);
    if (!type) throw new KubectlError('must specify one of -f and -k, or a type to create');
    const name = ALIASES[type] ?? type;
    const maker = MAKERS[name];
    if (!maker) throw new KubectlError(`Unexpected args: [${call.args.join(' ')}]\nSee 'kubectl create -h' for help and examples`);
    // A resource flag may have been meant for a deployment name written twice.
    return submit(call, maker(call, args));
  },
};

const expose: Verb = {
  usage: 'kubectl expose (TYPE NAME | TYPE/NAME) --port=80 [--target-port=8080] [--name=…] [--type=ClusterIP]',
  examples: ['kubectl expose deployment hello --port=80 --target-port=8080', 'kubectl expose pod web-0 --port=80 --type=NodePort'],
  value: 'port target-port name type protocol selector|l cluster-ip output|o labels',
  bool: 'dry-run',
  run(call) {
    const [type, name] = call.args[0]?.includes('/') ? call.args[0].split('/') : call.args;
    if (!type || !name) throw new KubectlError('You must provide one or more resources by argument or filename.');
    const kind = call.kind(type);
    if (!['Deployment', 'Pod', 'ReplicaSet', 'Service'].includes(kind.kind)) throw new KubectlError(`cannot expose a ${kind.kind}${kind.apiVersion.includes('/') ? `.${kind.apiVersion.split('/')[0]}` : ''}`);
    const object = findOne(call.cluster, kind, name, call.namespace) as unknown as { metadata: { labels?: Record<string, string> }; spec: { selector?: { matchLabels?: Record<string, string> } | Record<string, string>; template?: { spec: { containers: Container[] } }; containers?: Container[] } };
    const labels = call.flags.value('selector') ? pairsOf(call.flags.value('selector')) : ((object.spec.selector as { matchLabels?: Record<string, string> } | undefined)?.matchLabels ?? object.metadata.labels ?? {});
    const ports = (object.spec.template?.spec.containers ?? object.spec.containers ?? []).flatMap((container) => container.ports ?? []);
    const port = call.flags.value('port') ?? (ports[0] ? String(ports[0].containerPort) : undefined);
    if (port === undefined) throw new KubectlError("couldn't find port via --port flag or introspection\nSee 'kubectl expose -h' for help and examples");
    const target = call.flags.value('target-port') ?? port;
    const spec: Service['spec'] = { selector: labels, ports: [{ port: Number(port), targetPort: /^\d+$/.test(target) ? Number(target) : target, protocol: call.flags.value('protocol') ?? 'TCP' }], ...(call.flags.value('type') ? { type: call.flags.value('type') } : {}), ...(call.flags.value('cluster-ip') ? { clusterIP: call.flags.value('cluster-ip') } : {}) };
    return submit(call, { kind: 'Service', metadata: { name: call.flags.value('name') ?? name, labels }, spec }, 'exposed');
  },
};

const autoscale: Verb = {
  usage: 'kubectl autoscale (TYPE NAME | TYPE/NAME) --min=2 --max=8 --cpu=70%',
  examples: ['kubectl autoscale deployment web --min=3 --max=6 --cpu=70%'],
  value: 'min max cpu-percent cpu memory name output|o',
  bool: 'dry-run',
  run(call) {
    const [type, name] = call.args[0]?.includes('/') ? call.args[0].split('/') : call.args;
    if (!type || !name) throw new KubectlError('You must provide one or more resources by argument or filename.');
    const kind = call.kind(type);
    findOne(call.cluster, kind, name, call.namespace);
    if (!['Deployment', 'ReplicaSet', 'StatefulSet'].includes(kind.kind)) throw new ApiError('NotFound', 'the server could not find the requested resource');
    const max = required(call, 'max');
    const percent = Number((call.flags.value('cpu') ?? call.flags.value('cpu-percent') ?? '80').replace('%', ''));
    return submit(call, { kind: 'HorizontalPodAutoscaler', metadata: { name: call.flags.value('name') ?? name }, spec: { scaleTargetRef: { apiVersion: kind.apiVersion, kind: kind.kind, name }, ...(call.flags.value('min') ? { minReplicas: Number(call.flags.value('min')) } : {}), maxReplicas: Number(max), metrics: [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: percent } } }] } }, 'autoscaled');
  },
};

export const CREATE_VERBS: Record<string, Verb> = { create, expose, autoscale };
