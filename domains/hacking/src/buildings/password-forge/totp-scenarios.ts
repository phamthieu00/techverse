import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { codesValidAtOnce, counterAt, RFC_SECRET, STEP_SECONDS, totp, verify, type CodeSteps } from './totp';

/**
 * Three sign-ins with a six-digit code. Every code is computed from the
 * published test secret of RFC 6238, so the first one can be looked up there.
 */

const LOGIN = 'login.paperboat.example';
const FAKE = 'login.paperb0at.example';
const WINDOW = 1;

const nodes = (withProxy: boolean) => [
  { id: 'phone', kind: 'process' as const, label: L('Authenticator app', 'Ứng dụng xác thực'), caption: L('no network needed', 'không cần mạng'), position: { x: 0, y: 0 } },
  { id: 'linh', kind: 'user' as const, label: same('Linh'), caption: 'linh@paperboat.example', position: { x: 0, y: 200 } },
  ...(withProxy ? [{ id: 'proxy', kind: 'server' as const, label: L('Page in the middle', 'Trang đứng giữa'), caption: FAKE, position: { x: 280, y: 200 } }] : []),
  { id: 'server', kind: 'service' as const, label: L('Sign-in server', 'Máy chủ đăng nhập'), caption: LOGIN, position: { x: 560, y: 100 } },
];

function builder(id: string, title: LocalizedText, withProxy = false): TraceBuilder {
  return traceBuilder({
    id: `hacking-six-digit-code-${id}`,
    title,
    nodes: nodes(withProxy),
    links: [
      { id: 'phone-linh', a: 'phone', b: 'linh', label: L('reads', 'đọc') },
      { id: 'linh-server', a: 'linh', b: 'server', label: 'HTTPS' },
      ...(withProxy ? [{ id: 'linh-proxy', a: 'linh', b: 'proxy', label: 'HTTPS' }, { id: 'proxy-server', a: 'proxy', b: 'server', label: 'HTTPS' }] : []),
    ],
    lanes: withProxy ? ['phone', 'linh', 'proxy', 'server'] : ['phone', 'linh', 'server'],
  });
}

const working = (nodeId: string, unixSeconds: number, steps: CodeSteps): StatePanel => ({
  id: 'working',
  nodeId,
  title: L('From the clock to the code', 'Từ đồng hồ tới mã'),
  rows: [
    { label: L('Unix time', 'Unix time'), value: String(unixSeconds) },
    { label: L('counter = time / 30', 'bộ đếm = thời gian / 30'), value: String(steps.counter) },
    { label: 'HMAC-SHA-1', value: steps.hmac },
    { label: L('offset (last 4 bits)', 'offset (4 bit cuối)'), value: String(steps.offset) },
    { label: L('4 bytes there, top bit cleared', '4 byte tại đó, xoá bit đầu'), value: `0x${steps.truncated.toString(16)} = ${steps.truncated}` },
    { label: L('last six digits', 'sáu chữ số cuối'), value: steps.code, changed: true },
  ],
});

const accepted = (unixSeconds: number, window: number): StatePanel => {
  const now = counterAt(unixSeconds);
  return {
    id: 'window',
    nodeId: 'server',
    title: L('Codes the server accepts right now', 'Những mã máy chủ chấp nhận ngay lúc này'),
    columns: [L('step', 'bước'), L('code', 'mã')],
    rows: Array.from({ length: codesValidAtOnce(window) }, (_, index) => {
      const counter = now - window + index;
      return [`${counter}${counter === now ? ' *' : ''}`, totp(RFC_SECRET, counter * STEP_SECONDS).code];
    }),
  };
};

