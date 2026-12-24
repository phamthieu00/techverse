import { failure, joined, pathOf, type Command, type Ctx, type Result } from '@techverse/practice-room';
import { L } from '@techverse/i18n';
import { parse as parseYaml, stringify } from 'yaml';
import { ApiError, type Draft } from '../cluster/api';
import type { KObject } from '../cluster/types';
import { Call, Flags, KubectlError, table } from '../kubectl/call';
import { mergeJson } from '../kubectl/manifest';
import { progress, type Rollable } from '../kubectl/workloads';
import type { OpsLab } from '../lab';
import { REPO, REPO_CHARTS, type Chart } from './charts';
import { applyManifest, HelmError, objectsOf, readYaml, render, revisionsOf, saveRelease, secretName, type Release, type Values } from './release';
import { TemplateError } from '../template';

// --- Charts ---------------------------------------------------------------------------------------------

function chartAt(ctx: Ctx, ref: string, version: string | undefined): Chart {
  const [repo, name] = ref.split('/');
  if (repo === REPO.name && name !== undefined && !name.includes('/')) {
    const found = REPO_CHARTS.filter((chart) => chart.name === name);
    if (found.length === 0) throw new HelmError(`chart "${name}" matching ${version ?? ''} not found in ${repo} index. (try 'helm repo update'): no chart name found`);
    const chart = version === undefined ? found[0] : found.find((entry) => entry.version === version);
    if (!chart) throw new HelmError(`chart "${name}" matching ${version} not found in ${repo} index. (try 'helm repo update'): no chart version found for ${name}-${version}`);
    return chart;
  }
  const path = pathOf(ctx, ref).replace(/\/$/, '');
  const { fs } = ctx.host;
  if (!fs.exists(path)) throw new HelmError(/^[\w-]+\/[\w-]+$/.test(ref) && !ref.startsWith('.') ? `repo ${repo} not found` : `path "${ref}" not found`);
  if (!fs.exists(`${path}/Chart.yaml`)) throw new HelmError('Chart.yaml file is missing');
  const files: Record<string, string> = {};
  for (const [file, node] of fs.walk(path, { name: 'root', uid: 0, groups: [] })) if (node.type === 'file') files[file.slice(path.length + 1)] = node.content;
  const about = parseYaml(files['Chart.yaml']) as Partial<Chart>;
  if (!about.name || !about.version) throw new HelmError(`validation: chart.metadata.${about.name ? 'version' : 'name'} is required`);
  return { name: about.name, version: String(about.version), appVersion: String(about.appVersion ?? ''), description: about.description ?? '', files };
}

/** `a.b=1,c[0].d=x`. Numbers and booleans become what they look like, unless `text` says otherwise. */
export function setValue(values: Values, entry: string, text: boolean): Values {
  const next = structuredClone(values);
  for (const part of entry.split(/(?<!\\),(?=[\w.[\]-]+=)/)) {
    const equal = part.indexOf('=');
    if (equal < 0) throw new HelmError(`failed parsing --set data: key "${part}" has no value`);
    const path = part.slice(0, equal).split(/(?<!\\)\.|\[(\d+)\]/).filter((key) => key !== undefined && key !== '').map((key) => key.replaceAll('\\.', '.'));
    const raw = part.slice(equal + 1).replaceAll('\\,', ',');
    const value: unknown = text ? raw : raw === 'null' ? null : raw === 'true' || raw === 'false' ? raw === 'true' : /^-?(0|[1-9]\d*)$/.test(raw) ? Number(raw) : /^\{.*\}$/.test(raw) ? raw.slice(1, -1).split(',').filter(Boolean) : raw;
    let at: Values | unknown[] = next;
    path.forEach((key, index) => {
      const holder = at as Values;
      if (index === path.length - 1) holder[key] = value;
      else {
        if (typeof holder[key] !== 'object' || holder[key] === null) holder[key] = /^\d+$/.test(path[index + 1]) ? [] : {};
        at = holder[key] as Values;
      }
    });
  }
  return next;
}

