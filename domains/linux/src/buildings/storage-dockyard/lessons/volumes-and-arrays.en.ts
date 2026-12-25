import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'From the disk to the file' },
    {
      type: 'p',
      text: 'A **block device** is a row of numbered blocks that can be read and written in any order: an NVMe drive, a cloud volume, a partition, and also things that software makes from other block devices. That is why they can be stacked. Between a file and the metal there may be a file system, a logical volume, a volume group, a RAID array, a partition and a disk. Every layer notes its own size and knows nothing of changes below. Most work with storage consists of telling the right layer, and most accidents of telling the wrong one. `lsblk` draws the stack, so start there.',
    },
    {
      type: 'code',
      title: 'One server, all layers',
      code: [
        '$ lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS',
        'NAME             SIZE TYPE  FSTYPE            MOUNTPOINTS',
        'vda               40G disk',
        '├─vda1             1G part  vfat              /boot/efi',
        '└─vda2            39G part  ext4              /',
        'sdb              7.3T disk  linux_raid_member',
        '└─md0           14.6T raid6 LVM2_member',
        '  ├─vg0-photos    12T lvm   xfs               /srv/photos',
        '  └─vg0-db       500G lvm   ext4              /var/lib/postgresql',
        'sdc              7.3T disk  linux_raid_member      # and two more like it',
        '└─md0           14.6T raid6 LVM2_member',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '**Partitions** divide a disk into fixed ranges. Use **GPT**: the old MBR format cannot describe more than 2 TiB with sectors of 512 bytes and holds only four primary partitions, while GPT normally has room for 128 and keeps a second copy of its table at the end of the disk. When a virtual disk grows, that copy is suddenly in the middle, which is why tools offer to move it. Names such as `/dev/sdb` depend on the order in which the kernel finds the disks and can change with the next boot. For anything permanent use the UUID from `blkid`, and for a device in a command look at `/dev/disk/by-id/`, where the serial number is part of the name.',
    },
    { type: 'heading', text: 'LVM: volumes that can grow' },
    {
      type: 'table',
      head: ['Term', 'What it is', 'Commands'],
      rows: [
        ['Physical volume (PV)', 'A disk, partition or array that LVM may use', '`pvcreate`, `pvs`, `pvresize`'],
        ['Volume group (VG)', 'A pool made of one or more PVs, divided into extents of 4 MiB', '`vgcreate`, `vgs`, `vgextend`'],
        ['Logical volume (LV)', 'Extents from the pool, presented as a block device', '`lvcreate`, `lvs`, `lvextend`'],
        ['Thin pool', 'An LV from which other LVs get their blocks only when they write', '`lvcreate --type thin-pool`, `lvs -o +data_percent,metadata_percent`'],
      ],
    },
    {
      type: 'code',
      title: 'Growing a volume while it is in use, from the bottom up',
      code: [
        '$ sudo growpart /dev/vda 3                  # 1. the partition; note the space before the number',
        '$ sudo pvresize /dev/vda3                   # 2. the physical volume',
        '$ sudo lvextend -r -L +50G /dev/vg0/data    # 3. and 4. the logical volume, and with -r the file system',
        '',
        '# without -r, the file system needs its own command:',
        '$ sudo resize2fs /dev/vg0/data              # ext4: takes the device',
        '$ sudo xfs_growfs /srv/data                 # XFS: takes the mount point',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'ext4 and XFS both grow while mounted. Making them smaller is another matter. ext4 has to be unmounted, and the file system must shrink **before** the volume, or its end is cut off. XFS cannot be shrunk in practice: `xfs_growfs` can only take space from the last allocation group without removing it, so moving to a smaller volume means copying the data. The consequence is simple. Give a volume what it needs for the next months, leave the rest free in the group, and extend later. Extending takes seconds.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Snapshots and thin pools can run full',
      text: 'A classic snapshot (`lvcreate -s -L 10G`) stores the old version of every block that changes. If more changes than it has room for, it becomes **invalid** and is lost; the original is unharmed. A thin pool is the more dangerous case, because all its volumes share the space and may promise more than exists. If it runs full, writes to **every** volume in it wait for up to 60 seconds and then fail, which can damage the file systems. The metadata area can fill up on its own. Set an alarm on both, and set `thin_pool_autoextend_threshold` below 100 with free space in the group.',
    },
    { type: 'heading', text: 'RAID: carrying on with a dead disk' },
    {
      type: 'table',
      head: ['Level', 'Usable of n disks', 'Survives', 'Cost of a small write', 'Good for'],
      rows: [
        ['0', 'n', 'Nothing. One dead disk and all data is gone', '1 operation', 'Data you can produce again'],
        ['1', '1', 'n - 1 disks', '1 on every disk', 'Boot disks, small servers'],
        ['5', 'n - 1', '1 disk', '4: read data and parity, write both', 'Few, small disks and little writing'],
        ['6', 'n - 2', '2 disks, any two', '6', 'Large disks, archives'],
        ['10', 'n / 2', '1 disk, or more if no pair loses both', '2', 'Databases, many small writes'],
      ],
    },
    {
      type: 'code',
      title: 'mdadm: create an array, and read its state',
      code: [
        '$ sudo mdadm --create /dev/md0 --level=6 --raid-devices=4 /dev/sd[b-e]',
        '$ sudo mdadm --detail --scan | sudo tee -a /etc/mdadm/mdadm.conf    # /etc/mdadm.conf on RHEL',
        '$ sudo update-initramfs -u                                          # Debian and Ubuntu',
        '',
        '$ cat /proc/mdstat                                                  # later, after a failure',
        'md0 : active raid6 sdf[4] sde[3] sdd[2] sdc[1](F) sdb[0]',
        '      15624999936 blocks super 1.2 level 6, 512k chunk, algorithm 2 [4/3] [U_UU]',
        '      [=====>...............]  recovery = 27.3% (2132812491/7812499968) finish=1615.6min speed=58594K/sec',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`[4/3]` means: four places, three in use. `U_UU` shows which one is missing, and `(F)` marks the dead disk. Until the recovery ends, the array is **degraded**, and this is the dangerous time. A rebuild of RAID 5 has to read **every** sector of every remaining disk. The data sheet of a current NAS drive promises fewer than one unreadable sector per 10^14 bits, which is 12.5 TB. An array of four disks with 8 TB each has 24 TB to read. That number is an upper limit and most drives do far better, but the other risk is real too: disks from one batch have the same age and the same load, and a rebuild keeps them busy for a day or more. With large disks, choose RAID 6 or RAID 10.',
    },
    {
      type: 'list',
      items: [
        '**Scrub every month.** `echo check > /sys/block/md0/md/sync_action` reads everything and repairs unreadable sectors from the redundancy while there still is some. mdadm ships a timer for it; check that it is active.',
        '**Get a message.** An array works on without a word when a disk dies. Set `MAILADDR` in `mdadm.conf` or export the state to your monitoring, and test it with `mdadm --monitor --scan --oneshot --test`.',
        '**A hot spare shortens the wait, not the rebuild.** It pays off where nobody can bring a disk at the weekend.',
        '**After a crash, parity can be out of date** (the write hole). A write-intent bitmap makes the repair short; a journal device, or PPL on RAID 5 only, closes the hole.',
      ],
    },
    { type: 'heading', text: 'SMART: what the disk says about itself' },
    {
      type: 'p',
      text: '`smartctl -H` answers `PASSED` until a value crosses the threshold of the manufacturer, and many disks die while still passing. Look at the raw values with `smartctl -a`: **5 Reallocated_Sector_Ct** (sectors already replaced), **197 Current_Pending_Sector** (unreadable, waiting for a write) and **198 Offline_Uncorrectable**. A value that stays at 8 for years is a scar. A value that rises every week is a disk you replace now, while the array is healthy. For NVMe, look at `Percentage Used`, `Available Spare` and `Media and Data Integrity Errors`. `smartd` runs self-tests on a schedule and sends mail.',
    },
    { type: 'heading', text: 'fstab: the line that decides whether the server comes back' },
    {
      type: 'code',
      title: '/etc/fstab',
      code: [
        'UUID=0b7d…  /            ext4  defaults                                     0 1',
        'UUID=7c1f…  /srv/photos  xfs   defaults,nofail,x-systemd.device-timeout=10s 0 0',
        '',
        '$ sudo findmnt --verify        # checks the file: unknown UUIDs, missing directories, wrong file system types',
        '$ sudo systemctl daemon-reload && sudo mount -a',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'systemd makes a unit from every line. Without `nofail`, the boot requires it: if the disk is missing, systemd waits 90 seconds and then goes to **emergency mode**, before SSH has started. A wrong character in the line of a data disk thus takes the whole server away from you. With `nofail` the boot continues. That creates a new trap: `/srv/photos` is now an ordinary empty directory, and a service that starts anyway writes to the root disk. Add `RequiresMountsFor=/srv/photos` to its unit. And run `mount -a` after every change. It skips what is already mounted, so test changed options with `mount -o remount /srv/photos`. An error is cheap while you are still logged in.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'RAID is not a backup',
      text: 'RAID and snapshots keep a service running or let you take one step back. Neither protects against `rm`, a bug in the application, ransomware, a failing controller, a fire or a wrong `mdadm --create`. Redundancy carries out your mistake on all disks at once. A backup is a copy with a history, on other hardware, in another place, that the server itself cannot delete, and that you have restored at least once.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What this building simplifies',
      text: 'The lab works with fixed rates for writes and rebuilds and lets the second disk die at a fixed hour. Real failures are a matter of probability, caches hide much of the cost of parity, and SSDs change the numbers. Output is shortened, with round disk sizes. ZFS and Btrfs combine volume manager, RAID and file system, and also notice when a disk returns wrong data, which md does not. Cloud volumes are already redundant below, so there LVM is mostly useful for joining and growing.',
    },
  ],
  check: [
    {
      question: 'A VM disk was enlarged. `lsblk` shows `vda 200G`, `vda3 199G` and `vg0-data 169G`, but `df` still shows 69G for `/srv/data` on XFS. What is missing?',
      options: ['`growpart /dev/vda 3`', '`pvresize /dev/vda3`', '`resize2fs /dev/vg0/data`', '`xfs_growfs /srv/data`'],
      answer: 3,
      explanation: 'Partition and logical volume already have the new size. Only the file system does not know. resize2fs is for ext4; XFS is grown through its mount point.',
    },
    {
      question: 'A RAID 5 of six disks has lost one. During the rebuild another disk reports an unreadable sector. What happens to the data in that stripe?',
      options: [
        'It is lost, because two of the pieces are missing and there is only one parity.',
        'md calculates it from the parity, as with every read error.',
        'It is on the hot spare.',
        'The file system repairs it from its journal.',
      ],
      answer: 0,
      explanation: 'One parity replaces one missing piece per stripe, and the dead disk has used it up. A monthly scrub would have found the sector while the redundancy was still there. RAID 6 would have had a second parity.',
    },
    {
      question: 'Which statement about `nofail` in fstab is correct?',
      options: [
        'It repeats the mount until the disk appears.',
        'It makes the file system read-only after an error.',
        'The server boots without the disk, and services may then write into the empty directory.',
        'It skips the file system check.',
      ],
      answer: 2,
      explanation: 'The mount is only wanted, not required. That keeps the server reachable. Services that need the data should say so with RequiresMountsFor=.',
    },
    {
      question: 'A thin pool of 500 GiB contains ten volumes of 100 GiB each. The pool reaches 100%. Who is affected?',
      options: [
        'Only the volume that wrote last.',
        'All volumes of the pool: writes that need new blocks wait and then fail.',
        'Nobody. The volumes were promised 100 GiB each.',
        'Only the snapshots, which become invalid.',
      ],
      answer: 1,
      explanation: 'The volumes share the blocks. The promise of 1,000 GiB was never covered. Extending the pool in time, or automatically, is part of running it.',
    },
  ],
};
