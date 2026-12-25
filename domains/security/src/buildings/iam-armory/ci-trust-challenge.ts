import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts } from '../../text';
import { DEPLOY_ROLE, STS_AUDIENCE, trustDocument, trusts, type TrustPolicy } from './federation';
import { LOOSE } from './federation-scenarios';

/**
 * Challenge: a role trusts CI tokens whose subject matches
 * `repo:shop-example*`. A stranger registered an organization whose name
 * starts the same way and assumed the role. The repair has to keep two real
 * deploy jobs working, one of which has a subject with immutable ids.
 */

type FixId = 'max-session' | 'org-slash' | 'org-both' | 'main-branch' | 'exact';

interface Job {
  id: string;
  time: string;
  sub: string;
  sourceIp: string;
  /** Should this job be able to deploy to production? */
  legitimate: boolean;
  title: LocalizedText;
}

const JOBS: Job[] = [
  { id: 'orders', time: '09:14:07', sub: 'repo:shop-example/orders-app:environment:production', sourceIp: '198.51.100.21', legitimate: true, title: L('orders-app deploys', 'orders-app deploy') },
  { id: 'payments', time: '11:40:52', sub: 'repo:shop-example@8812034/payments-app@991204417:environment:production', sourceIp: '198.51.100.38', legitimate: true, title: L('payments-app deploys', 'payments-app deploy') },
  { id: 'pull-request', time: '14:22:30', sub: 'repo:shop-example/orders-app:pull_request', sourceIp: '198.51.100.90', legitimate: false, title: L('An unreviewed pull request', 'Một pull request chưa được review') },
  { id: 'hackday', time: '16:05:11', sub: 'repo:shop-example/hackday-2024:ref:refs/heads/main', sourceIp: '198.51.100.77', legitimate: false, title: L('A forgotten hack-day repository', 'Một repository hack-day bị bỏ quên') },
  { id: 'stranger', time: '03:12:44', sub: 'repo:shop-example-labs/ci-probe:ref:refs/heads/main', sourceIp: '203.0.113.150', legitimate: false, title: L("A stranger's repository", 'Repository của người lạ') },
];

const POLICIES: Record<FixId, TrustPolicy> = {
  'max-session': LOOSE,
  'org-slash': { aud: STS_AUDIENCE, operator: 'StringLike', sub: ['repo:shop-example/*'] },
  'org-both': { aud: STS_AUDIENCE, operator: 'StringLike', sub: ['repo:shop-example/*', 'repo:shop-example@8812034/*'] },
  'main-branch': { aud: STS_AUDIENCE, operator: 'StringEquals', sub: ['repo:shop-example/orders-app:ref:refs/heads/main', 'repo:shop-example@8812034/payments-app@991204417:ref:refs/heads/main'] },
  exact: { aud: STS_AUDIENCE, operator: 'StringEquals', sub: JOBS.filter((job) => job.legitimate).map((job) => job.sub) },
};

