import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a good image is' },
    {
      type: 'p',
      text: 'You know how layers and the build cache work, and that a multi-stage build leaves the compiler behind. This lesson is about the build you would defend in a review: small, quick to rebuild on a runner that has never seen your project, free of secrets, able to run on every CPU in your cluster, and traceable to one commit. Most of the features below belong to BuildKit, which has been the default builder of Docker Engine since version 23.0. The first line of a Dockerfile, `# syntax=docker/dockerfile:1`, lets every BuildKit builder fetch a Dockerfile version that understands them.',
    },
    { type: 'heading', text: 'Secrets: what is deleted is not gone' },
    {
      type: 'p',
      text: 'A build often needs a credential: a token for a private registry, an SSH key for a Git dependency. The tempting way is to copy the file in and delete it afterwards. But a layer only records changes. The deletion becomes a small marker in a new layer, and the layer below still holds the file. `docker run` does not show it, and everybody with pull rights can download that one layer and open it as a tar archive.',
    },
    {
      type: 'table',
      head: ['How the token gets in', 'Where it remains'],
      rows: [
        ['`COPY .npmrc` … `RUN rm .npmrc`', 'In the layer of the COPY, for ever'],
        ['`ENV NPM_TOKEN=…`', 'In the image config, and in the environment of every container'],
        ['`ARG NPM_TOKEN` in the final stage', 'In the history of the image: `docker history --no-trunc` prints it with the RUN commands that could use it'],
        ['Either of them in an earlier stage', 'Not in the image. In the layers of that stage, and so in a registry cache exported with `mode=max`'],
        ['`RUN --mount=type=secret`', 'Nowhere: a mount is not part of the layer'],
      ],
    },
    {
      type: 'p',
      text: 'With a **secret mount** the client hands the value to BuildKit for one RUN instruction: `docker buildx build --secret id=npmrc,src=$HOME/.npmrc .` It appears as a file, by default `/run/secrets/<id>`, and with `env=NAME` as a variable. Two details to know: without `required=true` a missing secret is no error, the command simply runs without it. And the content of the secret is not part of the cache key, so a new token does not cause a rebuild.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'If a secret was pushed',
      text: 'Revoke it first. Deleting the tag, or even the repository, does not reach the copies on laptops, nodes and mirrors. Then clean the Dockerfile and check `.dockerignore`: a plain `COPY . .` brings every `.env`, `.npmrc` and the whole `.git` directory with it unless this file keeps them out of the build context.',
    },
    { type: 'heading', text: 'Two caches that help on different days' },
    {
      type: 'p',
      text: 'The **layer cache** is all or nothing: one changed line in the lockfile, and `npm ci` starts from zero. A **cache mount** is a directory that survives between builds and is mounted while the command runs: `--mount=type=cache,target=/root/.npm`. The step still runs again, but it finds 900 of 901 packages on the disk. The directory never ends up in the image. Treat it as a hint only, because the builder may empty it at any time. Package managers that cannot share their directory need `sharing=locked`, apt for example. A CI runner that is created for each job starts with neither. Its layer cache has to be exported and brought back; a cache mount stays on the old machine.',
    },
    {
      type: 'code',
      title: 'A layer cache that outlives the runner',
      code: [
        '$ docker buildx build \\',
        '    --cache-from type=registry,ref=registry.example.com/shop/checkout-api:buildcache \\',
        '    --cache-to   type=registry,ref=registry.example.com/shop/checkout-api:buildcache,mode=max \\',
        '    --secret id=npmrc,src=.npmrc \\',
        '    --tag registry.example.com/shop/checkout-api:$GIT_SHA --push .',
        '#12 [build 4/6] RUN --mount=type=cache,target=/root/.npm --mount=type=secret,… npm ci',
        '#12 CACHED',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**`mode=min`** is the default. It stores the layers of the resulting image. With a multi-stage Dockerfile the expensive steps are in other stages, so it saves almost nothing.',
        '**`mode=max`** stores the layers of all stages. That is what makes the second build quick, and why a token in a build stage is suddenly in your registry.',
        '**`type=inline`** hides the cache in the image itself and only knows `min`. **`type=gha`** uses the cache of GitHub Actions, where a branch sees its own cache and that of the default branch.',
        'Each export overwrites the last one under the same name. Give parallel branches their own `ref`, and read from both the branch and main.',
      ],
    },
    { type: 'heading', text: 'The base image' },
    {
      type: 'table',
      head: ['Base', 'What is inside', 'Good for', 'Watch out for'],
      rows: [
        ['`node:22`, `python:3.13`', 'Debian with compilers and headers', 'The build stage', 'About a gigabyte, and hundreds of packages for the vulnerability scanner'],
        ['`…-slim`', 'Debian with the bare minimum, glibc, a shell', 'The usual choice at run time', 'Missing tools have to be installed on purpose'],
        ['`…-alpine`', 'Alpine Linux: busybox and musl', 'Static programs, small tools', 'musl is not glibc, see below'],
        ['distroless', 'The runtime and its libraries. No shell, no package manager', 'Services in production', 'No `kubectl exec … sh`: debug with an ephemeral container or the `:debug` tag'],
        ['`scratch`', 'Nothing', 'Static Go and Rust programs', 'You bring CA certificates, time zones and `/etc/passwd` yourself'],
      ],
    },
    {
      type: 'p',
      text: 'Alpine is small because it replaces glibc with **musl**, another C library. Programs that were compiled for glibc look for `ld-linux-x86-64.so.2`, which does not exist there, and fail with "Error loading shared library" or a puzzling "not found" about a file that is clearly present. Many npm add-ons and Python wheels come in a glibc and a musl variant, some only for glibc, and then the package manager compiles from source or fails. musl also gives threads a much smaller default stack, 128 KB, and its DNS resolver asks all name servers at the same time. Use Alpine when your whole software comes from source or from its own packages. Otherwise `slim` costs a few megabytes and saves a week.',
    },
    {
      type: 'p',
      text: 'The base image is an input like your source code, and `node:22-slim` is a moving one: next week the tag points at another image. Pin the digest and let a bot such as Renovate or Dependabot open a pull request when there is a newer one: `FROM node:22-slim@sha256:…`. You keep the security updates and gain a commit that says when they arrived. Take the digest of the **index**, not of one platform, or your multi-platform build breaks. It is also the first step towards a **reproducible** build, where the same commit always gives the same image.',
    },
    { type: 'heading', text: 'One tag, several architectures' },
    {
      type: 'p',
      text: 'A tag does not have to point at an image. It can point at an **image index**, a list of manifests with a platform for each. The client picks the entry for its own CPU. That is why `node:22-slim` works on an Apple laptop and on an x86 server, and how your own image can run on cheaper arm64 nodes: `docker buildx build --platform linux/amd64,linux/arm64 --push`.',
    },
    {
      type: 'sequence',
      title: 'An arm64 node pulls a multi-platform tag',
      actors: ['kubelet on arm64', 'Registry'],
      messages: [
        { from: 0, to: 1, label: 'GET manifests/1.6.0' },
        { from: 1, to: 0, label: 'image index', note: 'linux/amd64 → sha256:4ba7…, linux/arm64 → sha256:d01c…' },
        { from: 0, to: 1, label: 'GET manifests/sha256:d01c…', note: 'the entry for linux/arm64' },
        { from: 1, to: 0, label: 'manifest: config and layers' },
        { from: 0, to: 1, label: 'GET blobs', note: 'only the layers it does not have yet' },
      ],
    },
    {
      type: 'table',
      head: ['How to build the other platform', 'Speed', 'Remember'],
      rows: [
        ['Emulation with QEMU: change nothing', 'Slow, above all for compilers and compression', 'Fine for a few `RUN` lines, painful for a big build'],
        ['Cross-compile: `FROM --platform=$BUILDPLATFORM`', 'Native', 'The stage runs on the builder’s CPU, so you must pass `$TARGETOS` and `$TARGETARCH` to the compiler'],
        ['A native builder per architecture', 'Native', 'Two machines to run, and the results are joined into one index'],
      ],
    },
    {
      type: 'p',
      text: 'The second row holds the most common mistake. Whatever a stage **downloads or compiles** follows the CPU it runs on. JavaScript and CSS do not care, so building them natively once is pure profit. A Go binary, a native add-on or a Python wheel does care: leave out `GOARCH=$TARGETARCH`, or install the production dependencies in the pinned stage, and the arm64 image contains amd64 code. Nobody checks. The build is green and the platform in the index is what you asked for, not what was found.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Two errors worth telling apart',
      text: '`no match for platform in manifest` comes from the pull: the index has no entry for this node. `exec format error` comes from the kernel: the image was pulled, and the program in it is for another CPU. Look at the first with `docker buildx imagetools inspect`, at the second with `file` on the program itself. Start every platform once in CI, `docker run --rm --platform linux/arm64 $IMAGE --version`; emulation is fast enough for that.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'In the lab every step takes a fixed time, emulation is always eight times slower, and sizes are rounded and uncompressed. Real numbers depend on the project and on the version of the base image, so measure your own with `docker image ls` and the build log. Signing images and listing their contents (SBOM) belong to the Container Ramparts on the Security island.',
    },
  ],
  check: [
    {
      question: 'A Dockerfile copies `.npmrc`, runs `npm ci` and then `RUN rm .npmrc`. Who can read the token?',
      options: ['Nobody, the file was deleted before the image was finished', 'Everybody who may pull the image: the layer of the COPY still contains the file', 'Only somebody with root rights on the host', 'Only the person who built the image'],
      answer: 1,
      explanation: 'The deletion is a new layer that hides the file. Every layer can be downloaded and opened on its own. Use a secret mount and revoke the token.',
    },
    {
      question: 'CI runners start empty. You export the cache with the default `mode=min`, and `npm ci` in the build stage still runs every time. Why?',
      options: ['Registry caches do not work with multi-stage builds', 'The secret mount makes the step uncacheable', 'npm changes its files on every run', '`min` holds only the layers of the final image, and this step belongs to another stage'],
      answer: 3,
      explanation: '`mode=max` exports the layers of all stages. The price is a larger cache, and that nothing secret may be in any stage.',
    },
    {
      question: 'The index of your Go service lists linux/arm64, and on arm64 nodes it dies with `exec format error`. What is the most likely reason?',
      options: ['The compiler ran in a stage pinned to `$BUILDPLATFORM` and was not told the target architecture', 'The node pulled the amd64 entry by mistake', 'The base image has no shell', 'The image was built with QEMU, which produces amd64 code'],
      answer: 0,
      explanation: 'The entry in the index says what was requested. The binary inside is for the CPU the compiler ran on, unless `GOARCH=$TARGETARCH` says otherwise.',
    },
    {
      question: 'A Node.js service with a native add-on works on `node:22-slim` and fails on `node:22-alpine` with "Error loading shared library ld-linux-x86-64.so.2". What is going on?',
      options: ['The image was pulled for the wrong architecture', 'Alpine runs containers as non-root', 'The add-on was built for glibc and Alpine uses musl', 'The `EXPOSE` line is missing'],
      answer: 2,
      explanation: 'The missing file is the dynamic loader of glibc. Install a musl build of the add-on if there is one, or stay with a Debian-based image.',
    },
  ],
};
