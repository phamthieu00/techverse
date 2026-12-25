import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { num, say } from '../../sim';

/**
 * A catalogue that is polled every hour and almost never changes, served by four
 * nginx pods. nginx builds the ETag of a file from its modification time and its
 * size. Each pod fetches the file with `git clone` when it starts, so the same
 * bytes carry four different times, and a client that is sent to another pod than
 * last time downloads everything again.
 *
 * Simplified on purpose: 40 clients, one poll per hour on the clock from 08:00 to
 * 19:00; the balancer's choice is a hash instead of a random number; a rollout
 * replaces all pods at 13:00 sharp. All times are UTC.
 */

export const PODS = 4;
export const CLIENTS = 40;
export const HOURS = { first: 8, last: 19, rollout: 13 } as const;
export const TARGET = 95;
const SIZE = 2_104_832;
const BODY = { normal: 412_380, best: 401_915 } as const;

const day = (hour: number, minute = 0, second = 0) => Date.UTC(2026, 2, 12, hour, minute, second) / 1000;
/** When each pod ran its clone: the evening before, and again at the rollout. */
const STARTED = [
  [9, 14, 21, 27].map((second) => day(-5, 2, second)),
  [6, 11, 19, 24].map((second) => day(HOURS.rollout, 0, second)),
] as const;
const COMMITTED = day(-40, 41, 30);
const POD_NAMES = [
  ['x2k4p', '9hqwz', 'm7d5t', 'c8vrn'].map((suffix) => `catalog-7c9d5f6b8-${suffix}`),
  ['l4zgs', 'tq6jb', '2wfx9', 'k5nhd'].map((suffix) => `catalog-5b7f8c9d4-${suffix}`),
] as const;

export interface World {
  mtime: 'clone' | 'commit';
  etag: boolean;
  /** nginx `if_modified_since`. */
  since: 'exact' | 'before';
  sticky: boolean;
  bodyBytes: number;
}

export const BROKEN: World = { mtime: 'clone', etag: true, since: 'exact', sticky: false, bodyBytes: BODY.normal };

export type FixId = 'gzip' | 'etag-off' | 'mtime' | 'sticky' | 'ims-before';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'gzip':
      return { ...BROKEN, bodyBytes: BODY.best };
    case 'etag-off':
      return { ...BROKEN, etag: false };
    case 'mtime':
      return { ...BROKEN, mtime: 'commit' };
    case 'sticky':
      return { ...BROKEN, sticky: true };
    case 'ims-before':
      return { ...BROKEN, since: 'before' };
    default:
      return BROKEN;
  }
}

function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 0x01000193) >>> 0;
  // FNV-1a alone barely changes the low bits between neighbouring hours, so mix them well.
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

/** The two validators a client got with its copy and sends back with the next poll. */
export interface Validators {
  modified: number;
  etag: string | null;
}

export function validators(world: World, generation: 0 | 1, pod: number): Validators {
  const modified = world.mtime === 'commit' ? COMMITTED : (STARTED[generation][pod] ?? 0);
  // nginx: "<mtime in hex>-<size in hex>". Compressing on the fly turns it into a weak one.
  return { modified, etag: world.etag ? `W/"${modified.toString(16)}-${SIZE.toString(16)}"` : null };
}

/** nginx answers 304 only if every condition the client sent says "not modified". */
export function notModified(world: World, sent: Validators | null, current: Validators): boolean {
  if (!sent) return false;
  const since = world.since === 'exact' ? sent.modified === current.modified : current.modified <= sent.modified;
  return since && (sent.etag === null || sent.etag === current.etag);
}

export interface Poll {
  client: number;
  ip: string;
  at: number;
  hour: number;
  generation: 0 | 1;
  pod: number;
  sent: Validators | null;
  current: Validators;
  status: 200 | 304;
  bytes: number;
}

