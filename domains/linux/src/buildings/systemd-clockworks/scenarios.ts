import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One boot, two unit files. orders.service connects to PostgreSQL on
 * 10.0.2.15 as soon as it starts. With After=network.target it is started
 * the moment systemd-networkd is running, long before DHCP has given eth0 an
 * address. With Wants= and After=network-online.target, systemd first runs
 * systemd-networkd-wait-online.service, and Type=notify makes "Started" mean
 * "ready". Timings are illustrative but in proportion to a small cloud VM.
 */

const HOST = 'web01';
const ORDERS_PID = 512;
const NETWORKD_PID = 388;
const WAIT_ONLINE_PID = 421;

const NODES: TraceNode[] = [
  { id: 'systemd', kind: 'process', label: L('systemd (PID 1)', 'systemd (PID 1)'), caption: 'start job: multi-user.target', position: { x: 0, y: 140 } },
  { id: 'networkd', kind: 'process', label: same('systemd-networkd'), caption: `PID ${NETWORKD_PID} · eth0`, position: { x: 240, y: 20 } },
  { id: 'waitonline', kind: 'process', label: same('networkd-wait-online'), caption: 'systemd-networkd-wait-online.service', position: { x: 240, y: 260 } },
  { id: 'dhcp', kind: 'server', label: L('DHCP server', 'Máy chủ DHCP'), caption: '10.0.2.2 · UDP 67', position: { x: 480, y: 20 } },
  { id: 'orders', kind: 'process', label: same('orders.service'), caption: '/usr/local/bin/orders', position: { x: 240, y: 140 } },
  { id: 'db', kind: 'database', label: same('PostgreSQL'), caption: 'db01 · 10.0.2.15:5432', position: { x: 480, y: 140 } },
];

const LINKS: TraceLink[] = [
  { id: 'systemd-networkd', a: 'systemd', b: 'networkd', label: 'fork · exec · sd_notify', logical: true },
  { id: 'systemd-waitonline', a: 'systemd', b: 'waitonline', label: 'fork · exec · exit', logical: true },
  { id: 'waitonline-networkd', a: 'waitonline', b: 'networkd', label: L('varlink: link state', 'varlink: trạng thái link'), logical: true },
  { id: 'networkd-dhcp', a: 'networkd', b: 'dhcp', label: 'DHCPv4 · UDP 68 → 67' },
  { id: 'systemd-orders', a: 'systemd', b: 'orders', label: 'fork · exec · sd_notify', logical: true },
  { id: 'orders-db', a: 'orders', b: 'db', label: 'TCP 5432' },
];

const LANES = ['dhcp', 'networkd', 'waitonline', 'systemd', 'orders', 'db'];

// --- Panels ---------------------------------------------------------------------

type Job = [unit: string, job: string, state: string];

function jobsPanel(jobs: Job[]): StatePanel {
  return { id: 'jobs', nodeId: 'systemd', title: L('systemctl list-jobs', 'systemctl list-jobs'), columns: ['UNIT', 'TYPE', 'STATE'], rows: jobs.map((job) => [...job]) };
}

function networkctl(eth0: 'configuring' | 'configured', operational: 'no-carrier' | 'carrier' | 'routable'): StatePanel {
  return {
    id: 'networkctl',
    nodeId: 'networkd',
    title: same('networkctl'),
    columns: ['networkctl'],
    rows: [
      ['IDX LINK TYPE     OPERATIONAL SETUP'],
      ['  1 lo   loopback carrier     unmanaged'],
      [`  2 eth0 ether    ${operational.padEnd(11)} ${eth0}`],
      [' '],
      ['2 links listed.'],
    ],
  };
}

/** Boot-relative journal timestamps, as `journalctl -o short-monotonic` prints them. */
const mono = (ms: number) => `[${(ms / 1000).toFixed(6).padStart(12)}]`;

function journal(lines: [ms: number, ident: string, text: string][]): StatePanel {
  return {
    id: 'journal',
    nodeId: 'systemd',
    title: same('journalctl -b -o short-monotonic'),
    columns: ['journalctl -b -o short-monotonic'],
    rows: lines.map(([ms, ident, text]) => [`${mono(ms)} ${HOST} ${ident}: ${text}`]),
  };
}