function traceOf(policy: TrustPolicy, id: string): Trace {
  const t = traceBuilder({
    id,
    title: L('Who may assume deploy-production?', 'Ai được assume deploy-production?'),
    nodes: [
      { id: 'jobs', kind: 'process', label: L('CI jobs', 'Các job CI'), caption: 'token.actions.githubusercontent.com', position: { x: 0, y: 100 } },
      { id: 'sts', kind: 'service', label: same('AWS STS'), caption: 'deploy-production', position: { x: 360, y: 100 } },
    ],
    links: [{ id: 'jobs-sts', a: 'jobs', b: 'sts', label: 'AssumeRoleWithWebIdentity' }],
    lanes: ['jobs', 'sts'],
  });
  const results = JOBS.map((job) => ({ job, accepted: trusts(policy, { aud: STS_AUDIENCE, sub: job.sub }) }));
  for (const { job, accepted } of results) {
    t.hop('jobs', 'sts', {
      status: accepted === job.legitimate ? (accepted ? 'success' : 'dropped') : 'error',
      title: job.title,
      detail: accepted
        ? job.legitimate
          ? L('The subject matches and the job gets credentials for one hour.', 'Subject khớp và job nhận thông tin xác thực trong một giờ.')
          : L('The subject matches. This job now holds the permissions of the production deploy role.', 'Subject khớp. Job này giờ nắm quyền của role deploy production.')
        : job.legitimate
          ? L('`AccessDenied`: a deploy that should work is refused.', '`AccessDenied`: một lần deploy đáng lẽ phải chạy lại bị từ chối.')
          : L('`AccessDenied`: Not authorized to perform sts:AssumeRoleWithWebIdentity.', '`AccessDenied`: Not authorized to perform sts:AssumeRoleWithWebIdentity.'),
      state: [facts(`job-${job.id}`, 'sts', L('Condition', 'Điều kiện'), [['sub', job.sub], [policy.operator, policy.sub.join('\n')], [L('match', 'khớp'), String(accepted), true]])],
    });
  }
  const intruders = results.filter((r) => r.accepted && !r.job.legitimate).map((r) => r.job.id);
  const broken = results.filter((r) => !r.accepted && r.job.legitimate).map((r) => r.job.id);
  const ok = intruders.length === 0 && broken.length === 0;
  return t.build(
    { ok, code: ok ? 'closed' : intruders.length > 0 ? 'open' : 'deploys-broken', summary: ok ? L('Two jobs can deploy, everyone else is refused.', 'Hai job deploy được, mọi bên khác bị từ chối.') : intruders.length > 0 ? L('At least one job that must not deploy still gets production credentials.', 'Ít nhất một job không được phép deploy vẫn lấy được thông tin xác thực của production.') : L('Nobody gets in who should not, but the real deploys fail.', 'Không ai lọt vào trái phép, nhưng các lần deploy thật lại hỏng.') },
    { intruders: intruders.join(','), broken: broken.join(',') },
  );
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'max-session': L('Four minutes were enough, and the stranger can simply ask again. The lifetime limits stolen credentials; these are issued to the wrong party on request.', 'Bốn phút đã là đủ, và người lạ chỉ cần xin lại. Thời hạn giới hạn thông tin xác thực bị đánh cắp; còn ở đây chúng được cấp cho nhầm bên ngay khi được hỏi.'),
  'org-slash': L('The slash shuts out `shop-example-labs`. It also shuts out payments-app: its subject has ids in it (`shop-example@8812034/…`). And any repository of the organization, or any pull request, can still deploy to production.', 'Dấu gạch chéo chặn được `shop-example-labs`. Nó cũng chặn luôn payments-app: subject của nó có kèm id (`shop-example@8812034/…`). Và bất kỳ repository nào của tổ chức, hay bất kỳ pull request nào, vẫn deploy lên production được.'),
  'org-both': L('The stranger is out and both deploys work, but the role still trusts everything in the organization. The hack-day repository, which a dozen former interns can push to, and a pull request nobody has reviewed both get production credentials.', 'Người lạ đã ở ngoài và cả hai lần deploy đều chạy, nhưng role vẫn tin mọi thứ trong tổ chức. Repository hack-day mà cả chục thực tập sinh cũ còn push được, và một pull request chưa ai review, đều lấy được thông tin xác thực của production.'),
  'main-branch': L('Look at the subjects of the real deploys. A job that names an environment gets `environment:production` in its subject **instead of** the branch, so this pattern matches neither of them.', 'Hãy xem subject của các lần deploy thật. Job nào khai báo environment thì trong subject có `environment:production` **thay cho** branch, nên mẫu này không khớp cái nào cả.'),
  exact: L('Right. Two complete subjects, compared for equality. The protection of the environment `production` now decides who may deploy, and a rename of the organization cannot be exploited for the repository whose subject holds ids.', 'Đúng. Hai subject đầy đủ, so sánh bằng nhau tuyệt đối. Giờ các quy tắc bảo vệ của environment `production` quyết định ai được deploy, và với repository có id trong subject thì việc đổi tên tổ chức không thể bị lợi dụng.'),
};

