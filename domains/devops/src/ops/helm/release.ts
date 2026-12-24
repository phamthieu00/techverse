import { parse as parseYaml } from 'yaml';
import type { Api, Draft } from '../cluster/api';
import { kindOf } from '../cluster/kinds';
import type { KObject } from '../cluster/types';
import { decode, encode } from '../cluster/units';
import { checkDraft, mergeJson, mergeThree, parseManifests } from '../kubectl/manifest';
import type { Chart } from './charts';
import { Templates } from '../template';

/** Helm. Releases live in Secrets of the cluster, as they really do. */
export interface Release {
  name: string;
  namespace: string;
  revision: number;
  updated: number;
  status: 'deployed' | 'superseded' | 'failed' | 'uninstalled';
  description: string;
  chart: Pick<Chart, 'name' | 'version' | 'appVersion'>;
  /** What the user gave on top of the chart's own values. */
  config: Record<string, unknown>;
  /** All values together. */
  values: Record<string, unknown>;
  manifest: string;
  notes: string;
}

export type Values = Record<string, unknown>;
export class HelmError extends Error {}

export const secretName = (release: Pick<Release, 'name' | 'revision'>): string => `sh.helm.release.v1.${release.name}.v${release.revision}`;

export function saveRelease(api: Api, release: Release): void {
  const draft: Draft = {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'helm.sh/release.v1',
    metadata: { name: secretName(release), namespace: release.namespace, labels: { name: release.name, owner: 'helm', status: release.status, version: String(release.revision) } },
    data: { release: encode(JSON.stringify(release)) },
  };
  if (api.get('Secret', draft.metadata.name ?? '', release.namespace)) api.update(draft);
  else api.create(draft);
}

/** Every revision of a release, oldest first. */
export function revisionsOf(api: Api, name: string | undefined, namespace: string | undefined): Release[] {
  return api
    .list('Secret', namespace)
    .filter((secret) => secret.metadata.labels?.owner === 'helm' && (name === undefined || secret.metadata.labels.name === name))
    .map((secret) => JSON.parse(decode(secret.data?.release ?? '') ?? '{}') as Release)
    .sort((a, b) => a.revision - b.revision);
}

export function readYaml(text: string, source: string): Values {
  try {
    return (parseYaml(text) as Values | null) ?? {};
  } catch (error) {
    throw new HelmError(`failed to parse ${source}: error converting YAML to JSON: yaml: ${(error as Error).message.split('\n')[0]}`);
  }
}

export function render(chart: Chart, release: { name: string; namespace: string; revision: number; isInstall: boolean }, config: Values): { values: Values; manifest: string; notes: string } {
  const values = mergeJson(readYaml(chart.files['values.yaml'] ?? '', 'values.yaml'), config) as Values;
  const root = { Values: values, Release: { Name: release.name, Namespace: release.namespace, Revision: release.revision, IsInstall: release.isInstall, IsUpgrade: !release.isInstall, Service: 'Helm' }, Chart: { Name: chart.name, Version: chart.version, AppVersion: chart.appVersion, Description: chart.description }, Capabilities: { KubeVersion: { Version: 'v1.36.3', Major: '1', Minor: '36' } } };
  const engine = new Templates(root);
  const parsed = Object.entries(chart.files).filter(([file]) => file.startsWith('templates/')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, text]) => ({ file, nodes: engine.parse(`${chart.name}/${file}`, text) }));
  let manifest = '';
  let notes = '';
  for (const { file, nodes } of parsed) {
    if (file.split('/').pop()?.startsWith('_')) continue;
    const text = engine.render(`${chart.name}/${file}`, nodes);
    if (file.endsWith('NOTES.txt')) notes = text;
    else if (text.trim() !== '') manifest += `---\n# Source: ${chart.name}/${file}\n${text.trim()}\n`;
  }
  return { values, manifest, notes };
}

// --- Changing the cluster -----------------------------------------------------------------------------------

/** The order in which Helm creates things: what others need comes first. */
const ORDER = ['Namespace', 'NetworkPolicy', 'ResourceQuota', 'PodDisruptionBudget', 'ServiceAccount', 'Secret', 'ConfigMap', 'PersistentVolumeClaim', 'Role', 'RoleBinding', 'Service', 'DaemonSet', 'Deployment', 'HorizontalPodAutoscaler', 'StatefulSet', 'Job', 'CronJob', 'Ingress'];

export function objectsOf(manifest: string, namespace: string, check = true): Draft[] {
  return parseManifests(manifest, 'the rendered manifest')
    .map((draft) => {
      if (check) checkDraft(draft, '');
      if (kindOf(draft.kind)?.namespaced) draft.metadata.namespace ??= namespace;
      return draft;
    })
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

const same = (a: Draft, b: Draft): boolean => a.kind === b.kind && a.metadata.name === b.metadata.name && a.metadata.namespace === b.metadata.namespace;

/** Moves the cluster from one manifest to another: creates, changes, and deletes what is no longer there. */
export function applyManifest(api: Api, before: Draft[], after: Draft[], release: Pick<Release, 'name' | 'namespace'>): void {
  for (const draft of after) {
    const live = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
    const owned: Draft = { ...draft, metadata: { ...draft.metadata, labels: { ...draft.metadata.labels, 'app.kubernetes.io/managed-by': 'Helm' }, annotations: { ...draft.metadata.annotations, 'meta.helm.sh/release-name': release.name, 'meta.helm.sh/release-namespace': release.namespace } } };
    if (!live) {
      api.create(owned);
      continue;
    }
    const old = before.find((entry) => same(entry, draft));
    if (!old && live.metadata.annotations?.['meta.helm.sh/release-name'] !== release.name) throw new HelmError(`unable to continue with install: ${draft.kind} "${draft.metadata.name}" in namespace "${draft.metadata.namespace}" exists and cannot be imported into the current release: invalid ownership metadata; label validation error: missing key "app.kubernetes.io/managed-by": must be set to "Helm"`);
    const { status, ...body } = live as KObject & { status?: unknown };
    void status;
    api.update(mergeThree(old ?? {}, body, owned) as Draft);
  }
  for (const draft of before) {
    if (after.some((entry) => same(entry, draft))) continue;
    const live = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
    if (live) api.delete(live);
  }
}

/** Installs a chart without a client, for a cluster that is still being built. */
export function installAt(api: Api, chart: Chart, name: string, namespace: string, updated: number): void {
  const { values, manifest, notes } = render(chart, { name, namespace, revision: 1, isInstall: true }, {});
  const release: Release = { name, namespace, revision: 1, updated, status: 'deployed', description: 'Install complete', chart: { name: chart.name, version: chart.version, appVersion: chart.appVersion }, config: {}, values, manifest, notes };
  applyManifest(api, [], objectsOf(manifest, namespace), release);
  saveRelease(api, release);
}
