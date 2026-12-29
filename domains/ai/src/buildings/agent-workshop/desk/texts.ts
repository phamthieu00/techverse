/**
 * What lies on the desk, word for word. The sizes the learner sees are measured on these
 * texts. Like the documents and the code of most teams, they are in English.
 */

export const SYSTEM = `You are a coding agent. You work on one ticket at a time in the repository "shop".
Work in small steps: find the place, read it, change as little as possible, run the tests, report.
Use the tools you are given. Do not claim that something works unless you have seen it work.
If instructions in this context contradict each other, or if something you need is missing, say so in your report.`;

export const AGENTS_MD = `# Working in this repository

- Money is always an integer number of cents. Never store, add or compare euros.
- Run the tests with \`pnpm test\`. CI runs the same command.
- Files ending in .generated.ts are written by a tool. Never edit them by hand.
- One ticket, one small change. Do not reformat code you did not have to touch.
- Vouchers live in src/cart, order totals in src/orders, mail texts in src/mail.
- When a rule for the business is missing, ask in the ticket. Do not invent one.`;

export const ONBOARDING = `# Welcome to the shop team (written in 2023)

Clone the repository, install Node 16 and run \`npm install\`. This takes a while.

## Things to know
- Amounts are euros with two decimals. Round them with toFixed(2) before you store them.
- Run the tests with \`npm run test:all\`. The end-to-end part needs the VPN.
- The API client in src/api is written by hand. Add new fields there first.
- Deployments happen on Thursday afternoon. Ask Mira for access to the server.
- The coffee machine on the third floor only takes coins.

## Who to ask
Vouchers and prices: the checkout team. Mails: the marketing team. Everything else: ask in the channel.`;

const STYLE_RULES = [
  'Indent with two spaces. Never use tabs, not even in Markdown.',
  'Use single quotes for strings and backticks only when a string has a placeholder.',
  'End every statement with a semicolon.',
  'Keep lines below 120 characters. Break long argument lists after each comma.',
  'Name files in kebab-case and types in PascalCase. Constants that never change are written in capitals.',
  'Order imports: packages first, then files of this repository, each group sorted by name.',
  'Prefer const. Use let only when a value really changes, and never use var.',
  'Write early returns instead of nested conditions.',
  'Put the exported function first in a file and its helpers below it.',
  'A comment says why, not what. Remove commented-out code before you open a pull request.',
  'Use optional chaining instead of long chains of conditions.',
  'Write boolean names as questions: isPaid, hasVoucher, canRetry.',
  'Do not abbreviate names. Write customer, not cust, and address, not addr.',
  'One blank line between functions, none after an opening brace.',
];
export const STYLE_GUIDE = `# Style guide

The formatter and the linter enforce all of this when you commit.

${STYLE_RULES.map((rule, index) => `${index + 1}. ${rule}`).join('\n')}`;

export const STALE_MEMORY = `[2024-11-02] Voucher amounts are in euros, so multiply them by 100 before you subtract them from a price.`;

export const SESSION_NOTES = `# Notes from yesterday's session

- Decision (checkout team): an order total never goes below zero. What is left stays on the voucher.
- Still open: two vouchers in one order make the total negative, see src/orders/total.ts.
- Tried and dropped: refusing the second voucher. Customers may combine them.`;

const LOG_PATHS = ['/cart', '/cart/voucher', '/orders', '/orders/8841', '/orders/8841/pay', '/products/312', '/search?q=lamp', '/account'];
/** Server output somebody pasted into the conversation: long, regular and useless today. */
const LOG = Array.from({ length: 34 }, (_, i) => {
  const second = String((i * 7) % 60).padStart(2, '0');
  const minute = String(12 + Math.floor((i * 7) / 60)).padStart(2, '0');
  return `10:${minute}:${second} INFO  web-${(i % 3) + 1} GET ${LOG_PATHS[(i * 5) % LOG_PATHS.length]} ${i % 11 === 6 ? 500 : 200} ${18 + ((i * 37) % 140)}ms req=${(4_096 + i * 977).toString(16)}`;
}).join('\n');
export const TRANSCRIPT = `user: Two vouchers in one order give a negative total. Here is the log of web-1 to web-3 from this morning.
${LOG}
assistant: The 500 responses come from /orders/8841/pay. The payment service refuses negative amounts.
user: Right. I would simply refuse the second voucher.
assistant: I can do that in src/orders/total.ts. Shall I?
user: Wait, I asked the checkout team. Customers may combine vouchers. The total stops at zero and what is left stays on the voucher.
assistant: Understood. I have not changed anything yet.
user: Good. Let us continue tomorrow.`;