const unitFile = (variant: 'network-target' | 'network-online'): StatePanel => ({
  id: 'unit-file',
  nodeId: 'orders',
  title: L('The unit file under test', 'File unit đang xét'),
  columns: ['/etc/systemd/system/orders.service'],
  rows: [
    ['[Unit]'],
    ['Description=Order API'],
    ...(variant === 'network-online' ? [['Wants=network-online.target'], ['After=network-online.target']] : [['After=network.target']]),
    [' '],
    ['[Service]'],
    [variant === 'network-online' ? 'Type=notify' : 'Type=simple'],
    ['ExecStart=/usr/local/bin/orders --db 10.0.2.15:5432'],
  ],
});

// --- Shared opening -----------------------------------------------------------------

function opening(t: TraceBuilder, variant: 'network-target' | 'network-online'): void {
  const online = variant === 'network-online';
  t.phase(L('The transaction', 'Transaction'));
  t.local('systemd', {
    duration: 2,
    title: L('Build the start transaction', 'Dựng transaction khởi động'),
    detail: online
      ? L(
          'systemd follows the requirement dependencies from multi-user.target. orders.service Wants= network-online.target, so that target is pulled in, and it in turn pulls in systemd-networkd-wait-online.service (via its WantedBy=). Then the After= edges decide the order of the jobs.',
          'systemd lần theo các phụ thuộc kiểu yêu cầu từ multi-user.target. orders.service có Wants= network-online.target, nên target đó được kéo vào, và đến lượt nó kéo theo systemd-networkd-wait-online.service (nhờ WantedBy= của service này). Sau đó các cạnh After= quyết định thứ tự của các job.',
        )
      : L(
          'systemd follows the requirement dependencies from multi-user.target and queues a start job for every unit it reaches. After=network.target pulls nothing in; it only says that if both are starting, orders waits for network.target. network-online.target is not in the transaction at all, because nothing wants it.',
          'systemd lần theo các phụ thuộc kiểu yêu cầu từ multi-user.target và xếp một start job cho mỗi unit nó gặp. After=network.target không kéo thêm gì vào; nó chỉ nói rằng nếu cả hai cùng khởi động thì orders chờ network.target. network-online.target hoàn toàn không có trong transaction, vì không ai cần nó.',
        ),
    state: [
      unitFile(variant),
      jobsPanel([
        ['systemd-networkd.service', 'start', 'running'],
        ['network.target', 'start', 'waiting'],
        ...(online ? ([['systemd-networkd-wait-online.service', 'start', 'waiting'], ['network-online.target', 'start', 'waiting']] as Job[]) : []),
        ['orders.service', 'start', 'waiting'],
        ['multi-user.target', 'start', 'waiting'],
      ]),
    ],
  });
  t.hop('systemd', 'networkd', {
    duration: 140,
    title: same(`fork() + execve() = PID ${NETWORKD_PID}`),
    detail: L('systemd starts the network manager. It is Type=notify, so its start job runs until it reports READY=1.', 'systemd khởi động trình quản lý mạng. Nó là Type=notify, nên start job của nó kéo dài cho tới khi nó báo READY=1.'),
  });
  t.hop('networkd', 'systemd', {
    duration: 2,
    title: same('sd_notify("READY=1")'),
    detail: L(
      'systemd-networkd is up and managing eth0. eth0 has no carrier yet and certainly no address, but that is not what READY=1 promises: it means the daemon is running.',
      'systemd-networkd đã chạy và đang quản lý eth0. eth0 còn chưa có carrier, càng chưa có địa chỉ, nhưng READY=1 không hứa điều đó: nó chỉ nghĩa là daemon đang chạy.',
    ),
    state: [networkctl('configuring', 'no-carrier')],
  });
  t.local('systemd', {
    duration: 1,
    status: 'success',
    title: L('Reached target network.target', 'Đã tới network.target'),
    detail: L(
      'network.target is reached as soon as the network management stack has started. systemd\'s own documentation says it has very little meaning during start-up: it does not mean that any interface is configured.',
      'network.target được coi là đạt ngay khi bộ quản lý mạng đã khởi động. Chính tài liệu của systemd nói rằng nó gần như chẳng mang ý nghĩa gì lúc khởi động: nó không có nghĩa là có giao diện mạng nào đã được cấu hình.',
    ),
    state: [
      journal([
        [1_204, 'systemd[1]', 'Started systemd-networkd.service - Network Configuration.'],
        [1_205, 'systemd[1]', 'Reached target network.target - Network.'],
      ]),
    ],
  });
}