export function ordinarySignIn(): Trace {
  const time = 59;
  const steps = totp(RFC_SECRET, time);
  const t = builder('compute', L('One code, computed twice', 'Một mã, được tính hai lần'));
  t.phase(L('Once, at the start', 'Một lần duy nhất, lúc ban đầu'));
  t.hop('server', 'linh', { title: L('QR code with the shared secret', 'Mã QR chứa bí mật dùng chung'), detail: L('Twenty random bytes. From now on both sides know the same secret, and it is never sent again. Here it is the test secret from RFC 6238.', 'Hai mươi byte ngẫu nhiên. Từ giờ hai bên cùng biết một bí mật, và nó không bao giờ được gửi lại. Ở đây dùng bí mật thử nghiệm trong RFC 6238.') });
  t.phase(L('At every sign-in', 'Ở mỗi lần đăng nhập'));
  t.local('phone', { title: { en: `The app computes ${steps.code}`, vi: `Ứng dụng tính ra ${steps.code}` }, detail: L('The phone needs two things: the secret and the time. It never talks to the server, so the code also works on an aeroplane.', 'Điện thoại chỉ cần hai thứ: bí mật và giờ. Nó không hề liên lạc với máy chủ, nên mã vẫn dùng được cả khi ngồi trên máy bay.'), state: [working('phone', time, steps)] });
  t.hop('phone', 'linh', { title: same(steps.code), detail: L('Linh reads six digits from the screen.', 'Linh đọc sáu chữ số trên màn hình.') });
  t.hop('linh', 'server', { title: { en: `Password and ${steps.code}`, vi: `Mật khẩu và ${steps.code}` }, detail: L('Typed into the real page.', 'Gõ vào trang thật.') });
  t.local('server', { title: L('The server does the same sum', 'Máy chủ làm đúng phép tính đó'), detail: L('It computes the code for the current step and for one step on either side, and compares. Three codes are valid at once, not one.', 'Nó tính mã cho bước hiện tại và một bước ở mỗi bên, rồi so sánh. Có ba mã cùng hợp lệ một lúc, không phải một.'), state: [accepted(time, WINDOW)] });
  const first = verify({ secret: RFC_SECRET, window: WINDOW }, steps.code, time);
  t.hop('server', 'linh', { status: first.ok ? 'success' : 'error', title: L('Signed in', 'Đã đăng nhập'), detail: L('The server notes the step that was used.', 'Máy chủ ghi lại bước vừa được dùng.') });
  t.phase(L('Twenty seconds later', 'Hai mươi giây sau'));
  const again = verify({ secret: RFC_SECRET, window: WINDOW, ...(first.ok ? { lastUsed: first.counter } : {}) }, steps.code, time + 20);
  t.hop('linh', 'server', { title: { en: `${steps.code} once more`, vi: `${steps.code} thêm lần nữa` }, detail: L('Somebody who looked over a shoulder, or into a log file, tries the same digits.', 'Kẻ nhìn trộm qua vai, hoặc đọc được trong file log, thử lại đúng những chữ số đó.') });
  t.local('server', { status: again.ok ? 'error' : 'success', title: L('Refused: this step has been used', 'Từ chối: bước này đã được dùng'), detail: L('By the clock the code would still be valid. RFC 6238 demands that a code is accepted only once, and a server has to remember the last step to do so.', 'Xét theo đồng hồ thì mã vẫn còn hợp lệ. RFC 6238 yêu cầu mỗi mã chỉ được chấp nhận một lần, và muốn vậy máy chủ phải nhớ bước đã dùng gần nhất.') });
  const ok = first.ok && !again.ok;
  return t.build({ ok, code: ok ? 'accepted-once' : 'unexpected', summary: L('Both sides computed the same six digits from a secret and a clock, and they counted exactly once.', 'Hai bên cùng tính ra sáu chữ số từ một bí mật và một chiếc đồng hồ, và chúng chỉ có giá trị đúng một lần.') }, { code: steps.code });
}

export function driftingClock(): Trace {
  const serverTime = 1_111_111_111;
  const drift = -95;
  const steps = totp(RFC_SECRET, serverTime + drift);
  const t = builder('drift', L('A phone that is 95 seconds slow', 'Chiếc điện thoại chậm 95 giây'));
  t.phase(L('Somebody turned off automatic time', 'Ai đó đã tắt chế độ tự chỉnh giờ'));
  t.local('phone', { title: { en: `The app shows ${steps.code}`, vi: `Ứng dụng hiện ${steps.code}` }, detail: L('Correctly computed, for a moment that has passed. The app cannot know that its clock is wrong.', 'Tính hoàn toàn đúng, nhưng cho một thời điểm đã qua. Ứng dụng không thể biết đồng hồ của nó sai.'), state: [working('phone', serverTime + drift, steps)] });
  t.hop('phone', 'linh', { title: same(steps.code), detail: L('Nothing on the screen looks unusual.', 'Màn hình không có gì bất thường.') });
  t.hop('linh', 'server', { title: { en: `Password and ${steps.code}`, vi: `Mật khẩu và ${steps.code}` }, detail: L('Password right, digits copied without a mistake.', 'Mật khẩu đúng, chép các chữ số không sai chữ nào.') });
  const narrow = verify({ secret: RFC_SECRET, window: WINDOW }, steps.code, serverTime);
  const distance = counterAt(serverTime) - steps.counter;
  t.local('server', { status: 'error', title: { en: `No match: the code is ${distance} steps old`, vi: `Không khớp: mã đã cũ ${distance} bước` }, detail: L('The window reaches one step back, that is 30 seconds. Every code of this phone arrives too late, today and tomorrow.', 'Cửa sổ chỉ lùi một bước, tức 30 giây. Mã nào của chiếc điện thoại này cũng tới muộn, hôm nay và cả ngày mai.'), state: [accepted(serverTime, WINDOW)] });
  t.hop('server', 'linh', { status: 'dropped', title: L('"Wrong code"', '"Sai mã"'), detail: L('Linh tries three more times and calls the help desk. "Please check the time on your phone" would have been the better message.', 'Linh thử thêm ba lần rồi gọi bộ phận hỗ trợ. Thông báo "Hãy kiểm tra giờ trên điện thoại" sẽ có ích hơn nhiều.') });
  t.phase(L('The tempting repair', 'Cách sửa đầy cám dỗ'));
  const wide = verify({ secret: RFC_SECRET, window: distance }, steps.code, serverTime);
  t.local('server', { status: wide.ok ? 'error' : 'info', title: { en: `Window of ${distance} steps: accepted`, vi: `Cửa sổ ${distance} bước: được chấp nhận` }, detail: L(`Now ${codesValidAtOnce(distance)} codes are valid at any moment instead of ${codesValidAtOnce(WINDOW)}, for every account. A guess is that much more likely to hit, and a stolen code lives for minutes. Setting the clock of one phone is cheaper.`, `Giờ lúc nào cũng có ${codesValidAtOnce(distance)} mã hợp lệ thay vì ${codesValidAtOnce(WINDOW)}, với mọi tài khoản. Đoán bừa dễ trúng hơn chừng ấy lần, và một mã bị lấy cắp sống được vài phút. Chỉnh lại giờ cho một chiếc điện thoại thì rẻ hơn.`), state: [accepted(serverTime, distance)] });
  return t.build({ ok: narrow.ok, code: narrow.ok ? 'accepted' : 'clock-drift', summary: L('The secret was right and the digits were right. Only the clock was not.', 'Bí mật đúng, các chữ số cũng đúng. Chỉ có đồng hồ là sai.') }, { stepsLate: distance });
}

