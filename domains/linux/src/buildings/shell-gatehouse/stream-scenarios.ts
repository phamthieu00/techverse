import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { combined, field, sortLines, sortNumericReverse, uniqCount, xargsNul, xargsWords, type Hit } from './textkit';

/**
 * Three looks at data moving between tools: a counting pipeline that is
 * right, the same one without the sort, and find | xargs with a file name
 * that contains a space. The first two run over the same eight log lines.
 */

const SMALL: readonly (readonly [ip: string, status: number])[] = [
  ['203.0.113.9', 502], ['192.0.2.5', 200], ['198.51.100.4', 502], ['203.0.113.9', 502],
  ['198.51.100.4', 500], ['192.0.2.5', 200], ['203.0.113.9', 504], ['198.51.100.4', 200],
];
const LINES = SMALL.map(([ip, status], index): Hit => ({ ip, status, user: '-', second: index * 3, path: '/api/cart', bytes: status === 200 ? 1840 : 157, agent: 'curl/8.5.0' })).map((hit) => combined(hit, '23/Dec/2026', 14));

const COUNT_LINKS: TraceLink[] = [
  { id: 'log-awk', a: 'log', b: 'awk', label: 'read()' },
  { id: 'awk-sort', a: 'awk', b: 'sort', label: 'pipe 1' },
  { id: 'awk-uniq', a: 'awk', b: 'uniq', label: 'pipe 1' },
  { id: 'sort-uniq', a: 'sort', b: 'uniq', label: 'pipe 2' },
  { id: 'uniq-rank', a: 'uniq', b: 'rank', label: 'pipe' },
  { id: 'rank-screen', a: 'rank', b: 'screen', label: 'stdout' },
];

const panel = (id: string, nodeId: string, title: ReturnType<typeof L>, lines: readonly string[]): StatePanel => ({ id, nodeId, title, rows: lines.length > 0 ? lines.map((line) => [line]) : [[L('(empty)', '(trống)')]] });

