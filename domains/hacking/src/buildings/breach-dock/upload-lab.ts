import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { CHECKS, codeInWebRoot, customerSeesOwnPicture, FOLDER, NAMES, runGauntlet, STORES, WEB_ROOT, type Check, type Delivery, type Naming, type Store, type UploadPolicy } from './uploads';

const CUSTOMER = '198.51.100.23';
const ATTACKER = '203.0.113.66';

const pick = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => options.find((option) => option === value) ?? fallback;

export function policyFrom(config: LabConfig): UploadPolicy {
  return { check: pick<Check>(CHECKS, config.check, 'content-type'), naming: pick<Naming>(NAMES, config.naming, 'original'), store: pick<Store>(STORES, config.store, 'webroot') };
}

const CHECK_LABEL: Record<Check, LocalizedText> = {
  'content-type': L('Trust the Content-Type header if it starts with image/', 'Tin header Content-Type nếu nó bắt đầu bằng image/'),
  'block-php': L('Refuse names that end in .php', 'Từ chối tên kết thúc bằng .php'),
  'allow-extension': L('Accept only names that end in .jpg, .jpeg or .png', 'Chỉ nhận tên kết thúc bằng .jpg, .jpeg hoặc .png'),
  magic: L('Look at the first bytes for a JPEG or PNG signature', 'Xem vài byte đầu có chữ ký JPEG hoặc PNG không'),
  decode: L('Decode the whole file as JPEG or PNG, and keep the original bytes', 'Giải mã toàn bộ file theo JPEG hoặc PNG, rồi giữ nguyên các byte gốc'),
  reencode: L('Decode it, then save a freshly encoded copy', 'Giải mã, rồi lưu một bản được mã hoá lại từ đầu'),
};

const NAMING_LABEL: Record<Naming, LocalizedText> = {
  original: L('Keep the name the visitor sent', 'Giữ tên mà khách gửi lên'),
  basename: L('Strip directories, keep the rest of the name', 'Bỏ phần thư mục, giữ phần tên còn lại'),
  random: L('Generate a random name, with an extension the server chooses', 'Sinh tên ngẫu nhiên, phần mở rộng do server chọn'),
};

const STORE_LABEL: Record<Store, LocalizedText> = {
  webroot: { en: `${FOLDER.webroot}, inside the web root`, vi: `${FOLDER.webroot}, bên trong web root` },
  media: { en: `${FOLDER.media}, outside the web root, sent by a download handler`, vi: `${FOLDER.media}, ngoài web root, trả về qua một handler tải file` },
};

const DELIVERY: Record<Delivery, { title: LocalizedText; detail: LocalizedText }> = {
  picture: { title: L('A picture comes back', 'Trả về một tấm ảnh'), detail: L('The browser shows an image, and nothing else happens.', 'Trình duyệt hiển thị ảnh, và không có gì khác xảy ra.') },
  'not-a-picture': { title: L('Something that is not a picture comes back', 'Trả về thứ không phải ảnh'), detail: L('The file is served, but no image library can read it. The form has become a free file host for strangers.', 'File được trả về, nhưng không thư viện ảnh nào đọc được. Form đã trở thành nơi chứa file miễn phí cho người lạ.') },
  'runs-on-server': { title: L('Apache runs the file as PHP', 'Apache chạy file như mã PHP'), detail: L('`AddHandler` matches `.php` anywhere among the extensions, so `avatar.php.jpg` counts as well. The visitor now runs code as the web server: this is how a web shell gets in.', '`AddHandler` khớp `.php` ở bất kỳ vị trí nào trong các phần mở rộng, nên `avatar.php.jpg` cũng tính. Giờ khách chạy được mã với quyền của web server: web shell lọt vào bằng đúng cách này.') },
  'runs-in-browser': { title: L('A script runs in the visitor\'s browser', 'Script chạy trong trình duyệt người xem'), detail: L('Opened by its own address, an SVG is a document, and its script runs with the origin of the club pages: cross-site scripting by way of a picture.', 'Khi mở trực tiếp bằng địa chỉ của nó, SVG là một tài liệu, và script bên trong chạy dưới origin của trang câu lạc bộ: cross-site scripting đi đường ảnh.') },
};

