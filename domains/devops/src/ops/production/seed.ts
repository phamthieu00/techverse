import { parseAllDocuments } from 'yaml';
import type { Api, Draft } from '../cluster/api';
import { Cluster } from '../cluster/cluster';
import { writeCertificate } from '../cluster/network';
import { publish } from '../cluster/kubelet';
import { PRIVATE_HOST, REGISTRY_USER } from '../cluster/registry';
import type { Condition, KObject } from '../cluster/types';
import { encode, fromIso, hash, iso } from '../cluster/units';
import { REPO_CHARTS, type Chart } from '../helm/charts';
import { installAt } from '../helm/release';
import { API_CURRENT, apiManifest, SHOP_FILES } from './manifests';
import { addMachines, platformObjects } from './platform';

export const DB_PASSWORD = 'folded-7-times';
export const SHOP_HOST = 'shop.paperboat.example';
const DAY = 86_400_000;

export const documents = (text: string): Draft[] => parseAllDocuments(text).flatMap((document) => (document.contents === null ? [] : [document.toJS() as Draft]));

export const LAST_APPLIED = 'kubectl.kubernetes.io/last-applied-configuration';

/** Creates or updates, the way `kubectl apply` would, and leaves the same annotation. */
export function applyDraft(api: Api, draft: Draft): KObject {
  const text = `${JSON.stringify({ ...draft, metadata: { annotations: {}, ...draft.metadata } })}\n`;
  const next: Draft = { ...structuredClone(draft), metadata: { ...draft.metadata, annotations: { ...draft.metadata.annotations, [LAST_APPLIED]: text } } };
  const known = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
  return known ? api.update(next).object : api.create(next);
}

export function pullSecret(namespace: string, password = REGISTRY_USER.password, name = 'regcred'): Draft {
  const auth = btoa(`${REGISTRY_USER.name}:${password}`);
  return { kind: 'Secret', type: 'kubernetes.io/dockerconfigjson', metadata: { name, namespace }, data: { '.dockerconfigjson': encode(JSON.stringify({ auths: { [PRIVATE_HOST]: { username: REGISTRY_USER.name, password, auth } } })) } };
}

const secret = (namespace: string, name: string, values: Record<string, string>): Draft => ({ kind: 'Secret', metadata: { name, namespace }, data: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, encode(value)])) });

/** A small copy of the shop, for trying things out. */
function stagingFiles(): Draft[] {
  const keep = new Set(['ConfigMap', 'Deployment', 'Service', 'StatefulSet']);
  return [...documents(SHOP_FILES['postgres.yaml']), ...documents(SHOP_FILES['payments.yaml']), ...documents(SHOP_FILES['api.yaml']), ...documents(SHOP_FILES['web.yaml'])]
    .filter((draft) => keep.has(draft.kind))
    .map((draft) => {
      const text = JSON.stringify(draft).replaceAll('"namespace":"shop"', '"namespace":"staging"').replace(/"replicas":\d+/, '"replicas":1').replace('"storage":"20Gi"', '"storage":"5Gi"').replace(`shop/api:${API_CURRENT}`, 'shop/api:1.9.2').replace('"LOG_LEVEL":"info"', '"LOG_LEVEL":"debug","CHECKOUT_TIMEOUT_MS":"3000"').replace('"serviceAccountName":"api",', '');
      return JSON.parse(text) as Draft;
    });
}