/** Two clients in three are on a mobile network and appear from another address every few hours. */
function address(client: number, hour: number): string {
  const mobile = client % 3 !== 0;
  return mobile ? `203.0.113.${1 + (hash(`ip/${client}/${Math.floor(hour / 4)}`) % 254)}` : `192.0.2.${10 + client}`;
}

export function runDay(world: World): Poll[] {
  const polls: Poll[] = [];
  for (let client = 0; client < CLIENTS; client += 1) {
    let sent: Validators | null = null;
    for (let hour: number = HOURS.first; hour <= HOURS.last; hour += 1) {
      const generation = hour >= HOURS.rollout ? 1 : 0;
      const ip = address(client, hour);
      const pod = hash(world.sticky ? `sticky/${generation}/${ip}` : `pick/${client}/${hour}`) % PODS;
      const current = validators(world, generation, pod);
      const same = notModified(world, sent, current);
      polls.push({ client, ip, hour, at: day(hour, 2 + (client % 40), hash(`s/${client}`) % 60), generation, pod, sent, current, status: same ? 304 : 200, bytes: same ? 0 : world.bodyBytes });
      if (!same) sent = current;
    }
  }
  return polls.sort((a, b) => a.at - b.at);
}

/** The first poll of a client has nothing to revalidate and does not count. */
export function rate(polls: Poll[]): number {
  const asked = polls.filter((poll) => poll.sent !== null);
  return Math.round((1000 * asked.filter((poll) => poll.status === 304).length) / asked.length) / 10;
}

// --- Trace ------------------------------------------------------------------------------------------------------

const HTTP_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iso = (second: number) => new Date(second * 1000).toISOString();
const clock = (second: number) => iso(second).slice(11, 19);
function httpDate(second: number): string {
  const date = new Date(second * 1000);
  return `${HTTP_DAYS[date.getUTCDay()]}, ${String(date.getUTCDate()).padStart(2, '0')} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${clock(second)} GMT`;
}

/** The client whose day the trace and the log excerpt follow. */
export const FOLLOWED = 7;
const SHOWN_HOURS = [8, 9, 10, 12, 13] as const;
const megabytes = (bytes: number) => num(`${(bytes / 1_000_000).toFixed(1)} MB`);

