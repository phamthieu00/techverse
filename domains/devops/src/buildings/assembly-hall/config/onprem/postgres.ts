import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { doc, file, rows, spaced, upTo, type ConfigFile } from '../file';
import { count, dbCores, dbLimit, dbMemory, INTERNAL, IP, NET, num, room, shards } from '../net';

/** PostgreSQL: the primary, its standby under Patroni, and the read replicas. */

const DATA = '/var/lib/postgresql/17/main';
const BIN = '/usr/lib/postgresql/17/bin';

/** What one sort may use: a quarter of the memory if every connection sorts at once, rounded down to a power of two. */
export const workMem = (gigabytes: number, connections: number): number => Math.max(4, 2 ** Math.floor(Math.log2((gigabytes * 1024 * 0.25) / connections)));

function memorySettings(gigabytes: number, connections: number): string[] {
  return [
    `shared_buffers = ${gigabytes / 4}GB`,
    `effective_cache_size = ${(gigabytes * 3) / 4}GB`,
    `work_mem = ${workMem(gigabytes, connections)}MB`,
    'maintenance_work_mem = 2GB',
    'huge_pages = try',
  ];
}

/** On which side of the majority the rooms are. */
function etcdRooms(plan: Plan): string {
  if (plan.zones === 3) return 'one member in each room, so any room may be lost';
  if (plan.zones === 2) return 'two members in room 1, one in room 2: without room 1 there is no majority';
  return 'three members in one room';
}

export function db(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'db');
  const standby = plan.parts.db?.standby === true;
  const memory = dbMemory(plan);
  const cores = dbCores(plan);
  const limit = dbLimit(plan);
  const archive = has(plan, 'backup') ? "archive_command = 'pgbackrest --stanza=shop-1 archive-push %p'" : false;
  const conf = doc`
    # ${standby ? '/etc/postgresql/shop.conf, read by Patroni through custom_conf' : '/etc/postgresql/17/main/conf.d/shop.conf'}
    # db1a: ${cores} cores, ${memory} GB of memory${total > 1 ? `, shard 1 of ${total}` : ''}
    ${standby ? '# max_connections is in patroni.yml, because both machines must have the same value.' : [`listen_addresses = '${IP.db(1)}'`, `max_connections = ${limit}`]}

    # memory
    ${memorySettings(memory, limit)}

    # processors and disks
    max_worker_processes = ${cores}
    max_parallel_workers = ${cores / 2}
    random_page_cost = 1.1
    effective_io_concurrency = 200

    # the write-ahead log
    max_wal_size = 32GB
    checkpoint_timeout = 15min
    ${archive ? [!standby && 'archive_mode = on', archive] : '# no backup in this design, so the log is not archived'}

    # guard rails
    idle_in_transaction_session_timeout = 30s
    log_min_duration_statement = 500ms
    shared_preload_libraries = 'pg_stat_statements'
    ssl = on
  `;
  const files = [
    file(standby ? '/etc/postgresql/shop.conf' : '/etc/postgresql/17/main/conf.d/shop.conf', 'conf', conf, [
      ['shared_buffers', L(`A quarter of the ${num(memory).en} GB. PostgreSQL keeps its most used pages here.`, `Một phần tư của ${num(memory).vi} GB. PostgreSQL giữ các trang hay dùng nhất ở đây.`)],
      ['effective_cache_size', L('Reserves nothing. It tells the planner how much the operating system can probably keep in memory as well.', 'Không giữ chỗ gì cả. Nó chỉ cho planner biết hệ điều hành có lẽ còn cache được bao nhiêu.')],
      !standby && ['max_connections', L(`Connection number ${num(limit + 1).en} is refused: too many clients already. Every connection is a process of its own.`, `Kết nối thứ ${num(limit + 1).vi} sẽ bị từ chối: too many clients already. Mỗi kết nối là một tiến trình riêng.`)],
      ['work_mem', L('For each sort in each query, not for the whole server. A high value with many connections eats up the memory.', 'Tính cho từng phép sort trong từng truy vấn, không phải cho cả máy chủ. Đặt cao mà nhiều kết nối thì hết bộ nhớ.')],
      archive !== false && ['archive_command', L('Every finished piece of the log goes to the backup. That is how you can return to any minute.', 'Mỗi đoạn log ghi xong được gửi sang kho sao lưu. Nhờ vậy bạn quay lại được bất kỳ phút nào.')],
      ['log_min_duration_statement', L('Queries slower than half a second are written to the log. Look there first when the shop gets slow.', 'Truy vấn chậm hơn nửa giây được ghi vào log. Khi cửa hàng chậm, hãy xem ở đây trước.')],
    ]),
  ];
  if (standby) files.push(patroni(plan, limit, archive !== false));
  return files;
}