function valuesFrom(call: Call, base: Values): Values {
  const { ctx, flags } = call;
  let config = base;
  for (const file of flags.list('values')) {
    if (file !== '-' && !ctx.host.fs.exists(pathOf(ctx, file))) throw new HelmError(`open ${file}: no such file or directory`);
    config = mergeJson(config, readYaml(file === '-' ? (ctx.stdin ?? '') : ctx.host.fs.read(pathOf(ctx, file)), file)) as Values;
  }
  for (const entry of flags.list('set')) config = setValue(config, entry, false);
  for (const entry of flags.list('set-string')) config = setValue(config, entry, true);
  return config;
}

// --- Releases ---------------------------------------------------------------------------------------------

/** `--wait`: until every workload is out, or the time is over. */
function settle(call: Call, objects: Draft[]): boolean {
  const { flags, api } = call;
  if (!flags.has('wait') && !flags.has('rollback-on-failure') && !flags.has('atomic')) return true;
  const text = flags.value('timeout') ?? '5m0s';
  const limit = [...text.matchAll(/(\d+)(h|m|s)/g)].reduce((sum, [, count, unit]) => sum + Number(count) * { h: 3600, m: 60, s: 1 }[unit as 'h' | 'm' | 's'], 0) || 300;
  return call.pass(limit, () =>
    objects.every((draft) => {
      if (draft.kind !== 'Deployment' && draft.kind !== 'StatefulSet' && draft.kind !== 'DaemonSet') return true;
      const live = api.get(draft.kind, draft.metadata.name ?? '', draft.metadata.namespace);
      return live !== undefined && progress(call, live as Rollable).done;
    }),
  );
}

const when = (time: number): string => {
  const [, day, date, month, year, clock] = /^(\w+), (\d+) (\w+) (\d+) (\S+)/.exec(new Date(time - 25_200_000).toUTCString()) ?? [];
  return `${day} ${month} ${Number(date).toString().padStart(2)} ${clock} ${year}`;
};
const statusText = (release: Release, withNotes = true): string => `NAME: ${release.name}\nLAST DEPLOYED: ${when(release.updated)}\nNAMESPACE: ${release.namespace}\nSTATUS: ${release.status}\nREVISION: ${release.revision}\nDESCRIPTION: ${release.description}\n${withNotes && release.notes ? `NOTES:\n${release.notes.trimEnd()}\n` : ''}`;

function named(call: Call, name: string | undefined, verb: string): Release[] {
  if (!name) throw new HelmError(`"helm ${verb}" requires at least 1 argument\n\nUsage:  helm ${VERBS[verb].usage}`);
  const found = revisionsOf(call.api, name, call.namespace);
  if (found.length === 0) throw new HelmError(`release: not found`);
  return found;
}

/** Puts a new revision in place. A failure leaves a failed revision behind, unless it may roll back. */
function deploy(call: Call, history: Release[], next: Omit<Release, 'revision' | 'updated' | 'status'>, verb: 'install' | 'upgrade' | 'rollback'): { release: Release; error?: string } {
  const { api, ctx, flags } = call;
  const last = history.at(-1);
  const current = [...history].reverse().find((entry) => entry.status === 'deployed') ?? last;
  const release: Release = { ...next, revision: (last?.revision ?? 0) + 1, updated: ctx.world.now, status: 'deployed' };
  const after = objectsOf(next.manifest, next.namespace);
  // A failed revision may have changed the cluster too, so its objects count as the state before.
  const before = last ? objectsOf(last.manifest, next.namespace, false) : [];
  let error: string | undefined;
  try {
    applyManifest(api, before, after, release);
    if (!settle(call, after)) error = 'context deadline exceeded';
  } catch (cause) {
    if (!(cause instanceof ApiError) && !(cause instanceof HelmError)) throw cause;
    error = cause.message;
  }
  if (error) Object.assign(release, { status: 'failed', description: `${verb === 'install' ? 'Release' : verb === 'upgrade' ? 'Upgrade' : 'Rollback'} "${release.name}" failed: ${error}` });
  else for (const entry of history) if (entry.status === 'deployed' || entry.status === 'failed') if (entry.status === 'deployed') saveRelease(api, { ...entry, status: 'superseded' });
  saveRelease(api, release);
  if (error && (flags.has('rollback-on-failure') || flags.has('atomic')) && verb !== 'rollback') {
    if (current) {
      deploy(call, [...history, release], { ...current, description: `Rollback to ${current.revision}` }, 'rollback');
      return { release, error: `release ${release.name} failed, and has been rolled back due to rollback-on-failure being set: ${error}` };
    }
    applyManifest(api, after, [], release);
    api.delete(api.get('Secret', secretName(release), release.namespace) as KObject);
    return { release, error: `release ${release.name} failed, and has been uninstalled due to rollback-on-failure being set: ${error}` };
  }
  return { release, ...(error ? { error } : {}) };
}

