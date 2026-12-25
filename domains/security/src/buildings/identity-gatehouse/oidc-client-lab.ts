import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say, yesNo } from '../../text';
import { hostileCallback, oauthStage, presentUsedToken, redeemCode, SHIFT_MINUTES, THIEF_DELAY, TWIN_TAB_DELAY, visibleChallenge, type Pkce, type RedirectRule, type RefreshMode } from './oauth';

/**
 * Lab: configure a browser client and its registration so that four leaks
 * (a crafted link, a logged callback URL, a stolen refresh token, a stolen
 * access token) lead nowhere, while an eight-hour shift with two open tabs is
 * never interrupted.
 */

const ACCESS_LIMIT = 15;

interface ClientConfig {
  flow: 'implicit' | 'code';
  pkce: Pkce;
  redirect: RedirectRule;
  refresh: RefreshMode;
  grace: number;
  accessMinutes: number;
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const count = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback);

function read(config: LabConfig): ClientConfig {
  const flow = pick(config.flow, ['implicit', 'code'] as const, 'code');
  return {
    flow,
    pkce: pick(config.pkce, ['none', 'plain', 'S256'] as const, 'none'),
    redirect: pick(config.redirect, ['prefix', 'wildcard', 'exact'] as const, 'prefix'),
    // RFC 6749, section 4.2.2: the implicit grant never returns a refresh token.
    refresh: flow === 'implicit' ? 'none' : pick(config.refresh, ['none', 'static', 'rotation'] as const, 'static'),
    grace: count(config.grace, 0),
    accessMinutes: count(config.accessMinutes, 480),
  };
}