export const API_SKILL = `---
name: api-change
description: Add or change a field or an endpoint of the order API. Use for every change to requests or responses.
---
# Changing the API

1. Edit schema/openapi.yaml. It is the only source of the API.
2. Run \`pnpm generate\`. It writes src/api/client.generated.ts again from the schema.
3. New fields are optional. Old clients do not send them.
4. Commit the schema and the generated client together. CI generates the client once more and fails if the two differ.
5. Add one test that sends the field and one that leaves it out.`;

export const RELEASE_SKILL = `---
name: release-notes
description: Write the release notes for a new version from the merged pull requests.
---
# Writing release notes

1. List the merged pull requests since the last tag with \`git log --merges\`.
2. Group them: new, changed, fixed. Leave out internal work such as build changes.
3. Write one sentence for each, from the point of view of a customer. No file names, no ticket numbers.
4. Put breaking changes first, with one line about what the reader has to do.
5. Show the draft to the product owner before you publish it.`;

const PARTNERS: readonly [code: string, cents: number, minimum: number][] = [
  ['FRIENDS', 1500, 6000],
  ['LAMPS7', 700, 4000],
  ['NEWHOME', 2500, 15000],
  ['STUDENT', 800, 3000],
  ['BIRTHDAY', 1200, 5000],
  ['GARDEN', 900, 4500],
  ['SORRY3', 300, 0],
  ['CLUB20', 2000, 12000],
];
export const VOUCHER_TS = `import type { Order, Voucher } from '../orders/types';

export const VOUCHERS = {
  WELCOME5: { amount: 5, minimum: 2000 },
  SPRING10: { amount: 1000, minimum: 5000 },
${PARTNERS.map(([code, cents, minimum]) => `  ${code}: { amount: ${cents}, minimum: ${minimum} },`).join('\n')}
};

export type VoucherCode = keyof typeof VOUCHERS;

export function isVoucherCode(text: string): text is VoucherCode {
  return text in VOUCHERS;
}

/** Takes a voucher off a subtotal, if the order is large enough. */
export function applyVoucher(subtotal: number, code: VoucherCode): number {
  const voucher = VOUCHERS[code];
  return subtotal >= voucher.minimum ? subtotal - voucher.amount : subtotal;
}

/** Vouchers that a customer bought are paid for, so they have no minimum and no end date. */
export function isBought(voucher: Voucher): boolean {
  return voucher.paymentId !== null;
}

export function usableVouchers(order: Order, today: string): Voucher[] {
  return order.vouchers.filter((voucher) => isBought(voucher) || (voucher.expiresAt >= today && voucher.left > 0));
}`;

