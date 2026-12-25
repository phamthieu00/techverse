import { L, type LocalizedText } from '@techverse/i18n';
import type { TraceLink, TraceNode } from '@techverse/lab-engine';
import { DIGEST, GITHUB_ISSUER, LOOSE_POLICY, RELEASE_POLICY, RELEASE_SUBJECT, BRANCH_SUBJECT, REPOSITORY, verifyImage, type ImagePolicy, type Signature } from './signatures';

/**
 * From a commit to a running container, with the choices a team makes on the
 * way. `signatures.ts` judges one image; this model asks what gets into the
 * image before it is signed, and what a node pulls after it was checked.
 *
 * Simplified: one application, one base image, one foreign action. A tag is
 * moved once. The container restarts once after that. Cryptography works.
 */

export interface Pipeline {
  /** How the workflow names actions written by others. */
  actions: 'tag' | 'sha';
  base: 'tag' | 'digest' | 'digest-bot';
  signing: 'none' | 'key' | 'keyless';
  /** Whose signature the cluster accepts. Only keyless signatures carry an identity. */
  identity: 'any' | 'release' | 'exact';
  /** Where signatures are checked, and whether the verified digest is written into the pod. */
  admission: 'ci-only' | 'tag' | 'digest';
  sbom: 'none' | 'lockfile' | 'attested';
}

export type Contents = 'ours' | 'substitute' | 'unreviewed' | 'poisoned';

export interface Built {
  name: string;
  digest: string;
  contents: Contents;
  signature?: Signature;
}

const KEY_POLICY: ImagePolicy = { issuer: 'key', subjectRegExp: '^cosign\\.pub$' };
const EXACT_POLICY: ImagePolicy = { issuer: GITHUB_ISSUER, subjectRegExp: `^${RELEASE_SUBJECT.replace(/[.]/g, '\\.')}$` };

export const policyOf = (pipeline: Pipeline): ImagePolicy =>
  pipeline.signing === 'key' ? KEY_POLICY : pipeline.identity === 'any' ? LOOSE_POLICY : pipeline.identity === 'release' ? RELEASE_POLICY : EXACT_POLICY;

/** The key is a repository secret, so every workflow of the repository signs with the same one. */
function sign(pipeline: Pipeline, digest: string, workflow: string): { signature?: Signature } {
  if (pipeline.signing === 'none') return {};
  return { signature: pipeline.signing === 'key' ? { digest, subject: 'cosign.pub', issuer: 'key' } : { digest, subject: workflow, issuer: GITHUB_ISSUER } };
}

export const NEXT_DIGEST = 'sha256:c3f07a95be18…';
export const POISONED_DIGEST = 'sha256:71d4e8b2f069…';
export const NEXT_SUBJECT = RELEASE_SUBJECT.replace('v2.5.0', 'v2.6.0');

export const releases = (pipeline: Pipeline): Built[] => [
  { name: '2.5.0', digest: DIGEST.release, contents: 'ours', ...sign(pipeline, DIGEST.release, RELEASE_SUBJECT) },
  { name: '2.6.0', digest: NEXT_DIGEST, contents: 'ours', ...sign(pipeline, NEXT_DIGEST, NEXT_SUBJECT) },
];

/** Pushed with a stolen registry password. Nobody signed it. */
export const SUBSTITUTE: Built = { name: '2.5.0', digest: DIGEST.replaced, contents: 'substitute' };

export const branchBuild = (pipeline: Pipeline): Built => ({ name: 'try-new-cart', digest: DIGEST.branch, contents: 'unreviewed', ...sign(pipeline, DIGEST.branch, BRANCH_SUBJECT) });

/** A release built on the day the tag of a foreign action, or of the base image, pointed at hostile code. */
export function badDay(pipeline: Pipeline): { build: Built; via: ('action' | 'base')[] } {
  const via: ('action' | 'base')[] = [...(pipeline.actions === 'tag' ? (['action'] as const) : []), ...(pipeline.base === 'tag' ? (['base'] as const) : [])];
  return { via, build: { name: '2.6.0', digest: via.length > 0 ? POISONED_DIGEST : NEXT_DIGEST, contents: via.length > 0 ? 'poisoned' : 'ours', ...sign(pipeline, via.length > 0 ? POISONED_DIGEST : NEXT_DIGEST, NEXT_SUBJECT) } };
}

export interface Admission {
  admitted: boolean;
  error?: string;
}

/** What the cluster says when a pod with this image is created. */
export function admit(pipeline: Pipeline, image: Built): Admission {
  if (pipeline.admission === 'ci-only') return { admitted: true };
  const verdict = verifyImage({ repository: REPOSITORY, tags: { [image.name]: image.digest }, signatures: image.signature ? [image.signature] : [] }, policyOf(pipeline), `${REPOSITORY}:${image.name}`);
  return { admitted: verdict.admitted, ...(verdict.error ? { error: verdict.error } : {}) };
}

