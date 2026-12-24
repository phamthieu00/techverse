import type { Command, Frame, Result } from '@techverse/practice-room';
import { KINDS, kindNamed } from '../cluster/kinds';
import type { OpsLab } from '../lab';
import { ADMIN_VERBS } from './admin';
import { Call, Flags, KubectlError, readConfig, reportOf, type Verb } from './call';
import { CREATE_VERBS } from './create';
import { OPERATE_VERBS } from './operate';
import { RESOURCE_VERBS } from './resources';
import { listOf } from './select';
import { WORKLOAD_VERBS } from './workloads';

export const VERBS: Readonly<Record<string, Verb>> = { ...RESOURCE_VERBS, ...CREATE_VERBS, ...WORKLOAD_VERBS, ...OPERATE_VERBS, ...ADMIN_VERBS };

const OVERVIEW: [title: string, verbs: string[]][] = [
  ['Look', ['get', 'describe', 'logs', 'events', 'top', 'explain', 'diff', 'wait']],
  ['Create and change', ['apply', 'create', 'run', 'expose', 'set', 'edit', 'patch', 'replace', 'label', 'annotate', 'delete', 'kustomize']],
  ['Releases and size', ['rollout', 'scale', 'autoscale']],
  ['Inside pods', ['exec', 'attach', 'debug', 'cp', 'port-forward']],
  ['Nodes and access', ['cordon', 'drain', 'uncordon', 'taint', 'auth', 'config']],
  ['The API', ['api-resources', 'api-versions', 'cluster-info', 'version']],
];

const overview = (): string => `kubectl controls the Kubernetes cluster manager.\n\n${OVERVIEW.map(([title, verbs]) => `${title}:\n${verbs.map((verb) => `  ${verb.padEnd(14)} ${VERBS[verb].usage.split('\n')[0]}\n`).join('')}`).join('\n')}\nUse "kubectl <command> --help" for examples of a command.\n`;
const helpOf = (verb: Verb): string => `Usage:\n  ${verb.usage}\n\nExamples:\n${verb.examples.map((line) => `  ${line}\n`).join('')}\nOptions:\n  ${[...(verb.value ?? '').split(' '), ...(verb.bool ?? '').split(' ')].filter(Boolean).map((flag) => `--${flag.replace('|', ', -')}`).join('\n  ')}\n`;

/** Puts flags that stand before the verb behind it: `kubectl -n shop get pods`. */
function reorder(args: readonly string[]): string[] {
  const front: string[] = [];
  let at = 0;
  while (at < args.length && args[at].startsWith('-')) {
    front.push(args[at]);
    if (!args[at].includes('=') && /^(-n|-s|--namespace|--context|--kubeconfig|--as|--server|--cluster|--user|--token)$/.test(args[at]) && at + 1 < args.length) front.push(args[++at]);
    at++;
  }
  const [verb, ...rest] = args.slice(at);
  return verb === undefined ? front : [verb, ...front, ...rest];
}

export const kubectl =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const [name, ...rest] = reorder(args);
    if (name === undefined || name === '--help' || name === '-h' || (name === 'help' && !rest[0])) return { out: overview() };
    if (name === 'help') return VERBS[rest[0]] ? { out: helpOf(VERBS[rest[0]]) } : { err: `Unknown help topic "${rest[0]}"\n`, code: 1 };
    const verb = VERBS[name];
    if (!verb) {
      const near = Object.keys(VERBS).filter((known) => known.startsWith(name.slice(0, 3)) || distance(known, name) <= 2);
      return { err: `error: unknown command "${name}" for "kubectl"\n${near.length > 0 ? `\nDid you mean this?\n${near.map((known) => `\t${known}\n`).join('')}` : ''}`, code: 1 };
    }
    try {
      const flags = new Flags(rest, verb, name);
      if (flags.has('help')) return { out: helpOf(verb) };
      const call = new Call(lab, ctx, flags);
      if (!verb.local) {
        if (call.config.contexts.length === 0) throw new KubectlError('The connection to the server localhost:8080 was refused - did you specify the right host or port?', { plain: true });
        if (!lab.cluster.apiUp()) throw new KubectlError(`The connection to the server ${call.server.replace(/^https?:\/\//, '')} was refused - did you specify the right host or port?`, { plain: true });
      }
      lab.world.facts.add(`kubectl:${name}`);
      return verb.run(call);
    } catch (error) {
      return reportOf(error);
    }
  };

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Completes verbs, kinds, names of objects, namespaces and containers. */
export function suggestKubectl(lab: OpsLab, frame: Frame, words: readonly string[], last: string): string[] | null {
  const args = words.slice(1);
  const verb = args.find((word) => VERBS[word]);
  if (!verb) return Object.keys(VERBS);
  const { api } = lab.cluster;
  const previous = words.at(-1) ?? '';
  const flag = (short: string, long: string): string | undefined => {
    const at = args.findIndex((word) => word === short || word === long);
    return at >= 0 ? args[at + 1] : args.find((word) => word.startsWith(`${long}=`))?.split('=')[1];
  };
  const named = (kind: string, namespace?: string) => listOf(lab.cluster, kind, namespace).map((object) => object.metadata.name);
  if (previous === '-n' || previous === '--namespace') return named('Namespace');
  if (previous === '-f' || previous === '--filename' || previous === '-k') return null;
  const config = readConfig({ host: frame.host } as never);
  const namespace = flag('-n', '--namespace') ?? config.contexts.find((entry) => entry.name === config['current-context'])?.context.namespace ?? 'default';
  const after = args.slice(args.indexOf(verb) + 1).filter((word) => !word.startsWith('-') && word !== flag('-n', '--namespace'));
  if (last.startsWith('--')) return `${VERBS[verb].value ?? ''} ${VERBS[verb].bool ?? ''}`.split(' ').filter(Boolean).map((name) => `--${name.split('|')[0]}`);
  if (previous === '-c' || previous === '--container') return api.list('Pod', namespace).find((pod) => after.includes(pod.metadata.name))?.spec.containers.map((container) => container.name) ?? [];
  if (verb === 'config') return after.length === 0 ? ['current-context', 'get-contexts', 'set-context', 'use-context', 'view'] : config.contexts.map((entry) => entry.name);
  if (last.includes('/')) {
    const type = last.slice(0, last.indexOf('/'));
    const kind = kindNamed(type);
    return kind ? named(kind.kind, kind.namespaced ? namespace : undefined).map((name) => `${type}/${name}`) : null;
  }
  if (verb === 'rollout' && after.length === 0) return ['history', 'pause', 'restart', 'resume', 'status', 'undo'];
  if (verb === 'set' && after.length === 0) return ['env', 'image', 'resources', 'selector', 'serviceaccount'];
  if (['logs', 'exec', 'attach', 'port-forward', 'debug'].includes(verb)) return after.length === 0 ? [...named('Pod', namespace), 'deploy/', 'svc/'] : [];
  if (['cordon', 'uncordon', 'drain'].includes(verb)) return named('Node');
  if (verb === 'top') return after.length === 0 ? ['nodes', 'pods'] : named(kindNamed(after[0])?.kind ?? 'Pod', namespace);
  const kinds = verb === 'rollout' || verb === 'set' ? after.slice(1) : after;
  if (kinds.length === 0) return KINDS.map((kind) => (kind.short[0] && kind.short[0].startsWith(last) && last !== '' ? kind.short[0] : kind.plural));
  const kind = kindNamed(kinds[0]);
  return kind ? named(kind.kind, kind.namespaced ? namespace : undefined) : null;
}