// --- Commands --------------------------------------------------------------------------------------------

interface Verb {
  usage: string;
  examples: string[];
  value?: string;
  bool?: string;
  local?: boolean;
  run(call: Call): Result;
}

const CHANGE = { value: 'values|f set set-string version timeout description history-max dry-run', bool: 'wait atomic rollback-on-failure create-namespace install|i reuse-values reset-values force dependency-update debug generate-name' };

function release(call: Call, verb: 'install' | 'upgrade'): Result {
  const { flags, args, namespace, api, ctx } = call;
  const [name, ref] = args;
  if (!name || !ref) throw new HelmError(`"helm ${verb}" requires 2 arguments\n\nUsage:  helm ${VERBS[verb].usage}`);
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name) || name.length > 53) throw new HelmError(`INSTALLATION FAILED: release name "${name}": invalid release name, must match regex ^[a-z0-9]([-a-z0-9]*[a-z0-9])?$ and the length must not be longer than 53`);
  const history = revisionsOf(api, name, namespace);
  const alive = history.filter((entry) => entry.status !== 'uninstalled');
  const head = verb === 'install' ? 'INSTALLATION FAILED' : 'UPGRADE FAILED';
  if (verb === 'install' && alive.length > 0) throw new HelmError(`${head}: cannot reuse a name that is still in use`);
  if (verb === 'upgrade' && alive.length === 0 && !flags.has('install')) throw new HelmError(`${head}: "${name}" has no deployed releases`);
  const chart = chartAt(ctx, ref, flags.value('version'));
  const isInstall = alive.length === 0;
  // Without new values an upgrade keeps the old ones; with any, it starts from the chart again.
  const given = flags.list('values').length + flags.list('set').length + flags.list('set-string').length > 0;
  const keep = !isInstall && !flags.has('reset-values') && (flags.has('reuse-values') || !given);
  const config = valuesFrom(call, keep ? (alive.at(-1)?.config ?? {}) : {});
  const { values, manifest, notes } = render(chart, { name, namespace, revision: (history.at(-1)?.revision ?? 0) + 1, isInstall }, config);
  const next = { name, namespace, description: isInstall ? 'Install complete' : 'Upgrade complete', chart: { name: chart.name, version: chart.version, appVersion: chart.appVersion }, config, values, manifest, notes };
  if (flags.value('dry-run') !== undefined && flags.value('dry-run') !== 'none') {
    objectsOf(manifest, namespace);
    return { out: `${statusText({ ...next, revision: (history.at(-1)?.revision ?? 0) + 1, updated: ctx.world.now, status: 'deployed', description: 'Dry run complete' }, false).replace('STATUS: deployed', 'STATUS: pending-install')}MANIFEST:\n${manifest}\nNOTES:\n${notes}` };
  }
  if (!api.get('Namespace', namespace)) {
    if (!flags.has('create-namespace')) throw new HelmError(`${head}: create: failed to create: namespaces "${namespace}" not found`);
    api.create({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } });
  }
  const { release: done, error } = deploy(call, alive, next, verb);
  if (error) return { err: `Error: ${isInstall ? 'INSTALLATION FAILED' : 'UPGRADE FAILED'}: ${error}\n`, code: 1 };
  return { out: `${verb === 'upgrade' ? (isInstall ? `Release "${name}" does not exist. Installing it now.\n` : `Release "${name}" has been upgraded. Happy Helming!\n`) : ''}${statusText(done)}` };
}

