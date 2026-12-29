import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { deployment, scaling, service } from '../common/kubernetes';
import { doc, file, rows, upTo, type ConfigFile } from '../file';
import { cores, count, dbLimit, INTERNAL, IP, memory, NET, poolSize, RELEASE, room, shards, SITE } from '../net';
import { nginx } from './nginx';

/** The machines that run your own code. */

const REGISTRY = `harbor.${INTERNAL}`;
export const BROKERS = upTo(3).map((n) => `${IP.broker(n)}:9092`).join(',');

/** The balancer in front of the replicas (see `replica`) runs beside the pooler, or on every application server. */
export const readsHost = (plan: Plan): string => {
  if (has(plan, 'pooler')) return `${IP.pooler(1)},${IP.pooler(2)}`;
  return has(plan, 'cluster') ? `db-read.${INTERNAL}` : '127.0.0.1';
};

/** Where an application finds everything else: one line for each part of the design. */
function settings(plan: Plan): [name: string, value: string | number][] {
  const databases = shards(plan, 'db');
  const standby = plan.parts.db?.standby === true;
  const caches = shards(plan, 'cache');
  const list: [string, string | number][] = [];
  if (has(plan, 'pooler')) list.push(['DB_HOST', `${IP.pooler(1)},${IP.pooler(2)}`], ['DB_PORT', 6432]);
  else if (has(plan, 'db')) list.push(['DB_HOST', databases > 1 ? `db-{shard}.${INTERNAL}` : standby ? `${IP.db(1)},${IP.db(1, 2)}` : IP.db(1)], ['DB_PORT', 5432]);
  else list.push(['DB_HOST', '/run/postgresql']);
  if (databases > 1) list.push(['DB_SHARDS', databases], ['DB_SHARD_KEY', 'customer_id']);
  list.push(['DB_POOL_SIZE', poolSize(plan)]);
  if (standby && !has(plan, 'pooler')) list.push(['DB_TARGET_SESSION_ATTRS', 'read-write']);
  if (has(plan, 'replica')) list.push(['DB_READ_HOST', readsHost(plan)], ['DB_READ_PORT', 5433]);
  if (has(plan, 'cache')) {
    if (plan.parts.cache?.standby) list.push(['CACHE_SENTINELS', upTo(3).map((n) => `${IP.sentinel(n)}:26379`).join(',')], ['CACHE_SHARDS', caches]);
    else list.push(['CACHE_NODES', upTo(caches).map((n) => `${IP.cache(n)}:6379`).join(',')]);
  }
  if (has(plan, 'search')) list.push(['SEARCH_NODES', upTo(Math.min(3, count(plan, 'search'))).map((n) => `https://${IP.search(n)}:9200`).join(',')]);
  if (has(plan, 'queue')) list.push(['QUEUE_BROKERS', BROKERS]);
  if (has(plan, 'storage')) list.push(['FILES_ENDPOINT', `https://${IP.files}:9000`], ['FILES_URL', `https://files.${SITE}`]);
  if (has(plan, 'monitoring')) list.push(['OTEL_EXPORTER_OTLP_ENDPOINT', `http://${IP.monitoring}:4317`]);
  return list;
}

function env(plan: Plan): ConfigFile {
  const text = doc`
    # /etc/shop/shop.env, the same on every application server
    # Where the application finds the other parts. No secrets in here.
    APP_ENV=production
    APP_RELEASE=${RELEASE}
    APP_URL=https://${SITE}
    LISTEN=/run/shop/web.sock
    WORKERS=${cores(plan, 'app')}
    REQUEST_TIMEOUT_SECONDS=15

    # the design decides about these lines
    DB_NAME=shop
    ${settings(plan).map(([name, value]) => `${name}=${value}`)}
  `;
  const open = poolSize(plan);
  return file('/etc/shop/shop.env', 'env', text, [
    [
      'DB_HOST',
      has(plan, 'pooler')
        ? L('The connection poolers. The application no longer opens connections to the database itself.', 'Các bộ gộp kết nối. Ứng dụng không còn tự mở kết nối tới cơ sở dữ liệu.')
        : has(plan, 'db')
          ? L('The database server. All application servers see the same orders there.', 'Máy chủ cơ sở dữ liệu. Mọi máy ứng dụng đều thấy cùng một bộ đơn hàng ở đó.')
          : L('A socket on this very machine: the database runs beside the application. A second server would have its own data.', 'Một socket ngay trên máy này: cơ sở dữ liệu chạy cạnh ứng dụng. Thêm máy thứ hai là nó có dữ liệu riêng.'),
    ],
    [
      'DB_POOL_SIZE',
      has(plan, 'pooler')
        ? L(`Each server keeps up to ${open} connections, but only to the pooler.`, `Mỗi máy giữ tới ${open} kết nối, nhưng chỉ tới bộ gộp kết nối.`)
        : L(`Each server keeps up to ${open} connections. The database accepts ${dbLimit(plan)}, so this number times the servers must stay below it.`, `Mỗi máy giữ tới ${open} kết nối. Cơ sở dữ liệu nhận ${dbLimit(plan)}, nên con số này nhân với số máy phải nhỏ hơn mức đó.`),
    ],
    ['WORKERS', L('One process for each core.', 'Mỗi nhân CPU một tiến trình.')],
    shards(plan, 'db') > 1 && ['DB_SHARD_KEY', L('The customer number decides which database holds an order. The application has to know the way.', 'Mã khách hàng quyết định đơn hàng nằm ở cơ sở dữ liệu nào. Ứng dụng phải tự biết đường.')],
    has(plan, 'replica') && ['DB_READ_PORT', L('Reads that may be a moment old go to the replicas through this port.', 'Lượt đọc chấp nhận dữ liệu trễ một nhịp thì đi tới replica qua cổng này.')],
  ]);
}