function patroni(plan: Plan, limit: number, archive: boolean): ConfigFile {
  const text = doc`
    # /etc/patroni/patroni.yml on db1a. On db1b only the name and the addresses differ.
    # Passwords come as PATRONI_SUPERUSER_PASSWORD and PATRONI_REPLICATION_PASSWORD.
    scope: shop-1
    name: db1a

    restapi:
      listen: ${IP.db(1)}:8008
      connect_address: ${IP.db(1)}:8008

    # ${etcdRooms(plan)}
    etcd3:
      protocol: https
      cacert: /etc/patroni/etcd-ca.crt
      hosts: [${upTo(3).map((n) => `${IP.etcd(n)}:2379`).join(', ')}]

    bootstrap:
      dcs:
        ttl: 30
        loop_wait: 10
        retry_timeout: 10
        maximum_lag_on_failover: 1048576
        synchronous_mode: true
        postgresql:
          use_pg_rewind: true
          use_slots: true
          parameters:
            max_connections: ${limit}
            max_wal_senders: 20
            wal_level: replica
            wal_log_hints: "on"
            ${archive && 'archive_mode: "on"'}
          pg_hba:
            - hostssl replication replicator ${NET.db} scram-sha-256
            - hostssl shop all ${has(plan, 'pooler') ? NET.data : NET.app} scram-sha-256
            ${has(plan, 'worker') && !has(plan, 'pooler') && `- hostssl shop all ${NET.worker} scram-sha-256`}

    postgresql:
      listen: ${IP.db(1)}:5432
      connect_address: ${IP.db(1)}:5432
      data_dir: ${DATA}
      bin_dir: ${BIN}
      custom_conf: /etc/postgresql/shop.conf
      authentication:
        superuser: { username: postgres }
        replication: { username: replicator }

    watchdog:
      mode: automatic
  `;
  return file('/etc/patroni/patroni.yml', 'yaml', text, [
    ['ttl: 30', L('The primary has to renew its lock in etcd. If it does not manage that for 30 seconds, the standby takes over.', 'Primary phải gia hạn khoá của mình trong etcd. Quá 30 giây không gia hạn được thì standby tiếp quản.')],
    [
      'etcd3:',
      plan.zones === 2
        ? L('Three witnesses decide who is primary, two must agree. Room 1 has two of them, so losing it stops the failover.', 'Ba nhân chứng quyết định ai là primary, phải có hai đồng ý. Phòng 1 giữ hai nhân chứng, nên mất phòng này là không failover được.')
        : L('Three witnesses decide who is primary, and two must agree. That way there are never two primaries at once.', 'Ba nhân chứng quyết định ai là primary, phải có hai đồng ý. Nhờ vậy không bao giờ có hai primary cùng lúc.'),
    ],
    ['synchronous_mode', L('An order only counts when the standby has it as well. That costs a little time for each write and saves the last orders.', 'Đơn hàng chỉ được tính khi standby cũng đã có. Mỗi lần ghi chậm hơn một chút, đổi lại không mất những đơn cuối cùng.')],
    ['max_connections', L(`The limit for both machines. Connection number ${num(limit + 1).en} is refused.`, `Giới hạn cho cả hai máy. Kết nối thứ ${num(limit + 1).vi} sẽ bị từ chối.`)],
    ['use_pg_rewind', L('The old primary can come back as a standby without copying everything again.', 'Primary cũ quay lại làm standby được mà không phải chép lại toàn bộ dữ liệu.')],
    ['watchdog', L('If Patroni itself hangs, the machine restarts. Otherwise it would go on writing without the lock.', 'Nếu chính Patroni bị treo, máy sẽ tự khởi động lại. Nếu không, nó vẫn ghi dù đã mất khoá.')],
  ]);
}

