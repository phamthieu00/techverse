import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import {
  BACKUP_IP,
  BRUTE_IP,
  clock,
  detect,
  grade,
  HOME_IP,
  loginLog,
  MEASURES,
  OFFICE_IP,
  peaks,
  SPRAY_IP,
  type Alert,
  type Attack,
  type Cause,
  type Measure,
  type Rule,
} from './logins';

/**
 * Lab: two attacks hide in one night of logins, together with everything
 * that merely looks like an attack. The learner sets up to two rules. No
 * single rule can hear both attacks and stay quiet on Monday morning.
 */

/** An alert that comes later than this is of little use: the spray is over after forty minutes. */
export const DEADLINE_MINUTES = 15;

const MEASURE_LABEL: Record<Measure, LocalizedText> = {
  'failures-account': L('failed logins, per account', 'số lần đăng nhập sai, theo từng tài khoản'),
  'failures-ip': L('failed logins, per source address', 'số lần đăng nhập sai, theo từng địa chỉ nguồn'),
  'accounts-ip': L('different accounts failing, per source address', 'số tài khoản khác nhau đăng nhập sai, theo từng địa chỉ nguồn'),
};

const CAUSE_LABEL: Record<Cause, LocalizedText> = {
  'brute-force': L('brute force', 'dò mật khẩu'),
  spray: L('password spray', 'rải mật khẩu'),
  office: L('Monday morning in the office', 'sáng thứ Hai ở văn phòng'),
  home: L('forgotten password at home', 'quên mật khẩu ở nhà'),
  'broken-job': L('broken backup job', 'job sao lưu bị hỏng'),
};

const SOURCES: { cause: Cause; node: string; title: LocalizedText; detail: LocalizedText }[] = [
  {
    cause: 'broken-job',
    node: 'backup',
    title: L('svc-backup fails every five minutes', 'svc-backup thất bại năm phút một lần'),
    detail: L('Somebody changed its password on Friday and forgot the job. This has been in the log all weekend.', 'Ai đó đổi mật khẩu của nó hôm thứ Sáu và quên mất job này. Log đầy những dòng như vậy suốt cuối tuần.'),
  },
  {
    cause: 'brute-force',
    node: 'brute',
    title: L('02:10, sixty passwords for one account', '02:10, sáu mươi mật khẩu cho một tài khoản'),
    detail: L('Brute force: one attempt every ten seconds against the account named accounts, for ten minutes.', 'Dò mật khẩu: mười giây một lần thử vào tài khoản accounts, trong mười phút.'),
  },
  {
    cause: 'spray',
    node: 'spray',
    title: L('03:00, one password for forty accounts', '03:00, một mật khẩu cho bốn mươi tài khoản'),
    detail: L('Password spray: one common password, one account per minute. Each account sees a single failure, and one of them lets the intruder in.', 'Rải mật khẩu: một mật khẩu phổ biến, mỗi phút một tài khoản. Mỗi tài khoản chỉ thấy đúng một lần sai, và một tài khoản đã để kẻ xâm nhập lọt vào.'),
  },
  {
    cause: 'home',
    node: 'home',
    title: L('08:05, a forgotten password', '08:05, một mật khẩu bị quên'),
    detail: L('A colleague at home tries seven times in three minutes, then resets the password.', 'Một đồng nghiệp ở nhà thử bảy lần trong ba phút rồi đặt lại mật khẩu.'),
  },
  {
    cause: 'office',
    node: 'office',
    title: L('08:30, eighty people arrive', '08:30, tám mươi người tới văn phòng'),
    detail: L('All of them share one public address. Every sixth person mistypes two or three times.', 'Tất cả dùng chung một địa chỉ công khai. Cứ sáu người thì có một người gõ sai hai, ba lần.'),
  },
];

function readRules(config: LabConfig): (Rule | undefined)[] {
  return [1, 2].map((slot) => {
    const measure = config[`measure${slot}`];
    if (!(MEASURES as readonly unknown[]).includes(measure)) return undefined;
    return {
      measure: measure as Measure,
      windowMinutes: Math.max(1, Math.round(Number(config[`window${slot}`]) || 1)),
      threshold: Math.max(2, Math.round(Number(config[`threshold${slot}`]) || 2)),
    };
  });
}

/** The causes of a group of alerts, as one label. */
function causesOf(alerts: readonly Alert[]): LocalizedText {
  const causes = [...new Set(alerts.flatMap((alert) => alert.causes))].map((cause) => CAUSE_LABEL[cause]);
  return { en: causes.map((cause) => cause.en).join(', '), vi: causes.map((cause) => cause.vi).join(', ') };
}

