import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';
import { APP, APP_PORT, NAMESPACE, terminalPanel } from '../cluster-harbor/kube';
import { createStore, getCommit, head, makeCommit, newRepo, revert, type Commit, type Files, type Repo, type Store } from '../git-forge/git';
import { appGet, gitFileDiff, goTime, kustomizeBuild, newApp, settle, sync, type App, type Clock, type Revision } from './argo';

/**
 * The shop's deploy repository, which every GitOps Tower unit works on: one
 * Kustomize base for checkout-api, an overlay per environment, and one Argo CD
 * Application per overlay. Git itself (commits, reverts) is Git Forge's model;
 * `promo-banner` is a small second Deployment that some units delete.
 */

const DEPLOY_REPO = 'https://git.example.com/shop/deploy.git';
export const IMAGE_REPO = `registry.example.com/shop/${APP}`;
export const BASE = 'apps/checkout/base';
export const PROMO = 'promo-banner';
export const REPLICAS = 3;

export type Env = 'staging' | 'prod';
export const overlayOf = (env: Env) => `apps/checkout/overlays/${env}`;
const appName = (env: Env) => `checkout-${env}`;
const namespaceOf = (env: Env) => (env === 'prod' ? NAMESPACE : `${NAMESPACE}-staging`);

// --- Files ---------------------------------------------------------------------------------------

function deploymentFile(name: string, image: string, spec: string[], container: string[]): string[] {
  return [
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    `  name: ${name}`,
    'spec:',
    ...spec,
    '  selector:',
    '    matchLabels:',
    `      app: ${name}`,
    '  template:',
    '    metadata:',
    '      labels:',
    `        app: ${name}`,
    '    spec:',
    '      containers:',
    `        - name: ${name === APP ? 'api' : 'web'}`,
    `          image: ${image}`,
    ...container,
  ];
}

function overlayFile(env: Env, tag: string, extra: string[], tail: string[]): string[] {
  return ['apiVersion: kustomize.config.k8s.io/v1beta1', 'kind: Kustomization', `namespace: ${namespaceOf(env)}`, 'resources:', '  - ../../base', ...extra, 'images:', `  - name: ${IMAGE_REPO}`, `    newTag: ${tag}`, ...tail];
}

export interface InitialFiles {
  prodTag: string;
  stagingTag: string;
  /** Whether base/deployment.yaml declares `replicas`. */
  replicasInGit?: boolean;
}

export function initialFiles({ prodTag, stagingTag, replicasInGit = true }: InitialFiles): Files {
  return {
    [`${BASE}/kustomization.yaml`]: ['apiVersion: kustomize.config.k8s.io/v1beta1', 'kind: Kustomization', 'resources:', '  - deployment.yaml', '  - service.yaml', `  - ${PROMO}.yaml`],
    [`${BASE}/deployment.yaml`]: deploymentFile(APP, IMAGE_REPO, replicasInGit ? [`  replicas: ${REPLICAS}`] : [], ['          ports:', `            - containerPort: ${APP_PORT}`, '          env:', '            - name: LOG_LEVEL', '              value: info', '            - name: PAYMENT_TIMEOUT_MS', '              value: "3000"']),
    [`${BASE}/service.yaml`]: ['apiVersion: v1', 'kind: Service', 'metadata:', `  name: ${APP}`, 'spec:', '  selector:', `    app: ${APP}`, '  ports:', '    - port: 80', `      targetPort: ${APP_PORT}`],
    [`${BASE}/${PROMO}.yaml`]: deploymentFile(PROMO, `registry.example.com/shop/${PROMO}:0.9.1`, ['  replicas: 1'], []),
    [`${overlayOf('staging')}/kustomization.yaml`]: overlayFile('staging', stagingTag, [], ['replicas:', `  - name: ${APP}`, '    count: 1']),
    [`${overlayOf('prod')}/kustomization.yaml`]: overlayFile('prod', prodTag, ['  - hpa.yaml'], []),
    [`${overlayOf('prod')}/hpa.yaml`]: ['apiVersion: autoscaling/v2', 'kind: HorizontalPodAutoscaler', 'metadata:', `  name: ${APP}`, 'spec:', '  scaleTargetRef:', '    apiVersion: apps/v1', '    kind: Deployment', `    name: ${APP}`, `  minReplicas: ${REPLICAS}`, '  maxReplicas: 10'],
    'apps/catalog/overlays/prod/kustomization.yaml': ['apiVersion: kustomize.config.k8s.io/v1beta1', 'kind: Kustomization', `namespace: ${NAMESPACE}`, 'resources:', '  - ../../base', 'images:', '  - name: registry.example.com/shop/catalog-api', '    newTag: 2.3.0'],
  };
}

