import { L, type LocalizedText } from '@techverse/i18n';
import * as text from './texts';

/** Everything that can lie on the desk, and what an agent can learn from it. */

export type Group = 'tools' | 'rules' | 'skills' | 'memory' | 'files';
/** Also the order in which they stand in a request. */
export const GROUPS: readonly Group[] = ['tools', 'rules', 'skills', 'memory', 'files'];

/** Loaded with the first request, named in one line and opened when needed, or not mentioned at all. */
export type Spot = 'front' | 'pointer' | 'out';

export type FactKey = 'money' | 'tests' | 'api' | 'negative';
export interface Fact {
  key: FactKey;
  value: string;
  /** One sentence among many others. It is overlooked much earlier than a rule in a short file. */
  buried?: boolean;
}

export interface Item {
  id: string;
  group: Group;
  name: string;
  about: LocalizedText;
  /** The one line that stands in the context when the item is only named there. */
  pointer: string;
  text: string;
  facts?: readonly Fact[];
}

/** A rule of thumb for English text and code: four characters are about one token. */
export const tokensOf = (content: string) => Math.ceil(content.length / 4);

/** What is true in this shop. */
export const TRUTH: Readonly<Record<FactKey, string>> = {
  money: 'cents',
  tests: 'pnpm test',
  api: 'edit the schema, then pnpm generate',
  negative: 'stop at zero, the rest stays on the voucher',
};