export function replica(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'db');
  const copies = count(plan, 'replica');
  const managed = plan.parts.db?.standby === true;
  const limit = dbLimit(plan);
  const source = has(plan, 'db') ? IP.db(1) : IP.app(1);
  const settings = doc`
    # /etc/postgresql/17/main/conf.d/replica.conf on db1-read1 (${IP.replica(1, 1)}, room ${room(plan, 1)})
    # An empty file named standby.signal in the data directory makes it a replica.
    listen_addresses = '${IP.replica(1, 1)}'
    primary_conninfo = 'host=${source} user=replicator passfile=/etc/postgresql/replica.pgpass sslmode=verify-full application_name=read1'
    primary_slot_name = 'read1'
    recovery_target_timeline = 'latest'

    # must not be lower than on the primary
    max_connections = ${limit}

    hot_standby = on
    hot_standby_feedback = on
    max_standby_streaming_delay = 30s
    log_min_duration_statement = 500ms
  `;
  const tagged = doc`
    # /etc/patroni/patroni.yml on db1-read1 (${IP.replica(1, 1)}, room ${room(plan, 1)})
    # Patroni connects it to whichever machine is the primary, also after a failover.
    scope: shop-1
    name: db1-read1

    restapi:
      listen: ${IP.replica(1, 1)}:8008
      connect_address: ${IP.replica(1, 1)}:8008
    etcd3:
      protocol: https
      cacert: /etc/patroni/etcd-ca.crt
      hosts: [${upTo(3).map((n) => `${IP.etcd(n)}:2379`).join(', ')}]

    postgresql:
      listen: ${IP.replica(1, 1)}:5432
      connect_address: ${IP.replica(1, 1)}:5432
      data_dir: ${DATA}
      bin_dir: ${BIN}
      custom_conf: /etc/postgresql/shop.conf
      parameters:
        hot_standby_feedback: "on"
        max_standby_streaming_delay: 30s

    tags:
      nofailover: true
      nosync: true
      clonefrom: true
  `;
  const create = doc`
    #!/usr/bin/env bash
    # create-replica.sh, run on each new replica${total > 1 ? '. For the other shards the source differs.' : ''}
    set -euo pipefail

    # the primary keeps the log until this replica has read it
    pg_basebackup --host=${source} --username=replicator \\
      --pgdata=${DATA} --wal-method=stream --checkpoint=fast \\
      --create-slot --slot="$1" --write-recovery-conf --progress

    systemctl start postgresql@17-main

    # on the primary: how far is each replica behind?
    psql --host=${source} --username=monitoring --dbname=shop --command="
      SELECT application_name, state, replay_lag,
             pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS bytes_behind
      FROM pg_stat_replication ORDER BY application_name"
  `;
  const place = has(plan, 'pooler') ? 'on the pooler machines' : has(plan, 'cluster') ? `on the two machines behind db-read.${INTERNAL}` : 'on every application server';
  const balance = doc`
    # /etc/haproxy/reads.cfg ${place}
    defaults
        mode tcp
        timeout connect 2s
        timeout client 5m
        timeout server 5m

    ${spaced(rows(total, (shard) =>
      [
        `listen reads${shard}`,
        `    bind ${has(plan, 'pooler') || has(plan, 'cluster') ? '*' : '127.0.0.1'}:${5432 + shard}`,
        '    balance leastconn',
        `    ${managed ? 'option httpchk GET /replica?lag=16MB' : 'option pgsql-check user monitoring'}`,
        `    default-server check ${managed ? 'port 8008 ' : ''}inter 2s fall 2 rise 2`,
        ...(total > 2 ? [`    server-template read 1-${copies} db${shard}-read.${INTERNAL}:5432 resolvers internal`] : rows(copies, (n) => `server db${shard}-read${n} ${IP.replica(shard, n)}:5432`).map((entry) => `    ${entry}`)),
      ].join('\n'),
    ))}
    ${total > 2 && ['', 'resolvers internal', '    parse-resolv-conf']}
  `;
  return [
    managed
      ? file('/etc/patroni/patroni.yml', 'yaml', tagged, [
          ['nofailover', L('This machine never becomes the primary. It is here to answer reads, and it may be weaker than the others.', 'Máy này không bao giờ lên làm primary. Nó ở đây để trả lời lượt đọc, và có thể yếu hơn các máy kia.')],
          ['nosync', L('Orders do not wait for this replica. So it can be a moment behind.', 'Đơn hàng không phải chờ replica này. Vì vậy nó có thể chậm một nhịp.')],
          ['scope', L('The same cluster name as the primary. After a failover the replica follows the new primary by itself.', 'Cùng tên cluster với primary. Sau failover, replica tự bám theo primary mới.')],
          ['max_standby_streaming_delay', L('A long report may hold up the replay for 30 seconds. After that the report is cancelled.', 'Một báo cáo dài được giữ chân việc cập nhật tối đa 30 giây. Quá mức đó thì báo cáo bị huỷ.')],
        ])
      : file('/etc/postgresql/17/main/conf.d/replica.conf', 'conf', settings, [
          ['primary_conninfo', L('The replica calls the primary and gets every change from there. The password is in a file of its own.', 'Replica gọi tới primary và nhận mọi thay đổi từ đó. Mật khẩu nằm trong một file riêng.')],
          ['primary_slot_name', L('The primary keeps the log until this replica has it. If the replica is gone for days, the disk of the primary fills up.', 'Primary giữ log cho tới khi replica này nhận xong. Replica vắng mặt nhiều ngày thì đĩa của primary sẽ đầy.')],
          ['max_connections', L('A replica with a lower value than the primary does not start.', 'Replica có giá trị thấp hơn primary thì không khởi động được.')],
          ['max_standby_streaming_delay', L('A long report may hold up the replay for 30 seconds. After that the report is cancelled.', 'Một báo cáo dài được giữ chân việc cập nhật tối đa 30 giây. Quá mức đó thì báo cáo bị huỷ.')],
        ]),
    file('/etc/haproxy/reads.cfg', 'haproxy', balance, [
      ['listen reads1', L('Reads that may be a moment old come in here. Everything that writes goes to the primary.', 'Lượt đọc chấp nhận dữ liệu trễ một nhịp thì vào đây. Mọi thao tác ghi đều tới primary.')],
      total > 2
        ? ['server-template', L(`DNS says which replicas a shard has. Up to ${copies} of them are used.`, `DNS cho biết mỗi shard có những replica nào. Dùng tối đa ${copies} replica.`)]
        : ['server db1-read1', L('One line for each replica. A new one helps as soon as it is listed.', 'Mỗi replica một dòng. Replica mới có ích ngay khi được ghi vào đây.')],
      managed
        ? ['/replica?lag=16MB', L('Patroni only says yes for a replica that is less than 16 MB behind. The others get no reads.', 'Patroni chỉ trả lời "được" với replica trễ dưới 16 MB. Các replica khác không nhận lượt đọc.')]
        : ['pgsql-check', L('Asks PostgreSQL itself whether it accepts connections. It does not see how far the replica is behind.', 'Hỏi thẳng PostgreSQL xem có nhận kết nối không. Cách này không thấy được replica đang chậm bao nhiêu.')],
    ]),
    ...(managed
      ? []
      : [
          file('create-replica.sh', 'shell', create, [
            ['pg_basebackup', L('Copies the whole database while the primary goes on working.', 'Chép toàn bộ cơ sở dữ liệu trong khi primary vẫn chạy bình thường.')],
            ['--create-slot', L('From this moment the primary keeps all changes for the new replica.', 'Từ lúc này primary giữ lại mọi thay đổi cho replica mới.')],
            ['replay_lag', L('How old the answers of a replica are. Watch this number, and take a replica out when it grows.', 'Câu trả lời của replica cũ bao nhiêu. Hãy theo dõi con số này, và rút replica ra khi nó tăng.')],
          ]),
        ]),
  ];
}
