import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'An image is a list, a container adds one layer' },
    {
      type: 'p',
      text: 'The first lesson in this building put a container together from namespaces, cgroups and an overlay mount. This one is about two things that cause trouble later: where the files of a container are, and **whose** they are. An image in the format of the Open Container Initiative (OCI) is not a disk. It is a **manifest**, a small JSON file that names one **config** (environment, command, user) and a list of **layers**, each a tar archive. Everything is addressed by its SHA-256 digest, so two images with the same base share those layers in the registry and on the host. Podman or containerd unpacks the layers, writes a second JSON file, `config.json`, which lists namespaces, mounts, ID maps and limits, and hands both to an **OCI runtime** such as `runc` or `crun`. The runtime creates the container, starts the process and leaves.',
    },
    {
      type: 'code',
      title: 'What the manifest contains (shortened)',
      code: [
        '$ skopeo inspect --raw docker://registry.example/orders-app:8.4 | jq .',
        '{',
        '  "schemaVersion": 2,',
        '  "mediaType": "application/vnd.oci.image.manifest.v1+json",',
        '  "config": { "mediaType": "application/vnd.oci.image.config.v1+json", "digest": "sha256:5b0b…", "size": 7023 },',
        '  "layers": [',
        '    { "mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "digest": "sha256:9834…", "size": 29126484 },',
        '    { "mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "digest": "sha256:3c3a…", "size": 41802116 }',
        '  ]',
        '}',
      ].join('\n'),
    },
    { type: 'heading', text: 'overlayfs: four directories' },
    {
      type: 'table',
      head: ['Option', 'What it is', 'What to know'],
      rows: [
        ['`lowerdir`', 'The unpacked layers of the image, the top one first', 'Read-only, shared by all containers of the image'],
        ['`upperdir`', 'Everything this container has written', '`podman diff` lists it, `podman rm` deletes it'],
        ['`workdir`', 'An empty directory in which the kernel prepares files', 'Has to be on the same file system as `upperdir`, so that a finished file can be moved over in one step'],
        ['merged', 'The mount point: what the container sees as `/`', 'Exists only while the overlay is mounted'],
      ],
    },
    {
      type: 'p',
      text: 'To open a file, the kernel looks from the top down and takes the first match. Nothing is copied for reading. The first **write** to a file from the image triggers a **copy-up**: the whole file is copied to `upperdir`, and only then changed. One byte in a database file of 4 GiB costs a copy of 4 GiB, unless the file system can share blocks between files (XFS with reflink, Btrfs). A **deletion** cannot touch the lower layer either. The kernel puts a **whiteout** in `upperdir`, a character device with the number 0/0, and the lookup ends there. In a layer archive the same thing is an empty file called `.wh.<name>`.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Deleting in a later layer frees nothing',
      text: '`COPY key.pem …` followed by `RUN rm key.pem` leaves the key in the image. Anyone who can pull the image can unpack the lower layer and read it. The size does not shrink either. Create and delete in the same `RUN`, use a multi-stage build, or mount secrets during the build. A second trap: renaming a directory that comes from the image can fail with `EXDEV`, as if it were a move to another disk. `mv` then copies, a program that only calls `rename()` stops.',
    },
    { type: 'heading', text: 'User namespaces: one file, several numbers' },
    {
      type: 'p',
      text: 'The disk stores a number for the owner, not a name. A user namespace has a table that translates the numbers inside to those on the host, and the kernel uses it at every permission check. An ordinary user may map only one ID on their own: their own. That is not enough for an image with files of `root`, `www-data` and `nobody`. So the administrator grants a range of **subordinate IDs** in `/etc/subuid` and `/etc/subgid`, and two small programs with extra privileges, `newuidmap` and `newgidmap`, enter it in the table after checking those files.',
    },
    {
      type: 'code',
      title: 'From the grant to the file on the disk',
      code: [
        '$ grep deploy /etc/subuid                     # user : first ID : how many',
        'deploy:100000:65536',
        '$ podman run -d --name shop -v ~/site:/site registry.example/orders-app:8.4',
        '$ podman exec shop cat /proc/self/uid_map     # inside, outside, length',
        '         0       1000          1',
        '         1     100000      65536',
        '$ podman exec -u 999 shop touch /site/a       # uid 999 needs write permission here',
        '$ ls -ln ~/site/a',
        '-rw-r--r-- 1 100998 100998 0 Dec 24 09:12 /home/deploy/site/a',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Read the map like this: 0 inside is 1000 outside, and from 1 on you count up from 100000. So 999 becomes 100000 + 999 - 1 = **100998**. No account has this number, and that is the point: if the process escapes, it owns nothing on the host. It also explains odd owners in `ls`, and why `deploy` cannot change a file that its own container has written, or even read it if the mode is 0600. The other direction exists too: a host user who is not in the map appears inside as 65534, `nobody`, and even root in the container cannot take over the file. Ranges of different users must not overlap, or their containers can reach each other\'s files.',
    },
    { type: 'heading', text: 'Making both sides agree on an owner' },
    {
      type: 'table',
      head: ['Tool', 'What it does', 'When'],
      rows: [
        ['`podman unshare CMD`', 'Runs a command in your user namespace, where you are root and all your subordinate IDs are visible', 'Looking at, changing or deleting such files without `sudo`'],
        ['`--userns=keep-id:uid=999,gid=999`', 'Changes the map: your own ID appears as 999 inside', 'You and the container share files. New files belong to you'],
        ['`-v dir:/data:U`', 'Changes the owner of everything in `dir` on the disk, at start-up', 'The directory belongs to this container alone. Slow with many files'],
        ['An **ID-mapped mount** (`:idmap`, `X-mount.idmap`)', 'Translates owners for one mount, and the disk stays as it is', 'One directory for containers with different maps. Needs support in the kernel, the file system and the runtime, and usually root'],
      ],
    },
    {
      type: 'p',
      text: 'Plain `keep-id` has a side effect: it runs the process with **your** uid and ignores `USER` in the image. An image that keeps private files for uid 999 then fails at start-up, which is why the form with `uid=` and `gid=` exists. And no map is retroactive. Files that were written under the old one keep their number and need a `chown` once. `chmod 777` looks quicker. It lets every user of the host delete the files, and does nothing for files that the application creates tomorrow with the mode 0600.',
    },
    { type: 'heading', text: 'What rootless cannot do by default' },
    {
      type: 'table',
      head: ['Refused', 'Why', 'Remedy'],
      rows: [
        ['Publishing a port below 1024', 'The port is opened in the network namespace of the host, where you have no `CAP_NET_BIND_SERVICE`', 'A web server or load balancer in front, or `net.ipv4.ip_unprivileged_port_start=80`. The value applies to **all** users, and with 0 anyone could take port 22'],
        ['Mounting a disk or an NFS export', 'Only a few file systems may be mounted in a user namespace: overlay, tmpfs, proc, FUSE', 'Mount on the host, then bind the directory'],
        ['Creating device nodes', '`mknod` checks for a capability of the host', 'Pass an existing device with `--device`, if you may use it'],
        ['Some resource limits', 'You can only use cgroup controllers that systemd has **delegated** to your session. Without cgroup v2 there are none at all', '`Delegate=` in a drop-in for `user@.service`. By default it is `cpu memory pids`; before systemd 252 `cpu` was missing'],
        ['Running on after logout', 'systemd ends your user manager with your last session', '`loginctl enable-linger deploy`'],
        ['Storing images in a home directory on NFS', 'The server knows nothing of your ID map and refuses the owners', 'Set the storage path to a local disk'],
      ],
    },
    {
      type: 'p',
      text: 'Root in the container has a reduced set of capabilities (all of them with `--privileged`), and only over things that belong to its namespace. That is the gain: with rootful Docker, a process that breaks out as root **is** root on the host. Rootless, it is `deploy`. Do not read more into it than that. `deploy` can still read the SSH keys and tokens in its home directory, and the kernel is still shared. Keep the other measures as well: a `USER` other than root, dropped capabilities, seccomp, a read-only root file system.',
    },
    {
      type: 'list',
      items: [
        '**Database files do not belong in the overlay.** Use a volume: no copy-up, and the data outlives the container.',
        '**Look at `ls -ln`, not `ls -l`.** The numbers are what the kernel compares. Then look at `/proc/PID/uid_map` of the process in question.',
        '**Changed `/etc/subuid`?** Podman keeps a process that holds the namespace open. Run `podman system migrate`, which also stops your containers.',
        '**Set up rootless on a new host in this order:** subordinate IDs (65,536 of them, because images contain `nobody` with 65534), linger, delegation, ports.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The model treats the group like the owner, with the same number. Real files have both, and `/etc/subgid` can hold another range. Copy-up is drawn as one step; with the option `metacopy`, a change of owner or mode copies only the metadata. Examples use Podman 5. Rootless Docker uses the same subordinate IDs, but runs a daemon per user in its own namespace. How attackers leave a container is a subject of Hacking Island.',
    },
  ],
  check: [
    {
      question: 'The line in `/etc/subuid` is `ci:200000:65536`. A rootless Podman container without further options writes a file as uid 33. Which owner does `ls -ln` show on the host?',
      options: ['33', '200032', '200033', 'The uid of the user ci'],
      answer: 1,
      explanation: 'uid 0 is the user ci, and 1 is 200000. So 33 is 200000 + 33 - 1. Only root in the container would write files that belong to ci.',
    },
    {
      question: 'A Dockerfile copies a file of 900 MB in one step and deletes it in the next. What is true?',
      options: [
        'The image contains the file, plus a whiteout that hides it.',
        'The builder notices that the file is not used and leaves it out.',
        'The image is 900 MB smaller, but the build cache still holds the file.',
        'The file is gone as soon as the image is pushed, because layers are merged.',
      ],
      answer: 0,
      explanation: 'A finished layer is never changed. The later layer can only hide what is below. The file is still transferred and stored, and anybody can take it out of the layer.',
    },
    {
      question: 'An image has `USER 999` and a configuration file with the mode 0400 that belongs to 999. With `--userns=keep-id` the service no longer starts. Why?',
      options: [
        'keep-id removes all files that do not belong to the caller.',
        'uid 999 is not in the map any more.',
        'keep-id needs a range of 100,000 subordinate IDs.',
        'The process now runs with the uid of the caller, for example 1000, and may not read the file.',
      ],
      answer: 3,
      explanation: 'keep-id overrides `USER`. 999 is still mapped, but the process is somebody else. `keep-id:uid=999,gid=999` maps the caller to 999, so the process owns the file again.',
    },
    {
      question: 'Which change lets a rootless container answer on port 443 with the smallest side effect on the host?',
      options: [
        '`--privileged`, because the container then has every capability.',
        '`net.ipv4.ip_unprivileged_port_start=0`.',
        'Publish 127.0.0.1:8443 and let the web server of the host forward to it.',
        '`User=0`, so that the process in the container is root.',
      ],
      answer: 2,
      explanation: 'The web server already has the right to use port 443, and nothing else changes. Capabilities inside a user namespace, with or without --privileged, do not count in the network namespace of the host. The value 0 frees all ports for all users.',
    },
  ],
};