/**
 * A container of a pod that already exists starts again. No pod is created,
 * so admission is not asked. With a tag in the pod and `Always`, the kubelet
 * resolves the tag again.
 */
export const restartPulls = (pipeline: Pipeline, before: Built, tagNow: Built): Built => (pipeline.admission === 'digest' ? before : tagNow);

/** Days from the publication of a patched base image until it runs. Releases go out weekly. */
export const patchDays = (pipeline: Pipeline): number => (pipeline.base === 'digest' ? 90 : 7);

// --- Which images contain a library? ---------------------------------------------------------

export interface Running {
  image: string;
  /** Packages of the application, as the lockfile lists them. */
  app: string[];
  /** Packages that came with the base image. */
  os: string[];
}

export const LIBRARY = 'libpix 2.1.0';

export const RUNNING: Running[] = [
  { image: 'storefront@sha256:9b1f…', app: ['sharp-thumbs 4.2.0', 'libpix 2.1.0'], os: ['openssl 3.0.15', 'zlib 1.3.1'] },
  { image: 'invoice-pdf@sha256:40ce…', app: ['pdf-lines 1.8.3'], os: ['libpix 2.1.0', 'openssl 3.0.15'] },
  { image: 'admin-ui@sha256:d2a8…', app: ['chart-kit 7.0.1'], os: ['zlib 1.3.1'] },
  { image: 'label-printer@sha256:66f1…', app: ['zpl-writer 2.0.0'], os: ['libpix 2.1.0', 'zlib 1.3.1'] },
];

/** Images that a search finds, given what the SBOMs were made from. */
export function lookup(source: Pipeline['sbom'], library = LIBRARY): string[] {
  if (source === 'none') return [];
  return RUNNING.filter((item) => item.app.includes(library) || (source === 'attested' && item.os.includes(library))).map((item) => item.image);
}

export const AFFECTED = lookup('attested').length;

// --- The stage -------------------------------------------------------------------------------

type NodeId = 'repo' | 'foreign' | 'ci' | 'registry' | 'intruder' | 'admission' | 'node';

const NODES: Record<NodeId, TraceNode> = {
  repo: { id: 'repo', kind: 'storage', label: L('Repository', 'Repository'), caption: 'example-org/storefront', position: { x: 0, y: 60 } },
  foreign: { id: 'foreign', kind: 'internet', label: L('Things others publish', 'Những thứ người khác phát hành'), caption: L('actions, base images', 'action, base image'), position: { x: 0, y: 220 } },
  ci: { id: 'ci', kind: 'stage', label: L('Release workflow', 'Workflow phát hành'), caption: 'release.yml', position: { x: 270, y: 60 } },
  intruder: { id: 'intruder', kind: 'user', label: L('Holder of a stolen password', 'Kẻ giữ mật khẩu bị đánh cắp'), caption: L('may push tags', 'push được tag'), position: { x: 270, y: 260 } },
  registry: { id: 'registry', kind: 'storage', label: L('Registry', 'Registry'), caption: 'registry.example.com', position: { x: 540, y: 140 } },
  admission: { id: 'admission', kind: 'service', label: L('Image policy', 'Chính sách image'), caption: 'admission webhook', position: { x: 800, y: 40 } },
  node: { id: 'node', kind: 'server', label: L('Node', 'Node'), caption: 'kubelet', position: { x: 800, y: 240 } },
};

const PAIRS: [NodeId, NodeId, string][] = [
  ['repo', 'ci', 'git'],
  ['foreign', 'ci', 'HTTPS'],
  ['ci', 'registry', 'HTTPS'],
  ['intruder', 'registry', 'HTTPS'],
  ['registry', 'admission', 'HTTPS'],
  ['admission', 'node', 'Pod'],
  ['registry', 'node', 'pull'],
];

export function supplyStage(ids: NodeId[]): { nodes: TraceNode[]; links: TraceLink[]; lanes: string[] } {
  return {
    nodes: ids.map((id) => NODES[id]),
    links: PAIRS.filter(([a, b]) => ids.includes(a) && ids.includes(b)).map(([a, b, label]) => ({ id: `${a}-${b}`, a, b, label })),
    lanes: ids,
  };
}

export const CONTENTS_TEXT: Record<Contents, LocalizedText> = {
  ours: L('our release', 'bản phát hành của ta'),
  substitute: L('a substitute', 'image bị tráo'),
  unreviewed: L('an unreviewed branch', 'một nhánh chưa review'),
  poisoned: L('our release plus foreign code', 'bản phát hành của ta kèm mã lạ'),
};