/** What a program on a server of its own needs from systemd. */
function unit(plan: Plan, id: 'app' | 'worker'): ConfigFile {
  const web = id === 'app';
  const share = web && !has(plan, 'db') ? 0.5 : 0.8;
  const from = has(plan, 'secrets') ? '/run/vault/shop/db-password' : '/etc/shop/credentials/db-password';
  const name = web ? 'shop' : 'shop-worker';
  const text = doc`
    # /etc/systemd/system/${name}.service
    # on ${rows(count(plan, id), (n) => `${web ? IP.app(n) : IP.worker(n)}`, '').map((entry) => entry.trim()).join(', ')}
    [Unit]
    Description=Paper Boat ${web ? 'shop' : 'background worker'}
    Wants=network-online.target
    After=network-online.target

    [Service]
    User=shop
    EnvironmentFile=/etc/shop/shop.env
    LoadCredential=db-password:${from}
    ExecStart=/opt/shop/current/bin/shop ${web ? 'web' : `worker --topic orders.paid --concurrency ${cores(plan, id)}`}
    RuntimeDirectory=shop
    Restart=always
    RestartSec=2s
    KillSignal=SIGTERM
    TimeoutStopSec=${web ? 30 : 120}s
    LimitNOFILE=65536
    MemoryMax=${Math.round(memory(plan, id) * share)}G
    NoNewPrivileges=true
    ProtectSystem=strict
    PrivateTmp=true

    [Install]
    WantedBy=multi-user.target
  `;
  return file(`/etc/systemd/system/${name}.service`, 'systemd', text, [
    [
      'LoadCredential',
      has(plan, 'secrets')
        ? L('The password comes from the secrets store and is only visible to this service.', 'Mật khẩu lấy từ kho bí mật và chỉ dịch vụ này đọc được.')
        : L('The password is a file on every server. Whoever changes it has to visit all of them.', 'Mật khẩu là một file trên từng máy chủ. Muốn đổi thì phải đi qua hết các máy.'),
    ],
    ['Restart=always', L('If the program dies, systemd starts it again after two seconds. If the machine dies, nobody does.', 'Chương trình chết thì systemd khởi động lại sau hai giây. Cả máy chết thì không ai làm việc đó.')],
    web
      ? ['TimeoutStopSec', L('On a release the program may finish its open requests for up to 30 seconds.', 'Khi phát hành bản mới, chương trình có tối đa 30 giây để làm nốt các request đang dở.')]
      : ['TimeoutStopSec', L('A worker may finish its current job. What it does not manage goes back into the queue.', 'Worker được làm xong việc đang dở. Việc nào không kịp thì quay lại hàng đợi.')],
    [
      'MemoryMax',
      share === 0.5
        ? L('Half of the memory. The other half belongs to the database on the same machine.', 'Một nửa bộ nhớ. Nửa còn lại dành cho cơ sở dữ liệu chạy cùng máy.')
        : L('A leak ends the program, not the whole server.', 'Rò rỉ bộ nhớ thì chỉ chương trình chết, không kéo sập cả máy chủ.'),
    ],
  ]);
}

export function app(plan: Plan): ConfigFile[] {
  if (!has(plan, 'cluster')) return [unit(plan, 'app'), env(plan), nginx(plan)];
  const map = settings(plan).map(([name, value]) => `${name}: "${value}"`);
  return [deployment(plan, 'app', REGISTRY), scaling(plan, 'app', null), service(plan, ['APP_ENV: production', 'DB_NAME: shop', ...map], 30080)];
}