const chartName = (entry: Release): string => `${entry.chart.name}-${entry.chart.version}`;
const stamp = (time: number): string => `${new Date(time - 25_200_000).toISOString().replace('T', ' ').replace('Z', '')} +0000 UTC`;

/** Rows as a table, or as data for the next program. */
function listed(call: Call, keys: string[], rows: string[][]): string {
  const format = call.flags.value('output') ?? 'table';
  if (format === 'table') return table([keys.map((key) => key.toUpperCase().replace('_', ' ')), ...rows]);
  const data = rows.map((row) => Object.fromEntries(keys.map((key, index) => [key, key === 'revision' && !keys.includes('name') ? Number(row[index]) : row[index]])));
  if (format === 'json') return `${JSON.stringify(data)}\n`;
  if (format === 'yaml') return stringify(data);
  throw new HelmError(`invalid argument "${format}" for "-o, --output" flag: invalid format type`);
}

const VERBS: Record<string, Verb> = {
  list: {
    usage: 'list [-n NAMESPACE | -A] [-a] [-o table|json|yaml]',
    examples: ['helm list', 'helm list -A'],
    value: 'output|o',
    bool: 'all-namespaces|A all|a short|q failed',
    run(call) {
      const all = revisionsOf(call.api, undefined, call.everywhere ? undefined : call.namespace);
      const newest = new Map(all.map((entry) => [`${entry.namespace}/${entry.name}`, entry]));
      const shown = [...newest.values()].filter((entry) => entry.status !== 'uninstalled' || call.flags.has('all')).sort((a, b) => (a.name < b.name ? -1 : 1));
      if (call.flags.has('short')) return { out: joined(shown.map((entry) => entry.name)) };
      return { out: listed(call, ['name', 'namespace', 'revision', 'updated', 'status', 'chart', 'app_version'], shown.map((entry) => [entry.name, entry.namespace, String(entry.revision), stamp(entry.updated), entry.status, chartName(entry), entry.chart.appVersion])) };
    },
  },
  install: { usage: 'install NAME CHART [-f FILE] [--set KEY=VALUE] [--wait] [--dry-run=client]', examples: ['helm install notify ./notify/chart', 'helm install cache paperboat/redis --version 1.4.2 -n staging'], ...CHANGE, run: (call) => release(call, 'install') },
  upgrade: { usage: 'upgrade NAME CHART [--install] [-f FILE] [--set KEY=VALUE] [--wait] [--rollback-on-failure]', examples: ['helm upgrade notify ./notify/chart --set image.tag=0.2.0', 'helm upgrade --install notify ./notify/chart -f values.yaml --rollback-on-failure --timeout 2m'], ...CHANGE, run: (call) => release(call, 'upgrade') },
  rollback: {
    usage: 'rollback NAME [REVISION] [--wait]',
    examples: ['helm rollback notify', 'helm rollback notify 2 --wait'],
    value: 'timeout history-max',
    bool: 'wait force dry-run',
    run(call) {
      const history = named(call, call.args[0], 'rollback');
      const latest = history.at(-1) as Release;
      const wanted = call.args[1] === undefined || call.args[1] === '0' ? latest.revision - 1 : Number(call.args[1]);
      if (Number.isNaN(wanted)) throw new HelmError(`could not convert revision to a number: strconv.Atoi: parsing "${call.args[1]}": invalid syntax`);
      const target = history.find((entry) => entry.revision === wanted);
      if (!target) throw new HelmError(`release has no ${wanted} version`);
      const { error } = deploy(call, history, { ...target, description: `Rollback to ${target.revision}` }, 'rollback');
      return error ? { err: `Error: ${error}\n`, code: 1 } : { out: 'Rollback was a success! Happy Helming!\n' };
    },
  },
  history: {
    usage: 'history NAME [--max N] [-o table|json|yaml]',
    examples: ['helm history redis'],
    value: 'max output|o',
    run(call) {
      const all = named(call, call.args[0], 'history').slice(-Number(call.flags.value('max') ?? 256));
      call.lab.world.facts.add(`helm:history:${call.args[0]}`);
      return { out: listed(call, ['revision', 'updated', 'status', 'chart', 'app_version', 'description'], all.map((entry) => [String(entry.revision), when(entry.updated), entry.status, chartName(entry), entry.chart.appVersion, entry.description])) };
    },
  },
  status: {
    usage: 'status NAME [--revision N]',
    examples: ['helm status redis'],
    value: 'revision',
    run(call) {
      const all = named(call, call.args[0], 'status');
      return { out: statusText((call.flags.value('revision') ? all.find((entry) => entry.revision === Number(call.flags.value('revision'))) : all.at(-1)) ?? (all.at(-1) as Release)) };
    },
  },
  get: {
    usage: 'get values|manifest|notes|all NAME [--revision N] [-a] [-o json|yaml]',
    examples: ['helm get values redis', 'helm get values redis --all', 'helm get manifest redis --revision 1'],
    value: 'revision output|o',
    bool: 'all|a',
    run(call) {
      const [what, name] = call.args;
      if (!['values', 'manifest', 'notes', 'all'].includes(what ?? '')) throw new HelmError(`"helm get" needs one of: values, manifest, notes, all`);
      const all = named(call, name, 'get');
      const wanted = call.flags.value('revision');
      const entry = wanted ? all.find((candidate) => candidate.revision === Number(wanted)) : all.at(-1);
      if (!entry) throw new HelmError('release: not found');
      const format = call.flags.value('output');
      if (what === 'values' && (format === 'json' || format === 'yaml')) {
        const chosen = call.flags.has('all') ? entry.values : entry.config;
        return { out: format === 'json' ? `${JSON.stringify(chosen)}\n` : stringify(chosen) };
      }
      const values = call.flags.has('all') ? `COMPUTED VALUES:\n${stringify(entry.values)}` : `USER-SUPPLIED VALUES:\n${Object.keys(entry.config).length > 0 ? stringify(entry.config) : 'null\n'}`;
      return { out: what === 'values' ? values : what === 'manifest' ? entry.manifest : what === 'notes' ? `NOTES:\n${entry.notes}` : `${statusText(entry, false)}${values}MANIFEST:\n${entry.manifest}\nNOTES:\n${entry.notes}` };
    },
  },
  uninstall: {
    usage: 'uninstall NAME [--keep-history]',
    examples: ['helm uninstall notify'],
    value: 'timeout',
    bool: 'keep-history wait dry-run',
    run(call) {
      let out = '';
      if (call.args.length === 0) named(call, undefined, 'uninstall');
      for (const name of call.args) {
        const history = revisionsOf(call.api, name, call.namespace);
        const latest = history.at(-1);
        if (!latest || latest.status === 'uninstalled') throw new HelmError(`uninstall: Release not loaded: ${name}: release: not found`);
        applyManifest(call.api, objectsOf(latest.manifest, latest.namespace, false), [], latest);
        if (call.flags.has('keep-history')) saveRelease(call.api, { ...latest, status: 'uninstalled', description: 'Uninstallation complete' });
        else for (const entry of history) call.api.delete(call.api.get('Secret', secretName(entry), entry.namespace) as KObject);
        out += `release "${name}" uninstalled\n`;
      }
      return { out };
    },
  },
  template: {
    usage: 'template [NAME] CHART [-f FILE] [--set KEY=VALUE] [-s templates/FILE]',
    examples: ['helm template notify ./notify/chart', 'helm template notify ./notify/chart -s templates/deployment.yaml'],
    ...CHANGE,
    value: `${CHANGE.value} show-only|s`,
    local: true,
    run(call) {
      const [name, ref] = call.args.length > 1 ? call.args : ['release-name', call.args[0]];
      if (!ref) throw new HelmError('"helm template" requires at least 1 argument');
      const chart = chartAt(call.ctx, ref, call.flags.value('version'));
      const { manifest } = render(chart, { name, namespace: call.namespace, revision: 1, isInstall: true }, valuesFrom(call, {}));
      const only = call.flags.value('show-only');
      const parts = manifest.split(/^---\n/m).filter(Boolean).filter((part) => !only || part.startsWith(`# Source: ${chart.name}/${only}\n`));
      if (parts.length === 0) throw new HelmError(`could not find template ${only} in chart`);
      return { out: parts.map((part) => `---\n${part}`).join('') };
    },
  },
  lint: {
    usage: 'lint CHART [-f FILE] [--set KEY=VALUE]',
    examples: ['helm lint ./notify/chart'],
    ...CHANGE,
    local: true,
    run(call) {
      const ref = call.args[0] ?? '.';
      const chart = chartAt(call.ctx, ref, undefined);
      const icon = '[INFO] Chart.yaml: icon is recommended\n';
      try {
        const { manifest } = render(chart, { name: 'test-release', namespace: call.namespace, revision: 1, isInstall: true }, valuesFrom(call, {}));
        objectsOf(manifest, call.namespace);
        return { out: `==> Linting ${ref}\n${icon}\n1 chart(s) linted, 0 chart(s) failed\n` };
      } catch (error) {
        if (!(error instanceof TemplateError) && !(error instanceof KubectlError) && !(error instanceof ApiError)) throw error;
        return { out: `==> Linting ${ref}\n${icon}[ERROR] templates/: ${error.message}\n`, err: '\nError: 1 chart(s) linted, 1 chart(s) failed\n', code: 1 };
      }
    },
  },
  show: {
    usage: 'show values|chart|all CHART [--version V]',
    examples: ['helm show values paperboat/redis'],
    value: 'version',
    local: true,
    run(call) {
      const [what, ref] = call.args;
      if (!['values', 'chart', 'all'].includes(what ?? '') || !ref) throw new HelmError('"helm show" needs one of values, chart, all, and a chart');
      const chart = chartAt(call.ctx, ref, call.flags.value('version'));
      return { out: `${what === 'values' ? '' : chart.files['Chart.yaml']}${what === 'all' ? '---\n' : ''}${what === 'chart' ? '' : chart.files['values.yaml']}` };
    },
  },
  search: {
    usage: 'search repo [WORD] [-l]',
    examples: ['helm search repo redis', 'helm search repo redis -l'],
    bool: 'versions|l devel',
    local: true,
    run(call) {
      if (call.args[0] !== 'repo') throw new HelmError('the lab knows only "helm search repo"');
      const found = REPO_CHARTS.filter((chart, index) => chart.name.includes(call.args[1]?.replace(`${REPO.name}/`, '') ?? '') && (call.flags.has('versions') || REPO_CHARTS.findIndex((entry) => entry.name === chart.name) === index));
      return { out: found.length === 0 ? 'No results found\n' : table([['NAME', 'CHART VERSION', 'APP VERSION', 'DESCRIPTION'], ...found.map((chart) => [`${REPO.name}/${chart.name}`, chart.version, chart.appVersion, chart.description])]) };
    },
  },
  repo: {
    usage: 'repo list|update|add NAME URL|remove NAME',
    examples: ['helm repo list', 'helm repo update'],
    local: true,
    run(call) {
      const [what, name, url] = call.args;
      if (what === 'list') return { out: table([['NAME', 'URL'], [REPO.name, REPO.url]]) };
      if (what === 'update') return { out: `Hang tight while we grab the latest from your chart repositories...\n...Successfully got an update from the "${REPO.name}" chart repository\nUpdate Complete. ⎈Happy Helming!⎈\n` };
      if (what === 'add') return name === REPO.name && url?.replace(/\/$/, '') === REPO.url ? { out: `"${REPO.name}" already exists with the same configuration, skipping\n` } : { err: `Error: looks like "${url ?? ''}" is not a valid chart repository or cannot be reached: the bastion has no way to the internet\n`, code: 1 };
      throw new HelmError('"helm repo" needs one of: add, list, update');
    },
  },
  pull: {
    usage: 'pull CHART [--version V] --untar',
    examples: ['helm pull paperboat/redis --untar'],
    value: 'version untardir destination|d',
    bool: 'untar',
    local: true,
    run(call) {
      const chart = chartAt(call.ctx, call.args[0] ?? '', call.flags.value('version'));
      const dir = pathOf(call.ctx, chart.name);
      if (!call.flags.has('untar')) throw new HelmError('the lab keeps no .tgz files, add --untar');
      if (call.ctx.host.fs.exists(dir)) throw new HelmError(`failed to untar: a file or directory with the name ${dir} already exists`);
      call.ctx.host.fs.seed({ [dir]: { dir: true, owner: call.ctx.user }, [`${dir}/templates`]: { dir: true, owner: call.ctx.user }, ...Object.fromEntries(Object.entries(chart.files).map(([file, content]) => [`${dir}/${file}`, { content, owner: call.ctx.user, mtime: call.ctx.world.now }])) });
      return {};
    },
  },
};
Object.assign(VERBS, { ls: VERBS.list, delete: VERBS.uninstall });