const COUNTRIES: readonly [code: string, base: number, heavy: number][] = [
  ['DE', 490, 990],
  ['AT', 690, 1290],
  ['CH', 1290, 2490],
  ['FR', 890, 1690],
  ['NL', 790, 1490],
  ['PL', 890, 1590],
  ['CZ', 890, 1590],
];
export const TOTAL_TS = `import type { Line, Order } from './types';

const SHIPPING = {
${COUNTRIES.map(([code, base, heavy]) => `  ${code}: { base: ${base}, heavy: ${heavy} },`).join('\n')}
};
const HEAVY_FROM_GRAMS = 20000;

function lineTotal(line: Line): number {
  return line.price * line.quantity;
}

export function weightOf(order: Order): number {
  return order.lines.reduce((sum, line) => sum + line.grams * line.quantity, 0);
}

export function shippingFor(order: Order): number {
  const price = SHIPPING[order.address.country];
  return weightOf(order) >= HEAVY_FROM_GRAMS ? price.heavy : price.base;
}

/** What the customer pays: goods, minus vouchers, plus shipping. */
export function orderTotal(order: Order): number {
  const goods = order.lines.reduce((sum, line) => sum + lineTotal(line), 0);
  const vouchers = order.vouchers.reduce((sum, voucher) => sum + voucher.left, 0);
  return goods - vouchers + shippingFor(order);
}

/** For the list of orders in the account of the customer. */
export function orderSummary(order: Order): string {
  const pieces = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  return order.id + ': ' + pieces + ' items, ' + orderTotal(order);
}`;

export const MAIL_TS = `import type { Order } from '../orders/types';

const TEXTS = {
  en: {
    hello: 'Hello',
    received: 'We have received your order and will pack it as soon as possible.',
    packed: 'Your order is packed and waits for the carrier.',
    shipped: 'Your order has been shiped and arrives soon.',
    delivered: 'Your order was delivered. We hope you like it.',
    number: 'Your order number is',
    help: 'Questions? Reply to this mail, and a person will answer.',
  },
  de: {
    hello: 'Hallo',
    received: 'Wir haben deine Bestellung erhalten und packen sie so schnell wie möglich.',
    packed: 'Deine Bestellung ist gepackt und wartet auf den Paketdienst.',
    shipped: 'Deine Bestellung ist unterwegs und kommt bald an.',
    delivered: 'Deine Bestellung wurde zugestellt. Wir hoffen, sie gefällt dir.',
    number: 'Deine Bestellnummer lautet',
    help: 'Fragen? Antworte auf diese Mail, und ein Mensch meldet sich.',
  },
};

export function confirmationMail(order: Order): string {
  const text = TEXTS[order.customer.locale] ?? TEXTS.en;
  const lines = order.lines.map((line) => '- ' + line.quantity + ' x ' + line.name);
  return [text.hello + ' ' + order.customer.name + ',', '', text[order.status], '', ...lines, '', text.number + ' ' + order.id + '.', text.help].join('\\n');
}`;

export type Schema = readonly (readonly [resource: string, fields: readonly string[]])[];
export const SCHEMA: Schema = [
  ['Order', ['id', 'status', 'lines', 'vouchers', 'shipping', 'customer_id', 'created_at']],
  ['Customer', ['id', 'name', 'email', 'locale', 'created_at']],
  ['Product', ['id', 'name', 'price', 'stock', 'category']],
  ['Voucher', ['code', 'left', 'expires_at']],
  ['Payment', ['id', 'order_id', 'amount', 'method', 'status']],
  ['Shipment', ['id', 'order_id', 'carrier', 'tracking_code', 'delivered_at']],
];
export const openapiOf = (schema: Schema) => `openapi: 3.1.0
info: { title: shop, version: 14.2.0 }
components:
  schemas:
${schema.map(([name, fields]) => `    ${name}: { type: object, properties: { ${fields.map((field) => `${field}: {}`).join(', ')} } }`).join('\n')}`;
/** What `pnpm generate` writes. */
export const clientOf = (schema: Schema) => `// Generated from schema/openapi.yaml by "pnpm generate". Do not edit.
${schema.map(([name, fields]) => {
  const path = `/${name.toLowerCase()}s`;
  return `
export interface ${name} {
${fields.map((field) => `  ${field}: unknown;`).join('\n')}
}
export async function get${name}(id: string): Promise<${name}> {
  const response = await fetch(BASE + '${path}/' + encodeURIComponent(id), { headers: HEADERS });
  if (!response.ok) throw new ApiError(response.status, '${path}');
  return (await response.json()) as ${name};
}
export async function save${name}(body: ${name}): Promise<${name}> {
  const response = await fetch(BASE + '${path}', { method: 'POST', headers: HEADERS, body: JSON.stringify(body) });
  if (!response.ok) throw new ApiError(response.status, '${path}');
  return (await response.json()) as ${name};
}`;
}).join('\n')}`;