export const oidcClientLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Nobody but Linh gets tokens from a crafted link, a logged callback URL or a copied refresh token; a stolen access token is dead within ${ACCESS_LIMIT} minutes; and Linh works ${SHIFT_MINUTES / 60} hours in two tabs without being asked to log in again.`,
    `Không ai ngoài Linh lấy được token từ một link dựng sẵn, một callback URL bị ghi log hay một refresh token bị sao chép; access token bị đánh cắp chết trong vòng ${ACCESS_LIMIT} phút; và Linh làm việc ${SHIFT_MINUTES / 60} giờ với hai tab mà không bị bắt đăng nhập lại.`,
  ),
  brief: L(
    `\`shop-web\` is a **public client**: its code runs in the browser, so it cannot keep a client secret. Each run plays one shift and four leaks. **The shift**: two tabs share one login, and now and then the second tab sends a refresh token ${TWIN_TAB_DELAY} seconds after the first tab used it. **The crafted link**: the attacker sends Linh to the real login page with a callback of their choice. **The logged callback**: the app crashes before it redeems the code, and the error tracker stores both login URLs where a contractor can read them. **The copied refresh token**: malware copies it and presents it ${THIEF_DELAY / 60} minutes after Linh's browser has used it. **The copied access token**: the API verifies tokens on its own, so one keeps working until \`exp\`. Rotation without a grace window treats every second use as theft.`,
    `\`shop-web\` là một **public client**: mã của nó chạy trong trình duyệt, nên không giữ được client secret. Mỗi lần chạy diễn lại một ca làm việc và bốn vụ rò rỉ. **Ca làm việc**: hai tab dùng chung một lần đăng nhập, và thỉnh thoảng tab thứ hai gửi một refresh token ${TWIN_TAB_DELAY} giây sau khi tab thứ nhất đã dùng nó. **Link dựng sẵn**: kẻ tấn công đưa Linh tới trang đăng nhập thật kèm một callback do hắn chọn. **Callback bị ghi log**: ứng dụng crash trước khi đổi code, và hệ thống theo dõi lỗi lưu cả hai URL đăng nhập ở nơi một nhân viên thuê ngoài đọc được. **Refresh token bị sao chép**: malware sao chép nó và xuất trình ${THIEF_DELAY / 60} phút sau khi trình duyệt của Linh đã dùng. **Access token bị sao chép**: API tự kiểm tra token, nên token còn chạy cho tới \`exp\`. Rotation không có khoảng ân hạn (grace) coi mọi lần dùng thứ hai là trộm cắp.`,
  ),
  params: [
    { id: 'flow', kind: 'select', label: L('Flow', 'Luồng'), options: [{ value: 'implicit', label: L('implicit (response_type=token)', 'implicit (response_type=token)') }, { value: 'code', label: L('authorization code (response_type=code)', 'authorization code (response_type=code)') }], default: 'code' },
    { id: 'pkce', kind: 'select', label: same('code_challenge_method'), options: [{ value: 'none', label: L('no PKCE', 'không dùng PKCE') }, { value: 'plain', label: same('plain') }, { value: 'S256', label: same('S256') }], default: 'none' },
    { id: 'redirect', kind: 'select', label: L('Redirect URI matching', 'Cách so khớp redirect URI'), options: [{ value: 'prefix', label: L('starts with https://shop.example', 'bắt đầu bằng https://shop.example') }, { value: 'wildcard', label: L('any subdomain: https://*.shop.example/*', 'mọi subdomain: https://*.shop.example/*') }, { value: 'exact', label: L('exact string', 'đúng nguyên chuỗi') }], default: 'prefix' },
    { id: 'refresh', kind: 'select', label: L('Refresh tokens', 'Refresh token'), options: [{ value: 'none', label: L('not issued', 'không cấp') }, { value: 'static', label: L('one token, reusable', 'một token, dùng lại nhiều lần') }, { value: 'rotation', label: L('rotation with reuse detection', 'rotation kèm phát hiện dùng lại') }], default: 'static' },
    { id: 'grace', kind: 'number', label: L('Rotation grace window', 'Khoảng ân hạn khi rotation'), help: L('How long a token that was just replaced is still accepted.', 'Token vừa bị thay còn được chấp nhận trong bao lâu.'), min: 0, max: 600, step: 1, unit: 's', default: 0 },
    { id: 'accessMinutes', kind: 'number', label: L('Access token lifetime', 'Thời hạn access token'), min: 5, max: 1440, step: 5, unit: 'min', default: 480 },
  ],
  simulate(config): Trace {
    const c = read(config);
    const t = traceBuilder({ id: 'security-oidc-client-lab', title: L('One shift and four leaks', 'Một ca làm việc và bốn vụ rò rỉ'), ...oauthStage(['browser', 'client', 'idp', 'api', 'attacker']) });

    // The shift.
    t.phase(L('The shift', 'Ca làm việc'));
    const refreshes = c.accessMinutes < SHIFT_MINUTES;
    const twin = presentUsedToken(c.refresh, c.grace, TWIN_TAB_DELAY);
    const interrupted = refreshes && twin !== 'tokens';
    t.hop('browser', 'idp', { title: L('Linh signs in at 09:00', 'Linh đăng nhập lúc 09:00'), detail: say('Access tokens live {m} minutes; the shift lasts {s}.', 'Access token sống {m} phút; ca làm kéo dài {s} phút.', { m: c.accessMinutes, s: SHIFT_MINUTES }), state: [facts('config', 'idp', L('Client registration', 'Đăng ký client'), [['response_type', c.flow === 'code' ? 'code' : 'token'], ['PKCE', c.pkce], ['redirect_uri', c.redirect], ['refresh_token', c.refresh === 'rotation' ? `rotation, grace ${c.grace}s` : c.refresh]])] });
    if (!refreshes) {
      t.hop('client', 'api', { title: L('One token for the whole shift', 'Một token cho cả ca'), detail: L('It never needs refreshing, so nothing can interrupt Linh. Remember this token when you reach the last leak.', 'Nó không bao giờ cần refresh, nên không gì làm gián đoạn Linh. Hãy nhớ token này khi tới vụ rò rỉ cuối.') });
    } else {
      t.hop('client', 'idp', {
        status: interrupted ? 'error' : 'success',
        title: twin === 'no-refresh-token' ? L('No refresh token to send', 'Không có refresh token để gửi') : say('Tab 2 refreshes {s} s after tab 1', 'Tab 2 refresh sau tab 1 {s} giây', { s: TWIN_TAB_DELAY }),
        detail:
          twin === 'no-refresh-token'
            ? L('The access token has expired and the app can only send Linh back to the login page, in the middle of her work.', 'Access token đã hết hạn và ứng dụng chỉ còn cách đưa Linh về trang đăng nhập, ngay giữa lúc đang làm việc.')
            : twin === 'family-revoked'
              ? L('The token was replaced three seconds ago and there is no grace for it. The server assumes theft and revokes the whole family: both tabs are logged out.', 'Token đã bị thay ba giây trước và không có ân hạn. Server cho là trộm cắp và thu hồi cả họ token: cả hai tab bị đăng xuất.')
              : L('Both tabs get tokens and the shift goes on.', 'Cả hai tab đều nhận token và ca làm tiếp tục.'),
      });
    }

    // Leak 1: the crafted link.
    t.phase(L('Leak 1: a crafted link', 'Rò rỉ 1: link dựng sẵn'));
    const hostile = hostileCallback(c.redirect);
    t.hop('browser', 'idp', {
      status: hostile ? 'error' : 'dropped',
      title: hostile ? L('Hostile callback accepted', 'Callback thù địch được chấp nhận') : L('Hostile callback refused', 'Callback thù địch bị từ chối'),
      detail: hostile
        ? say('`{uri}` passes the rule. The attacker built the link and therefore chose the PKCE pair too, so PKCE cannot help.', '`{uri}` thoả luật. Kẻ tấn công dựng link nên cũng chọn luôn cặp PKCE, vì vậy PKCE không giúp được.', { uri: hostile })
        : L('Neither the lookalike host nor the forgotten subdomain equals the registered string. No code is issued.', 'Cả host nhái lẫn subdomain bị bỏ quên đều không bằng chuỗi đã đăng ký. Không code nào được cấp.'),
    });

    // Leak 2: both front-channel URLs of a login whose code was never redeemed.
    t.phase(L('Leak 2: a logged callback URL', 'Rò rỉ 2: callback URL bị ghi log'));
    const seen = visibleChallenge(c.pkce);
    const logged = c.flow === 'implicit' ? 'tokens' : redeemCode(c.pkce, seen);
    t.hop('attacker', c.flow === 'implicit' ? 'api' : 'idp', {
      status: logged === 'tokens' ? 'error' : 'dropped',
      title: c.flow === 'implicit' ? L('The URL is the token', 'URL chính là token') : logged === 'tokens' ? L('The logged code is redeemed', 'Code trong log được đổi thành token') : same('400 invalid_grant'),
      detail:
        c.flow === 'implicit'
          ? L('The implicit flow puts the access token itself in the callback URL, so there is nothing left to redeem and nothing to check.', 'Luồng implicit đặt chính access token vào callback URL, nên chẳng còn gì để đổi và chẳng còn gì để kiểm tra.')
          : c.pkce === 'none'
            ? L('A public client proves nothing at the token endpoint. Whoever holds the code is the client.', 'Public client không chứng minh gì ở token endpoint. Ai cầm code thì người đó là client.')
            : c.pkce === 'plain'
              ? L('With `plain` the challenge **is** the verifier, and the challenge is in the authorization URL that was logged next to the code.', 'Với `plain`, challenge **chính là** verifier, và challenge nằm trong authorization URL đã bị ghi log ngay cạnh code.')
              : L('The log holds the hash, not the verifier. Going from one to the other means reversing SHA-256.', 'Log chỉ có mã băm chứ không có verifier. Đi từ cái này sang cái kia nghĩa là đảo ngược SHA-256.'),
    });

    // Leak 3: the refresh token.
    t.phase(L('Leak 3: a copied refresh token', 'Rò rỉ 3: refresh token bị sao chép'));
    const thief = presentUsedToken(c.refresh, c.grace, THIEF_DELAY);
    t.hop('attacker', 'idp', {
      status: thief === 'tokens' ? 'error' : 'dropped',
      title: thief === 'tokens' ? L('The thief gets fresh tokens', 'Kẻ trộm nhận token mới') : thief === 'family-revoked' ? L('Reuse detected, family revoked', 'Phát hiện dùng lại, thu hồi cả họ') : L('There is nothing to steal', 'Không có gì để trộm'),
      detail:
        thief === 'tokens'
          ? c.refresh === 'static'
            ? L('A reusable token works for two people as well as for one, and nobody notices until it expires.', 'Token dùng lại được thì hai người dùng cũng tốt như một người, và không ai nhận ra cho tới khi nó hết hạn.')
            : L('The grace window is still open two minutes later. The thief starts a branch of the family that looks legitimate.', 'Hai phút sau khoảng ân hạn vẫn còn mở. Kẻ trộm mở một nhánh của họ token trông hoàn toàn hợp lệ.')
          : thief === 'family-revoked'
            ? L('Linh has to log in once more, and the thief has nothing. The event is worth an alert.', 'Linh phải đăng nhập lại một lần, còn kẻ trộm chẳng có gì. Sự kiện này đáng để cảnh báo.')
            : L('No refresh token was ever issued.', 'Chưa từng có refresh token nào được cấp.'),
    });

    // Leak 4: the access token.
    t.phase(L('Leak 4: a copied access token', 'Rò rỉ 4: access token bị sao chép'));
    const shortEnough = c.accessMinutes <= ACCESS_LIMIT;
    t.hop('attacker', 'api', {
      status: shortEnough ? 'info' : 'error',
      title: say('Usable for up to {m} minutes', 'Dùng được tới {m} phút', { m: c.accessMinutes }),
      detail: L('Disabling the account does not reach a token the API verifies by itself. Its lifetime is the only limit, unless tokens are bound to a key (DPoP or mTLS).', 'Khoá tài khoản không chạm tới một token mà API tự kiểm tra. Thời hạn là giới hạn duy nhất, trừ khi token được gắn với một khoá (DPoP hoặc mTLS).'),
    });
    t.phase(undefined);
    const ok = !interrupted && !hostile && logged !== 'tokens' && thief !== 'tokens' && shortEnough;
    t.local('client', { status: ok ? 'success' : 'error', title: L('End of the shift', 'Hết ca'), detail: L('What each leak was worth to the attacker.', 'Mỗi vụ rò rỉ đáng giá bao nhiêu với kẻ tấn công.'), state: [facts('verdict', 'client', L('Did the attacker get in?', 'Kẻ tấn công có vào được không?'), [[L('crafted link', 'link dựng sẵn'), yesNo(Boolean(hostile)), true], [L('logged callback', 'callback bị ghi log'), yesNo(logged === 'tokens'), true], [L('refresh token', 'refresh token'), yesNo(thief === 'tokens'), true], [L('access token', 'access token'), `≤ ${c.accessMinutes} min`, true]])] });
    return t.build(
      { ok, code: ok ? 'contained' : 'exposed', summary: ok ? L('All four leaks lead nowhere useful, and Linh never noticed.', 'Cả bốn vụ rò rỉ đều không dẫn tới đâu, và Linh không hề nhận ra.') : L('At least one leak still pays off, or Linh was logged out by the defence.', 'Ít nhất một vụ rò rỉ vẫn có lợi cho kẻ tấn công, hoặc chính hàng phòng thủ đã đăng xuất Linh.') },
      { interrupted, crafted: Boolean(hostile), logged: logged === 'tokens', thief, accessMinutes: c.accessMinutes },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'shift', label: L('The 8-hour shift is never interrupted', 'Ca làm 8 giờ không bao giờ bị gián đoạn'), passed: f.interrupted === false },
      { id: 'crafted', label: L('The crafted link yields no code', 'Link dựng sẵn không lấy được code'), passed: f.crafted === false },
      { id: 'logged', label: L('The logged URLs yield no tokens', 'Các URL bị ghi log không lấy được token'), passed: f.logged === false },
      { id: 'refresh', label: L('The copied refresh token yields nothing', 'Refresh token bị sao chép không lấy được gì'), passed: f.thief !== undefined && f.thief !== 'tokens' },
      { id: 'access', label: say('A stolen access token dies within {m} minutes', 'Access token bị đánh cắp chết trong vòng {m} phút', { m: ACCESS_LIMIT }), passed: Number(f.accessMinutes) <= ACCESS_LIMIT, detail: say('lifetime: {m} minutes', 'thời hạn: {m} phút', { m: Number(f.accessMinutes) }) },
    ];
  },
};