// --- The repository ------------------------------------------------------------------------------

export interface DeployRepo {
  store: Store;
  repo: Repo;
  dates: Record<string, Clock>;
}

export type FileEdit = (files: Files) => Files;

export function newDeployRepo(files: Files, message: string, author: string, clock: Clock): DeployRepo {
  const deploy: DeployRepo = { store: createStore(), repo: newRepo('deploy'), dates: {} };
  commitTo(deploy, message, author, clock, () => files);
  return deploy;
}

/** A squash-merged pull request: one commit on main. */
export function commitTo(deploy: DeployRepo, message: string, author: string, clock: Clock, edit: FileEdit): Commit {
  const { store, repo } = deploy;
  const parent = repo.refs[repo.branch];
  const commit = makeCommit(store, parent ? [parent] : [], message, author, edit(parent ? getCommit(store, parent).files : {}));
  repo.refs[repo.branch] = commit.sha;
  deploy.dates[commit.sha] = clock;
  return commit;
}

/** `git revert <sha>`, merged to main. Returns the new commit and what git printed. */
export function revertOn(deploy: DeployRepo, sha: string, author: string, clock: Clock): { commit: Commit; lines: string[] } {
  const result = revert(deploy.store, deploy.repo, sha, author);
  if (!result.ok) throw new Error(result.output);
  const commit = getCommit(deploy.store, head(deploy.repo));
  deploy.dates[commit.sha] = clock;
  return { commit, lines: result.output.split('\n') };
}

export function replaceLine(path: string, pattern: RegExp, line: string): FileEdit {
  return (files) => {
    const lines = files[path];
    if (!lines?.some((candidate) => pattern.test(candidate))) throw new Error(`${path}: nothing matches ${String(pattern)}`);
    return { ...files, [path]: lines.map((candidate) => (pattern.test(candidate) ? line : candidate)) };
  };
}

export const setTag = (env: Env, tag: string): FileEdit => replaceLine(`${overlayOf(env)}/kustomization.yaml`, /^ {4}newTag: /, `    newTag: ${tag}`);

/** Deletes promo-banner's manifest and its line in the base. */
export const dropPromo: FileEdit = (files) => {
  const path = `${BASE}/kustomization.yaml`;
  const rest = Object.fromEntries(Object.entries(files).filter(([name]) => name !== `${BASE}/${PROMO}.yaml`));
  return { ...rest, [path]: (files[path] ?? []).filter((line) => line !== `  - ${PROMO}.yaml`) };
};

function changedFiles(deploy: DeployRepo, commit: Commit): string[] {
  const before = commit.parents[0] ? getCommit(deploy.store, commit.parents[0]).files : {};
  const paths = [...new Set([...Object.keys(before), ...Object.keys(commit.files)])].sort();
  return paths.filter((path) => JSON.stringify(before[path]) !== JSON.stringify(commit.files[path]));
}

function historyOf(deploy: DeployRepo): Commit[] {
  const out: Commit[] = [];
  for (let sha: string | undefined = head(deploy.repo); sha; sha = getCommit(deploy.store, sha).parents[0]) out.push(getCommit(deploy.store, sha));
  return out;
}