/** Builds the production cluster and lets it run until everything is up. */
export function production(now: number, shell: Cluster['shell'] = null, begin?: (cluster: Cluster) => void): Cluster {
  // The cluster starts a little earlier, so that it is settled when the lab opens.
  const cluster = new Cluster(now - 400_000);
  cluster.shell = shell;
  begin?.(cluster);
  const { api } = cluster;
  api.create({ kind: 'Namespace', metadata: { name: 'default' } });
  const [namespaces, platform] = [platformObjects().filter((draft) => draft.kind === 'Namespace'), platformObjects().filter((draft) => draft.kind !== 'Namespace')];
  for (const draft of namespaces) api.create(draft);
  api.create(pullSecret('kube-system'));
  addMachines(cluster);
  for (const draft of platform) api.create(draft);
  run(cluster, 40);

  const [home, ...rules] = documents(SHOP_FILES['00-namespace.yaml']);
  applyDraft(api, home);
  for (const draft of rules) applyDraft(api, draft);
  for (const namespace of ['shop', 'staging']) {
    if (namespace === 'staging') api.create({ kind: 'Namespace', metadata: { name: 'staging', labels: { team: 'storefront' } } });
    api.create(pullSecret(namespace));
    api.create(secret(namespace, 'api-secrets', { DB_PASSWORD }));
    api.create(secret(namespace, 'postgres-auth', { password: DB_PASSWORD }));
    api.create(secret(namespace, 'payments-secrets', { PROVIDER_KEY: 'pk_test_51paperboat' }));
  }
  const certificate = { subject: SHOP_HOST, issuer: "C = US, O = Let's Encrypt, CN = R13", names: [SHOP_HOST], notBefore: now - 21 * DAY, notAfter: now + 69 * DAY };
  api.create({ kind: 'Secret', type: 'kubernetes.io/tls', metadata: { name: 'shop-tls', namespace: 'shop' }, data: { 'tls.crt': encode(writeCertificate(certificate)), 'tls.key': encode('-----BEGIN PRIVATE KEY-----\n(lab key)\n-----END PRIVATE KEY-----\n') } });

  for (const [name, text] of Object.entries(SHOP_FILES)) {
    if (name === '00-namespace.yaml' || name === 'api.yaml' || name === 'web.yaml') continue;
    for (const draft of documents(text)) applyDraft(api, draft);
  }
  for (const namespace of ['shop', 'staging']) installAt(api, REPO_CHARTS.at(-1) as Chart, 'redis', namespace, now - 96 * DAY);
  // Two releases, so that there is a history to go back to.
  for (const draft of documents(apiManifest('1.8.1'))) applyDraft(api, draft);
  for (const draft of documents(SHOP_FILES['web.yaml'].replace('web:3.4.1', 'web:3.4.0'))) applyDraft(api, draft);
  api.create({ kind: 'Job', metadata: { name: 'migrate-0042', namespace: 'shop' }, spec: { backoffLimit: 2, template: { metadata: { labels: { app: 'db-backup', job: 'migrate' } }, spec: { restartPolicy: 'Never', containers: [{ name: 'migrate', image: 'postgres:18.1-alpine', command: ['sh', '-c', 'until pg_isready -h postgres; do sleep 2; done; echo "migration 0042 applied"'] }] } } } });
  for (const draft of stagingFiles()) applyDraft(api, draft);
  const tls = api.get('Certificate', 'shop-tls', 'shop') as (KObject & { status?: { notAfter: string; conditions: Condition[] } }) | undefined;
  if (tls) tls.status = { notAfter: iso(certificate.notAfter), conditions: [{ type: 'Ready', status: 'True', reason: 'Ready', message: 'Certificate is up to date and has not expired', lastTransitionTime: iso(now - 21 * DAY) }] };
  run(cluster, 60);
  const cron = api.get('CronJob', 'db-backup', 'shop');
  // The backups of the last two nights.
  if (cron) for (const night of [2, 1]) api.create({ kind: 'Job', metadata: { name: `db-backup-${lastBackup(now, night) / 60_000}`, namespace: 'shop', labels: { app: 'db-backup' }, ownerReferences: [{ apiVersion: 'batch/v1', kind: 'CronJob', name: 'db-backup', uid: cron.metadata.uid, controller: true }] }, spec: structuredClone(cron.spec.jobTemplate.spec) as unknown as Record<string, unknown> });
  const volume = api.get('PersistentVolumeClaim', 'data-postgres-0', 'shop');
  if (volume) Object.assign(cluster.diskOf(volume).data, { 'table:shop:customers': '8112', 'table:shop:orders': '20417', 'table:shop:products': '3' });
  for (const draft of [...documents(SHOP_FILES['api.yaml']), ...documents(SHOP_FILES['web.yaml'])]) applyDraft(api, draft);
  run(cluster, 120);
  cluster.traffic = { host: SHOP_HOST, secure: true, journeys: [{ id: 'home', method: 'GET', path: '/', rps: 30 }, { id: 'products', method: 'GET', path: '/api/products', rps: 24 }, { id: 'checkout', method: 'POST', path: '/api/checkout', rps: 6 }] };
  cluster.catchUp(now - 5000);
  ageBy(cluster, now);
  const backups = api.get('PersistentVolumeClaim', 'db-backups', 'shop');
  if (cron && backups) {
    cron.status = { ...cron.status, lastScheduleTime: iso(lastBackup(now, 1)), lastSuccessfulTime: iso(lastBackup(now, 1) + 9000) };
    const { entries } = cluster.diskOf(backups).dir;
    const [file] = entries.values();
    entries.clear();
    if (file?.type === 'file') for (const night of [2, 1]) entries.set(`shop-${iso(lastBackup(now, night)).slice(0, 10)}.sql`, { ...file, mtime: lastBackup(now, night) });
  }
  cluster.catchUp(now);
  api.events = [];
  return cluster;
}