const pad = (text: string, width: number) => text.padEnd(width);

export const ciTrustOpen: ChallengeDefinition = {
  brief: L(
    'At 03:12 the production site showed a strange banner for four minutes, until an integrity check restored the last known version. The deploy role has no stored keys: CI jobs exchange their OIDC token for credentials, and an audit praised exactly that. No secret has leaked, no laptop is missing, and nobody of the team was awake. The deploys of **orders-app** and **payments-app** have to keep working. payments-app was created in September 2026.',
    'Lúc 03:12, trang production hiện một banner lạ trong bốn phút, cho tới khi một bước kiểm tra toàn vẹn khôi phục phiên bản đúng gần nhất. Role deploy không có khoá lưu sẵn nào: job CI đổi OIDC token lấy thông tin xác thực, và một đợt kiểm toán còn khen đúng điểm đó. Không secret nào bị lộ, không laptop nào bị mất, và cả đội không ai thức lúc đó. Việc deploy của **orders-app** và **payments-app** phải tiếp tục chạy. payments-app được tạo vào tháng 9/2026.',
  ),
  objective: L('Only the production deploy jobs of the two applications can assume the role: no stranger, no other repository, no unreviewed pull request.', 'Chỉ job deploy production của hai ứng dụng assume được role: không người lạ, không repository khác, không pull request chưa review.'),
  symptom: () => traceOf(LOOSE, 'security-ci-trust-symptom'),
  diagnostics: [
    { id: 'trust-policy', label: L('The trust policy of the role', 'Trust policy của role'), command: "aws iam get-role --role-name deploy-production --query 'Role.AssumeRolePolicyDocument'", run: () => trustDocument(LOOSE) },
    { id: 'cloudtrail', label: L('Who assumed the role in the last day', 'Ai đã assume role trong ngày qua'), command: 'scripts/cloudtrail-assumes.sh deploy-production --since 24h', run: () => [`${pad('TIME', 10)}${pad('SOURCE IP', 16)}${pad('RESULT', 9)}SUBJECT`, ...[...JOBS].sort((x, y) => x.time.localeCompare(y.time)).map((job) => `${pad(job.time, 10)}${pad(job.sourceIp, 16)}${pad(trusts(LOOSE, { aud: STS_AUDIENCE, sub: job.sub }) ? 'ok' : 'denied', 9)}${job.sub}`)].join('\n') },
    { id: 'workflow', label: L('The deploy workflow of orders-app', 'Workflow deploy của orders-app'), command: "sed -n '/^jobs:/,$p' .github/workflows/deploy.yml", run: () => ['jobs:', '  deploy:', '    runs-on: ubuntu-latest', `    environment: ${JOBS[0]?.sub.split(':environment:')[1] ?? ''}`, '    permissions:', '      id-token: write', '      contents: read', '    steps:', '      - uses: actions/checkout@v5', '      - uses: aws-actions/configure-aws-credentials@v5', '        with:', `          role-to-assume: ${DEPLOY_ROLE}`, '          aws-region: eu-west-1', '      - run: ./deploy.sh'].join('\n') },
    { id: 'repos', label: L('Repositories and their subject format', 'Các repository và định dạng subject'), command: 'scripts/list-repos.sh shop-example --with-subject-prefix', run: () => [`${pad('REPOSITORY', 28)}SUBJECT PREFIX`, ...JOBS.filter((job) => !job.sub.includes('labs')).filter((job, index, all) => all.findIndex((other) => other.sub.split(':')[1] === job.sub.split(':')[1]) === index).map((job) => { const repo = job.sub.split(':')[1] ?? ''; return `${pad(repo.replace(/@\d+/g, ''), 28)}repo:${repo}:`; })].join('\n') },
    { id: 'env-rules', label: L('Who may use the environment production', 'Ai được dùng environment production'), command: 'gh api repos/shop-example/orders-app/environments/production', run: () => JSON.stringify({ name: 'production', protection_rules: [{ type: 'required_reviewers', reviewers: ['platform-team'] }, { type: 'branch_policy' }], deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, null, 2) },
  ],
  fixes: [
    { id: 'max-session', label: L('Cut the maximum session duration of the role from 12 hours to 1 hour', 'Giảm thời hạn phiên tối đa của role từ 12 giờ xuống 1 giờ') },
    { id: 'org-slash', label: L('Add the missing slash: `repo:shop-example/*`', 'Thêm dấu gạch chéo còn thiếu: `repo:shop-example/*`') },
    { id: 'org-both', label: L('Allow the organization in both formats: `repo:shop-example/*` and `repo:shop-example@8812034/*`', 'Cho phép tổ chức ở cả hai định dạng: `repo:shop-example/*` và `repo:shop-example@8812034/*`') },
    { id: 'main-branch', label: L('`StringEquals` on the main branch of both repositories', '`StringEquals` trên branch main của cả hai repository') },
    { id: 'exact', label: L('`StringEquals` on the full subject of both production jobs', '`StringEquals` trên subject đầy đủ của cả hai job production') },
  ],
  attempt(fixId) {
    const id = (Object.keys(POLICIES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(LOOSE, 'security-ci-trust-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(POLICIES[id], `security-ci-trust-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('The credentials were issued properly by STS, to somebody. Read the subject of each caller in CloudTrail slowly, up to the first slash.', 'Thông tin xác thực được STS cấp đúng quy trình, cho một ai đó. Hãy đọc chậm subject của từng bên gọi trong CloudTrail, tới dấu gạch chéo đầu tiên.'),
    L('Shutting out the stranger is half the task. Which other rows of that list should not be able to replace the production site?', 'Chặn người lạ mới là một nửa. Những dòng nào khác trong danh sách đó không nên có khả năng thay thế trang production?'),
    L('Compare the subjects of the two real deploys: one contains ids, neither contains a branch. A trust policy can hold a list of complete values.', 'So subject của hai lần deploy thật: một cái chứa id, không cái nào chứa branch. Trust policy có thể chứa một danh sách giá trị đầy đủ.'),
  ],
  solution: L(
    'The CI platform signs tokens for every repository of every customer, so the signature proves nothing about who you are dealing with. Only the `sub` condition does, and `repo:shop-example*` also matches `shop-example-labs`, an organization anybody could register. The repair lists the two complete subjects with `StringEquals`. Jobs that name an environment have that environment in the subject instead of the branch, so the rules of the environment (required reviewers, protected branches only) carry the rest of the protection. Repositories created after 15 July 2026 use a subject with owner and repository ids, which also closes the case where an organization is renamed and a stranger registers the old name. Afterwards: search all roles for `StringLike` on a subject, and alert on `AssumeRoleWithWebIdentity` with a subject you have never seen.',
    'Nền tảng CI ký token cho mọi repository của mọi khách hàng, nên chữ ký không chứng minh bạn đang làm việc với ai. Chỉ điều kiện `sub` làm được điều đó, mà `repo:shop-example*` lại khớp cả `shop-example-labs`, một tổ chức ai cũng đăng ký được. Bản sửa liệt kê hai subject đầy đủ với `StringEquals`. Job khai báo environment thì subject chứa environment thay cho branch, nên các quy tắc của environment (bắt buộc người duyệt, chỉ branch được bảo vệ) gánh phần bảo vệ còn lại. Repository tạo từ ngày 15/7/2026 dùng subject có id của chủ sở hữu và của repository, nhờ đó đóng luôn trường hợp tổ chức đổi tên rồi người lạ đăng ký lại tên cũ. Việc cần làm sau đó: tìm mọi role có `StringLike` trên subject, và cảnh báo khi có `AssumeRoleWithWebIdentity` với một subject chưa từng thấy.',
  ),
};