export function worker(plan: Plan): ConfigFile[] {
  if (!has(plan, 'cluster')) return [unit(plan, 'worker')];
  return [deployment(plan, 'worker', REGISTRY), scaling(plan, 'worker', has(plan, 'queue') ? { type: 'kafka', brokers: BROKERS } : null)];
}

export function cluster(plan: Plan): ConfigFile[] {
  const config = doc`
    # kubeadm.yaml, used once on the first control-plane node
    apiVersion: kubeadm.k8s.io/v1beta4
    kind: ClusterConfiguration
    clusterName: shop
    kubernetesVersion: v1.37.0
    controlPlaneEndpoint: k8s.${INTERNAL}:6443
    networking:
      podSubnet: ${NET.pods}
      serviceSubnet: ${NET.services}
    apiServer:
      certSANs: [k8s.${INTERNAL}, ${upTo(3).map(IP.control).join(', ')}]
      extraArgs:
        - name: audit-log-path
          value: /var/log/kubernetes/audit.log
    controllerManager:
      extraArgs:
        - name: node-cidr-mask-size
          value: "25"
    etcd:
      local:
        dataDir: /var/lib/etcd
    ---
    apiVersion: kubelet.config.k8s.io/v1beta1
    kind: KubeletConfiguration
    maxPods: 110
    systemReserved: { cpu: 500m, memory: 1Gi }
    shutdownGracePeriod: 60s
    shutdownGracePeriodCriticalPods: 20s
  `;
  const label = (kind: 'web' | 'jobs', id: 'app' | 'worker', prefix: string) =>
    rows(count(plan, id), (n) => `kubectl label node ${prefix}${n} pool=${kind} topology.kubernetes.io/zone=room-${room(plan, n)}`);
  const join = doc`
    #!/usr/bin/env bash
    # bootstrap.sh: from three empty servers to a cluster
    set -euo pipefail

    # on ${IP.control(1)}
    kubeadm init --config kubeadm.yaml --upload-certs

    # on ${IP.control(2)} and ${IP.control(3)}
    kubeadm join k8s.${INTERNAL}:6443 --control-plane \\
      --certificate-key "$CERTIFICATE_KEY" \\
      --token "$TOKEN" --discovery-token-ca-cert-hash "$CA_HASH"

    # on every other server
    kubeadm join k8s.${INTERNAL}:6443 \\
      --token "$TOKEN" --discovery-token-ca-cert-hash "$CA_HASH"

    # which machine does what, and in which room it stands
    ${label('web', 'app', 'app')}
    ${has(plan, 'worker') && label('jobs', 'worker', 'worker')}
  `;
  return [
    file('kubeadm.yaml', 'yaml', config, [
      ['controlPlaneEndpoint', L('A name for all three control-plane nodes, not the address of the first one. This cannot easily be changed later.', 'Một cái tên chung cho cả ba node control plane, không phải địa chỉ của node đầu tiên. Sau này rất khó đổi.')],
      ['podSubnet', L('Every pod gets an address from here. The range must not overlap with any network in the building.', 'Mỗi pod nhận một địa chỉ từ dải này. Dải không được trùng với mạng nào trong toà nhà.')],
      ['value: "25"', L('Each machine gets 128 addresses for its pods. The range is then enough for 256 machines.', 'Mỗi máy có 128 địa chỉ cho pod. Như vậy dải trên đủ cho 256 máy.')],
      ['dataDir', L('etcd holds the whole state of the cluster on fast disks. Three nodes have it, and two of them must agree.', 'etcd giữ toàn bộ trạng thái của cluster, nên cần đĩa nhanh. Ba node cùng giữ, và phải có hai node đồng ý.')],
      ['systemReserved', L('Pods may not take this part. Otherwise a busy machine cannot even answer the control plane.', 'Pod không được dùng phần này. Nếu không, máy đang bận sẽ chẳng trả lời nổi control plane.')],
    ]),
    file('bootstrap.sh', 'shell', join, [
      ['kubeadm init', L('Creates the certificates, etcd and the API server on the first machine.', 'Tạo chứng chỉ, etcd và API server trên máy đầu tiên.')],
      ['--control-plane', L('The second and third node join with full rights. From now on, one of the three may fail.', 'Node thứ hai và thứ ba tham gia với đủ quyền. Từ đây, một trong ba node được phép hỏng.')],
      ['kubectl label node app1', L('Tells Kubernetes in which room a machine stands. It cannot know that by itself.', 'Cho Kubernetes biết máy đứng ở phòng nào. Nó không thể tự biết điều đó.')],
    ]),
  ];
}