/** When the backup ran, some nights ago: 19:30 UTC. */
const lastBackup = (now: number, nights: number): number => fromIso(`${iso(now - nights * DAY).slice(0, 10)}T19:30:00Z`);

function run(cluster: Cluster, seconds: number): void {
  cluster.catchUp(cluster.now + seconds * 1000);
}

/** Makes the cluster look as old as a real one: weeks for the objects, days for the pods. */
function ageBy(cluster: Cluster, now: number): void {
  const { api } = cluster;
  const started = new Map<string, number>();
  const shift = (text: string | undefined, by: number) => iso(fromIso(text) - by);
  for (const object of api.all()) {
    const seed = hash(`${object.kind}/${object.metadata.namespace}/${object.metadata.name}`);
    const old = object.kind === 'ReplicaSet' && (object as unknown as { spec: { replicas: number } }).spec.replicas === 0;
    // A volume was made for its claim, and is as old as that.
    const home = (object as unknown as { spec?: { claimRef?: { namespace?: string } } }).spec?.claimRef?.namespace ?? object.metadata.namespace;
    const platform = !['shop', 'staging'].includes(home ?? '');
    const backup = /^db-backup-(\d+)/.exec(object.metadata.name);
    const by = backup && object.kind !== 'CronJob' ? fromIso(object.metadata.creationTimestamp) - Number(backup[1]) * 60_000 : object.kind === 'Pod' ? (2 + (seed % 4)) * DAY + (seed % 80_000) * 1000 : (object.kind === 'ReplicaSet' ? (old ? 26 : 9) : platform ? 212 : 96) * DAY + (seed % 40_000) * 1000;
    object.metadata.creationTimestamp = shift(object.metadata.creationTimestamp, by);
    const { status } = object as unknown as { status?: { conditions?: Condition[]; startTime?: string; completionTime?: string } };
    for (const condition of status?.conditions ?? []) condition.lastTransitionTime = shift(condition.lastTransitionTime, by);
    if (status?.startTime) status.startTime = shift(status.startTime, by);
    if (status?.completionTime) status.completionTime = shift(status.completionTime, by);
    if (object.kind === 'Pod') started.set(object.metadata.uid, by);
  }
  for (const [uid, run] of cluster.runs) {
    const by = started.get(uid) ?? 0;
    for (const container of [...run.init, ...run.main]) {
      container.startedAt -= by;
      if (container.ended) Object.assign(container.ended, { startedAt: container.ended.startedAt - by, finishedAt: container.ended.finishedAt - by });
      container.log = container.log.map((line, index, all) => (index < all.length - 6 ? { ...line, at: line.at - by } : line)).filter((line) => line.at <= now);
      container.crashes = 0;
      const night = /^db-backup-(\d+)/.exec(run.pod.metadata.name);
      if (night) {
        const [ran, today] = [iso(Number(night[1]) * 60_000).slice(0, 10), iso(now).slice(0, 10)];
        container.log = container.log.map((line) => ({ ...line, text: line.text.replace(today, ran).replace(/\w{3} \d\d \d\d:\d\d(?= shop)/, new Date(Number(night[1]) * 60_000).toUTCString().replace(/^\w+, (\d+) (\w+) .*/, '$2 $1 02:30')) }));
      }
    }
    publish(cluster, run);
  }
}