export const uploadGauntletLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Both customers see their own picture. Nothing anybody uploads runs, on the server or in a browser, and nothing is written outside the avatar folder or over somebody else\'s file.',
    'Cả hai khách hàng đều thấy ảnh của chính mình. Không thứ gì được upload chạy được, dù trên server hay trong trình duyệt, và không gì bị ghi ra ngoài thư mục avatar hay đè lên file của người khác.',
  ),
  brief: L(
    `The customer club of Paperboat is an older PHP application on Apache. Its avatar form accepts whatever claims to be an image. Six files arrive, two from customers and four from an authorised tester who plays the attacker; the code in them only prints a line that says it ran. Choose how the form decides what a picture is, what the file is **called** on disk, and **where** it is stored. Anything below \`${WEB_ROOT}\` is served by Apache, which also runs PHP there.`,
    `Câu lạc bộ khách hàng của Paperboat là một ứng dụng PHP cũ chạy trên Apache. Form ảnh đại diện nhận bất cứ thứ gì tự nhận là ảnh. Sáu file được gửi tới, hai từ khách hàng và bốn từ một người kiểm thử được phép, đóng vai kẻ tấn công; mã bên trong chỉ in ra một dòng báo rằng nó đã chạy. Hãy chọn cách form quyết định thế nào là ảnh, file được **đặt tên** gì trên đĩa, và được lưu **ở đâu**. Mọi thứ nằm dưới \`${WEB_ROOT}\` đều do Apache phục vụ, và Apache cũng chạy PHP ở đó.`,
  ),
  params: [
    { id: 'check', kind: 'select', label: L('Is it a picture?', 'Đây có phải ảnh không?'), help: L('What the form looks at before it accepts a file.', 'Form xem xét điều gì trước khi nhận file.'), options: CHECKS.map((value) => ({ value, label: CHECK_LABEL[value] })), default: 'content-type' },
    { id: 'naming', kind: 'select', label: L('Name on disk', 'Tên trên đĩa'), options: NAMES.map((value) => ({ value, label: NAMING_LABEL[value] })), default: 'original' },
    { id: 'store', kind: 'select', label: L('Stored in', 'Lưu tại'), options: STORES.map((value) => ({ value, label: STORE_LABEL[value] })), default: 'webroot' },
  ],
  simulate(config) {
    const policy = policyFrom(config);
    const gauntlet = runGauntlet(policy);
    const t = traceBuilder({
      id: 'hacking-upload-gauntlet',
      title: L('Six files at the avatar form', 'Sáu file trước form ảnh đại diện'),
      nodes: [
        { id: 'customer', kind: 'client', label: L('Customers', 'Khách hàng'), caption: CUSTOMER, position: { x: 0, y: 0 } },
        { id: 'attacker', kind: 'user', label: L('Tester as attacker', 'Người kiểm thử đóng vai kẻ tấn công'), caption: ATTACKER, position: { x: 0, y: 220 } },
        { id: 'form', kind: 'service', label: L('Avatar form', 'Form ảnh đại diện'), caption: 'POST /club/avatar', position: { x: 300, y: 110 } },
        { id: 'disk', kind: 'storage', label: L('Avatar folder', 'Thư mục avatar'), caption: FOLDER[policy.store], position: { x: 600, y: 110 } },
      ],
      links: [
        { id: 'customer-form', a: 'customer', b: 'form', label: 'HTTPS' },
        { id: 'attacker-form', a: 'attacker', b: 'form', label: 'HTTPS' },
        { id: 'form-disk', a: 'form', b: 'disk', label: L('write, read', 'ghi, đọc') },
      ],
    });

    for (const result of gauntlet.results) {
      const { file } = result;
      t.phase(same(file.name));
      t.hop(file.sender, 'form', {
        duration: 25,
        title: { en: `Upload ${file.name}`, vi: `Upload ${file.name}` },
        detail: file.about,
        packet: {
          id: `upload-${file.id}`,
          tone: 'http',
          summary: `POST /club/avatar (${file.name})`,
          layers: [{ name: 'multipart/form-data', summary: file.name, fields: [{ name: 'filename', value: file.name, note: L('Written by the client.', 'Do client ghi.') }, { name: 'Content-Type', value: file.declared, note: L('Also written by the client.', 'Cũng do client ghi.') }] }],
        },
      });
      if (!result.accepted || result.path === null) {
        t.local('form', { status: file.sender === 'customer' ? 'error' : 'success', title: L('Refused', 'Bị từ chối'), detail: CHECK_LABEL[policy.check] });
        continue;
      }
      const { path } = result;
      const harmed = result.outsideFolder || result.replaced !== null;
      t.hop('form', 'disk', {
        duration: 2,
        status: harmed ? 'error' : 'delivered',
        title: same(path),
        detail: result.outsideFolder
          ? L('The name contained `../`, so the file landed outside the avatar folder, where it can replace files of the site itself.', 'Tên file chứa `../`, nên file rơi ra ngoài thư mục avatar, nơi nó có thể đè lên file của chính trang web.')
          : result.replaced !== null
            ? L('A file with this name was there already. A customer\'s picture has just been replaced.', 'Đã có sẵn một file trùng tên. Ảnh của một khách hàng vừa bị thay mất.')
            : policy.check === 'reencode'
              ? L('Saved from the decoded pixels: comments, metadata and anything hidden in them are gone.', 'Được lưu lại từ các điểm ảnh đã giải mã: comment, metadata và mọi thứ giấu trong đó đều biến mất.')
              : L('Stored byte for byte as it came.', 'Được lưu nguyên từng byte như lúc gửi lên.'),
      });
      const delivery = DELIVERY[result.delivery ?? 'picture'];
      t.hop('disk', 'form', { duration: 2, status: result.delivery === 'picture' ? 'success' : 'error', title: delivery.title, detail: delivery.detail });
    }

    const accepted = gauntlet.results.filter((result) => result.accepted);
    const count = (delivery: Delivery) => accepted.filter((result) => result.delivery === delivery).length;
    const leftovers = codeInWebRoot(gauntlet);
    const own = ['holiday', 'logo'].filter((id) => customerSeesOwnPicture(gauntlet, id)).length;
    t.phase(L('Afterwards', 'Sau đó'));
    t.local('disk', {
      title: L('What is on disk now', 'Trên đĩa giờ có gì'),
      detail: L('Every file that was accepted, and whether PHP code is still inside it.', 'Mọi file đã được nhận, và bên trong còn mã PHP hay không.'),
      state: [
        {
          id: 'listing',
          nodeId: 'disk',
          title: L('Stored files', 'Các file đã lưu'),
          columns: [L('path', 'đường dẫn'), L('from', 'từ'), L('code inside', 'có mã bên trong')],
          rows: [...gauntlet.disk.values()].map((stored): Label[] => [stored.path, stored.source.name, stored.php ? L('yes', 'có') : L('no', 'không')]),
        },
      ],
    });

    const facts = {
      own,
      onServer: count('runs-on-server'),
      inBrowser: count('runs-in-browser'),
      notPictures: count('not-a-picture'),
      outside: accepted.filter((result) => result.outsideFolder).length,
      codeInWebRoot: leftovers.length,
    };
    const ok = own === 2 && facts.onServer + facts.inBrowser + facts.notPictures + facts.outside + facts.codeInWebRoot === 0;
    return t.build(
      {
        ok,
        code: ok ? 'only-pictures' : facts.onServer > 0 ? 'code-execution' : 'unsafe',
        summary: {
          en: `${accepted.length} of 6 accepted. Ran on the server: ${facts.onServer}. Ran in a browser: ${facts.inBrowser}. Customers with their own picture: ${own} of 2.`,
          vi: `Nhận ${accepted.length} trên 6 file. Chạy trên server: ${facts.onServer}. Chạy trong trình duyệt: ${facts.inBrowser}. Khách thấy đúng ảnh của mình: ${own} trên 2.`,
        },
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    const none = (id: string): Pick<LabCheckResult, 'passed' | 'detail'> => ({ passed: num(id) === 0, detail: { en: `${num(id)} file(s)`, vi: `${num(id)} file` } });
    return [
      { id: 'own', label: L('Both customers see their own picture', 'Cả hai khách hàng thấy đúng ảnh của mình'), passed: num('own') === 2, detail: { en: `${num('own')} of 2`, vi: `${num('own')} trên 2` } },
      { id: 'server', label: L('No upload runs on the server', 'Không file upload nào chạy trên server'), ...none('onServer') },
      { id: 'browser', label: L('No upload runs a script in a browser', 'Không file upload nào chạy script trong trình duyệt'), ...none('inBrowser') },
      { id: 'outside', label: L('Nothing is written outside the avatar folder', 'Không gì bị ghi ra ngoài thư mục avatar'), ...none('outside') },
      { id: 'pictures', label: L('Everything that comes back is a picture', 'Mọi thứ trả về đều là ảnh'), ...none('notPictures') },
      { id: 'leftovers', label: L('No file with PHP code in it lies inside the web root', 'Không file nào còn mã PHP nằm bên trong web root'), ...none('codeInWebRoot') },
    ];
  },
};