export const tuneTheAlarmLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Make both attacks ring within ${DEADLINE_MINUTES} minutes of their first attempt, without a single false alarm.`,
    `Làm sao để cả hai đòn tấn công đều làm chuông reo trong vòng ${DEADLINE_MINUTES} phút kể từ lần thử đầu tiên, mà không có báo động giả nào.`,
  ),
  brief: L(
    'The log of one Sunday night and Monday morning holds a brute-force attack, a password spray, a broken backup job, a forgotten password and an office full of people who have just come back from the weekend. A rule counts something over a sliding window and rings when the count reaches the threshold. After ringing, it stays quiet about the same account or address for one window. You have two rules. The second one is optional.',
    'Log của một đêm Chủ nhật và sáng thứ Hai chứa một đợt dò mật khẩu, một đợt rải mật khẩu, một job sao lưu bị hỏng, một người quên mật khẩu, và cả văn phòng vừa trở lại sau cuối tuần. Mỗi quy tắc đếm một thứ trong một cửa sổ trượt và reo chuông khi số đếm chạm ngưỡng. Sau khi reo, nó im lặng với cùng tài khoản hay địa chỉ đó trong một cửa sổ. Bạn có hai quy tắc. Quy tắc thứ hai có thể tắt.',
  ),
  params: [1, 2].flatMap((slot) => [
    {
      id: `measure${slot}`,
      kind: 'select' as const,
      label: L(`Rule ${slot}: count`, `Quy tắc ${slot}: đếm`),
      ...(slot === 1 ? { help: L('What is counted, and what it is grouped by.', 'Đếm cái gì, và gom theo tiêu chí nào.') } : {}),
      options: [...(slot === 2 ? [{ value: 'off', label: L('nothing (rule off)', 'không đếm gì (tắt quy tắc)') }] : []), ...MEASURES.map((measure) => ({ value: measure, label: MEASURE_LABEL[measure] }))],
      default: slot === 1 ? 'failures-account' : 'off',
    },
    { id: `window${slot}`, kind: 'number' as const, label: L(`Rule ${slot}: window`, `Quy tắc ${slot}: cửa sổ`), min: 1, max: 60, step: 1, unit: 'min', default: 10 },
    { id: `threshold${slot}`, kind: 'number' as const, label: L(`Rule ${slot}: threshold`, `Quy tắc ${slot}: ngưỡng`), min: 2, max: 60, step: 1, default: 5 },
  ]),
  simulate(config) {
    const log = loginLog();
    const rules = readRules(config);
    const active = rules.filter((rule): rule is Rule => rule !== undefined);
    const report = grade(log, active);
    const t = traceBuilder({
      id: 'hacking-tune-the-alarm',
      title: L('From Sunday midnight to Monday nine o\'clock', 'Từ nửa đêm Chủ nhật tới chín giờ sáng thứ Hai'),
      nodes: [
        { id: 'backup', kind: 'server', label: L('Backup server', 'Máy sao lưu'), caption: BACKUP_IP, position: { x: 0, y: 0 } },
        { id: 'brute', kind: 'user', label: L('Intruder A', 'Kẻ xâm nhập A'), caption: BRUTE_IP, position: { x: 0, y: 110 } },
        { id: 'spray', kind: 'user', label: L('Intruder B', 'Kẻ xâm nhập B'), caption: SPRAY_IP, position: { x: 0, y: 220 } },
        { id: 'home', kind: 'client', label: L('Colleague at home', 'Đồng nghiệp ở nhà'), caption: HOME_IP, position: { x: 0, y: 330 } },
        { id: 'office', kind: 'nat', label: L('Office', 'Văn phòng'), caption: OFFICE_IP, position: { x: 0, y: 440 } },
        { id: 'login', kind: 'service', label: L('Login service', 'Dịch vụ đăng nhập'), caption: 'shop · 10.10.5.20', position: { x: 270, y: 220 } },
        { id: 'siem', kind: 'database', label: L('Log server', 'Máy chủ log'), caption: L('detection rules', 'quy tắc phát hiện'), position: { x: 520, y: 220 } },
        { id: 'analyst', kind: 'client', label: L('Analyst on call', 'Người trực'), caption: L('pager', 'máy nhắn tin'), position: { x: 770, y: 220 } },
      ],
      links: [
        ...SOURCES.map(({ node }) => ({ id: `${node}-login`, a: node, b: 'login', label: 'HTTPS' })),
        { id: 'login-siem', a: 'login', b: 'siem', label: L('events', 'sự kiện') },
        { id: 'siem-analyst', a: 'siem', b: 'analyst', label: L('alerts', 'cảnh báo') },
      ],
    });

    t.phase(L('What happened', 'Chuyện đã xảy ra'));
    for (const source of SOURCES) {
      const events = log.filter((event) => event.cause === source.cause);
      t.hop(source.node, 'login', { title: source.title, detail: source.detail });
      t.annotate({
        state: [
          {
            id: `source-${source.cause}`,
            nodeId: 'login',
            title: CAUSE_LABEL[source.cause],
            rows: [
              { label: L('failed logins', 'số lần đăng nhập sai'), value: String(events.filter((event) => !event.ok).length) },
              { label: L('accounts that failed', 'số tài khoản đăng nhập sai'), value: String(new Set(events.filter((event) => !event.ok).map((event) => event.account)).size) },
              { label: L('from', 'từ'), value: events[0]?.ip ?? '-' },
              { label: L('between', 'trong khoảng'), value: `${clock(events[0]?.at ?? 0)} – ${clock(events[events.length - 1]?.at ?? 0)}` },
            ],
          },
        ],
      });
    }
    const failed = log.filter((event) => !event.ok).length;
    t.hop('login', 'siem', { title: L(`${log.length} events, ${failed} of them failures`, `${log.length} sự kiện, trong đó ${failed} lần thất bại`), detail: L('The rules only see time, account, address and result. Nobody tells them which lines are the attack.', 'Các quy tắc chỉ thấy thời gian, tài khoản, địa chỉ và kết quả. Không ai cho chúng biết dòng nào là tấn công.') });

    rules.forEach((rule, index) => {
      if (!rule) return;
      const alerts = detect(log, rule);
      t.phase(L(`Rule ${index + 1}`, `Quy tắc ${index + 1}`));
      const top: Label[][] = peaks(log, rule).slice(0, 6).map((entry) => [entry.key, String(entry.peak), clock(entry.at), entry.peak >= rule.threshold ? L('rings', 'reo') : L('quiet', 'im lặng')]);
      t.local('siem', {
        status: alerts.length === 0 ? 'info' : alerts.every((alert) => alert.genuine) ? 'success' : 'error',
        title: MEASURE_LABEL[rule.measure],
        detail: L(`Window ${rule.windowMinutes} min, threshold ${rule.threshold}. The table shows the highest count each one ever reaches.`, `Cửa sổ ${rule.windowMinutes} phút, ngưỡng ${rule.threshold}. Bảng cho thấy số đếm cao nhất mà mỗi mục từng đạt tới.`),
        state: [{ id: `peaks-${index + 1}`, nodeId: 'siem', title: L('Highest counts', 'Số đếm cao nhất'), columns: [L('group', 'nhóm'), L('peak', 'đỉnh'), L('at', 'lúc'), L(`threshold ${rule.threshold}`, `ngưỡng ${rule.threshold}`)], rows: top }],
      });
      const groups = new Map<string, Alert[]>();
      for (const alert of alerts) groups.set(alert.key, [...(groups.get(alert.key) ?? []), alert]);
      const shown = [...groups].slice(0, 6);
      for (const [key, group] of shown) {
        const genuine = group.some((alert) => alert.genuine);
        t.hop('siem', 'analyst', {
          status: genuine ? 'delivered' : 'error',
          title: L(`${clock(group[0]?.at ?? 0)} ${key}, alerts: ${group.length}`, `${clock(group[0]?.at ?? 0)} ${key}, số cảnh báo: ${group.length}`),
          detail: L(`Behind it: ${causesOf(group).en}. ${genuine ? 'Worth waking up for.' : 'A false alarm.'}`, `Phía sau là: ${causesOf(group).vi}. ${genuine ? 'Đáng để thức dậy.' : 'Một báo động giả.'}`),
        });
      }
      if (groups.size > shown.length) {
        const rest = [...groups].slice(shown.length).flatMap(([, group]) => group);
        t.hop('siem', 'analyst', { status: rest.some((alert) => alert.genuine) ? 'delivered' : 'error', title: L(`and ${rest.length} more alerts`, `và ${rest.length} cảnh báo nữa`), detail: L('Soon nobody reads them any more.', 'Chẳng mấy chốc sẽ không còn ai đọc chúng nữa.') });
      }
    });

    const late = (attack: Attack) => (report.minutesToDetect[attack] ?? Infinity) > DEADLINE_MINUTES;
    const falseBy = (causes: Cause[]) => report.falseAlarms.filter((alert) => alert.causes.some((cause) => causes.includes(cause))).length;
    const percent = (value: number | undefined): Label => (value === undefined ? L('nothing rang', 'không chuông nào reo') : `${Math.round(value * 100)}%`);
    const minutes = (attack: Attack): Label => {
      const value = report.minutesToDetect[attack];
      return value === undefined ? L('never', 'không bao giờ') : L(`${Number(value.toFixed(1))} min`, `${Number(value.toFixed(1))} phút`);
    };
    const summary: StatePanel = {
      id: 'grade',
      nodeId: 'analyst',
      title: L('How the rules did', 'Các quy tắc làm tốt tới đâu'),
      rows: [
        { label: L('alerts', 'số cảnh báo'), value: String(report.alerts.length) },
        { label: L('precision (alerts that were real)', 'precision (cảnh báo là thật)'), value: percent(report.precision) },
        { label: L('recall (attacks noticed)', 'recall (đòn tấn công được phát hiện)'), value: percent(report.recall) },
        { label: L('brute force noticed after', 'phát hiện dò mật khẩu sau'), value: minutes('brute-force') },
        { label: L('spray noticed after', 'phát hiện rải mật khẩu sau'), value: minutes('spray') },
      ],
    };
    const ok = !late('brute-force') && !late('spray') && report.falseAlarms.length === 0;
    t.phase(L('Monday, nine o\'clock', 'Chín giờ sáng thứ Hai'));
    t.local('analyst', {
      status: ok ? 'success' : 'error',
      title: ok ? L('Both attacks, nothing else', 'Đủ cả hai đòn tấn công, không thừa gì') : L('The rules need more work', 'Các quy tắc cần chỉnh thêm'),
      detail: L('Precision and recall pull in opposite directions: a lower threshold hears more and cries wolf more often.', 'Precision và recall kéo về hai hướng ngược nhau: ngưỡng thấp hơn thì nghe được nhiều hơn và cũng báo nhầm nhiều hơn.'),
      state: [summary],
    });
    return t.build(
      {
        ok,
        code: ok ? 'tuned' : 'not-yet',
        summary: L(
          `Attacks noticed in time: ${[late('brute-force'), late('spray')].filter((value) => !value).length} of 2. False alarms: ${report.falseAlarms.length}.`,
          `Đòn tấn công được phát hiện kịp thời: ${[late('brute-force'), late('spray')].filter((value) => !value).length}/2. Báo động giả: ${report.falseAlarms.length}.`,
        ),
      },
      {
        brute: report.minutesToDetect['brute-force'] ?? -1,
        spray: report.minutesToDetect.spray ?? -1,
        'false-people': falseBy(['office', 'home']),
        'false-job': falseBy(['broken-job']),
        alerts: report.alerts.length,
        recall: report.recall,
        ...(report.precision === undefined ? {} : { precision: report.precision }),
      },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const num = (id: string) => Number(trace.facts?.[id] ?? 0);
    const noticed = (id: 'brute' | 'spray', label: LocalizedText): LabCheckResult => {
      const minutes = num(id);
      return {
        id,
        label,
        passed: minutes >= 0 && minutes <= DEADLINE_MINUTES,
        detail: minutes < 0 ? L('it never rang', 'chuông không hề reo') : L(`after ${Number(minutes.toFixed(1))} min`, `sau ${Number(minutes.toFixed(1))} phút`),
      };
    };
    const quiet = (id: string, label: LocalizedText): LabCheckResult => ({ id, label, passed: num(id) === 0, detail: L(`false alarms: ${num(id)}`, `báo động giả: ${num(id)}`) });
    return [
      noticed('brute', L(`The brute force rings within ${DEADLINE_MINUTES} minutes`, `Đợt dò mật khẩu làm chuông reo trong ${DEADLINE_MINUTES} phút`)),
      noticed('spray', L(`The password spray rings within ${DEADLINE_MINUTES} minutes`, `Đợt rải mật khẩu làm chuông reo trong ${DEADLINE_MINUTES} phút`)),
      quiet('false-people', L('Colleagues who mistype do not ring', 'Đồng nghiệp gõ nhầm không làm chuông reo')),
      quiet('false-job', L('The broken backup job does not ring', 'Job sao lưu bị hỏng không làm chuông reo')),
    ];
  },
};
