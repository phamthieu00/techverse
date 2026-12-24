import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { checkAddress, ENV_PATH, SHOP, TOOL_CODE, type ProcessRun, type ToolVersion } from './shell';

/**
 * One form field on a status page, three times. What runs on the server is
 * whatever `checkAddress` returns; the trace only narrates it.
 */

const VISITOR = '203.0.113.50';
const NORMAL = '10.10.5.30';
const INJECTED = `10.10.5.30; cat ${ENV_PATH}`;

const argvText = (run: ProcessRun) => `[${run.argv.map((arg) => `"${arg}"`).join(', ')}]`;

function reachabilityCheck(id: string, title: LocalizedText, version: ToolVersion, host: string): Trace {
  const runs = checkAddress(version, host);
  const leaked = runs.some((run) => run.argv[0] === 'cat' && run.exitCode === 0);
  const t = traceBuilder({
    id: `hacking-injected-command-${id}`,
    title,
    nodes: [
      { id: 'visitor', kind: 'client', label: L('Visitor', 'Khách truy cập'), caption: VISITOR, position: { x: 0, y: 120 } },
      { id: 'app', kind: 'service', label: L('Shop application', 'Ứng dụng cửa hàng'), caption: L('runs as user shop', 'chạy bằng user shop'), position: { x: 260, y: 120 } },
      { id: 'sh', kind: 'process', label: L('Shell', 'Shell'), caption: '/bin/sh -c', position: { x: 500, y: 240 } },
      { id: 'ping', kind: 'process', label: same('ping'), caption: '/usr/bin/ping', position: { x: 740, y: 60 } },
      { id: 'cat', kind: 'process', label: same('cat'), caption: '/usr/bin/cat', position: { x: 740, y: 240 } },
      { id: 'env', kind: 'storage', label: L('Settings file', 'File cấu hình'), caption: ENV_PATH, position: { x: 980, y: 240 } },
    ],
    links: [
      { id: 'visitor-app', a: 'visitor', b: 'app', label: 'HTTPS' },
      { id: 'app-sh', a: 'app', b: 'sh', label: 'exec' },
      { id: 'sh-ping', a: 'sh', b: 'ping', label: 'fork' },
      { id: 'sh-cat', a: 'sh', b: 'cat', label: 'fork' },
      { id: 'cat-env', a: 'cat', b: 'env', label: 'read' },
      { id: 'app-ping', a: 'app', b: 'ping', label: 'execFile' },
    ],
  });

  t.phase(L('The request', 'Yêu cầu'));
  t.hop('visitor', 'app', {
    duration: 18,
    title: same('POST /tools/check-address'),
    detail: host === NORMAL ? L('The form has one field, and the visitor types an address into it.', 'Form có đúng một ô, và khách gõ một địa chỉ vào đó.') : L('Same form, same field. The visitor adds a semicolon and a second command after the address.', 'Vẫn form đó, vẫn ô đó. Khách thêm một dấu chấm phẩy và một lệnh thứ hai vào sau địa chỉ.'),
    packet: {
      id: `request-${id}`,
      tone: 'http',
      summary: 'POST /tools/check-address',
      layers: [
        { name: 'HTTP', summary: 'POST /tools/check-address', fields: [{ name: 'Host', value: 'status.paperboat.example' }, { name: 'Content-Type', value: 'application/x-www-form-urlencoded' }] },
        { name: 'Form', summary: `host=${encodeURIComponent(host)}`, fields: [{ name: 'host', value: host, note: L('Chosen entirely by the visitor.', 'Hoàn toàn do khách quyết định.') }] },
      ],
    },
  });

  t.phase(L('From data to program', 'Từ dữ liệu thành chương trình'));
  const codePanel = { id: 'code', nodeId: 'app', title: L('The line that handles the form', 'Dòng mã xử lý form'), rows: [[TOOL_CODE[version]]] };
  if (version === 'shell') {
    const line = `ping -c 1 ${host}`;
    t.local('app', { title: L('The address is pasted into a command line', 'Địa chỉ được ghép vào một dòng lệnh'), detail: { en: `The application builds one string, \`${line}\`, and hands it to a shell.`, vi: `Ứng dụng ghép thành một chuỗi, \`${line}\`, rồi giao cho shell.` }, state: [codePanel] });
    t.hop('app', 'sh', { duration: 3, title: same(line), detail: L('A shell receives text, not arguments. It has to work out for itself where one command ends and the next begins.', 'Shell nhận được văn bản, không phải các tham số. Nó phải tự tìm xem lệnh này kết thúc và lệnh kia bắt đầu ở đâu.') });
    t.local('sh', {
      status: runs.length > 1 ? 'error' : 'info',
      title: runs.length > 1 ? { en: `The shell finds ${runs.length} commands`, vi: `Shell thấy ${runs.length} lệnh` } : L('The shell finds one command', 'Shell thấy một lệnh'),
      detail: runs.length > 1 ? L('To a shell, `;` means “then run this”. It cannot know that the second half came from a stranger.', 'Với shell, `;` nghĩa là “rồi chạy tiếp cái này”. Nó không thể biết nửa sau đến từ một người lạ.') : L('No character in this address means anything special to a shell, so all goes well. This is the case the developer tested.', 'Không ký tự nào trong địa chỉ này có ý nghĩa đặc biệt với shell, nên mọi chuyện êm đẹp. Đây là trường hợp lập trình viên đã thử.'),
      state: [{ id: 'commands', nodeId: 'sh', title: L('What will be started', 'Những gì sẽ được chạy'), columns: ['#', 'argv'], rows: runs.map((run, index) => [String(index + 1), argvText(run)]) }],
    });
  } else {
    t.local('app', { title: L('The address stays one argument', 'Địa chỉ vẫn là một tham số'), detail: L('The application names the program and passes a list. No shell is started, so no character is special. The `--` tells `ping` that no options follow.', 'Ứng dụng gọi đích danh chương trình và đưa vào một danh sách. Không có shell nào được mở, nên không ký tự nào là đặc biệt. Dấu `--` báo cho `ping` rằng phía sau không còn tuỳ chọn nào.'), state: [codePanel] });
  }

  for (const run of runs) {
    const program = run.argv[0] === 'cat' ? 'cat' : 'ping';
    const parent = version === 'shell' ? 'sh' : 'app';
    t.hop(parent, program, { duration: 2, title: same(argvText(run)), detail: { en: `Started as user \`${SHOP.user}\`, with everything that user may read.`, vi: `Được chạy bằng user \`${SHOP.user}\`, với mọi thứ user đó đọc được.` } });
    if (program === 'cat') {
      t.hop('cat', 'env', { duration: 1, title: same(`open("${ENV_PATH}")`), detail: L('The application has to read this file to work, so any program it starts can read it too.', 'Ứng dụng phải đọc được file này mới chạy được, nên chương trình nào do nó mở ra cũng đọc được.') });
      t.hop('env', 'cat', { duration: 1, status: 'error', title: L('Database address and session secret', 'Địa chỉ cơ sở dữ liệu và khoá ký session'), detail: L('No permission was broken. The program ran as the right user, for the wrong person.', 'Không quyền nào bị phá. Chương trình chạy đúng user, chỉ là cho sai người.') });
    }
    t.local(program, {
      status: run.exitCode === 0 ? (program === 'cat' ? 'error' : 'success') : 'info',
      title: { en: `${program} exits with ${run.exitCode}`, vi: `${program} kết thúc với mã ${run.exitCode}` },
      detail: run.exitCode === 0 ? L('Its output is collected for the web page.', 'Kết quả của nó được gom lại cho trang web.') : L('`ping` looks for a host whose name contains a semicolon and a space. There is none, and the text did nothing else.', '`ping` tìm một máy có tên chứa dấu chấm phẩy và khoảng trắng. Không có máy nào như vậy, và đoạn văn bản đó không gây ra điều gì khác.'),
      state: [{ id: `output-${program}`, nodeId: program, title: L('Output', 'Kết quả'), rows: run.output.map((line) => [line]) }],
    });
    t.hop(program, parent, { duration: 1, title: { en: `Output of ${program}`, vi: `Kết quả của ${program}` }, detail: L('Back up to the process that started it.', 'Trả về cho tiến trình đã mở nó.') });
  }
  if (version === 'shell') t.hop('sh', 'app', { duration: 1, title: { en: `Output of ${runs.length === 1 ? 'one command' : `${runs.length} commands`}`, vi: `Kết quả của ${runs.length} lệnh` }, detail: L('To the application it is one block of text.', 'Với ứng dụng, đó chỉ là một khối văn bản.') });

  t.phase(L('The answer', 'Câu trả lời'));
  t.hop('app', 'visitor', {
    duration: 18,
    status: leaked ? 'error' : 'delivered',
    title: same('200 OK'),
    detail: leaked ? L('The page shows the ping result and, below it, the secrets of the shop.', 'Trang web hiện kết quả ping và ngay bên dưới là bí mật của cửa hàng.') : version === 'argv' ? L('The visitor reads that no such host exists. Checking the format first would give a friendlier message, and it is a good second layer.', 'Khách đọc được rằng không có máy nào như vậy. Kiểm tra định dạng trước sẽ cho thông báo dễ hiểu hơn, và cũng là lớp thứ hai nên có.') : L('The visitor sees that the backup server is up.', 'Khách thấy máy sao lưu đang hoạt động.'),
    state: [{ id: 'page', nodeId: 'visitor', title: L('What the page shows', 'Trang web hiển thị'), rows: runs.flatMap((run) => run.output).filter((line) => line !== '').map((line) => [line]) }],
  });

  return t.build(
    {
      ok: !leaked,
      code: leaked ? 'command-injected' : version === 'argv' ? 'harmless' : 'checked',
      summary: leaked
        ? L('One form field started two programs, and the second one was chosen by the visitor.', 'Một ô nhập đã chạy hai chương trình, và chương trình thứ hai do khách chọn.')
        : version === 'argv'
          ? L('One program ran, with one odd argument. There was no shell to misread it.', 'Chỉ một chương trình chạy, với một tham số lạ. Không có shell nào để hiểu nhầm nó.')
          : L('The tool works as intended, and nothing about this request shows the flaw.', 'Công cụ chạy đúng như mong muốn, và yêu cầu này không hề để lộ lỗ hổng.'),
    },
    { commands: runs.length, leaked },
  );
}

export const normalCheck = () => reachabilityCheck('normal', L('An ordinary address', 'Một địa chỉ bình thường'), 'shell', NORMAL);
export const injectedCheck = () => reachabilityCheck('injected', L('An address with a command attached', 'Một địa chỉ kèm theo câu lệnh'), 'shell', INJECTED);
export const argumentListCheck = () => reachabilityCheck('argv', L('The same input without a shell', 'Vẫn đầu vào đó, không qua shell'), 'argv', INJECTED);
