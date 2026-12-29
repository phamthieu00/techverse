# Viết nội dung cho một domain

Một domain là một package trong `domains/<id>` export đúng một `DomainManifest`. Nền tảng không bao giờ import một domain theo tên, ngoại trừ trong `apps/web/src/registry.ts`, nên thêm hay mở rộng một vùng lãnh thổ không đụng tới mã dùng chung.

## Thêm một hòn đảo

```sh
pnpm new:domain robotics
```

Lệnh này tạo `domains/robotics/package.json`, `src/index.ts` và một `src/manifest.ts` tối giản nhưng đã hợp lệ: một khu vực với một toà nhà dự kiến, được vẽ bằng một khối duy nhất trên một hòn đảo nhỏ. File đã tồn tại không bao giờ bị ghi đè. Sau đó:

1. Thay mọi chỗ `TODO` trong manifest. Chuỗi tiếng Việt phải là bản dịch thật.
2. Thêm `"@techverse/domain-robotics": "workspace:*"` vào `apps/web/package.json` rồi chạy `pnpm install`.
3. Import manifest trong `apps/web/src/registry.ts` và thêm vào `DOMAINS`.
4. Chọn một chỗ trống trên bản đồ thế giới (`map: { x, y }`; xem các manifest khác) và vẽ hòn đảo bằng bộ chi tiết isometric (`scene.base` và `scene.parts`).
5. Thêm `links` tới các domain liên quan; mỗi link trở thành một cây cầu có thẻ giải thích.
6. Thêm `src/content.test.ts` chạy `auditDomainContent(manifest)` và mong đợi không có vấn đề nào (chép từ một domain khác).

Giờ `pnpm test` sẽ kiểm tra registry có cả hòn đảo mới.

## Vẽ hòn đảo

`scene.base` định nghĩa khối đất: bán kính, các thuỳ của đường bờ, độ kéo giãn, kiểu `rock` hay `cloud`, và màu sắc. `scene.parts` là danh sách chi tiết trong bộ (`box`, `cylinder`, `mast`, `dish`, `tree`, `rock`, `stack`, `crane`, `chimney`, `beacon`, `orb`, `lattice`, `cloud`, `ground`, `cable`, `flag`) theo toạ độ lưới. Các chi tiết có chung `site` tạo thành một toà nhà: chúng được làm nổi bật cùng nhau, bước vào cùng nhau, và toà nhà trỏ tới site đó. Phần trang trí không có site và không bao giờ bấm được. Xem `packages/domain-contracts/src/scene.ts` để biết mọi trường.

Hãy nhắm tới một hình khối nhìn qua là biết domain là gì: cột ăng-ten và chảo cho Mạng, một toà thành có lỗ châu mai cho Linux, cần cẩu và container cho DevOps. Tránh các hòn đảo chỉ có emoji hay biểu tượng.

## Thêm một toà nhà và các bài học

Toà nhà dự kiến: `status: 'planned'`, một danh mục `topics` và `units: []`. Nó hiện trên bản đồ như một công trường.

Toà nhà mở: `status: 'open'`, metadata bài học trong `units`, và một hàm tải lười trả về nội dung:

```ts
{
  id: 'process-hall',
  site: 'process-hall',
  status: 'open',
  // name, summary, topics …
  load: () => import('./buildings/process-hall').then((m) => m.content),
  units: [
    unit('process-hall', 'process-primer', 'theory', 8, L('Processes and signals', 'Tiến trình và tín hiệu'), L('…', '…')),
    unit('process-hall', 'process-lifecycle', 'visualization', 7, L('The life of a process', 'Vòng đời của một tiến trình'), L('…', '…')),
  ],
}
```

Id bài học có dạng `domain.building.slug`. API lưu các id này, nên không bao giờ đổi tên sau khi đã phát hành.

Module được tải export `content: BuildingContent`, một map từ id bài học tới `UnitContent`.

## Lý thuyết

Mỗi ngôn ngữ một file bài học, tải khi cần:

```ts
theoryUnit({
  en: () => import('./lessons/process-primer.en'),
  vi: () => import('./lessons/process-primer.vi'),
})
```

Một bài học là danh sách khối có kiểu (`heading`, `p`, `list`, `callout`, `terms`, `code`, `table`, `stack`, `bitfield`, `sequence`) cùng một phần `check` gồm các câu hỏi trắc nghiệm. Đoạn văn hỗ trợ `code` và **chữ đậm** nội dòng. Hai ngôn ngữ phải có cùng cấu trúc khối; nếu không, bước kiểm tra nội dung sẽ thất bại.

## Trực quan

```ts
{
  kind: 'visualization',
  intro: L('…', '…'),
  view: 'ladder',            // hoặc 'topology' (mặc định)
  scenarios: [
    { id: 'graceful', label: L('SIGTERM', 'SIGTERM'), build: () => lifecycle('term') },
    { id: 'forced', label: L('SIGKILL', 'SIGKILL'), build: () => lifecycle('kill') },
  ],
}
```

`build()` trả về một `Trace` và phải tất định: bước kiểm tra dựng mỗi kịch bản hai lần rồi so sánh kết quả. Dùng `traceBuilder()`:

```ts
const t = traceBuilder({ id: 'lifecycle', title, nodes, links, lanes: ['shell', 'server'] });
t.phase(L('Start', 'Khởi động'));
t.local('shell', { title: L('fork()', 'fork()'), detail: L('…', '…') });
t.hop('shell', 'server', { title: L('SIGTERM', 'SIGTERM'), detail: L('…', '…'), packet });
return t.build({ ok: true, summary: L('…', '…'), code: 'exited' });
```

Một hop cần có đường nối giữa hai nút của nó; sai sót sẽ ném lỗi ngay. Dùng `wait` cho thời gian chờ (một bộ định thời) và `duration` cho độ dài của một bước trên đồng hồ mô phỏng. Gắn các bảng `state` để cho thấy điều gì đã thay đổi bên trong một nút.

## Thực hành

Một `LabDefinition` khai báo các `params` (toggle, select, number, text, table), một hàm `simulate(config)` tất định trả về trace, và `evaluate(trace, config)` trả về danh sách kết quả mong đợi. Hãy đánh giá điều đã thực sự xảy ra trong trace (`outcome.code` và `facts`), đừng chỉ nhìn vào cấu hình. Cấu hình mặc định phải chạy được, và bước kiểm tra xác nhận nó tất định. Cấu hình đã lưu được làm sạch theo `params` trước khi tới `simulate`.

## Thử thách

Một `ChallengeDefinition` gồm `brief`, `objective`, một trace `symptom()` đang thất bại, các `diagnostics` có `run()` tính đầu ra từ kịch bản đang hỏng, các `hints` theo từng mức, các `fixes` ứng viên, `attempt(fixId)` áp dụng một cách sửa rồi mô phỏng lại, và một `solution`.

- Lệnh chẩn đoán phải được tính toán, không bao giờ là văn bản soạn sẵn để lộ đáp án.
- Hãy đưa vào những cách sửa sai nhưng hợp lý, mỗi cách kèm phản hồi giải thích vì sao nó không hiệu quả.
- Phải có ít nhất một cách sửa giải được thử thách. Bước kiểm tra xác nhận điều này, và xác nhận `solved` khớp với kết quả của trace.

## Bài có giao diện riêng

Khi không màn hình dùng chung nào phù hợp, một bài có thể mang theo component React riêng: `{ kind: 'custom', component: HackerRoom }`. Nó vẫn giữ chỗ của mình trong các nhóm lý thuyết, trực quan, thực hành và thử thách của toà nhà; chỉ nội dung là tuỳ biến. Component nhận:

- `unit`, metadata của bài;
- `reducedMotion`, bắt buộc phải tôn trọng, vì ở đây không có trình phát dùng chung làm việc đó thay;
- `onComplete(result?)`, gọi khi bài đã xong. Một thử thách truyền vào `{ score, hintsUsed, attempts }`; không có kết quả thì được tính là giải đúng ngay lần đầu.