export function relayedCode(): Trace {
  const time = 1_234_567_890;
  const steps = totp(RFC_SECRET, time);
  const t = builder('relay', L('The right code on the wrong page', 'Đúng mã, sai trang'), true);
  t.phase(L('A link in a message', 'Một link trong tin nhắn'));
  t.local('phone', { title: { en: `The app shows ${steps.code}`, vi: `Ứng dụng hiện ${steps.code}` }, detail: L('The app knows a secret and the time. It does not know which page is open on the computer.', 'Ứng dụng biết bí mật và giờ. Nó không biết trên máy tính đang mở trang nào.') });
  t.hop('phone', 'linh', { title: same(steps.code), detail: L('Fresh, correct, good for this step and a little longer.', 'Mới tinh, chính xác, dùng được trong bước này và thêm một chút.') });
  t.hop('linh', 'proxy', { status: 'error', title: { en: `Password and ${steps.code}`, vi: `Mật khẩu và ${steps.code}` }, detail: L(`The page is a copy of the real one, passed through live. Its address is \`${FAKE}\`, with a zero.`, `Trang này là bản sao của trang thật, được chuyển qua trực tiếp. Địa chỉ của nó là \`${FAKE}\`, với một số 0.`) });
  t.hop('proxy', 'server', { duration: 3000, title: L('The same input, three seconds later', 'Vẫn những gì vừa gõ, ba giây sau'), detail: L('A program does this. Thirty seconds are plenty of time.', 'Một chương trình làm việc này. Ba mươi giây là quá thừa thãi.') });
  const verdict = verify({ secret: RFC_SECRET, window: WINDOW }, steps.code, time + 3);
  t.local('server', { status: verdict.ok ? 'error' : 'success', title: L('Code correct', 'Mã đúng'), detail: L('Nothing in six digits says where they were typed. The server does its sum, and it adds up.', 'Trong sáu chữ số không có gì cho biết chúng được gõ ở đâu. Máy chủ tính lại, và kết quả khớp.'), state: [accepted(time + 3, WINDOW)] });
  t.hop('server', 'proxy', { status: 'error', title: same('Set-Cookie: session=…'), detail: L('The session goes to the page in the middle. No code is needed after this.', 'Phiên đăng nhập được trao cho trang đứng giữa. Từ đây không cần mã nào nữa.') });
  t.phase(L('The same page, a passkey', 'Vẫn trang đó, với passkey'));
  t.local('linh', { status: 'success', title: L('The browser has nothing to offer', 'Trình duyệt không có gì để đưa ra'), detail: L(`The passkey was created for \`paperboat.example\`. The browser compares that name with the address of the page, finds \`${FAKE}\`, and stays silent. Nobody had to look closely.`, `Passkey được tạo cho \`paperboat.example\`. Trình duyệt so tên đó với địa chỉ trang, thấy \`${FAKE}\`, và im lặng. Không ai phải nhìn cho kỹ cả.`) });
  return t.build({ ok: !verdict.ok, code: verdict.ok ? 'relayed' : 'refused', summary: L('A one-time code proves that somebody has the phone. It does not prove that they are on the right page.', 'Mã dùng một lần chứng minh rằng có người đang cầm điện thoại. Nó không chứng minh họ đang ở đúng trang.') }, { code: steps.code });
}
