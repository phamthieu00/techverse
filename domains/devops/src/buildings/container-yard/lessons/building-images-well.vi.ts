import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Thế nào là một image tốt' },
    {
      type: 'p',
      text: 'Bạn đã biết layer và build cache hoạt động ra sao, và biết multi-stage build bỏ trình biên dịch lại phía sau. Bài này nói về bản build mà bạn dám bảo vệ khi review: nhỏ, build lại nhanh trên một runner chưa từng thấy dự án, không chứa secret, chạy được trên mọi loại CPU trong cluster, và truy được về đúng một commit. Phần lớn tính năng dưới đây thuộc về BuildKit, builder mặc định của Docker Engine từ bản 23.0. Dòng đầu của Dockerfile, `# syntax=docker/dockerfile:1`, giúp mọi builder dùng BuildKit tải về phiên bản cú pháp hiểu được chúng.',
    },
    { type: 'heading', text: 'Secret: xoá rồi không có nghĩa là hết' },
    {
      type: 'p',
      text: 'Lúc build thường cần một thông tin xác thực: token cho registry riêng, khoá SSH cho một dependency lấy từ Git. Cách dễ nghĩ tới nhất là chép file vào rồi xoá đi. Nhưng layer chỉ ghi lại thay đổi. Việc xoá trở thành một dấu nhỏ trong layer mới, còn layer bên dưới vẫn giữ nguyên file. `docker run` không cho thấy nó, nhưng ai có quyền pull cũng tải riêng được layer đó về và mở ra như một file tar.',
    },
    {
      type: 'table',
      head: ['Token đi vào bằng cách nào', 'Nó còn lại ở đâu'],
      rows: [
        ['`COPY .npmrc` … `RUN rm .npmrc`', 'Trong layer của lệnh COPY, mãi mãi'],
        ['`ENV NPM_TOKEN=…`', 'Trong config của image, và trong biến môi trường của mọi container'],
        ['`ARG NPM_TOKEN` ở stage cuối', 'Trong lịch sử image: `docker history --no-trunc` in nó ra cùng các lệnh RUN có thể dùng nó'],
        ['Một trong các cách trên, ở stage trước đó', 'Không có trong image. Có trong layer của stage ấy, và vì vậy có trong registry cache xuất với `mode=max`'],
        ['`RUN --mount=type=secret`', 'Không ở đâu cả: điểm mount không thuộc về layer'],
      ],
    },
    {
      type: 'p',
      text: 'Với **secret mount**, client trao giá trị cho BuildKit chỉ trong một lệnh RUN: `docker buildx build --secret id=npmrc,src=$HOME/.npmrc .` Nó hiện ra dưới dạng file, mặc định ở `/run/secrets/<id>`, hoặc dưới dạng biến khi có `env=TÊN`. Có hai chi tiết cần biết: nếu không có `required=true` thì thiếu secret không bị coi là lỗi, lệnh cứ chạy mà không có nó. Và nội dung secret không thuộc cache key, nên token mới không làm bước đó chạy lại.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Nếu lỡ push một secret',
      text: 'Thu hồi nó trước tiên. Xoá tag, hay cả repository, cũng không với tới các bản sao trên laptop, node và mirror. Sau đó mới dọn Dockerfile và kiểm tra `.dockerignore`: một lệnh `COPY . .` bình thường mang theo mọi file `.env`, `.npmrc` và cả thư mục `.git`, trừ khi file này giữ chúng ngoài build context.',
    },
    { type: 'heading', text: 'Hai loại cache, giúp vào những ngày khác nhau' },
    {
      type: 'p',
      text: '**Layer cache** là được hết hoặc mất hết: chỉ một dòng đổi trong lockfile là `npm ci` bắt đầu lại từ số không. **Cache mount** là một thư mục sống qua nhiều lần build và được mount trong lúc lệnh chạy: `--mount=type=cache,target=/root/.npm`. Bước đó vẫn chạy lại, nhưng 900 trên 901 gói đã có sẵn trên đĩa. Thư mục này không bao giờ nằm trong image. Chỉ nên coi nó là một gợi ý, vì builder có thể dọn sạch nó bất cứ lúc nào. Trình quản lý gói nào không chia sẻ được thư mục của mình thì cần `sharing=locked`, ví dụ apt. CI runner được tạo mới cho từng job thì khởi đầu không có cả hai. Layer cache phải được xuất ra rồi mang về; còn cache mount ở lại trên máy cũ.',
    },
    {
      type: 'code',
      title: 'Layer cache sống lâu hơn runner',
      code: [
        '$ docker buildx build \\',
        '    --cache-from type=registry,ref=registry.example.com/shop/checkout-api:buildcache \\',
        '    --cache-to   type=registry,ref=registry.example.com/shop/checkout-api:buildcache,mode=max \\',
        '    --secret id=npmrc,src=.npmrc \\',
        '    --tag registry.example.com/shop/checkout-api:$GIT_SHA --push .',
        '#12 [build 4/6] RUN --mount=type=cache,target=/root/.npm --mount=type=secret,… npm ci',
        '#12 CACHED',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**`mode=min`** là mặc định. Nó lưu các layer của image kết quả. Với Dockerfile nhiều stage, các bước tốn kém nằm ở stage khác, nên nó gần như không tiết kiệm được gì.',
        '**`mode=max`** lưu layer của mọi stage. Nhờ vậy lần build thứ hai mới nhanh, và cũng vì vậy một token ở stage build bỗng nằm trong registry của bạn.',
        '**`type=inline`** giấu cache vào chính image và chỉ biết `min`. **`type=gha`** dùng cache của GitHub Actions, nơi mỗi nhánh thấy cache của nó và của nhánh mặc định.',
        'Mỗi lần xuất sẽ ghi đè lần trước dưới cùng một tên. Hãy cho các nhánh chạy song song `ref` riêng, và đọc từ cả nhánh đó lẫn main.',
      ],
    },
    { type: 'heading', text: 'Base image' },
    {
      type: 'table',
      head: ['Base', 'Bên trong có gì', 'Hợp với', 'Coi chừng'],
      rows: [
        ['`node:22`, `python:3.13`', 'Debian kèm trình biên dịch và header', 'Stage build', 'Khoảng một gigabyte, và hàng trăm gói để trình quét lỗ hổng soi vào'],
        ['`…-slim`', 'Debian tối giản, glibc, có shell', 'Lựa chọn thông thường khi chạy', 'Thiếu công cụ nào phải chủ động cài thêm'],
        ['`…-alpine`', 'Alpine Linux: busybox và musl', 'Chương trình static, công cụ nhỏ', 'musl không phải glibc, xem bên dưới'],
        ['distroless', 'Runtime và các thư viện của nó. Không shell, không trình quản lý gói', 'Service trên production', 'Không `kubectl exec … sh` được: hãy debug bằng ephemeral container hoặc tag `:debug`'],
        ['`scratch`', 'Không có gì', 'Chương trình Go và Rust static', 'Bạn phải tự mang chứng chỉ CA, múi giờ và `/etc/passwd`'],
      ],
    },
    {
      type: 'p',
      text: 'Alpine nhỏ vì nó thay glibc bằng **musl**, một thư viện C khác. Chương trình biên dịch cho glibc đi tìm `ld-linux-x86-64.so.2`, thứ không tồn tại ở đó, rồi thất bại với "Error loading shared library" hoặc một câu "not found" khó hiểu về một file rõ ràng đang nằm đấy. Nhiều add-on npm và wheel Python có cả bản glibc lẫn bản musl, một số chỉ có bản glibc, và khi đó trình quản lý gói phải biên dịch từ mã nguồn hoặc thất bại. musl còn cho mỗi thread một stack mặc định nhỏ hơn nhiều, 128 KB, và bộ phân giải DNS của nó hỏi mọi name server cùng lúc. Hãy dùng Alpine khi toàn bộ phần mềm của bạn được build từ mã nguồn hoặc lấy từ kho gói của nó. Còn không thì `slim` tốn thêm vài megabyte mà đỡ được cả tuần.',
    },
    {
      type: 'p',
      text: 'Base image là một đầu vào giống như mã nguồn, và `node:22-slim` là một đầu vào biết di chuyển: tuần sau tag đó trỏ tới image khác. Hãy ghim digest và để một bot như Renovate hay Dependabot mở pull request khi có bản mới: `FROM node:22-slim@sha256:…`. Bạn vẫn có bản vá bảo mật và có thêm một commit cho biết chúng đến lúc nào. Lấy digest của **index**, đừng lấy của riêng một nền tảng, nếu không bản build đa nền tảng sẽ hỏng. Đó cũng là bước đầu tới một bản build **reproducible** (lặp lại được), khi cùng một commit luôn cho ra cùng một image.',
    },
    { type: 'heading', text: 'Một tag, nhiều kiến trúc' },
    {
      type: 'p',
      text: 'Tag không nhất thiết trỏ tới một image. Nó có thể trỏ tới một **image index**, danh sách các manifest, mỗi cái kèm một nền tảng. Client chọn mục dành cho CPU của mình. Nhờ vậy `node:22-slim` chạy được trên laptop Apple lẫn máy chủ x86, và image của bạn cũng có thể chạy trên các node arm64 rẻ hơn: `docker buildx build --platform linux/amd64,linux/arm64 --push`.',
    },
    {
      type: 'sequence',
      title: 'Một node arm64 pull một tag đa nền tảng',
      actors: ['kubelet trên arm64', 'Registry'],
      messages: [
        { from: 0, to: 1, label: 'GET manifests/1.6.0' },
        { from: 1, to: 0, label: 'image index', note: 'linux/amd64 → sha256:4ba7…, linux/arm64 → sha256:d01c…' },
        { from: 0, to: 1, label: 'GET manifests/sha256:d01c…', note: 'mục dành cho linux/arm64' },
        { from: 1, to: 0, label: 'manifest: config và các layer' },
        { from: 0, to: 1, label: 'GET blobs', note: 'chỉ những layer nó chưa có' },
      ],
    },
    {
      type: 'table',
      head: ['Cách build nền tảng còn lại', 'Tốc độ', 'Cần nhớ'],
      rows: [
        ['Giả lập bằng QEMU: không phải sửa gì', 'Chậm, nhất là với trình biên dịch và việc nén', 'Ổn với vài dòng `RUN`, khổ sở với bản build lớn'],
        ['Biên dịch chéo: `FROM --platform=$BUILDPLATFORM`', 'Native', 'Stage chạy trên CPU của builder, nên bạn phải truyền `$TARGETOS` và `$TARGETARCH` cho trình biên dịch'],
        ['Mỗi kiến trúc một builder native', 'Native', 'Phải vận hành hai máy, và kết quả được ghép vào một index'],
      ],
    },
    {
      type: 'p',
      text: 'Hàng thứ hai chứa lỗi thường gặp nhất. Mọi thứ một stage **tải về hoặc biên dịch** đều theo CPU mà nó chạy trên đó. JavaScript và CSS thì không quan tâm, nên build chúng một lần theo kiểu native là lãi trọn. Chương trình Go, add-on native hay wheel Python thì có: quên `GOARCH=$TARGETARCH`, hoặc cài dependency production trong stage đã ghim, là image arm64 chứa mã amd64. Không ai kiểm tra cả. Bản build vẫn xanh, và nền tảng ghi trong index là thứ bạn yêu cầu, không phải thứ được tìm thấy bên trong.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Hai lỗi nên phân biệt',
      text: '`no match for platform in manifest` đến từ lúc pull: index không có mục nào cho node này. `exec format error` đến từ kernel: image đã được pull, và chương trình bên trong là của CPU khác. Kiểm tra lỗi đầu bằng `docker buildx imagetools inspect`, lỗi sau bằng `file` trên chính chương trình đó. Hãy khởi động thử từng nền tảng một lần trong CI, `docker run --rm --platform linux/arm64 $IMAGE --version`; giả lập đủ nhanh cho việc này.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Những gì toà nhà này đơn giản hoá',
      text: 'Trong lab, mỗi bước tốn một thời gian cố định, giả lập luôn chậm hơn tám lần, và kích thước là số làm tròn, chưa nén. Con số thật tuỳ vào dự án và phiên bản base image, nên hãy tự đo bằng `docker image ls` và log build. Việc ký image và liệt kê thành phần của nó (SBOM) thuộc về Luỹ Container trên đảo Security.',
    },
  ],
  check: [
    {
      question: 'Một Dockerfile chép `.npmrc`, chạy `npm ci` rồi `RUN rm .npmrc`. Ai đọc được token?',
      options: ['Không ai cả, file đã bị xoá trước khi image hoàn thành', 'Mọi người có quyền pull image: layer của lệnh COPY vẫn chứa file', 'Chỉ người có quyền root trên host', 'Chỉ người đã build image'],
      answer: 1,
      explanation: 'Việc xoá là một layer mới che file đi. Layer nào cũng tải về và mở riêng được. Hãy dùng secret mount và thu hồi token.',
    },
    {
      question: 'CI runner bắt đầu trống trơn. Bạn xuất cache với `mode=min` mặc định, và `npm ci` ở stage build vẫn chạy lại mỗi lần. Vì sao?',
      options: ['Registry cache không hoạt động với multi-stage build', 'Secret mount khiến bước đó không cache được', 'npm thay đổi file của nó ở mỗi lần chạy', '`min` chỉ chứa layer của image cuối, mà bước này thuộc stage khác'],
      answer: 3,
      explanation: '`mode=max` xuất layer của mọi stage. Cái giá là cache lớn hơn, và không được để thứ gì bí mật trong bất kỳ stage nào.',
    },
    {
      question: 'Index của service Go liệt kê linux/arm64, vậy mà trên node arm64 nó chết với `exec format error`. Lý do nào khả dĩ nhất?',
      options: ['Trình biên dịch chạy trong stage ghim vào `$BUILDPLATFORM` và không được cho biết kiến trúc đích', 'Node pull nhầm mục amd64', 'Base image không có shell', 'Image được build bằng QEMU, thứ tạo ra mã amd64'],
      answer: 0,
      explanation: 'Mục trong index cho biết điều đã được yêu cầu. Chương trình bên trong thuộc về CPU mà trình biên dịch chạy trên đó, trừ khi `GOARCH=$TARGETARCH` nói khác đi.',
    },
    {
      question: 'Một service Node.js có add-on native chạy được trên `node:22-slim` nhưng lỗi trên `node:22-alpine` với "Error loading shared library ld-linux-x86-64.so.2". Chuyện gì đang xảy ra?',
      options: ['Image được pull sai kiến trúc', 'Alpine chạy container với người dùng không phải root', 'Add-on được build cho glibc còn Alpine dùng musl', 'Thiếu dòng `EXPOSE`'],
      answer: 2,
      explanation: 'File bị thiếu là bộ nạp thư viện động của glibc. Hãy cài bản musl của add-on nếu có, hoặc ở lại với image dựa trên Debian.',
    },
  ],
};