function dhcp(t: TraceBuilder, waitForCarrier: number): void {
  t.hop('networkd', 'dhcp', {
    wait: waitForCarrier,
    duration: 4,
    title: same('DHCPDISCOVER'),
    detail: L('eth0 got carrier, so networkd broadcasts a DHCP discover from 0.0.0.0:68 to 255.255.255.255:67.', 'eth0 đã có carrier, nên networkd broadcast một gói DHCP discover từ 0.0.0.0:68 tới 255.255.255.255:67.'),
    state: [networkctl('configuring', 'carrier')],
  });
  t.hop('dhcp', 'networkd', {
    wait: 900,
    duration: 4,
    title: same('DHCPOFFER / DHCPACK 10.0.2.20/24'),
    detail: L(
      'The lease arrives: address 10.0.2.20/24, router 10.0.2.2. networkd installs the address and the routes; eth0 is now routable.',
      'Lease đến: địa chỉ 10.0.2.20/24, router 10.0.2.2. networkd cài địa chỉ và các route; eth0 giờ đã routable.',
    ),
    state: [networkctl('configured', 'routable')],
  });
}

// --- Scenario 1: After=network.target ----------------------------------------------

export function afterNetworkTarget(): Trace {
  const t = traceBuilder({ id: 'linux-boot-network-target', title: L('Boot with After=network.target', 'Khởi động với After=network.target'), nodes: NODES, links: LINKS, lanes: LANES });
  opening(t, 'network-target');

  t.phase(L('orders starts too early', 'orders khởi động quá sớm'));
  t.hop('systemd', 'orders', {
    duration: 8,
    title: same(`fork() + execve() = PID ${ORDERS_PID}`),
    detail: L(
      'Its only ordering condition is met, so systemd starts orders.service right away. Type=simple: the start job is done the moment the process exists, and systemd logs "Started".',
      'Điều kiện thứ tự duy nhất của nó đã thoả, nên systemd khởi động orders.service ngay. Type=simple: start job xong ngay khi tiến trình tồn tại, và systemd ghi "Started".',
    ),
  });
  t.hop('orders', 'db', {
    duration: 2,
    status: 'dropped',
    title: same('connect(10.0.2.15:5432) = -1 ENETUNREACH'),
    detail: L(
      'eth0 has no address yet, so the routing table has no route to 10.0.2.0/24 and no default route. The kernel fails connect() at once with "Network is unreachable"; no SYN leaves the machine.',
      'eth0 chưa có địa chỉ, nên bảng định tuyến không có route tới 10.0.2.0/24 và cũng không có default route. Kernel làm connect() thất bại ngay với "Network is unreachable"; không gói SYN nào rời khỏi máy.',
    ),
  });
  t.hop('orders', 'systemd', {
    duration: 2,
    status: 'error',
    title: same('exit(1)'),
    detail: L(
      'orders gives up and exits. There is no Restart= in this unit, so it stays failed. (Restart policies are the subject of the lab in this building.)',
      'orders bỏ cuộc và thoát. Unit này không có Restart=, nên nó nằm ở trạng thái failed. (Chính sách restart là chủ đề của bài lab trong toà nhà này.)',
    ),
    state: [
      journal([
        [1_205, 'systemd[1]', 'Reached target network.target - Network.'],
        [1_214, 'systemd[1]', 'Started orders.service - Order API.'],
        [1_233, `orders[${ORDERS_PID}]`, 'FATAL: connect to 10.0.2.15:5432: Network is unreachable'],
        [1_236, 'systemd[1]', 'orders.service: Main process exited, code=exited, status=1/FAILURE'],
        [1_236, 'systemd[1]', "orders.service: Failed with result 'exit-code'."],
      ]),
    ],
  });

  t.phase(L('The network arrives, too late', 'Mạng đến, nhưng quá muộn'));
  dhcp(t, 600);
  t.local('systemd', {
    duration: 1,
    status: 'error',
    title: L('Boot finished with a failed unit', 'Khởi động xong với một unit failed'),
    detail: L(
      'multi-user.target is reached (orders.service is only wanted by it, so its failure does not block the target). Less than a second after orders gave up, the network it needed is ready.',
      'multi-user.target vẫn đạt (orders.service chỉ được nó Wants, nên lỗi của orders không chặn target). Chưa đầy một giây sau khi orders bỏ cuộc, mạng mà nó cần đã sẵn sàng.',
    ),
    state: [
      jobsPanel([['(no jobs)', '', '']]),
      journal([
        [2_142, 'systemd-networkd[388]', 'eth0: DHCPv4 address 10.0.2.20/24, gateway 10.0.2.2 acquired from 10.0.2.2'],
        [2_160, 'systemd[1]', 'Reached target multi-user.target - Multi-User System.'],
      ]),
    ],
  });
  return t.build(
    {
      ok: false,
      code: 'started-too-early',
      summary: L('orders.service failed 0.9 s before eth0 had an address: network.target only meant that networkd was running.', 'orders.service thất bại 0,9 giây trước khi eth0 có địa chỉ: network.target chỉ có nghĩa là networkd đang chạy.'),
    },
    { ordersStarted: true, ordersFailed: true, waitedForOnline: false },
  );
}