/** `git log --pretty='%h %cd %an: %s' --date=iso --name-only -<count>`. */
export function gitLog(deploy: DeployRepo, count: number): string[] {
  return historyOf(deploy)
    .slice(0, count)
    .flatMap((commit) => [`${commit.sha} ${goTime(deploy.dates[commit.sha] ?? 0).replace(' UTC', '')} ${commit.author}: ${commit.message}`, '', ...changedFiles(deploy, commit)]);
}

/** `git show --format='%h %an: %s' <sha>`. */
function gitShow(deploy: DeployRepo, commit: Commit): string[] {
  const before = commit.parents[0] ? getCommit(deploy.store, commit.parents[0]).files : {};
  return [`${commit.sha} ${commit.author}: ${commit.message}`, '', ...changedFiles(deploy, commit).flatMap((path) => gitFileDiff(path, before[path], commit.files[path]))];
}

/** The overlay as Argo CD renders it at a commit; the tip of main by default. */
export function revisionOf(deploy: DeployRepo, env: Env, sha = head(deploy.repo)): Revision {
  return { sha, manifests: kustomizeBuild(getCommit(deploy.store, sha).files, overlayOf(env)) };
}

// --- Applications --------------------------------------------------------------------------------

export function checkoutApp(env: Env, spec: Partial<Pick<App, 'automated' | 'ignore' | 'respectIgnore'>> = {}): App {
  return newApp({ name: appName(env), namespace: namespaceOf(env), repoURL: DEPLOY_REPO, path: overlayOf(env), ...spec });
}

/** An Application that has been running `revision` since `clock`. */
export function install(app: App, revision: Revision, clock: Clock): App {
  sync(app, revision, { prune: false, clock });
  settle(app);
  app.observed = 'Synced';
  return app;
}

// --- Trace furniture -----------------------------------------------------------------------------

export const NODES = {
  dev: { id: 'dev', kind: 'user', label: L('Developers', 'Lập trình viên'), caption: 'git push · argocd · kubectl', position: { x: 0, y: 140 } },
  ci: { id: 'ci', kind: 'stage', label: L('CI pipeline', 'Pipeline CI'), caption: 'build, test, push', position: { x: 0, y: -140 } },
  git: { id: 'git', kind: 'storage', label: L('Deploy repository', 'Kho deploy'), caption: 'shop/deploy.git · main', position: { x: 260, y: -60 } },
  argocd: { id: 'argocd', kind: 'process', label: same('Argo CD'), caption: 'namespace argocd', position: { x: 520, y: -60 } },
  cluster: { id: 'cluster', kind: 'server', label: same('kube-apiserver'), caption: 'https://kubernetes.default.svc', position: { x: 780, y: 60 } },
} satisfies Record<string, TraceNode>;

export const LINKS: TraceLink[] = [
  { id: 'ci-git', a: 'ci', b: 'git', label: 'HTTPS' },
  { id: 'dev-git', a: 'dev', b: 'git', label: 'HTTPS' },
  { id: 'git-argocd', a: 'git', b: 'argocd', label: 'git fetch' },
  { id: 'dev-argocd', a: 'dev', b: 'argocd', label: 'argocd CLI' },
  { id: 'argocd-cluster', a: 'argocd', b: 'cluster', label: 'watch, apply' },
  { id: 'dev-cluster', a: 'dev', b: 'cluster', label: 'kubectl' },
];

export function getPanel(app: App, revision: Revision, id = 'get'): StatePanel {
  return terminalPanel('argocd', `argocd app get ${app.name}`, appGet(app, revision), id);
}

export function showPanel(deploy: DeployRepo, commit: Commit): StatePanel {
  return terminalPanel('git', `git show --format='%h %an: %s' ${commit.sha}`, gitShow(deploy, commit), 'show');
}

export function logPanel(line: string): StatePanel {
  return { id: 'log', nodeId: 'argocd', title: L('application-controller log', 'Log của application-controller'), columns: ['msg'], rows: [[line]] };
}

export function join(...parts: LocalizedText[]): LocalizedText {
  return { en: parts.map((part) => part.en).join(' '), vi: parts.map((part) => part.vi).join(' ') };
}