export function pollingTrace(world: World, id: string): Trace {
  const polls = runDay(world);
  const share = rate(polls);
  const ok = share >= TARGET;
  const t = traceBuilder({
    id,
    title: L('One phone polls the catalogue', 'Một điện thoại hỏi catalogue định kỳ'),
    nodes: [
      { id: 'app', kind: 'client', label: L('Phone', 'Điện thoại'), caption: L('asks every hour', 'hỏi mỗi giờ'), position: { x: 0, y: 150 } },
      { id: 'lb', kind: 'loadbalancer', label: L('Service', 'Service'), caption: 'api.shop.example', position: { x: 260, y: 150 } },
      ...Array.from({ length: PODS }, (_, index) => ({ id: `pod-${index + 1}`, kind: 'server' as const, label: L(`Pod ${index + 1}`, `Pod ${index + 1}`), caption: 'nginx', position: { x: 520, y: index * 100 } })),
    ],
    links: [{ id: 'app-lb', a: 'app', b: 'lb' }, ...Array.from({ length: PODS }, (_, index) => ({ id: `lb-pod-${index + 1}`, a: 'lb', b: `pod-${index + 1}` }))],
    lanes: ['app', 'lb', ...Array.from({ length: PODS }, (_, index) => `pod-${index + 1}`)],
  });
  t.phase(L('Morning', 'Buổi sáng'));
  for (const hour of SHOWN_HOURS) {
    const poll = polls.find((entry) => entry.client === FOLLOWED && entry.hour === hour);
    if (!poll) continue;
    const pod = `pod-${poll.pod + 1}`;
    if (hour === HOURS.rollout) {
      t.phase(L('13:00, new pods', '13:00, pod mới'));
      t.local('lb', { title: L('All four pods are replaced', 'Cả bốn pod được thay'), detail: L('A new nginx image goes out. The catalogue has not changed.', 'Một image nginx mới được triển khai. Catalogue không hề thay đổi.') });
    }
    t.hop('lb', pod, {
      title: say('{t}: GET /catalog.json', '{t}: GET /catalog.json', { t: clock(poll.at).slice(0, 5) }),
      detail: poll.sent ? say('The phone sends back what came with its copy: {v}', 'Điện thoại gửi lại thứ đã đi kèm bản nó giữ: {v}', { v: poll.sent.etag ?? httpDate(poll.sent.modified) }) : L('The first request of the day carries no validator.', 'Yêu cầu đầu tiên trong ngày không mang validator nào.'),
      duration: 5,
    });
    t.hop(pod, 'lb', {
      title: poll.status === 304 ? L('304 Not Modified', '304 Not Modified') : say('200 OK, {b} KB', '200 OK, {b} KB', { b: Math.round(poll.bytes / 1000) }),
      detail: poll.status === 304 ? L('The validators match, so only headers travel.', 'Các validator khớp nhau, nên chỉ có header được gửi.') : poll.sent ? say('The file on this pod has other validators: {v}. The phone downloads the whole catalogue again.', 'File trên pod này có validator khác: {v}. Điện thoại tải lại toàn bộ catalogue.', { v: poll.current.etag ?? httpDate(poll.current.modified) }) : L('A complete download, as expected.', 'Một lần tải đủ, đúng như mong đợi.'),
      status: poll.status === 200 && poll.sent ? 'error' : 'success',
      duration: 5,
    });
  }
  t.phase(L('The whole day, all phones', 'Cả ngày, mọi điện thoại'));
  t.local('app', {
    title: say('{p}% of the repeated polls got a 304', '{p}% số lần hỏi lại nhận được 304', { p: num(String(share)) }),
    detail: say('{b} were downloaded for a file that did not change.', 'Đã tải {b} cho một file không hề thay đổi.', { b: megabytes(polls.reduce((sum, poll) => sum + poll.bytes, 0)) }),
    status: ok ? 'success' : 'error',
  });
  return t.build(
    { ok, code: ok ? 'validated' : 'downloaded-again', summary: say('{p}% of the repeated polls were answered with 304; the goal is {g}%.', '{p}% số lần hỏi lại được trả lời bằng 304; mục tiêu là {g}%.', { p: num(String(share)), g: TARGET }) },
    { share, downloads: polls.filter((poll) => poll.status === 200).length },
  );
}

// --- Diagnostics, all from the broken world -------------------------------------------------------------------------

const today = runDay(BROKEN);

function curlLoop(): string {
  const order = [0, 2, 1, 0, 3, 2];
  return [
    "$ for i in 1 2 3 4 5 6; do curl -s --compressed -o /dev/null -D - https://api.shop.example/catalog.json | grep -iE '^(etag|last-mod)'; done",
    ...order.flatMap((pod) => {
      const { modified, etag } = validators(BROKEN, 1, pod);
      return [`last-modified: ${httpDate(modified)}`, `etag: ${etag}`];
    }),
  ].join('\n');
}

function filesOnPods(): string {
  const file = '/usr/share/nginx/html/catalog.json';
  return [
    `$ for p in $(kubectl get pod -l app=catalog -o name); do echo "# $p"; kubectl exec $p -c nginx -- sh -c 'ls --full-time ${file}; sha256sum ${file}'; done`,
    ...POD_NAMES[1].flatMap((name, pod) => [
      `# pod/${name}`,
      `-rw-r--r--    1 root     root       ${SIZE} ${iso(validators(BROKEN, 1, pod).modified).slice(0, 19).replace('T', ' ')} +0000 ${file}`,
      `5d1f0c7be2a94e3386d7c9b04af1622e8b3570d9c4e6fa1827b05d93ce7418a6  ${file}`,
    ]),
  ].join('\n');
}