export const HELM_VERBS: readonly string[] = Object.keys(VERBS);

export const helm =
  (lab: OpsLab): Command =>
  (ctx, args): Result => {
    const [name, ...rest] = args;
    if (name === undefined || name === 'help' || name === '--help' || name === '-h') return { out: `The Kubernetes package manager\n\nUsage:\n${Object.entries(VERBS).filter(([key]) => !['ls', 'delete'].includes(key)).map(([, verb]) => `  helm ${verb.usage}\n`).join('')}` };
    if (name === 'version' || name === '--version') return { out: 'version.BuildInfo{Version:"v4.0.4", GitCommit:"9d1b7e5c", GitTreeState:"clean", GoVersion:"go1.25.5", KubeClientVersion:"v1.36"}\n' };
    const verb = VERBS[name];
    if (!verb) return failure(`Error: unknown command "${name}" for "helm"\nRun 'helm --help' for usage.`);
    try {
      const flags = new Flags(rest.map((word) => (word === '--dry-run' ? '--dry-run=client' : word)), verb, name);
      if (flags.has('help')) return { out: `Usage:\n  helm ${verb.usage}\n\nExamples:\n${verb.examples.map((line) => `  ${line}\n`).join('')}` };
      const call = new Call(lab, ctx, flags);
      if (!verb.local && !lab.cluster.apiUp()) throw new HelmError(`Kubernetes cluster unreachable: Get "${call.server}/version": dial tcp ${call.server.replace(/^https?:\/\//, '')}: connect: connection refused`);
      lab.world.facts.add(`helm:${name}`);
      const result = verb.run(call);
      return result.code && /deadline exceeded/.test(result.err ?? '') && !/rolled back/.test(result.err ?? '')
        ? { ...result, note: L('The new objects stay in the cluster as they are. Look at the pods, then `helm rollback`, or use `--rollback-on-failure` next time.', 'Các object mới vẫn nằm lại trong cụm. Hãy xem pod rồi chạy `helm rollback`, hoặc lần sau dùng `--rollback-on-failure`.') }
        : result;
    } catch (error) {
      if (error instanceof HelmError || error instanceof TemplateError || error instanceof KubectlError || error instanceof ApiError) return failure(`Error: ${error.message.replace(/kubectl/g, 'helm')}`);
      throw error;
    }
  };

/** Completes verbs, releases and charts. */
export function suggestHelm(lab: OpsLab, words: readonly string[]): string[] | null {
  const [, verb, ...rest] = words;
  if (!verb) return [...HELM_VERBS];
  if (['status', 'history', 'rollback', 'uninstall', 'upgrade'].includes(verb) && rest.length === 0) return [...new Set(revisionsOf(lab.cluster.api, undefined, undefined).map((entry) => entry.name))];
  if (verb === 'get') return rest.length === 0 ? ['all', 'manifest', 'notes', 'values'] : [...new Set(revisionsOf(lab.cluster.api, undefined, undefined).map((entry) => entry.name))];
  if (verb === 'repo') return ['add', 'list', 'update'];
  return null;
}
