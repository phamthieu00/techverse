/**
 * Image signatures as an admission policy sees them. A tag is a pointer that
 * anyone with push rights can move. A signature belongs to a digest and
 * carries the identity that made it, so verification asks two questions: is
 * this digest signed, and by whom? Cryptography is assumed to work here.
 */

export interface Signature {
  digest: string;
  /** The identity in the signing certificate: for CI, the workflow file and the Git ref it ran on. */
  subject: string;
  issuer: string;
}

export interface Registry {
  repository: string;
  tags: Record<string, string>;
  signatures: Signature[];
}

export interface ImagePolicy {
  issuer: string;
  /** Regular expression over the subject. Nothing anchors it for you, so it needs its own `^` and `$`. */
  subjectRegExp: string;
}

export interface ImageVerdict {
  digest: string;
  admitted: boolean;
  /** The reference with its digest, as the policy writes it into the pod. */
  pinned: string;
  error?: string;
}

/** Resolves `repository:tag` or `repository@sha256:…` to a digest. */
export function resolve(registry: Registry, reference: string): string {
  const at = reference.indexOf('@');
  if (at >= 0) return reference.slice(at + 1);
  const digest = registry.tags[reference.slice(registry.repository.length + 1)];
  if (digest === undefined) throw new Error(`unknown reference ${reference}`);
  return digest;
}

/** Error texts follow `cosign verify`. */
export function verifyImage(registry: Registry, policy: ImagePolicy, reference: string): ImageVerdict {
  const digest = resolve(registry, reference);
  const pinned = `${registry.repository}@${digest}`;
  const signatures = registry.signatures.filter((signature) => signature.digest === digest);
  if (signatures.length === 0) return { digest, admitted: false, pinned, error: 'no signatures found' };
  const expected = new RegExp(policy.subjectRegExp);
  if (signatures.some((signature) => signature.issuer === policy.issuer && expected.test(signature.subject))) return { digest, admitted: true, pinned };
  const found = signatures.map((signature) => `none of the expected identities matched what was in the certificate, got subjects [${signature.subject}] with issuer ${signature.issuer}`);
  return { digest, admitted: false, pinned, error: `no matching signatures: ${found.join('\n ')}` };
}

// --- The storefront image and three things that end up under its name ------------------------

export const REPOSITORY = 'registry.example.com/shipfast/storefront';
export const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';

const WORKFLOWS = 'https://github.com/example-org/storefront/.github/workflows';

/** Shortened, made-up digests. */
export const DIGEST = {
  release: 'sha256:9b1f6c2e4a70…',
  replaced: 'sha256:e40d87aa13f5…',
  branch: 'sha256:57c2b90ed61c…',
} as const;

export const RELEASE_SUBJECT = `${WORKFLOWS}/release.yml@refs/tags/v2.5.0`;
export const BRANCH_SUBJECT = `${WORKFLOWS}/preview.yml@refs/heads/try-new-cart`;

/** Accepts every workflow on every branch of the repository. */
export const LOOSE_POLICY: ImagePolicy = { issuer: GITHUB_ISSUER, subjectRegExp: '^https://github\\.com/example-org/storefront/.+$' };
/** Accepts one workflow file, and only when it ran for a version tag. */
export const RELEASE_POLICY: ImagePolicy = { issuer: GITHUB_ISSUER, subjectRegExp: '^https://github\\.com/example-org/storefront/\\.github/workflows/release\\.yml@refs/tags/v.+$' };

export const PUBLISHED: Registry = {
  repository: REPOSITORY,
  tags: { '2.5.0': DIGEST.release },
  signatures: [{ digest: DIGEST.release, subject: RELEASE_SUBJECT, issuer: GITHUB_ISSUER }],
};

/** Someone with push rights points the release tag at another image. */
export const TAG_MOVED: Registry = { ...PUBLISHED, tags: { '2.5.0': DIGEST.replaced } };

/** The same tag, now at an image that a branch build signed with its own, perfectly valid identity. */
export const BRANCH_BUILD: Registry = {
  ...PUBLISHED,
  tags: { '2.5.0': DIGEST.branch },
  signatures: [...PUBLISHED.signatures, { digest: DIGEST.branch, subject: BRANCH_SUBJECT, issuer: GITHUB_ISSUER }],
};