function statusCounts(): string {
  const line = (status: 200 | 304) => {
    const rows = today.filter((poll) => poll.status === status);
    return `${status}  ${String(rows.length).padStart(4)} requests  ${String(rows.reduce((sum, poll) => sum + poll.bytes, 0)).padStart(10)} bytes`;
  };
  return [`$ awk '$5 == "/catalog.json" {n[$6]++; b[$6] += $7} END {for (s in n) printf "%s  %4d requests  %10d bytes\\n", s, n[s], b[s]}' access.log | sort`, line(200), line(304)].join('\n');
}

function clientLines(): string {
  return [
    `$ grep 'install=a${FOLLOWED}' access.log      # time, address, pod, client, path, status, bytes, If-None-Match, ETag sent`,
    ...today
      .filter((poll) => poll.client === FOLLOWED)
      .map((poll) => `${iso(poll.at).slice(0, 19)}+00:00 ${poll.ip.padEnd(13)} ${POD_NAMES[poll.generation][poll.pod]} install=a${poll.client} /catalog.json ${poll.status} ${String(poll.bytes).padStart(6)} ${poll.sent?.etag ?? '-'} ${poll.current.etag ?? '-'}`),
  ].join('\n');
}

function deployment(): string {
  return [
    '$ kubectl get deploy catalog -o yaml | yq .spec.template.spec',
    'initContainers:',
    '  - name: fetch-catalog',
    '    image: registry.shop.example/tools/git:2.47',
    '    command: ["sh", "-c"]',
    '    args:',
    '      - |',
    '        git clone --depth 1 https://git.shop.example/shop/catalog.git /tmp/src',
    '        cp /tmp/src/catalog.json /html/catalog.json',
    '    volumeMounts: [{ name: html, mountPath: /html }]',
    'containers:',
    '  - name: nginx',
    '    image: nginx:1.28-alpine',
    '    volumeMounts: [{ name: html, mountPath: /usr/share/nginx/html }]',
    'volumes: [{ name: html, emptyDir: {} }]',
    '',
    '$ kubectl exec deploy/catalog -c nginx -- cat /etc/nginx/conf.d/default.conf',
    'server {',
    '    listen 80;',
    '    root /usr/share/nginx/html;',
    '    gzip on;',
    '    gzip_types application/json;',
    '    location = /catalog.json {',
    '        add_header Cache-Control "no-cache";',
    '    }',
    '}',
  ].join('\n');
}

// --- The challenge ------------------------------------------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  mtime: L(
    'The commit time belongs to the content, so all pods, today’s and tomorrow’s, give the file the same modification time. nginx computes the same ETag and the same Last-Modified everywhere, and it no longer matters which pod answers. Only a real change of the catalogue makes the phones download it.',
    'Thời điểm commit gắn với nội dung, nên mọi pod, hôm nay hay ngày mai, đều cho file cùng một thời điểm sửa đổi. Ở đâu nginx cũng tính ra cùng một ETag và cùng một Last-Modified, và pod nào trả lời không còn quan trọng nữa. Chỉ khi catalogue thực sự đổi thì điện thoại mới tải lại.',
  ),
  gzip: L(
    'Level 9 costs more CPU and makes each download about 3% smaller. The number of downloads stays the same, and those are the problem: the phones already have this file.',
    'Mức 9 tốn thêm CPU và làm mỗi lần tải nhỏ đi khoảng 3%. Số lần tải vẫn như cũ, mà đó mới là vấn đề: điện thoại đã có sẵn file này rồi.',
  ),
  'etag-off': L(
    'Without an ETag the phones fall back to `If-Modified-Since`. But Last-Modified comes from the same file time, and nginx by default wants an exact match. You have removed one of two validators that were wrong for the same reason.',
    'Không có ETag, điện thoại chuyển sang dùng `If-Modified-Since`. Nhưng Last-Modified cũng lấy từ chính thời điểm của file, và mặc định nginx đòi khớp chính xác. Bạn mới bỏ đi một trong hai validator cùng sai vì một lý do.',
  ),
  sticky: L(
    'Much better in a quiet hour, and still not good enough. Phones on mobile networks come back from another address and land on another pod, and at 13:00 every pod was replaced, so everybody downloaded again. Stickiness hides that the pods disagree; it does not make them agree.',
    'Giờ yên ắng thì tốt hơn nhiều, nhưng vẫn chưa đủ. Điện thoại dùng mạng di động quay lại từ địa chỉ khác và rơi vào pod khác, và lúc 13:00 mọi pod đều được thay nên ai cũng phải tải lại. Ghim phiên chỉ che đi việc các pod không thống nhất, chứ không làm chúng thống nhất.',
  ),
  'ims-before': L(
    'This relaxes the comparison of dates: an older file counts as unchanged. The phones, however, send an ETag as well, and nginx answers 304 only if both conditions agree. The ETags still differ from pod to pod.',
    'Tuỳ chọn này nới lỏng việc so ngày: file cũ hơn được coi là không đổi. Nhưng điện thoại còn gửi cả ETag, và nginx chỉ trả 304 khi cả hai điều kiện cùng đồng ý. ETag thì vẫn khác nhau giữa các pod.',
  ),
};

