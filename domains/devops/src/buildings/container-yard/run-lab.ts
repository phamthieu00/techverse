import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digest } from './docker';
import { REPO, terminalPanel } from './story';

/**
 * The run lab: checkout-api and postgres:16 on one Docker host. The learner
 * picks the flags of the two `docker run` commands; the model below decides
 * what a curl from the laptop, the API's database connection and a database
 * container that is thrown away and recreated actually do with them.
 *
 * Simplified: one host, IPv4 only, the userland docker-proxy stands for the
 * whole port-publishing machinery (iptables DNAT does the same job), and the
 * API keeps serving /health while it retries its database connection.
 */

export type Publish = 'none' | '3000:8080' | '8080:3000';
export type Bind = '127.0.0.1' | '0.0.0.0';
export type Network = 'bridge' | 'shop-net';
export type Mount = 'none' | 'pgdata:/data' | 'pgdata:/var/lib/postgresql/data';

export interface RunSettings {
  publish: Publish;
  bind: Bind;
  network: Network;
  mount: Mount;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function runSettings(config: LabConfig): RunSettings {
  return {
    publish: pick(config.publish, ['none', '3000:8080', '8080:3000'] as const, 'none'),
    bind: pick(config.bind, ['127.0.0.1', '0.0.0.0'] as const, '127.0.0.1'),
    network: pick(config.network, ['bridge', 'shop-net'] as const, 'bridge'),
    mount: pick(config.mount, ['none', 'pgdata:/data', 'pgdata:/var/lib/postgresql/data'] as const, 'none'),
  };
}

/** The app inside the image listens on this port; the team wants it on the laptop's 8080. */
const APP_PORT = 3000;
const WANTED_HOST_PORT = 8080;
/** postgres:16 keeps its cluster here and declares it as a VOLUME in its Dockerfile. */
const PGDATA = '/var/lib/postgresql/data';

const NETWORKS: Record<Network, { subnet: string; gateway: string; prefix: string; dns: boolean }> = {
  bridge: { subnet: '172.17.0.0/16', gateway: '172.17.0.1', prefix: '172.17.0', dns: false },
  'shop-net': { subnet: '172.18.0.0/16', gateway: '172.18.0.1', prefix: '172.18.0', dns: true },
};

const NODES: TraceNode[] = [
  { id: 'laptop', kind: 'client', label: L('Your shell on the host', 'Shell của bạn trên host'), caption: `curl localhost:${WANTED_HOST_PORT}`, position: { x: 0, y: 0 } },
  { id: 'proxy', kind: 'nat', label: L('Docker host networking', 'Mạng của Docker host'), caption: 'docker-proxy · iptables DNAT', position: { x: 220, y: 0 } },
  { id: 'api', kind: 'service', label: L('Container api', 'Container api'), caption: `${REPO.split('/').slice(-1)[0] ?? 'checkout-api'}:1.4.2`, position: { x: 440, y: 0 } },
  { id: 'db', kind: 'database', label: L('Container db', 'Container db'), caption: 'postgres:16', position: { x: 660, y: 0 } },
  { id: 'volume', kind: 'storage', label: L('Volumes on the host', 'Volume trên host'), caption: '/var/lib/docker/volumes', position: { x: 660, y: 170 } },
];

const LINKS: TraceLink[] = [
  { id: 'laptop-proxy', a: 'laptop', b: 'proxy', label: 'TCP' },
  { id: 'proxy-api', a: 'proxy', b: 'api', label: 'bridge' },
  { id: 'api-db', a: 'api', b: 'db', label: 'TCP 5432' },
  { id: 'db-volume', a: 'db', b: 'volume', label: 'mount', logical: true },
];

function anonymousVolume(run: number): string {
  return digest(`anonymous-volume:${run}`).slice(7, 71);
}

function dbCommand(s: RunSettings): string {
  const parts = ['docker run -d --name db'];
  if (s.network === 'shop-net') parts.push('--network shop-net');
  parts.push('-e POSTGRES_USER=shop -e POSTGRES_PASSWORD=s3cret');
  if (s.mount !== 'none') parts.push(`-v ${s.mount}`);
  parts.push('postgres:16');
  return parts.join(' ');
}

function apiCommand(s: RunSettings): string {
  const parts = ['docker run -d --name api'];
  if (s.network === 'shop-net') parts.push('--network shop-net');
  if (s.publish !== 'none') parts.push(`-p ${s.publish}`);
  parts.push(`-e HOST=${s.bind} -e PORT=${APP_PORT}`, '-e DATABASE_URL=postgres://shop:s3cret@db:5432/shop', `${REPO}:1.4.2`);
  return parts.join(' ');
}

interface Mounts {
  /** Where the cluster files in PGDATA live for this run of the db container. */
  pgdataVolume: string;
  volumes: string[];
}

/** What `docker run` does with `-v` for postgres:16: an explicit mount on PGDATA, or an anonymous volume from the image's VOLUME. */
function mountsFor(s: RunSettings, run: number): Mounts {
  const anonymous = anonymousVolume(run);
  if (s.mount === 'pgdata:/var/lib/postgresql/data') return { pgdataVolume: 'pgdata', volumes: ['pgdata'] };
  if (s.mount === 'pgdata:/data') return { pgdataVolume: anonymous, volumes: ['pgdata', anonymous] };
  return { pgdataVolume: anonymous, volumes: [anonymous] };
}

function volumePanel(volumes: string[]): StatePanel {
  return { id: 'volumes', nodeId: 'volume', title: L('docker volume ls', 'docker volume ls'), columns: ['DRIVER', 'VOLUME NAME'], rows: volumes.map((name) => ['local', name]) };
}

function tcpPacket(id: string, summary: string, dst: string): Packet {
  return { id, summary, tone: 'tcp', layers: [{ name: 'TCP', summary: 'SYN', fields: [{ name: 'Destination', value: dst }] }] };
}

export function runLab(s: RunSettings): Trace {
  const net = NETWORKS[s.network];
  const dbIp = `${net.prefix}.2`;
  const apiIp = `${net.prefix}.3`;
  const t = traceBuilder({ id: 'docker-run-lab', title: L('Run checkout-api with its database', 'Chạy checkout-api cùng cơ sở dữ liệu'), nodes: NODES, links: LINKS, lanes: ['laptop', 'proxy', 'api', 'db', 'volume'] });

  // --- Start ---------------------------------------------------------------------
  t.phase(L('Start the containers', 'Khởi động container'));
  if (s.network === 'shop-net') {
    t.local('proxy', {
      duration: 200,
      title: same('docker network create shop-net'),
      detail: L(`A user-defined bridge network, ${net.subnet}. Containers on it get Docker's embedded DNS server at 127.0.0.11, which answers with the other containers' names.`, `Một mạng bridge do người dùng tạo, ${net.subnet}. Container trong mạng này dùng DNS server nhúng của Docker tại 127.0.0.11, nơi trả lời được tên của các container khác.`),
      state: [terminalPanel('proxy', 'docker network create shop-net', [digest('network:shop-net').slice(7, 71)])],
    });
  } else {
    t.local('proxy', {
      duration: 1,
      title: L('No --network: the default bridge', 'Không có --network: bridge mặc định'),
      detail: L(`Both containers join the default network "bridge" (${net.subnet}). It gives them IP addresses but, for historical reasons, no name resolution between containers: their /etc/resolv.conf is a copy of the host's.`, `Cả hai container vào mạng mặc định "bridge" (${net.subnet}). Mạng này cấp địa chỉ IP nhưng, vì lý do lịch sử, không phân giải tên giữa các container: /etc/resolv.conf của chúng là bản sao của host.`),
    });
  }

  const first = mountsFor(s, 1);
  t.local('db', {
    duration: 2400,
    status: 'success',
    title: same(dbCommand(s)),
    detail:
      s.mount === 'pgdata:/var/lib/postgresql/data'
        ? L(`The named volume pgdata is mounted on ${PGDATA}, where postgres:16 keeps its cluster. initdb writes the database there, outside the container's own writable layer.`, `Volume có tên pgdata được mount vào ${PGDATA}, nơi postgres:16 lưu cluster. initdb ghi cơ sở dữ liệu vào đó, nằm ngoài layer ghi được của chính container.`)
        : s.mount === 'pgdata:/data'
          ? L(`pgdata is mounted on /data, a directory Postgres never uses. ${PGDATA} is declared as a VOLUME in the image, so Docker also creates an anonymous volume ${first.pgdataVolume.slice(0, 12)}… for it, and that is where the database really goes.`, `pgdata được mount vào /data, thư mục mà Postgres không hề dùng. ${PGDATA} được khai báo là VOLUME trong image, nên Docker còn tạo thêm một volume ẩn danh ${first.pgdataVolume.slice(0, 12)}… cho nó, và cơ sở dữ liệu thực sự nằm ở đó.`)
          : L(`No -v flag. The image declares ${PGDATA} as a VOLUME, so Docker creates an anonymous volume ${first.pgdataVolume.slice(0, 12)}… that belongs to this one container.`, `Không có cờ -v. Image khai báo ${PGDATA} là VOLUME, nên Docker tạo một volume ẩn danh ${first.pgdataVolume.slice(0, 12)}… chỉ gắn với đúng container này.`),
    state: [volumePanel(first.volumes)],
  });

  // --- API to database -------------------------------------------------------------
  const resolves = net.dns;
  const apiLog = [`{"level":"info","msg":"Server listening at http://${s.bind}:${APP_PORT}"}`, resolves ? `{"level":"info","msg":"connected to postgres at db:5432 (${dbIp})"}` : '{"level":"error","msg":"database connection failed, retrying in 5s","err":"Error: getaddrinfo ENOTFOUND db"}'];
  t.local('api', {
    duration: 1500,
    title: same(apiCommand(s)),
    detail: L(`The API starts on ${apiIp} and binds ${s.bind}:${APP_PORT} inside its own network namespace. ${s.bind === '127.0.0.1' ? "That is the container's loopback, which nothing outside the container can reach." : 'That covers every interface of the container, including eth0 on the bridge.'}`, `API khởi động tại ${apiIp} và bind ${s.bind}:${APP_PORT} bên trong network namespace riêng của nó. ${s.bind === '127.0.0.1' ? 'Đó là loopback của container, thứ mà không gì bên ngoài container chạm tới được.' : 'Địa chỉ này bao gồm mọi interface của container, kể cả eth0 trên bridge.'}`),
    state: [terminalPanel('api', 'docker logs api', apiLog)],
  });
  t.hop('api', 'db', {
    duration: resolves ? 300 : 120,
    status: resolves ? 'delivered' : 'dropped',
    title: resolves ? L(`db → ${dbIp}, connect :5432`, `db → ${dbIp}, kết nối :5432`) : L('Resolve "db": ENOTFOUND', 'Phân giải "db": ENOTFOUND'),
    detail: resolves
      ? L(`The embedded DNS at 127.0.0.11 answers db with ${dbIp}, and the API opens its pool to Postgres.`, `DNS nhúng tại 127.0.0.11 trả lời db là ${dbIp}, và API mở pool kết nối tới Postgres.`)
      : L(`On the default bridge the name db goes to the host's resolvers, which have never heard of it. The connection is never even attempted. (The legacy --link flag patched this; a user-defined network is the supported way.)`, `Trên bridge mặc định, tên db được gửi tới resolver của host, nơi chẳng biết nó là gì. Kết nối thậm chí không được thử. (Cờ --link cũ từng vá chuyện này; mạng do người dùng tạo mới là cách được hỗ trợ.)`),
    ...(resolves ? { packet: tcpPacket('api-db', `${apiIp}:41822 → ${dbIp}:5432 [SYN]`, `${dbIp}:5432`) } : {}),
  });

  // --- From the host ---------------------------------------------------------------
  t.phase(L('From your shell', 'Từ shell của bạn'));
  const hostPort = s.publish === 'none' ? undefined : Number(s.publish.split(':')[0]);
  const containerPort = s.publish === 'none' ? undefined : Number(s.publish.split(':')[1]);
  const portLines = hostPort === undefined ? [] : [`${containerPort}/tcp -> 0.0.0.0:${hostPort}`, `${containerPort}/tcp -> [::]:${hostPort}`];
  const curl = `curl -sS http://localhost:${WANTED_HOST_PORT}/health`;
  let curlOut: string;
  let reachable = false;
  if (hostPort !== WANTED_HOST_PORT) {
    curlOut = `curl: (7) Failed to connect to localhost port ${WANTED_HOST_PORT} after 0 ms: Couldn't connect to server`;
    t.hop('laptop', 'proxy', {
      duration: 60,
      status: 'dropped',
      title: L(`SYN to localhost:${WANTED_HOST_PORT}: RST`, `SYN tới localhost:${WANTED_HOST_PORT}: RST`),
      detail:
        hostPort === undefined
          ? L(`Nothing listens on port ${WANTED_HOST_PORT} of the host: without -p the container's port is only reachable from the bridge network. EXPOSE in a Dockerfile documents a port; it never publishes one.`, `Không có gì lắng nghe ở cổng ${WANTED_HOST_PORT} của host: không có -p thì cổng của container chỉ tới được từ mạng bridge. EXPOSE trong Dockerfile chỉ ghi chú một cổng; nó không bao giờ publish cổng đó.`)
          : L(`-p ${s.publish} reads host:container. It published host port ${hostPort} to container port ${containerPort}, so host port ${WANTED_HOST_PORT} is still closed (and ${containerPort} is not where the app listens either).`, `-p ${s.publish} đọc là host:container. Nó publish cổng ${hostPort} của host tới cổng ${containerPort} của container, nên cổng ${WANTED_HOST_PORT} của host vẫn đóng (mà ${containerPort} cũng không phải cổng ứng dụng lắng nghe).`),
      packet: tcpPacket('curl', `127.0.0.1:52144 → 127.0.0.1:${WANTED_HOST_PORT} [SYN]`, `127.0.0.1:${WANTED_HOST_PORT}`),
      state: [terminalPanel('laptop', 'docker port api', portLines), terminalPanel('laptop', curl, [curlOut], 'curl')],
    });
  } else {
    t.hop('laptop', 'proxy', {
      duration: 40,
      title: L(`SYN to localhost:${WANTED_HOST_PORT}`, `SYN tới localhost:${WANTED_HOST_PORT}`),
      detail: L(`-p ${s.publish} made Docker listen on 0.0.0.0:${hostPort} of the host (every interface, not just localhost) and forward to ${apiIp}:${containerPort}.`, `-p ${s.publish} khiến Docker lắng nghe ở 0.0.0.0:${hostPort} của host (mọi interface, không chỉ localhost) và chuyển tiếp tới ${apiIp}:${containerPort}.`),
      packet: tcpPacket('curl', `127.0.0.1:52144 → 127.0.0.1:${WANTED_HOST_PORT} [SYN]`, `127.0.0.1:${WANTED_HOST_PORT}`),
      state: [terminalPanel('laptop', 'docker port api', portLines)],
    });
    if (s.bind === '127.0.0.1') {
      curlOut = 'curl: (56) Recv failure: Connection reset by peer';
      t.hop('proxy', 'api', {
        duration: 60,
        status: 'dropped',
        title: L(`Forward to ${apiIp}:${APP_PORT}: refused`, `Chuyển tiếp tới ${apiIp}:${APP_PORT}: bị từ chối`),
        detail: L(`The forwarded connection arrives on the container's eth0 (${apiIp}), but the app only listens on 127.0.0.1 inside the container. The kernel answers RST, and curl sees the reset. A server inside a container must listen on 0.0.0.0.`, `Kết nối được chuyển tiếp tới eth0 của container (${apiIp}), nhưng ứng dụng chỉ lắng nghe trên 127.0.0.1 bên trong container. Kernel trả về RST, và curl thấy kết nối bị reset. Server chạy trong container phải lắng nghe trên 0.0.0.0.`),
        packet: tcpPacket('forward', `${net.gateway}:52144 → ${apiIp}:${APP_PORT} [SYN] → [RST]`, `${apiIp}:${APP_PORT}`),
        state: [terminalPanel('laptop', curl, [curlOut], 'curl')],
      });
    } else {
      reachable = true;
      curlOut = '{"status":"ok"}';
      t.hop('proxy', 'api', {
        duration: 80,
        status: 'success',
        title: same(`GET /health → 200`),
        detail: L(`The app listens on 0.0.0.0:${APP_PORT}, so the forwarded connection to ${apiIp}:${APP_PORT} is accepted and /health answers.`, `Ứng dụng lắng nghe trên 0.0.0.0:${APP_PORT}, nên kết nối chuyển tiếp tới ${apiIp}:${APP_PORT} được chấp nhận và /health trả lời.`),
        packet: tcpPacket('forward', `${net.gateway}:52144 → ${apiIp}:${APP_PORT} [SYN]`, `${apiIp}:${APP_PORT}`),
        state: [terminalPanel('laptop', curl, [curlOut], 'curl')],
      });
    }
  }

  // --- Recreate the database -------------------------------------------------------
  t.phase(L('Recreate the database container', 'Tạo lại container cơ sở dữ liệu'));
  const seed = `docker exec db psql -U shop -c "CREATE TABLE orders (id int); INSERT INTO orders VALUES (1001);"`;
  t.hop('db', 'volume', {
    duration: 300,
    title: L('Write an order', 'Ghi một đơn hàng'),
    detail: L(`The rows land in ${PGDATA}, which is the volume ${first.pgdataVolume === 'pgdata' ? 'pgdata' : `${first.pgdataVolume.slice(0, 12)}… (anonymous)`}.`, `Các dòng dữ liệu được ghi vào ${PGDATA}, tức volume ${first.pgdataVolume === 'pgdata' ? 'pgdata' : `${first.pgdataVolume.slice(0, 12)}… (ẩn danh)`}.`),
    state: [terminalPanel('db', seed, ['CREATE TABLE', 'INSERT 0 1'])],
  });

  const second = mountsFor(s, 2);
  const allVolumes = [...new Set([...first.volumes, ...second.volumes])];
  const survives = second.pgdataVolume === first.pgdataVolume;
  t.local('db', {
    duration: 2600,
    status: survives ? 'success' : 'info',
    title: same(`docker rm -f db && ${dbCommand(s)}`),
    detail: survives
      ? L('The container and its writable layer are gone, but pgdata is not part of the container. The new db mounts the same volume, finds an initialised cluster and skips initdb.', 'Container cùng layer ghi được của nó đã mất, nhưng pgdata không thuộc về container. Container db mới mount lại đúng volume đó, thấy cluster đã khởi tạo sẵn và bỏ qua initdb.')
      : L(`docker rm -f without -v leaves the old anonymous volume behind, orphaned, but the new container gets a fresh anonymous volume ${second.pgdataVolume.slice(0, 12)}…, so initdb creates an empty database.`, `docker rm -f không kèm -v để lại volume ẩn danh cũ, mồ côi, nhưng container mới nhận một volume ẩn danh mới ${second.pgdataVolume.slice(0, 12)}…, nên initdb tạo ra một cơ sở dữ liệu trống.`),
    state: [volumePanel(allVolumes)],
  });

  const query = 'docker exec db psql -U shop -tAc "SELECT count(*) FROM orders"';
  const queryOut = survives ? ['1'] : ['ERROR:  relation "orders" does not exist', 'LINE 1: SELECT count(*) FROM orders', '                             ^'];
  t.hop('db', 'volume', {
    duration: 120,
    status: survives ? 'success' : 'error',
    title: L('Count the orders', 'Đếm đơn hàng'),
    detail: survives ? L('The order written before the recreate is still there.', 'Đơn hàng ghi trước khi tạo lại container vẫn còn nguyên.') : L('The table, and the order in it, were in a volume the new container does not use.', 'Bảng dữ liệu, cùng đơn hàng trong đó, nằm trong một volume mà container mới không dùng.'),
    state: [terminalPanel('db', query, queryOut)],
  });

  const facts = { reachable, dbByName: resolves, dataSurvives: survives, curl: curlOut, volumes: allVolumes.length };
  const checks = runChecks(facts);
  const ok = checks.every((check) => check.passed);
  return t.build(
    {
      ok,
      code: ok ? 'all-good' : 'not-yet',
      summary: {
        en: checks.map((check) => `${check.label.en}: ${check.passed ? 'yes' : 'no'}`).join(' · '),
        vi: checks.map((check) => `${check.label.vi}: ${check.passed ? 'có' : 'không'}`).join(' · '),
      },
    },
    facts,
  );
}

function runChecks(facts: Record<string, string | number | boolean>): LabCheckResult[] {
  const curl = String(facts.curl ?? '');
  const note: LocalizedText = { en: `curl printed: ${curl}`, vi: `curl in ra: ${curl}` };
  return [
    { id: 'reachable', label: L('`curl localhost:8080/health` on the host returns `{"status":"ok"}`', '`curl localhost:8080/health` trên host trả về `{"status":"ok"}`'), passed: facts.reachable === true, detail: note },
    { id: 'db-by-name', label: L('The API reaches Postgres by the name `db`', 'API kết nối được Postgres qua tên `db`'), passed: facts.dbByName === true },
    { id: 'data-survives', label: L('The order survives `docker rm -f db` and a new `docker run`', 'Đơn hàng vẫn còn sau `docker rm -f db` và một lệnh `docker run` mới'), passed: facts.dataSurvives === true, detail: L(`Volumes on the host afterwards: ${String(facts.volumes)}.`, `Số volume trên host sau đó: ${String(facts.volumes)}.`) },
  ];
}

export const runAndConnectLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'From the host, `curl localhost:8080/health` answers; the API reaches Postgres as `db`; and the orders survive when the database container is removed and started again.',
    'Từ host, `curl localhost:8080/health` có phản hồi; API kết nối Postgres qua tên `db`; và đơn hàng vẫn còn khi container cơ sở dữ liệu bị xoá rồi chạy lại.',
  ),
  brief: L(
    'You run checkout-api 1.4.2 and `postgres:16` on one Docker host. The API listens on port 3000 inside its container, on the address in `HOST`, and connects to `postgres://shop:s3cret@db:5432/shop`. The team expects it on the host at port 8080. Choose the flags for the two `docker run` commands, then the lab curls the API, writes an order, runs `docker rm -f db` and starts the database again with the same flags.',
    'Bạn chạy checkout-api 1.4.2 và `postgres:16` trên cùng một Docker host. API lắng nghe ở cổng 3000 bên trong container, trên địa chỉ trong biến `HOST`, và kết nối tới `postgres://shop:s3cret@db:5432/shop`. Nhóm muốn truy cập nó trên host qua cổng 8080. Hãy chọn cờ cho hai lệnh `docker run`, rồi bài lab sẽ curl API, ghi một đơn hàng, chạy `docker rm -f db` và khởi động lại cơ sở dữ liệu với đúng các cờ đó.',
  ),
  params: [
    {
      id: 'publish',
      kind: 'select',
      label: L('api: publish a port', 'api: publish cổng'),
      help: L('`-p` is written host:container.', '`-p` được viết theo thứ tự host:container.'),
      options: [
        { value: 'none', label: L('(no -p)', '(không có -p)') },
        { value: '3000:8080', label: same('-p 3000:8080') },
        { value: '8080:3000', label: same('-p 8080:3000') },
      ],
      default: 'none',
    },
    {
      id: 'bind',
      kind: 'select',
      label: L('api: address the app listens on', 'api: địa chỉ ứng dụng lắng nghe'),
      help: L('Many frameworks default to 127.0.0.1 in development.', 'Nhiều framework mặc định 127.0.0.1 khi chạy dev.'),
      options: [
        { value: '127.0.0.1', label: same('-e HOST=127.0.0.1') },
        { value: '0.0.0.0', label: same('-e HOST=0.0.0.0') },
      ],
      default: '127.0.0.1',
    },
    {
      id: 'network',
      kind: 'select',
      label: L('both: network', 'cả hai: mạng'),
      options: [
        { value: 'bridge', label: L('(no --network: default bridge)', '(không có --network: bridge mặc định)') },
        { value: 'shop-net', label: same('docker network create shop-net · --network shop-net') },
      ],
      default: 'bridge',
    },
    {
      id: 'mount',
      kind: 'select',
      label: L('db: volume', 'db: volume'),
      options: [
        { value: 'none', label: L('(no -v)', '(không có -v)') },
        { value: 'pgdata:/data', label: same('-v pgdata:/data') },
        { value: 'pgdata:/var/lib/postgresql/data', label: same('-v pgdata:/var/lib/postgresql/data') },
      ],
      default: 'none',
    },
  ],
  simulate: (config) => runLab(runSettings(config)),
  evaluate: (trace) => runChecks(trace.facts ?? {}),
};