// --- Scenario 2: Wants= + After=network-online.target, Type=notify --------------------

export function afterNetworkOnline(): Trace {
  const t = traceBuilder({ id: 'linux-boot-network-online', title: L('Boot with network-online.target', 'Khởi động với network-online.target'), nodes: NODES, links: LINKS, lanes: LANES });
  opening(t, 'network-online');

  t.phase(L('Waiting for the network', 'Chờ mạng'));
  t.hop('systemd', 'waitonline', {
    duration: 6,
    title: same(`fork() + execve() = PID ${WAIT_ONLINE_PID}`),
    detail: L(
      'systemd-networkd-wait-online.service is Type=oneshot: its start job lasts until the program exits. orders.service waits behind it, because it is ordered After=network-online.target, which is ordered after this service.',
      'systemd-networkd-wait-online.service là Type=oneshot: start job của nó kéo dài tới khi chương trình thoát. orders.service phải chờ phía sau, vì nó được xếp After=network-online.target, mà target đó lại xếp sau service này.',
    ),
  });
  t.hop('waitonline', 'networkd', {
    duration: 2,
    title: L('Is any link online?', 'Đã có link nào online chưa?'),
    detail: L(
      'By default wait-online blocks until every link networkd manages is configured (or has failed) and at least one of them is online, for up to 120 s. If the timeout passes it exits non-zero and network-online.target is reached anyway, without the network.',
      'Theo mặc định, wait-online chờ cho tới khi mọi link do networkd quản lý đều đã được cấu hình (hoặc đã lỗi) và có ít nhất một link online, tối đa 120 giây. Nếu quá thời hạn, nó thoát với mã khác 0 và network-online.target vẫn được coi là đạt, dù không có mạng.',
    ),
  });
  dhcp(t, 590);
  t.hop('networkd', 'waitonline', {
    duration: 2,
    title: L('eth0: routable', 'eth0: routable'),
    detail: L('The link state changed, and now satisfies wait-online.', 'Trạng thái link đã đổi, và giờ thoả điều kiện của wait-online.'),
  });
  t.hop('waitonline', 'systemd', {
    duration: 2,
    status: 'success',
    title: same('exit(0)'),
    detail: L('The oneshot exits successfully, so its start job completes and network-online.target is reached.', 'Service oneshot thoát thành công, nên start job của nó hoàn tất và network-online.target được coi là đạt.'),
    state: [
      journal([
        [2_142, 'systemd-networkd[388]', 'eth0: DHCPv4 address 10.0.2.20/24, gateway 10.0.2.2 acquired from 10.0.2.2'],
        [2_150, 'systemd[1]', 'Finished systemd-networkd-wait-online.service - Wait for Network to be Configured.'],
        [2_151, 'systemd[1]', 'Reached target network-online.target - Network is Online.'],
      ]),
    ],
  });

  t.phase(L('orders starts, and says when it is ready', 'orders khởi động, và báo khi đã sẵn sàng'));
  t.hop('systemd', 'orders', {
    duration: 8,
    title: same(`fork() + execve() = PID ${ORDERS_PID}`),
    detail: L(
      'Type=notify: systemd sets NOTIFY_SOCKET=/run/systemd/notify in the environment and keeps the start job open. Units ordered After=orders.service keep waiting too.',
      'Type=notify: systemd đặt NOTIFY_SOCKET=/run/systemd/notify vào biến môi trường và giữ start job ở trạng thái mở. Các unit được xếp After=orders.service cũng tiếp tục chờ.',
    ),
  });
  t.hop('orders', 'db', {
    duration: 3,
    title: same('SYN → 10.0.2.15:5432'),
    detail: L('There is a route now, so the connection goes out over eth0.', 'Giờ đã có route, nên kết nối đi ra qua eth0.'),
  });
  t.hop('db', 'orders', {
    duration: 3,
    status: 'success',
    title: same('SYN-ACK, authenticated'),
    detail: L('The connection pool is warm and the HTTP listener is bound on :8080.', 'Connection pool đã sẵn sàng và HTTP listener đã bind trên :8080.'),
  });
  t.hop('orders', 'systemd', {
    duration: 2,
    status: 'success',
    title: same('sd_notify("READY=1")'),
    detail: L(
      'Only now does systemd log "Started orders.service". With Type=notify that line means "ready to serve", not merely "a process exists".',
      'Chỉ đến lúc này systemd mới ghi "Started orders.service". Với Type=notify, dòng đó nghĩa là "sẵn sàng phục vụ", chứ không chỉ là "đã có một tiến trình".',
    ),
    state: [
      jobsPanel([['(no jobs)', '', '']]),
      journal([
        [2_151, 'systemd[1]', 'Reached target network-online.target - Network is Online.'],
        [2_152, 'systemd[1]', 'Starting orders.service - Order API...'],
        [2_181, `orders[${ORDERS_PID}]`, 'connected to 10.0.2.15:5432, listening on :8080'],
        [2_183, 'systemd[1]', 'Started orders.service - Order API.'],
        [2_190, 'systemd[1]', 'Reached target multi-user.target - Multi-User System.'],
      ]),
    ],
  });
  return t.build(
    {
      ok: true,
      code: 'started-when-online',
      summary: L(
        'orders.service started after eth0 was routable and reported READY=1 once it was serving. Boot took about one second longer; nothing failed.',
        'orders.service khởi động sau khi eth0 đã routable và báo READY=1 khi đã phục vụ được. Khởi động lâu hơn khoảng một giây; không có gì thất bại.',
      ),
    },
    { ordersStarted: true, ordersFailed: false, waitedForOnline: true },
  );
}

export const SCENARIO_TEXT: Record<'network-target' | 'network-online', { label: LocalizedText; description: LocalizedText }> = {
  'network-target': {
    label: same('After=network.target'),
    description: L(
      'The classic mistake: the service is ordered after a target that only means "networkd is running", and fails before DHCP has finished.',
      'Lỗi kinh điển: service được xếp sau một target chỉ có nghĩa là "networkd đang chạy", và thất bại trước khi DHCP xong.',
    ),
  },
  'network-online': {
    label: same('Wants= + After=network-online.target'),
    description: L(
      'The target is pulled in, wait-online holds the boot until eth0 is routable, and Type=notify reports readiness.',
      'Target được kéo vào, wait-online giữ quá trình khởi động cho tới khi eth0 routable, và Type=notify báo khi đã sẵn sàng.',
    ),
  },
};