export const ITEMS: readonly Item[] = [
  { id: 'search_code', group: 'tools', name: 'search_code', about: L('Finds a text in the repository.', 'Tìm một đoạn văn bản trong repository.'), pointer: 'search_code: finds a text in the repository', text: text.SEARCH_CODE },
  { id: 'read_file', group: 'tools', name: 'read_file', about: L('Opens a file, a note or a skill.', 'Mở một file, một ghi chú hoặc một skill.'), pointer: 'read_file: opens a file, note or skill', text: text.READ_FILE },
  { id: 'edit_file', group: 'tools', name: 'edit_file', about: L('Replaces a passage in a file.', 'Thay một đoạn trong file.'), pointer: 'edit_file: replaces a passage in a file', text: text.EDIT_FILE },
  { id: 'run_command', group: 'tools', name: 'run_command', about: L('Runs a command, such as the tests.', 'Chạy một lệnh, ví dụ lệnh test.'), pointer: 'run_command: runs a command in the repository', text: text.RUN_COMMAND },
  { id: 'tracker', group: 'tools', name: 'issue tracker (10 tools)', about: L('Search, create and change tickets.', 'Tìm, tạo và sửa ticket.'), pointer: 'issue tracker: 10 tools for tickets and sprints', text: text.TRACKER_TOOLS },
  { id: 'browser', group: 'tools', name: 'browser (7 tools)', about: L('Open pages, click, read the console.', 'Mở trang, nhấp chuột, đọc console.'), pointer: 'browser: 7 tools for opening and testing pages', text: text.BROWSER_TOOLS },
  {
    id: 'agents',
    group: 'rules',
    name: 'AGENTS.md',
    about: L('Six short rules for this repository, kept up to date by the team.', 'Sáu luật ngắn cho repository này, được nhóm cập nhật thường xuyên.'),
    pointer: 'AGENTS.md: rules for this repository (money, tests, generated files)',
    text: text.AGENTS_MD,
    facts: [
      { key: 'money', value: TRUTH.money },
      { key: 'tests', value: TRUTH.tests },
    ],
  },
  {
    id: 'onboarding',
    group: 'rules',
    name: 'onboarding.md',
    about: L('A welcome page for new colleagues, written in 2023.', 'Trang chào mừng đồng nghiệp mới, viết năm 2023.'),
    pointer: 'docs/onboarding.md: how to get started, amounts, tests, who to ask',
    text: text.ONBOARDING,
    facts: [
      { key: 'money', value: 'euros' },
      { key: 'tests', value: 'npm run test:all' },
      { key: 'api', value: 'edit the client by hand' },
    ],
  },
  { id: 'style', group: 'rules', name: 'style-guide.md', about: L('Fourteen rules of form. The formatter and the linter enforce them anyway.', 'Mười bốn quy tắc trình bày. Formatter và linter đằng nào cũng áp đặt chúng.'), pointer: 'docs/style-guide.md: formatting and naming', text: text.STYLE_GUIDE },
  { id: 'api-change', group: 'skills', name: 'skill: api-change', about: L('How to change the order API, step by step.', 'Cách thay đổi API đơn hàng, từng bước một.'), pointer: 'api-change: add or change a field or an endpoint of the order API', text: text.API_SKILL, facts: [{ key: 'api', value: TRUTH.api }] },
  { id: 'release-notes', group: 'skills', name: 'skill: release-notes', about: L('How to write release notes.', 'Cách viết ghi chú phát hành.'), pointer: 'release-notes: write the release notes for a new version', text: text.RELEASE_SKILL },
  { id: 'voucher-memory', group: 'memory', name: 'memory: voucher amounts', about: L('One line that an earlier run saved in 2024.', 'Một dòng do một lượt chạy trước lưu lại năm 2024.'), pointer: 'memory: voucher amounts and their unit', text: text.STALE_MEMORY, facts: [{ key: 'money', value: 'euros' }] },
  { id: 'notes', group: 'memory', name: 'session-notes.md', about: L('What yesterday’s session decided and left open, in three lines.', 'Những gì phiên hôm qua đã quyết định và còn bỏ ngỏ, trong ba dòng.'), pointer: 'session-notes.md: decisions about order totals and vouchers', text: text.SESSION_NOTES, facts: [{ key: 'negative', value: TRUTH.negative }] },
  { id: 'transcript', group: 'memory', name: 'yesterday’s conversation', about: L('The whole conversation, with a pasted server log.', 'Toàn bộ cuộc trò chuyện, kèm một đoạn log server được dán vào.'), pointer: 'conversation of yesterday: negative order totals', text: text.TRANSCRIPT, facts: [{ key: 'negative', value: TRUTH.negative, buried: true }] },
  { id: 'voucher', group: 'files', name: 'src/cart/voucher.ts', about: L('The vouchers and how they are taken off.', 'Các voucher và cách trừ chúng.'), pointer: 'src/cart/voucher.ts: vouchers', text: text.VOUCHER_TS },
  { id: 'total', group: 'files', name: 'src/orders/total.ts', about: L('What an order costs in the end.', 'Số tiền cuối cùng của một đơn hàng.'), pointer: 'src/orders/total.ts: order total', text: text.TOTAL_TS },
  { id: 'mail', group: 'files', name: 'src/mail/confirmation.ts', about: L('The confirmation mail.', 'Email xác nhận.'), pointer: 'src/mail/confirmation.ts: confirmation mail', text: text.MAIL_TS },
  { id: 'openapi', group: 'files', name: 'schema/openapi.yaml', about: L('The definition of the API.', 'Định nghĩa của API.'), pointer: 'schema/openapi.yaml: API definition', text: text.openapiOf(text.SCHEMA) },
  { id: 'client', group: 'files', name: 'src/api/client.generated.ts', about: L('The API client, written by a generator.', 'API client, do một công cụ sinh ra.'), pointer: 'src/api/client.generated.ts: API client', text: text.clientOf(text.SCHEMA) },
  { id: 'changelog', group: 'files', name: 'CHANGELOG.md', about: L('The last twelve versions.', 'Mười hai phiên bản gần nhất.'), pointer: 'CHANGELOG.md: history of versions', text: text.CHANGELOG },
];

export function itemOf(id: string): Item {
  const item = ITEMS.find((entry) => entry.id === id);
  if (!item) throw new Error(`unknown item ${id}`);
  return item;
}

export type Placement = Readonly<Record<string, Spot>>;

/** Every item somebody once found useful, all of it loaded for every ticket. */
const CROWDED = ['search_code', 'read_file', 'edit_file', 'run_command', 'tracker', 'browser', 'agents', 'onboarding', 'style', 'release-notes', 'voucher-memory', 'transcript'];
export const START_PLACEMENT: Placement = Object.fromEntries(ITEMS.map((item) => [item.id, CROWDED.includes(item.id) ? 'front' : 'out']));
