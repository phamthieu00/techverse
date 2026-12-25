import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Three numbers hold a disk back' },
    {
      type: 'p',
      text: 'The first lesson of this building introduced EBS as a disk on the network. This one is about its speed, and about getting it back after a failure. Speed is not one number. A volume has a limit on **IOPS**, the operations per second, and a limit on **throughput**, the MiB per second. The instance it is attached to has its own limit on both, shared by all its volumes. Your application gets the lowest of them. Most money wasted on disks is spent raising a number that was not the lowest.',
    },
    {
      type: 'stack',
      title: 'One read, and who can slow it down',
      layers: [
        { label: 'Application', detail: 'request size, how many requests in flight', tone: 'primary' },
        { label: 'Instance', detail: 'EBS IOPS and Mbps: a baseline, and on small sizes a burst', tone: 'warn' },
        { label: 'Volume', detail: 'provisioned IOPS and MiB/s', tone: 'accent' },
        { label: 'Snapshot in S3', detail: 'only for blocks of a restored volume that nobody has read yet', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Request size connects the two limits: throughput = IOPS × size. A gp3 volume as it comes, with 3,000 IOPS and 125 MiB/s, serves random 16 KiB reads at 3,000 a second, which is only 47 MiB/s: it has run out of operations. The same volume serves a sequential scan in 256 KiB requests at 125 MiB/s with only 500 operations a second: it has run out of throughput. SSD volumes count a request of up to 256 KiB as one operation, and a 1 MiB request as four. HDD volumes count up to 1 MiB as one.',
    },
    { type: 'heading', text: 'Choosing a type' },
    {
      type: 'table',
      head: ['', 'gp3', 'io2', 'st1'],
      rows: [
        ['Medium', 'SSD', 'SSD', 'HDD'],
        ['You pay for', 'GiB; IOPS above 3,000; MiB/s above 125', 'GiB and every provisioned IOPS', 'GiB only'],
        ['Maximum of one volume', '80,000 IOPS, 2,000 MiB/s', '256,000 IOPS, 4,000 MiB/s', '500 MiB/s'],
        ['What sets the speed', 'What you provision: up to 500 IOPS per GiB and 0.25 MiB/s per IOPS', 'What you provision: up to 1,000 IOPS per GiB', 'The size: 40 MiB/s per TiB, with a burst'],
        ['Latency', 'Single-digit milliseconds', 'Under 500 µs on average for 16 KiB', 'For large sequential reads only'],
        ['Durability', '99.8 to 99.9 %', '99.999 %', '99.8 to 99.9 %'],
        ['Good for', 'Nearly everything', 'Databases that need steady sub-millisecond latency', 'Logs and big scans; cannot be a boot volume'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Larger is faster was a rule of gp2',
      text: 'The older gp2 gives 3 IOPS per GiB, so people grew volumes to speed them up. On gp3 the size buys space and nothing else. A 2,000 GiB gp3 volume with default settings is as fast as one of 100 GiB. Note which type you create: the console offers gp3 first, but `create-volume` without `--volume-type` still makes a gp2 volume.',
    },
    {
      type: 'p',
      text: 'What does it cost? In eu-west-1, at the time of writing, gp3 lists at $0.088 per GiB and month, plus $0.0055 for each IOPS above 3,000 and $0.044 for each MiB/s above 125. A volume of 500 GiB with 8,000 IOPS and 250 MiB/s is therefore $44.00 + $27.50 + $5.50 = **$77.00**. As io2 with the same IOPS it is $69.00 + $576.00. Ask for io2 because you measured that you need its latency or its durability, not because it sounds like the serious choice. There are also newer *adaptive* types, gp3a and io2a, which bill the storage you use instead of the size you provision.',
    },
    { type: 'heading', text: 'The instance is a pipe too' },
    {
      type: 'table',
      head: ['Instance', 'Baseline to EBS', 'Baseline in MiB/s', 'Baseline IOPS', 'Maximum, 30 minutes'],
      rows: [
        ['m7g.large', '630 Mbps', '75', '3,600', '10,000 Mbps, 40,000 IOPS'],
        ['m7g.xlarge', '1,250 Mbps', '149', '6,000', '10,000 Mbps, 40,000 IOPS'],
        ['m7g.2xlarge', '2,500 Mbps', '298', '12,000', '10,000 Mbps, 40,000 IOPS'],
        ['m7g.4xlarge', '5,000 Mbps', '596', '20,000', '10,000 Mbps, 40,000 IOPS'],
      ],
    },
    {
      type: 'p',
      text: 'Smaller sizes advertise "up to 10,000 Mbps". They can hold that for 30 minutes at least once every 24 hours, then they fall back to the baseline. A ten-minute load test never sees the drop; a two-hour import does. Size the instance so that its **baseline** carries the load that lasts, and treat the burst as help for boot, backup or a short batch. `aws ec2 describe-instance-types --query "InstanceTypes[].EbsInfo"` prints the numbers for any type.',
    },
    { type: 'heading', text: 'Which limit is it? Ask CloudWatch' },
    {
      type: 'code',
      title: 'One minute of a busy volume, and the arithmetic',
      code: [
        'VolumeReadOps    (Sum, 60 s)       180,000   → 180,000 / 60  = 3,000 IOPS',
        'VolumeReadBytes  (Sum, 60 s)  2,949,120,000   → bytes / ops   = 16 KiB per read',
        'VolumeQueueLength                      48.0   → 48 / 3,000/s = 16 ms per read',
        '',
        'VolumeIOPSExceededCheck                   1   ← this is the limit',
        'VolumeThroughputExceededCheck             0',
        'InstanceEBSIOPSExceededCheck              0',
        'InstanceEBSThroughputExceededCheck        0',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Four checks, one answer.** Each `…ExceededCheck` is 1 in a minute in which the load tried to go beyond that limit. They exist for volumes on Nitro instances, and the two instance checks live in the `AWS/EC2` namespace.',
        '**Average request size** decides what to buy. Small requests need IOPS, large ones need throughput.',
        '**Queue length** is not bad in itself. An SSD volume needs some requests in flight to reach its rate; about one per 1,000 provisioned IOPS is the usual starting point. A long queue with IOPS at the limit is a line at a counter.',
        '**Minute averages hide peaks.** A volume that is flooded for five seconds and idle for 55 shows a harmless average. The exceeded checks still show it.',
        '**`EBSIOBalance%` and `EBSByteBalance%`** show what is left of the burst of the instance, on the sizes that have one. `BurstBalance` does it for gp2, st1 and sc1 volumes.',
      ],
    },
    { type: 'heading', text: 'Snapshots, and the volume that is not there yet' },
    {
      type: 'p',
      text: 'The first snapshot of a volume stores all blocks that were ever written. Each later one stores only the blocks that changed, and still refers to the older blocks, so every snapshot can restore the whole volume and you may delete any of them. The surprise comes at restore time. A volume made from a snapshot is available within a short time, but its blocks are fetched from S3 the first time each is read. The database starts, the health check passes, and the first customers wait. New **empty** volumes do not have this problem.',
    },
    {
      type: 'table',
      head: ['Way to load the blocks', 'When the volume is at full speed', 'Price'],
      rows: [
        ['Do nothing', 'Block by block, whenever something reads it', 'Free, paid by your users'],
        ['Read the whole device with `fio` or `dd`', 'After one full read, at the speed of the volume', 'Free, but your work'],
        ['Provisioned initialization rate, 100 to 300 MiB/s', 'Snapshot data ÷ rate: 600 GiB at 300 MiB/s is about 34 minutes', 'Per GiB of snapshot data, on each restore'],
        ['Fast snapshot restore', 'At once', '$0.825 per hour, for each snapshot and each AZ, for as long as it is enabled: about $602 a month'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Measure the recovery, not the restore',
      text: 'A restore test that ends when `describe-volumes` says `available` measures the wrong moment. Stop the clock when the application meets its normal latency again, and write that time down as your recovery time.',
    },
    { type: 'heading', text: 'Growing, encrypting and placing' },
    {
      type: 'code',
      title: 'Two steps for space, one for speed',
      code: [
        '# space: the volume, then the partition, then the file system',
        '$ aws ec2 modify-volume --volume-id vol-0d4e7a19c2b85f360 --size 800',
        '$ sudo growpart /dev/nvme1n1 1',
        '$ sudo xfs_growfs -d /var/lib/pgsql      # ext4: sudo resize2fs /dev/nvme1n1p1',
        '',
        '# speed: the volume only',
        '$ aws ec2 modify-volume --volume-id vol-0d4e7a19c2b85f360 --iops 8000 --throughput 250',
        '$ aws ec2 describe-volumes-modifications --volume-ids vol-0d4e7a19c2b85f360 \\',
        "    --query 'VolumesModifications[].[ModificationState,Progress]' --output text",
        'optimizing	41',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**No downtime, no way back.** The new size is usable as soon as the state is `optimizing`, usually after seconds. New performance can take minutes to hours. A volume can never shrink.',
        '**One change at a time.** A change must be `completed` before the next one starts, and a volume accepts four in 24 hours. Set size, IOPS and throughput in one call.',
        '**Encryption is decided at creation.** An existing unencrypted volume cannot be switched. Create an encrypted volume from a snapshot, or an encrypted copy of the volume. Turn on *encryption by default* in every Region you use, so the question does not come up again. A snapshot copied to a different KMS key is a full copy, not an incremental one.',
        '**A placement group** controls where instances sit relative to each other: *cluster* puts them close together for low network latency, *spread* puts each on separate hardware, *partition* separates groups of them, for systems such as Kafka that replicate their data themselves.',
      ],
    },
  ],
  check: [
    {
      question: 'A gp3 volume with 3,000 IOPS and 125 MiB/s serves a nightly scan in 256 KiB requests. It takes too long, and the instance is far below its limits. What helps?',
      options: ['Provision more IOPS and leave the throughput', 'Grow the volume to four times its size', 'Provision more throughput', 'Use a deeper queue'],
      answer: 2,
      explanation: 'At 256 KiB the volume reaches 125 MiB/s with only 500 operations a second. Throughput is the lowest limit. The size of a gp3 volume does not affect its speed.',
    },
    {
      question: 'An import on an m7g.xlarge runs at 500 MiB/s for half an hour and then at about 149 MiB/s. The gp3 volume has 500 MiB/s provisioned. Why?',
      options: ['The instance has used up its EBS burst and is back at its baseline', 'The volume has used up its burst credits', 'The snapshot is still loading blocks', 'CloudWatch throttles volumes after 30 minutes'],
      answer: 0,
      explanation: 'Small sizes hold their maximum EBS bandwidth for 30 minutes and then return to the baseline, 1,250 Mbps for this one. gp3 volumes have no burst credits at all.',
    },
    {
      question: 'You restore a database volume from a snapshot. It is `available` in a minute, yet queries are very slow for hours. What is happening?',
      options: ['Incremental snapshots restore only the changed blocks', 'The new volume is encrypted, and encryption slows every read', 'The file system must be grown first', 'Blocks are fetched from S3 when they are read for the first time'],
      answer: 3,
      explanation: 'The volume loads lazily. An initialization rate, fast snapshot restore or one full read of the device moves that cost away from your users.',
    },
    {
      question: 'Which statement about changing a volume is right?',
      options: ['A volume that was made too large can be shrunk while it is attached', 'After growing the volume you still have to grow the partition and the file system', 'Raising IOPS requires a reboot', 'An unencrypted volume is encrypted by setting a KMS key on it'],
      answer: 1,
      explanation: '`modify-volume` changes the block device only. The space becomes usable with `growpart` and `xfs_growfs` or `resize2fs`. Volumes never shrink, and encryption needs a new volume, made from a snapshot or as an encrypted copy.',
    },
  ],
};
