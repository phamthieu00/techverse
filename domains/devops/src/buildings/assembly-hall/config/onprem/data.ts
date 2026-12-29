import { L } from '@techverse/i18n';
import { connectionLimit } from '../../engine/flow';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { index } from '../common/search';
import { doc, file, rows, spaced, upTo, type ConfigFile } from '../file';
import { clients, count, dbCores, INTERNAL, IP, memory, num, partitions, room, shards, SITE } from '../net';
import { BROKERS } from './app';

/** Everything that keeps data, except PostgreSQL itself. */

export function cache(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'cache');
  const standby = plan.parts.cache?.standby === true;
  const limit = Math.round(memory(plan, 'cache') * 0.75);
  const hits = Math.round((sizeOf(plan, 'cache').hits ?? 0) * 100);
  const config = doc`
    # /etc/redis/redis.conf on cache-1${total > 1 ? `, shard 1 of ${total}` : ''}
    ${total > 1 && '# The other shards differ only in the address. The application picks the shard by the key.'}
    bind ${IP.cache(1)} 127.0.0.1
    port 6379
    protected-mode yes
    aclfile /etc/redis/users.acl
    tcp-backlog 1024
    tcp-keepalive 60

    maxmemory ${limit}gb
    maxmemory-policy allkeys-lfu
    lazyfree-lazy-eviction yes
    io-threads 4

    # A cache can be filled again. Nothing goes to disk.
    save ""
    appendonly no

    slowlog-log-slower-than 10000
    latency-monitor-threshold 100
    ${standby && ['', `# On the copy, ${IP.cache(1, 2)}, there is one more line: replicaof ${IP.cache(1)} 6379`, 'repl-backlog-size 256mb', 'repl-diskless-sync yes']}
  `;
  const files = [
    file('/etc/redis/redis.conf', 'redis', config, [
      ['maxmemory ', L(`${limit} of ${memory(plan, 'cache')} GB. The rest is for copying, for buffers and for the system.`, `${limit} trên ${memory(plan, 'cache')} GB. Phần còn lại dành cho sao chép, bộ đệm và hệ điều hành.`)],
      ['maxmemory-policy', L(`When it is full, the keys used least often go first. With this size, about ${hits} of 100 reads are found here.`, `Khi đầy, key ít được dùng nhất bị bỏ trước. Với cỡ này, khoảng ${hits} trên 100 lượt đọc được tìm thấy ở đây.`)],
      ['aclfile', L('Users and their rights are in a file that the secrets store or the deployment writes. It does not belong in the repository.', 'Người dùng và quyền nằm trong một file do kho bí mật hoặc công cụ triển khai ghi ra. File đó không được nằm trong repository.')],
      ['save ""', L('After a restart the cache is empty, and the database gets all reads for some minutes.', 'Khởi động lại là cache trống trơn, và trong vài phút cơ sở dữ liệu phải gánh mọi lượt đọc.')],
      standby && ['repl-backlog-size', L('A copy that was away for a moment only fetches what it missed, not everything.', 'Bản sao mất kết nối một lúc thì chỉ lấy phần bị lỡ, không phải lấy lại tất cả.')],
    ]),
  ];
  if (!standby) return files;
  const sentinel = doc`
    # /etc/redis/sentinel.conf on ${IP.sentinel(1)}, the same on ${IP.sentinel(2)} and ${IP.sentinel(3)}
    # The deployment adds the passwords (auth-pass) from the secrets store.
    port 26379
    protected-mode no
    dir /var/lib/redis
    loglevel notice
    sentinel deny-scripts-reconfig yes

    ${rows(total, (n) => [`sentinel monitor cache-${n} ${IP.cache(n)} 6379 2`, `sentinel auth-user cache-${n} sentinel`, `sentinel down-after-milliseconds cache-${n} 5000`, `sentinel failover-timeout cache-${n} 60000`, `sentinel parallel-syncs cache-${n} 1`].join('\n'))}
  `;
  files.push(
    file('/etc/redis/sentinel.conf', 'redis', sentinel, [
      ['sentinel monitor cache-1', L('Watch this primary. The 2 at the end: two of the three sentinels must agree before anything happens.', 'Trông chừng primary này. Số 2 ở cuối nghĩa là hai trong ba sentinel phải đồng ý thì mới hành động.')],
      ['down-after-milliseconds cache-1', L('Five seconds without an answer count as dead. Shorter would react to every hiccup of the network.', 'Năm giây không trả lời thì coi như đã chết. Đặt ngắn hơn thì mạng khựng một chút cũng bị báo nhầm.')],
      ['parallel-syncs cache-1', L('After a failover, copies fetch the data from the new primary one after another.', 'Sau failover, các bản sao lần lượt lấy dữ liệu từ primary mới, không lấy cùng lúc.')],
      ['port 26379', L('Applications ask here for the current primary, instead of keeping its address in their settings.', 'Ứng dụng hỏi ở đây xem primary hiện tại là máy nào, thay vì ghi cứng địa chỉ.')],
    ]),
  );
  return files;
}

export function pooler(plan: Plan): ConfigFile[] {
  const total = shards(plan, 'db');
  const standby = plan.parts.db?.standby === true;
  // Two processes share what the processor can use: four connections for each core.
  const pool = dbCores(plan) * 2;
  const incoming = Math.ceil((clients(plan) * 1.5) / 1000) * 1000;
  const target = (n: number) => {
    if (standby) return `host=127.0.0.1 port=${5000 + n}`;
    return `host=${has(plan, 'db') ? IP.db(n) : IP.app(1)} port=5432`;
  };
  const config = doc`
    ; /etc/pgbouncer/pgbouncer.ini, the same on ${IP.pooler(1)} and ${IP.pooler(2)}
    [databases]
    ${total > 1 ? rows(total, (n) => `shop_${n} = ${target(n)} dbname=shop`, ';') : `shop = ${target(1)} dbname=shop`}

    [pgbouncer]
    listen_addr = *
    listen_port = 6432
    pool_mode = transaction
    max_client_conn = ${incoming}
    default_pool_size = ${pool}
    reserve_pool_size = ${Math.ceil(pool / 8)}
    reserve_pool_timeout = 2
    max_prepared_statements = 200
    query_wait_timeout = 10
    server_lifetime = 1800

    auth_type = scram-sha-256
    auth_file = /etc/pgbouncer/userlist.txt
    client_tls_sslmode = require
    client_tls_key_file = /etc/pgbouncer/tls/server.key
    client_tls_cert_file = /etc/pgbouncer/tls/server.crt
    server_tls_sslmode = ${standby ? 'require' : 'verify-full'}
    server_tls_ca_file = /etc/pgbouncer/tls/ca.crt
    stats_users = monitoring
  `;
  const files = [
    file('/etc/pgbouncer/pgbouncer.ini', 'ini', config, [
      ['pool_mode = transaction', L('A connection to the database is lent for one transaction and then goes to the next client. Settings made for a session get lost.', 'Kết nối tới cơ sở dữ liệu được cho mượn trong một transaction rồi chuyển cho client khác. Thiết lập theo phiên sẽ mất.')],
      ['max_client_conn', L(`Room for the ${num(clients(plan)).en} connections that this design can open, and for a release with old and new processes side by side.`, `Đủ chỗ cho ${num(clients(plan)).vi} kết nối mà thiết kế này có thể mở, kể cả lúc phát hành có tiến trình cũ và mới chạy song song.`)],
      ['default_pool_size', L(`Two connections for each of the ${dbCores(plan)} cores. Both poolers together open ${pool * 2}, far from the limit of ${num(connectionLimit(dbCores(plan))).en}.`, `Hai kết nối cho mỗi nhân trong ${dbCores(plan)} nhân. Cả hai bộ gộp mở ${pool * 2}, còn xa mức giới hạn ${num(connectionLimit(dbCores(plan))).vi}.`)],
      ['query_wait_timeout', L('Who gets no connection within ten seconds receives an error. The queue cannot grow forever.', 'Chờ mười giây mà không có kết nối thì nhận lỗi. Hàng chờ không thể dài mãi.')],
      ['auth_file', L('User names with hashed passwords, written by the deployment. This file stays out of the repository.', 'Tên người dùng kèm mật khẩu đã băm, do công cụ triển khai ghi ra. File này không nằm trong repository.')],
    ]),
  ];
  if (!standby) return files;
  const primaries = doc`
    # /etc/haproxy/haproxy.cfg on the pooler machines
    # Finds out which PostgreSQL server is the primary right now.
    global
        maxconn 4000

    defaults
        mode tcp
        timeout connect 2s
        timeout client 30m
        timeout server 30m
        timeout check 2s

    ${spaced(rows(total, (n) => [`listen shard${n}`, `    bind 127.0.0.1:${5000 + n}`, '    option httpchk OPTIONS /primary', '    default-server check port 8008 inter 2s fall 2 rise 1 on-marked-down shutdown-sessions', `    server db${n}a ${IP.db(n)}:5432`, `    server db${n}b ${IP.db(n, 2)}:5432`].join('\n')))}
  `;
  files.push(
    file('/etc/haproxy/haproxy.cfg', 'haproxy', primaries, [
      ['OPTIONS /primary', L('Patroni answers 200 on this path only on the primary. The standby answers 503 and gets no connections.', 'Patroni chỉ trả 200 ở đường dẫn này trên primary. Standby trả 503 nên không nhận kết nối.')],
      ['shutdown-sessions', L('Connections to a server that is no longer primary are cut at once, so nobody waits for a dead machine.', 'Kết nối tới máy không còn là primary bị cắt ngay, để không ai phải chờ một máy đã chết.')],
      ['bind 127.0.0.1:5001', L('PgBouncer connects here. It never has to know which of the two machines is the primary.', 'PgBouncer kết nối vào đây. Nó không cần biết máy nào trong hai máy là primary.')],
    ]),
  );
  return files;
}

export function search(plan: Plan): ConfigFile[] {
  const nodes = count(plan, 'search');
  const managers = Math.min(3, nodes);
  const heap = Math.min(31, Math.floor(memory(plan, 'search') / 2));
  const names = upTo(managers).map((n) => `search${n}`).join(', ');
  const config = doc`
    # /etc/opensearch/opensearch.yml on search1${nodes > 1 ? ` of ${nodes}` : ''}
    # Heap in jvm.options.d/heap.options: -Xms${heap}g and -Xmx${heap}g
    cluster.name: shop-search
    node.name: search1
    ${plan.zones > 1 && [`node.attr.room: room-${room(plan, 1)}`, 'cluster.routing.allocation.awareness.attributes: room']}
    node.roles: [cluster_manager, data, ingest]

    network.host: ${IP.search(1)}
    http.port: 9200
    path.data: /var/lib/opensearch
    path.logs: /var/log/opensearch
    bootstrap.memory_lock: true

    ${nodes > 1 ? [`discovery.seed_hosts: [${upTo(managers).map(IP.search).join(', ')}]`, `cluster.initial_cluster_manager_nodes: [${names}]`] : 'discovery.type: single-node'}
    action.auto_create_index: false

    plugins.security.ssl.http.enabled: true
    plugins.security.ssl.http.pemcert_filepath: certs/node.pem
    plugins.security.ssl.http.pemkey_filepath: certs/node.key
    plugins.security.ssl.transport.pemcert_filepath: certs/node.pem
    plugins.security.ssl.transport.pemkey_filepath: certs/node.key
    plugins.security.ssl.transport.pemtrustedcas_filepath: certs/ca.pem
  `;
  return [
    file('/etc/opensearch/opensearch.yml', 'yaml', config, [
      nodes > 1
        ? ['initial_cluster_manager_nodes', managers === 3 ? L('These three elect the node that keeps the cluster together. One of them may fail. Only needed for the very first start.', 'Ba node này bầu ra node điều phối cluster. Một node hỏng cũng không sao. Chỉ cần cho lần khởi động đầu tiên.') : L('With two nodes there is no majority when one is gone. A third node makes the cluster safe.', 'Chỉ có hai node thì mất một là không còn đa số. Thêm node thứ ba thì cluster mới an toàn.')]
        : ['single-node', L('One node that looks for no others. Good for a start, but nothing takes over for it.', 'Một node đứng một mình, không tìm node nào khác. Khởi đầu thì được, nhưng không có gì thay thế nó.')],
      ['Heap in', L(`Half of the ${memory(plan, 'search')} GB, but never more than 31. The other half is for the file cache of the system, which makes searches fast.`, `Một nửa của ${memory(plan, 'search')} GB, nhưng không bao giờ quá 31. Nửa kia dành cho file cache của hệ điều hành, nhờ nó mà tìm kiếm nhanh.`)],
      ['memory_lock', L('The heap must never be moved to disk. A swapping node looks dead to the others.', 'Heap không bao giờ được đẩy xuống đĩa. Node bị swap thì các node khác tưởng nó đã chết.')],
      plan.zones > 1 && ['awareness.attributes', L('A shard and its copy never stand in the same room.', 'Một shard và bản sao của nó không bao giờ nằm cùng phòng.')],
      ['auto_create_index', L('A typing error in a name must not create a new, empty index.', 'Gõ sai tên thì không được phép tự sinh ra một chỉ mục mới trống rỗng.')],
    ]),
    index(plan),
  ];
}

export function queue(plan: Plan): ConfigFile[] {
  const brokers = sizeOf(plan, 'queue').machines ?? 3;
  const parts = partitions(plan);
  const config = doc`
    # /etc/kafka/server.properties on kafka1 of ${brokers}
    ${brokers > 3 && '# Brokers 4 to 6 have process.roles=broker'}
    process.roles=broker,controller
    node.id=1
    controller.quorum.bootstrap.servers=${upTo(3).map((n) => `${IP.broker(n)}:9093`).join(',')}
    listeners=INTERNAL://${IP.broker(1)}:9092,CONTROLLER://${IP.broker(1)}:9093
    advertised.listeners=INTERNAL://${IP.broker(1)}:9092
    inter.broker.listener.name=INTERNAL
    controller.listener.names=CONTROLLER
    listener.security.protocol.map=INTERNAL:SSL,CONTROLLER:SSL
    ssl.client.auth=required
    ssl.keystore.type=PEM
    ssl.keystore.location=/etc/kafka/tls/broker.pem
    ssl.truststore.type=PEM
    ssl.truststore.location=/etc/kafka/tls/ca.pem
    broker.rack=room-${room(plan, 1)}

    log.dirs=${brokers > 3 ? '/data/nvme1/kafka,/data/nvme2/kafka' : '/var/lib/kafka'}
    log.retention.hours=168
    default.replication.factor=3
    min.insync.replicas=2
    unclean.leader.election.enable=false
    auto.create.topics.enable=false

    offsets.topic.replication.factor=3
    transaction.state.log.replication.factor=3
    transaction.state.log.min.isr=2
  `;
  const topics = doc`
    #!/usr/bin/env bash
    # create-topics.sh
    set -euo pipefail

    topic() {
      kafka-topics.sh --bootstrap-server ${BROKERS} \\
        --command-config /etc/kafka/admin.properties \\
        --create --if-not-exists --topic "$1" \\
        --partitions "$2" --replication-factor 3 \\
        --config min.insync.replicas=2 --config retention.ms="$3"
    }

    # name          partitions  kept for
    topic orders.paid      ${parts}  604800000    # 7 days
    topic orders.failed    3   2592000000   # 30 days, somebody has to look at them
  `;
  return [
    file('/etc/kafka/server.properties', 'properties', config, [
      ['default.replication.factor=3', L('Every message is on three brokers.', 'Mỗi thông điệp nằm trên ba broker.')],
      ['min.insync.replicas=2', L('With acks=all, a message only counts as stored when two brokers have it. One broker may fail and orders still go in.', 'Với acks=all, thông điệp chỉ được tính là đã lưu khi hai broker có nó. Hỏng một broker thì đơn hàng vẫn vào được.')],
      ['unclean.leader.election', L('A broker that missed messages may not become the leader. Better to wait than to lose orders.', 'Broker bị lỡ thông điệp không được lên làm leader. Thà chờ còn hơn mất đơn hàng.')],
      ['process.roles', L('The brokers manage themselves with KRaft. ZooKeeper is no longer needed since version 4.', 'Các broker tự quản lý nhau bằng KRaft. Từ phiên bản 4 không còn cần ZooKeeper.')],
      plan.zones > 1 && ['broker.rack', L('The three copies are spread over the rooms.', 'Ba bản sao được rải ra các phòng máy.')],
    ]),
    file('create-topics.sh', 'shell', topics, [
      ['topic orders.paid', L(`One partition is read by one worker at a time. ${parts} partitions leave room for ${parts} readers.`, `Mỗi lúc một partition chỉ được một worker đọc. ${parts} partition thì chứa được ${parts} worker đọc cùng lúc.`)],
      ['topic orders.failed', L('Jobs that failed several times end up here instead of blocking the others.', 'Việc thất bại nhiều lần được chuyển sang đây để không chặn những việc khác.')],
      ['--replication-factor', L('Three copies of every message, on three different brokers.', 'Mỗi thông điệp có ba bản sao, trên ba broker khác nhau.')],
    ]),
  ];
}

export function storage(plan: Plan): ConfigFile[] {
  const nodes = sizeOf(plan, 'storage').machines ?? 4;
  const disks = nodes > 4 ? 8 : 4;
  // MinIO takes the largest set, up to 16 disks, that lies evenly on the nodes.
  const set = nodes > 4 ? nodes : 16;
  const perNode = set / nodes;
  const config = doc`
    # /etc/default/minio, the same on all ${nodes} nodes
    # ${nodes} nodes with ${disks} disks of 16 TB each
    MINIO_VOLUMES="https://minio{1...${nodes}}.${INTERNAL}:9000/mnt/disk{1...${disks}}"
    MINIO_OPTS="--address :9000 --console-address 127.0.0.1:9001 --certs-dir /etc/minio/certs"
    MINIO_SERVER_URL="https://files.${SITE}"

    # ${set} disks form a set, ${perNode === 1 ? 'one' : perNode} from each node. 4 of them hold parity.
    MINIO_STORAGE_CLASS_STANDARD="EC:4"

    # The first user comes from files that only the service can read.
    MINIO_ROOT_USER_FILE="/run/credentials/minio.service/user"
    MINIO_ROOT_PASSWORD_FILE="/run/credentials/minio.service/password"

    MINIO_PROMETHEUS_AUTH_TYPE="jwt"
  `;
  const buckets = doc`
    #!/usr/bin/env bash
    # create-buckets.sh, "shop" is the alias of this storage
    set -euo pipefail

    # Pictures and scripts: everybody may read them, nobody may list or write.
    mc mb --ignore-existing shop/static shop/photos
    mc anonymous set download shop/static
    mc anonymous set download shop/photos

    # Invoices: private, and old versions are kept for a while.
    mc mb --ignore-existing shop/invoices
    mc version enable shop/invoices
    mc ilm rule add --noncurrent-expire-days 90 shop/invoices

    # The application may only do what it needs.
    mc admin policy create shop shop-app policies/shop-app.json
    mc admin policy attach shop shop-app --user shop-app
  `;
  return [
    file('/etc/default/minio', 'env', config, [
      ['MINIO_VOLUMES', L(`All ${nodes * disks} disks of the ${nodes} machines form one storage. Every node has the same line.`, `Cả ${nodes * disks} ổ đĩa của ${nodes} máy hợp thành một kho. Node nào cũng có đúng dòng này.`)],
      ['EC:4', L(`Each file is cut into ${set - 4} pieces of data and 4 of parity. Any 4 disks of a set may fail, and that is as much as ${perNode === 1 ? '4 whole nodes' : 'one whole node'}.`, `Mỗi file được chia thành ${set - 4} phần dữ liệu và 4 phần parity. Hỏng bất kỳ 4 ổ nào trong một nhóm, tức là mất hẳn ${perNode === 1 ? '4 node' : 'một node'}, vẫn không mất file.`)],
      ['MINIO_SERVER_URL', L('The public name of the storage. Links with a signature are made for this name.', 'Tên công khai của kho. Các đường link có chữ ký được tạo theo tên này.')],
      ['MINIO_ROOT_PASSWORD_FILE', L('Only the path of the password is written here, never the password.', 'Ở đây chỉ ghi đường dẫn tới mật khẩu, không bao giờ ghi mật khẩu.')],
    ]),
    file('create-buckets.sh', 'shell', buckets, [
      ['set download shop/photos', L('Everybody may fetch a picture whose address they know. The CDN reads from here.', 'Ai biết địa chỉ thì tải được ảnh. CDN đọc từ đây.')],
      ['mb --ignore-existing shop/invoices', L('A new bucket is private. Invoices are only handed out through a link that expires.', 'Bucket mới tạo mặc định là riêng tư. Hoá đơn chỉ được đưa ra qua link có hạn.')],
      ['version enable', L('An overwritten or deleted invoice can be brought back.', 'Hoá đơn bị ghi đè hoặc xoá nhầm vẫn lấy lại được.')],
      ['policy attach', L('The application has its own user with few rights. The root user is only for emergencies.', 'Ứng dụng có người dùng riêng với ít quyền. Tài khoản root chỉ để dùng khi khẩn cấp.')],
    ]),
  ];
}