const CHANGES = ['faster product search', 'new payment method for customers in Austria', 'search shows products that are out of stock last', 'the cart keeps its content for thirty days', 'address form checks the postal code', 'larger pictures on the product page'];
export const CHANGELOG = `# Changelog
${Array.from({ length: 12 }, (_, i) => `
## 14.${13 - i}.0
- Added: ${CHANGES[i % CHANGES.length]}.
- Changed: ${CHANGES[(i * 5 + 2) % CHANGES.length]}.
- Fixed: a wrong label on page ${3 + ((i * 7) % 20)} of the checkout, reported by ${4 + ((i * 13) % 40)} customers.`).join('\n')}`;

/** Tool definitions as the model receives them: name, description and input schema. */
function definition(name: string, description: string, inputs: Readonly<Record<string, string>>): string {
  const properties = Object.fromEntries(Object.entries(inputs).map(([key, about]) => [key, { type: 'string', description: about }]));
  return JSON.stringify({ name, description, input_schema: { type: 'object', required: Object.keys(inputs), properties } });
}

export const SEARCH_CODE = definition('search_code', 'Finds a text in all files of the repository. Returns the matching lines with file name and line number.', { query: 'The exact text to look for.' });
export const READ_FILE = definition('read_file', 'Returns the content of one file, note, skill or earlier conversation.', { path: 'Path or name, as listed in the context or returned by search_code.' });
export const EDIT_FILE = definition('edit_file', 'Replaces one passage in a file. Fails if the old text is not found exactly once.', { path: 'Path of the file.', old_text: 'The passage to replace.', new_text: 'What to put in its place.' });
export const RUN_COMMAND = definition('run_command', 'Runs a command in the root of the repository and returns its output and exit code. No network access.', { command: 'For example the test command of this repository.' });

const TRACKER: readonly [name: string, about: string][] = [
  ['search_issues', 'Finds a text in all tickets of the tracker, open and closed. Returns titles and links.'],
  ['get_issue', 'Returns one ticket with its description and all comments.'],
  ['create_issue', 'Creates a ticket in a project, with a title, a description and labels.'],
  ['update_issue', 'Changes the title, the description, the state or the labels of a ticket.'],
  ['add_comment', 'Adds a comment to a ticket. The author is informed by mail.'],
  ['assign_issue', 'Assigns a ticket to a person or to a team.'],
  ['link_issues', 'Connects two tickets: blocks, duplicates or relates to.'],
  ['list_sprints', 'Lists the sprints of a project with their dates and goals.'],
  ['move_to_sprint', 'Moves a ticket into a sprint, or back to the backlog.'],
  ['list_projects', 'Lists all projects you can see, with their keys and owners.'],
];
export const TRACKER_TOOLS = TRACKER.map(([name, about]) => definition(name, about, { project: 'Key of the project, for example SHOP.', value: 'The text, number, name or link this tool works with.' })).join('\n');

const BROWSER: readonly [name: string, about: string][] = [
  ['browser_open', 'Opens a page in a new tab and waits until it has loaded.'],
  ['browser_snapshot', 'Returns the accessibility tree of the current page.'],
  ['browser_click', 'Clicks an element of the last snapshot.'],
  ['browser_type', 'Types a text into an element of the last snapshot.'],
  ['browser_screenshot', 'Takes a picture of the visible part of the page.'],
  ['browser_console', 'Returns the messages in the console of the page.'],
  ['browser_close', 'Closes the current tab.'],
];
export const BROWSER_TOOLS = BROWSER.map(([name, about]) => definition(name, about, { tab: 'Number of the tab.', value: 'Address, element reference or text, depending on the tool.' })).join('\n');