const attemptTrace = (fix?: string) => pollingTrace(worldFor(fix), fix ? `http-changing-etag-${fix}` : 'http-changing-etag');

export const changingEtag: ChallengeDefinition = {
  brief: L(
    'The shop’s app keeps the product catalogue on the phone, about 2.1 MB of JSON, 412 KB compressed. Every hour it asks the server whether there is a newer one. The response carries `Cache-Control: no-cache` and an ETag, so as long as nothing changes a tiny 304 should be enough. The catalogue was last changed two days ago. Yet the traffic bill has grown since the service moved from one server to four pods, and users complain about their mobile data. In the test environment, with one pod, every repeated request gets its 304. Find out why most phones download a file they already have.',
    'Ứng dụng của shop giữ catalogue sản phẩm trên điện thoại, khoảng 2,1 MB JSON, nén còn 412 KB. Mỗi giờ nó hỏi máy chủ xem có bản mới không. Phản hồi mang `Cache-Control: no-cache` và một ETag, nên chừng nào chưa có gì thay đổi thì một 304 bé xíu là đủ. Catalogue được sửa lần cuối hai ngày trước. Vậy mà hoá đơn lưu lượng tăng lên từ khi dịch vụ chuyển từ một máy chủ sang bốn pod, và người dùng kêu tốn dữ liệu di động. Trên môi trường thử nghiệm, với một pod, lần hỏi lại nào cũng nhận được 304. Hãy tìm vì sao phần lớn điện thoại tải lại một file chúng đã có.',
  ),
  objective: L('At least 95% of the repeated polls are answered with 304 over the whole day, including the hours after the rollout at 13:00.', 'Ít nhất 95% số lần hỏi lại được trả lời bằng 304 trong cả ngày, kể cả những giờ sau đợt triển khai lúc 13:00.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'status', label: L('Status codes and bytes in today’s access log', 'Mã trạng thái và số byte trong access log hôm nay'), command: 'awk … access.log', run: statusCounts },
    { id: 'client', label: L('All requests of one phone', 'Mọi yêu cầu của một điện thoại'), command: `grep 'install=a${FOLLOWED}' access.log`, run: clientLines },
    { id: 'curl', label: L('Validators of six requests in a row', 'Validator của sáu yêu cầu liên tiếp'), command: 'curl -s --compressed -o /dev/null -D - https://api.shop.example/catalog.json', run: curlLoop },
    { id: 'files', label: L('The file on each pod', 'File trên từng pod'), command: 'ls --full-time; sha256sum', run: filesOnPods },
    { id: 'deployment', label: L('Pod template and nginx configuration', 'Pod template và cấu hình nginx'), command: 'kubectl get deploy catalog -o yaml', run: deployment },
  ],
  fixes: [
    { id: 'gzip', label: L('Compress harder: `gzip_comp_level 9`', 'Nén mạnh hơn: `gzip_comp_level 9`') },
    { id: 'etag-off', label: L('Switch the ETag off with `etag off` and rely on Last-Modified', 'Tắt ETag bằng `etag off` và dựa vào Last-Modified') },
    { id: 'sticky', label: L('Send each address to the same pod: `sessionAffinity: ClientIP`', 'Đưa mỗi địa chỉ về cùng một pod: `sessionAffinity: ClientIP`') },
    { id: 'mtime', label: L('In the init container, set the file time to the commit time: `touch -d @$(git log -1 --format=%ct)`', 'Trong init container, đặt thời điểm của file theo commit: `touch -d @$(git log -1 --format=%ct)`') },
    { id: 'ims-before', label: L('Accept older dates: `if_modified_since before`', 'Chấp nhận ngày cũ hơn: `if_modified_since before`') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look at the lines of one phone. When it gets a 200, compare the ETag it sent with the one that came back, and the pod with the pod of the line before.', 'Hãy nhìn các dòng của một điện thoại. Khi nó nhận 200, so ETag nó gửi với ETag được trả về, và so pod với pod ở dòng trước.'),
    L('The part of the ETag behind the hyphen is always the same. Convert the part before it from hexadecimal: `date -u -d @$((16#…))`. What happened at that moment?', 'Phần của ETag sau dấu gạch nối luôn giống nhau. Hãy đổi phần trước nó từ hệ 16: `date -u -d @$((16#…))`. Chuyện gì đã xảy ra vào lúc đó?'),
    L('The checksums are equal, the file times are not. Git does not store modification times. Where, then, does the time on each pod come from?', 'Checksum giống nhau, thời điểm của file thì không. Git không lưu thời điểm sửa đổi. Vậy thời điểm trên mỗi pod từ đâu ra?'),
  ],
  solution: L(
    'nginx does not look at the content of a file. Its ETag is the modification time and the size in hexadecimal, which is cheap and works well on one server. Here each pod clones the repository when it starts, and since Git does not store file times, the file gets the moment at which it was written, so four pods had four times and four ETags for identical bytes. A phone got its 304 only when chance led it to the pod it had seen last, about one time in four, and after every rollout all validators were new. The cure is a validator that depends on the content alone. Setting the file time from the commit does that with one line. Its limit: with `--depth 1` it is the time of the latest commit in the repository, so a commit to another file also causes one round of downloads. An ETag made from a hash of the content is stricter and is what object stores and build tools often provide. The rule for every fleet: ask all servers for the same resource and compare the validators, before you count on 304. The same mistake hides in container images built separately per architecture or region, and in ETags that contain an inode number, a host name or a start time.',
    'nginx không nhìn vào nội dung file. ETag của nó là thời điểm sửa đổi và kích thước viết ở hệ 16, vừa rẻ vừa chạy tốt trên một máy chủ. Ở đây mỗi pod clone repository lúc khởi động, và vì Git không lưu thời điểm của file, file mang thời điểm nó được ghi ra, nên bốn pod có bốn thời điểm và bốn ETag cho những byte giống hệt nhau. Điện thoại chỉ nhận được 304 khi tình cờ gặp lại đúng pod lần trước, khoảng một phần tư số lần, và sau mỗi đợt triển khai thì mọi validator đều mới. Cách chữa là một validator chỉ phụ thuộc vào nội dung. Đặt thời điểm của file theo commit làm được điều đó bằng một dòng. Giới hạn của nó: với `--depth 1`, đó là thời điểm của commit mới nhất trong repository, nên commit vào một file khác cũng gây ra một lượt tải lại. ETag tạo từ hash của nội dung thì chặt chẽ hơn, và là thứ các object store cùng công cụ build thường cho sẵn. Quy tắc cho mọi cụm máy: hãy hỏi cùng một tài nguyên ở tất cả máy chủ và so các validator, trước khi trông cậy vào 304. Lỗi tương tự còn ẩn trong các container image được build riêng cho từng kiến trúc hay khu vực, và trong những ETag chứa số inode, tên máy hoặc thời điểm khởi động.',
  ),
};