Hãy tải lười component cùng phần còn lại của toà nhà, để bản đồ không phải gánh nó. Bước kiểm tra nội dung không nhìn được vào bên trong một bài tuỳ biến, nên bạn phải tự viết test cho nó, kể cả phần hai ngôn ngữ. Các nhiệm vụ của Phòng Hacker (`domains/hacking/src/buildings/hacker-room`) và các bài lab của Boong Thực Hành (`domains/devops/src/buildings/ops-bench`) là những ví dụ hoàn chỉnh.

Nếu component của bạn cần thêm không gian, hãy dùng `useFullscreen` và `FullscreenButton` từ `@techverse/ui`: gắn `frame` vào phần tử cần phóng to, và cho phần tử đó class `tv-full` khi `full` là true.

Nếu bài là một bàn thí nghiệm có thứ đang chạy và người học vặn các núm, hãy bắt đầu từ `domains/ai/src/bench` trên đảo AI: mô tả công việc thành một `Task` với các mục tiêu về trạng thái, và dùng `useTask` cùng `BenchRoom` cho tiến độ, gợi ý, điểm số và bố cục. Xem [các bàn thí nghiệm AI](architecture.md#các-bàn-thí-nghiệm-ai).

Nếu bài là làm việc trên terminal, hãy bắt đầu từ `PracticeRoom` trong `@techverse/practice-room`. Package này có sẵn shell, căn phòng 3D, danh sách mục tiêu kèm gợi ý và điểm số, và việc phát lại sau khi tải lại trang; bạn viết các lệnh thuộc chủ đề của mình và các nhiệm vụ. Xem [phòng thực hành](architecture.md#phòng-thực-hành) để biết phần nào đặt ở đâu.

## Văn bản và bản dịch

Mọi chuỗi người học đọc là một `LocalizedText` tạo bằng `L(en, vi)`. Dùng `same('…')` cho văn bản giống nhau ở cả hai ngôn ngữ (lệnh, tên giao thức, địa chỉ). Thiếu bản dịch là lỗi kiểu với `LocalizedText`, và registry cùng bước kiểm tra nội dung từ chối chuỗi rỗng. Viết tiếng Việt như một người viết tài liệu kỹ thuật bản ngữ. Giữ thuật ngữ tiếng Anh chuẩn ở những chỗ kỹ sư Việt Nam vẫn dùng (packet, handshake, container), và giải thích chúng ở lần xuất hiện đầu tiên.

Các nhãn ngắn bên trong một trace (`caption` của nút, `label` của liên kết, cột và dòng của bảng trạng thái) nhận một chuỗi thuần hoặc một `LocalizedText`. Dùng chuỗi thuần cho những gì đọc giống nhau ở mọi ngôn ngữ, như địa chỉ hay lệnh, và `L(en, vi)` cho những từ mà con người sẽ dịch. Bảng trạng thái có mỗi dòng đúng một ô được hiển thị như đầu ra của terminal, giữ nguyên khoảng trắng và chữ hoa, chữ thường.

`code` và **chữ đậm** nội dòng dùng được trong đoạn văn, tiêu đề bước, tiêu đề bảng trạng thái, nhãn của bài thực hành và các lựa chọn của thử thách. Tên toà nhà và bài học, phần tóm tắt, nhãn kịch bản, nhãn và chú thích của nút, nhãn liên kết và tên giai đoạn được in dưới dạng chữ thuần, và bước kiểm tra nội dung sẽ từ chối dấu định dạng ở đó.

## Nhiệm vụ

Một nhiệm vụ (`missions/src/index.ts`) là danh sách các bước; mỗi bước nêu một domain và các bài học cần hoàn thành. Registry kiểm tra mọi bài học đều tồn tại và thuộc đúng domain của bước đó. Lộ trình của nhiệm vụ được vẽ qua các cây cầu trên bản đồ.