export function countScenario(withSort: boolean): Trace {
  const ids = ['log', 'awk', ...(withSort ? ['sort'] : []), 'uniq', 'rank', 'screen'];
  const all: Record<string, Omit<TraceNode, 'id' | 'position'>> = {
    log: { kind: 'storage', label: same('access.log'), caption: L(`${LINES.length} lines`, `${LINES.length} dòng`) },
    awk: { kind: 'process', label: same('awk'), caption: '$9 ~ /^5/ { print $1 }' },
    sort: { kind: 'process', label: same('sort'), caption: L('holds everything', 'giữ toàn bộ') },
    uniq: { kind: 'process', label: same('uniq -c'), caption: L('holds one line', 'giữ một dòng') },
    rank: { kind: 'process', label: same('sort -rn'), caption: L('holds the groups', 'giữ các nhóm') },
    screen: { kind: 'user', label: same('stdout') },
  };
  const nodes = ids.map((id, index): TraceNode => ({ id, ...(all[id] ?? { kind: 'process', label: same(id) }), position: { x: index * 190, y: 160 } }));
  const t = traceBuilder({ id: `linux-count-${withSort ? 'sorted' : 'unsorted'}`, title: withSort ? L('Which client gets the most errors?', 'Client nào gặp nhiều lỗi nhất?') : L('The same pipeline without sort', 'Cùng pipeline đó, thiếu sort'), nodes, links: COUNT_LINKS.filter((link) => ids.includes(link.a) && ids.includes(link.b)), lanes: ids });

  const errors = LINES.filter((line) => field(line, 9).startsWith('5'));
  const ips = errors.map((line) => field(line, 1));
  t.phase(L('Streaming', 'Xử lý theo dòng chảy'));
  t.hop('log', 'awk', { title: L('awk reads one line at a time', 'awk đọc từng dòng một'), detail: L('awk splits each line on blanks, tests field 9, prints field 1 and forgets the line. A 50 GiB log needs no more memory than this one.', 'awk tách mỗi dòng theo dấu cách, kiểm tra trường 9, in trường 1 rồi quên luôn dòng đó. Một log 50 GiB cũng không tốn thêm bộ nhớ so với log này.'), state: [panel('log', 'log', L('The log', 'Log'), LINES)] });
  const sorted = sortLines(ips);
  if (withSort) {
    t.hop('awk', 'sort', { title: L(`${ips.length} addresses, in log order`, `${ips.length} địa chỉ, theo thứ tự trong log`), detail: L('Lines leave awk as soon as they are printed, in blocks when stdout is a pipe.', 'Dòng rời awk ngay khi được in ra, theo từng khối nếu stdout là một pipe.'), state: [panel('ips', 'awk', L('From awk', 'Từ awk'), ips)] });
    t.phase(L('A stage that must wait', 'Một tầng buộc phải chờ'));
    t.local('sort', { duration: 40, title: L('sort cannot print yet', 'sort chưa thể in gì'), detail: L('The smallest line may be the last one to arrive, so sort prints nothing before end of file. GNU sort keeps what fits in memory and spills the rest to temporary files in `$TMPDIR` or `/tmp`, which can fill up.', 'Dòng nhỏ nhất có thể đến sau cùng, nên sort không in gì trước khi hết dữ liệu vào. GNU sort giữ phần vừa bộ nhớ và đẩy phần còn lại ra file tạm trong `$TMPDIR` hoặc `/tmp`, và nơi đó có thể bị đầy.'), state: [panel('held', 'sort', L('Held by sort', 'sort đang giữ'), ips)] });
    t.hop('sort', 'uniq', { title: L('Equal lines are now neighbours', 'Các dòng giống nhau giờ nằm cạnh nhau'), detail: L('Sorting is not for the reader here. It is what makes counting with uniq possible.', 'Sắp xếp ở đây không phải để cho người đọc. Nó là điều kiện để uniq đếm được.'), state: [panel('sorted', 'sort', L('From sort', 'Từ sort'), sorted)] });
  } else {
    t.hop('awk', 'uniq', { title: L(`${ips.length} addresses, in log order`, `${ips.length} địa chỉ, theo thứ tự trong log`), detail: L('Requests of different clients are interleaved, so equal addresses are rarely next to each other.', 'Request của các client xen kẽ nhau, nên các địa chỉ giống nhau hiếm khi nằm cạnh nhau.'), state: [panel('ips', 'awk', L('From awk', 'Từ awk'), ips)] });
  }
  const counted = uniqCount(withSort ? sorted : ips);
  const distinct = new Set(ips).size;
  t.phase(L('Count', 'Đếm'));
  t.local('uniq', { title: L('Same as the line before?', 'Có giống dòng ngay trước không?'), detail: L('uniq remembers only the previous line and a counter. When the line changes, it prints the counter and starts again at 1.', 'uniq chỉ nhớ dòng ngay trước và một bộ đếm. Khi dòng đổi, nó in bộ đếm ra và đếm lại từ 1.') });
  t.hop('uniq', 'rank', { status: counted.length === distinct ? 'success' : 'error', title: L(`${counted.length} groups for ${distinct} clients`, `${counted.length} nhóm cho ${distinct} client`), detail: counted.length === distinct ? L('One group per client.', 'Mỗi client một nhóm.') : L('The same address appears in several groups, each with part of the count.', 'Cùng một địa chỉ xuất hiện trong nhiều nhóm, mỗi nhóm giữ một phần số đếm.'), state: [panel('counted', 'uniq', L('From uniq -c', 'Từ uniq -c'), counted)] });
  const ranked = sortNumericReverse(counted);
  const ok = counted.length === distinct;
  t.phase(L('Rank', 'Xếp hạng'));
  t.hop('rank', 'screen', { status: ok ? 'success' : 'error', title: ok ? L('The worst client is on top', 'Client gặp nhiều lỗi nhất nằm trên cùng') : L('A tie that does not exist', 'Một kết quả hoà không có thật'), detail: ok ? L('-n compares numbers, -r puts the largest first. Without -n, 10 would sort before 9 once the counts are not padded.', '-n so sánh theo số, -r đưa số lớn nhất lên đầu. Thiếu -n thì 10 đứng trước 9 khi số đếm không được căn cột.') : L('Every stage exited 0. The numbers look reasonable, which is what makes this mistake expensive.', 'Mọi tầng đều thoát với 0. Các con số trông hợp lý, và chính điều đó làm lỗi này đắt giá.'), state: [panel('ranked', 'screen', L('Output', 'Kết quả'), ranked)] });
  return t.build(
    { ok, code: ok ? 'counted' : 'split-groups', summary: ok ? same((ranked[0] ?? '').trim()) : L(`${distinct} clients became ${counted.length} rows.`, `${distinct} client biến thành ${counted.length} dòng.`) },
    { groups: counted.length, distinct, top: (ranked[0] ?? '').trim() },
  );
}

// --- find | xargs ------------------------------------------------------------------------------

const DIR = '/srv/incoming';
const XARGS_NODES: TraceNode[] = [
  { id: 'find', kind: 'process', label: same('find'), caption: "-name 'old*'", position: { x: 0, y: 160 } },
  { id: 'xargs', kind: 'process', label: same('xargs'), caption: L('builds command lines', 'dựng dòng lệnh'), position: { x: 230, y: 160 } },
  { id: 'rm', kind: 'process', label: same('rm'), position: { x: 460, y: 160 } },
  { id: 'dir', kind: 'storage', label: L('Directory', 'Thư mục'), caption: DIR, position: { x: 690, y: 160 } },
];
const XARGS_LINKS: TraceLink[] = [
  { id: 'find-xargs', a: 'find', b: 'xargs', label: 'pipe' },
  { id: 'xargs-rm', a: 'xargs', b: 'rm', label: 'execve()', logical: true },
  { id: 'rm-dir', a: 'rm', b: 'dir', label: 'unlink()' },
];

export function xargsScenario(): Trace {
  const start = ['invoice.csv', 'old report.log', 'report.log'];
  const wanted = start.filter((name) => name.startsWith('old'));
  const t = traceBuilder({ id: 'linux-xargs-space', title: L('A file name with a space', 'Một tên file có dấu cách'), nodes: XARGS_NODES, links: XARGS_LINKS, lanes: ['find', 'xargs', 'rm', 'dir'] });

  const run = (nul: boolean): string[] => {
    const input = wanted.map((name) => `./${name}${nul ? '\0' : '\n'}`).join('');
    const args = nul ? xargsNul(input) : xargsWords(input);
    t.phase(nul ? same("find . -name 'old*' -print0 | xargs -0 rm --") : same("find . -name 'old*' | xargs rm"));
    t.hop('find', 'xargs', {
      title: nul ? L('One name, ended by a NUL byte', 'Một tên, kết thúc bằng byte NUL') : L('One name, ended by a newline', 'Một tên, kết thúc bằng ký tự xuống dòng'),
      detail: nul ? L('NUL and `/` are the only bytes that a file name cannot contain, so NUL is the only safe separator between paths.', 'NUL và `/` là hai byte duy nhất mà tên file không thể chứa, nên NUL là dấu phân cách an toàn duy nhất giữa các đường dẫn.') : L('find prints the path as it is. Nothing in the stream says where the name ends except the newline.', 'find in đường dẫn y như nó vốn có. Trong dòng dữ liệu không có gì cho biết tên kết thúc ở đâu ngoài ký tự xuống dòng.'),
      state: [panel('bytes', 'find', L('Bytes in the pipe', 'Các byte trong pipe'), [input.replaceAll('\0', '\\0').replaceAll('\n', '\\n')])],
    });
    t.hop('xargs', 'rm', {
      status: args.length === wanted.length ? 'success' : 'error',
      title: L(`rm gets ${args.length} argument${args.length === 1 ? '' : 's'}`, `rm nhận ${args.length} đối số`),
      detail: nul ? L('With -0 blanks, quotes and backslashes are ordinary characters.', 'Với -0, dấu cách, dấu nháy và dấu gạch chéo ngược đều là ký tự bình thường.') : L('By default xargs ends an argument at every blank and every newline, and it also interprets quotes and backslashes. One path became two.', 'Mặc định xargs kết thúc một đối số ở mỗi dấu cách và mỗi ký tự xuống dòng, và còn diễn giải cả dấu nháy lẫn dấu gạch chéo ngược. Một đường dẫn thành hai.'),
      state: [{ id: 'argv', nodeId: 'rm', title: same('argv'), columns: ['', L('value', 'giá trị')], rows: ['rm', ...(nul ? ['--'] : []), ...args].map((value, index) => [`argv[${index}]`, value]) }],
    });
    return args;
  };

  t.local('dir', { title: L('Delete the old report, keep the rest', 'Xoá báo cáo cũ, giữ phần còn lại'), detail: L(`${start.length} files. Only the names that start with "old" should go.`, `${start.length} file. Chỉ những tên bắt đầu bằng "old" mới cần xoá.`), state: [panel('before', 'dir', same(`ls ${DIR}`), start)] });
  const unlink = (files: string[], args: string[]) => {
    const names = args.map((arg) => arg.replace(/^\.\//, ''));
    return { left: files.filter((name) => !names.includes(name)), errors: args.filter((arg) => !files.includes(arg.replace(/^\.\//, ''))).map((arg) => `rm: cannot remove '${arg}': No such file or directory`) };
  };
  const first = unlink(start, run(false));
  const lost = start.filter((name) => !first.left.includes(name) && !wanted.includes(name));
  t.hop('rm', 'dir', { status: 'error', title: L(`${lost.join(', ')} is gone, the old report is still there`, `${lost.join(', ')} đã mất, báo cáo cũ thì vẫn còn`), detail: L('rm did what its arguments said. The first one does not exist; the second is a different file that happened to have that name. xargs exits 123 because rm failed.', 'rm làm đúng theo đối số nó nhận. Đối số đầu không tồn tại; đối số thứ hai là một file khác tình cờ có đúng tên đó. xargs thoát với 123 vì rm báo lỗi.'), state: [panel('stderr', 'rm', same('stderr'), first.errors), panel('after', 'dir', same(`ls ${DIR}`), first.left)] });
  const second = unlink(first.left, run(true));
  t.hop('rm', 'dir', { status: 'success', title: L('The right file, this time', 'Lần này thì đúng file'), detail: L('For this job `find -delete` or `find -exec rm -- {} +` need no pipe at all. The file lost in the first run does not come back.', 'Với việc này, `find -delete` hoặc `find -exec rm -- {} +` còn không cần tới pipe. File đã mất ở lần chạy đầu thì không quay lại.'), state: [panel('after-nul', 'dir', same(`ls ${DIR}`), second.left)] });
  return t.build({ ok: lost.length === 0, code: 'wrong-file-deleted', summary: L(`A space in one name cost a different file: ${lost.join(', ')}.`, `Một dấu cách trong tên file này làm mất một file khác: ${lost.join(', ')}.`) }, { lost: lost.join(','), left: second.left.join(',') });
}
