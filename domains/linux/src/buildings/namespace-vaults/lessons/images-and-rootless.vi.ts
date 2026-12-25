import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Image là một danh sách, container thêm một layer' },
    {
      type: 'p',
      text: 'Bài đầu của toà nhà này đã ghép một container từ namespace, cgroup và một mount overlay. Bài này nói về hai điều hay gây rắc rối về sau: file của container nằm ở đâu, và chúng **thuộc về ai**. Một image theo định dạng của Open Container Initiative (OCI) không phải là một ổ đĩa. Nó là một **manifest**, file JSON nhỏ nêu tên một **config** (biến môi trường, lệnh, user) và một danh sách **layer**, mỗi layer là một file tar. Mọi thứ được định danh bằng SHA-256 digest, nên hai image có cùng base sẽ dùng chung các layer đó, cả trên registry lẫn trên máy. Podman hoặc containerd giải nén các layer, viết file JSON thứ hai là `config.json`, liệt kê namespace, mount, bảng ánh xạ ID và các giới hạn, rồi giao cả hai cho một **OCI runtime** như `runc` hoặc `crun`. Runtime tạo container, khởi động tiến trình rồi rời đi.',
    },
    {
      type: 'code',
      title: 'Manifest chứa gì (rút gọn)',
      code: [
        '$ skopeo inspect --raw docker://registry.example/orders-app:8.4 | jq .',
        '{',
        '  "schemaVersion": 2,',
        '  "mediaType": "application/vnd.oci.image.manifest.v1+json",',
        '  "config": { "mediaType": "application/vnd.oci.image.config.v1+json", "digest": "sha256:5b0b…", "size": 7023 },',
        '  "layers": [',
        '    { "mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "digest": "sha256:9834…", "size": 29126484 },',
        '    { "mediaType": "application/vnd.oci.image.layer.v1.tar+gzip", "digest": "sha256:3c3a…", "size": 41802116 }',
        '  ]',
        '}',
      ].join('\n'),
    },
    { type: 'heading', text: 'overlayfs: bốn thư mục' },
    {
      type: 'table',
      head: ['Tuỳ chọn', 'Là gì', 'Cần biết'],
      rows: [
        ['`lowerdir`', 'Các layer đã giải nén của image, layer trên cùng đứng đầu', 'Chỉ đọc, mọi container của image dùng chung'],
        ['`upperdir`', 'Tất cả những gì container này đã ghi', '`podman diff` liệt kê nó, `podman rm` xoá nó'],
        ['`workdir`', 'Một thư mục rỗng để kernel chuẩn bị file', 'Phải nằm cùng file system với `upperdir`, để file đã xong được chuyển sang trong một bước'],
        ['merged', 'Mount point: thứ container thấy là `/`', 'Chỉ tồn tại khi overlay đang được mount'],
      ],
    },
    {
      type: 'p',
      text: 'Để mở một file, kernel tìm từ trên xuống và lấy kết quả đầu tiên. Đọc thì không phải sao chép gì. Lần **ghi** đầu tiên vào một file của image sẽ gây ra **copy-up**: cả file được chép lên `upperdir`, xong mới bị sửa. Đổi một byte trong file database 4 GiB tốn một lần chép 4 GiB, trừ khi file system cho các file dùng chung block (XFS có reflink, Btrfs). Thao tác **xoá** cũng không động được vào layer dưới. Kernel đặt vào `upperdir` một **whiteout**, tức một character device mang số 0/0, và việc tìm kiếm dừng ở đó. Trong file tar của layer, cũng thứ đó là một file rỗng tên `.wh.<tên>`.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Xoá ở layer sau không giải phóng gì cả',
      text: '`COPY key.pem …` rồi `RUN rm key.pem` vẫn để lại khoá trong image. Ai pull được image đều giải nén được layer dưới và đọc nó. Dung lượng cũng không giảm. Hãy tạo và xoá trong cùng một `RUN`, dùng multi-stage build, hoặc mount secret trong lúc build. Cái bẫy thứ hai: đổi tên một thư mục có sẵn trong image có thể thất bại với `EXDEV`, như thể đang chuyển sang ổ đĩa khác. `mv` khi đó sẽ chép, còn chương trình chỉ gọi `rename()` thì dừng lại.',
    },
    { type: 'heading', text: 'User namespace: một file, nhiều con số' },
    {
      type: 'p',
      text: 'Ổ đĩa lưu chủ sở hữu dưới dạng con số, không phải tên. Một user namespace có một bảng dịch các con số bên trong sang con số trên máy, và kernel dùng bảng đó mỗi lần kiểm tra quyền. User thường chỉ tự ánh xạ được đúng một ID: của chính mình. Như vậy không đủ cho một image có file của `root`, `www-data` và `nobody`. Vì thế quản trị viên cấp một dải **ID phụ** (subordinate ID) trong `/etc/subuid` và `/etc/subgid`, và hai chương trình nhỏ có thêm đặc quyền, `newuidmap` và `newgidmap`, ghi dải đó vào bảng sau khi đối chiếu hai file này.',
    },
    {
      type: 'code',
      title: 'Từ dải ID được cấp tới file trên đĩa',
      code: [
        '$ grep deploy /etc/subuid                     # user : ID đầu tiên : số lượng',
        'deploy:100000:65536',
        '$ podman run -d --name shop -v ~/site:/site registry.example/orders-app:8.4',
        '$ podman exec shop cat /proc/self/uid_map     # bên trong, bên ngoài, độ dài',
        '         0       1000          1',
        '         1     100000      65536',
        '$ podman exec -u 999 shop touch /site/a       # uid 999 cần quyền ghi ở đây',
        '$ ls -ln ~/site/a',
        '-rw-r--r-- 1 100998 100998 0 Dec 24 09:12 /home/deploy/site/a',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Đọc bảng như sau: 0 bên trong là 1000 bên ngoài, và từ 1 trở đi thì đếm lên từ 100000. Vậy 999 trở thành 100000 + 999 - 1 = **100998**. Không tài khoản nào mang số này, và đó chính là mục đích: nếu tiến trình thoát ra ngoài, nó không sở hữu gì trên máy. Điều đó cũng giải thích những chủ sở hữu lạ trong `ls`, và vì sao `deploy` không sửa được file do chính container của mình ghi, và với mode 0600 thì đọc cũng không được. Chiều ngược lại cũng có: một user của máy không nằm trong bảng sẽ hiện bên trong là 65534, tức `nobody`, và ngay cả root trong container cũng không chiếm được file đó. Dải ID của các user không được chồng lên nhau, nếu không container của người này với tới file của người kia.',
    },
    { type: 'heading', text: 'Để hai bên thống nhất một chủ sở hữu' },
    {
      type: 'table',
      head: ['Công cụ', 'Làm gì', 'Khi nào'],
      rows: [
        ['`podman unshare CMD`', 'Chạy một lệnh trong user namespace của bạn, ở đó bạn là root và thấy mọi ID phụ của mình', 'Xem, sửa hoặc xoá những file như vậy mà không cần `sudo`'],
        ['`--userns=keep-id:uid=999,gid=999`', 'Đổi bảng ánh xạ: ID của chính bạn hiện thành 999 ở bên trong', 'Bạn và container dùng chung file. File mới thuộc về bạn'],
        ['`-v dir:/data:U`', 'Đổi chủ sở hữu của mọi thứ trong `dir` ngay trên đĩa, lúc khởi động', 'Thư mục chỉ dành cho container này. Chậm nếu có nhiều file'],
        ['**ID-mapped mount** (`:idmap`, `X-mount.idmap`)', 'Dịch chủ sở hữu cho riêng một mount, còn trên đĩa giữ nguyên', 'Một thư mục cho nhiều container có bảng ánh xạ khác nhau. Cần kernel, file system và runtime hỗ trợ, và thường cần root'],
      ],
    },
    {
      type: 'p',
      text: '`keep-id` không kèm gì có một tác dụng phụ: nó chạy tiến trình với uid **của bạn** và bỏ qua `USER` trong image. Image nào giữ file riêng cho uid 999 sẽ lỗi lúc khởi động, nên mới có dạng kèm `uid=` và `gid=`. Ngoài ra, không bảng ánh xạ nào có hiệu lực ngược về trước. File ghi theo bảng cũ vẫn giữ con số cũ và cần được `chown` một lần. `chmod 777` trông nhanh hơn. Nhưng nó cho mọi user trên máy xoá file, và chẳng giúp gì cho những file mà ngày mai ứng dụng tạo với mode 0600.',
    },
    { type: 'heading', text: 'Những gì rootless mặc định không làm được' },
    {
      type: 'table',
      head: ['Bị từ chối', 'Vì sao', 'Cách xử lý'],
      rows: [
        ['Publish một cổng dưới 1024', 'Cổng được mở trong network namespace của máy, nơi bạn không có `CAP_NET_BIND_SERVICE`', 'Đặt web server hoặc load balancer phía trước, hoặc `net.ipv4.ip_unprivileged_port_start=80`. Giá trị này áp dụng cho **mọi** user, và nếu là 0 thì ai cũng chiếm được cổng 22'],
        ['Mount một ổ đĩa hoặc một NFS export', 'Chỉ vài file system được phép mount trong user namespace: overlay, tmpfs, proc, FUSE', 'Mount trên máy, rồi bind thư mục đó vào'],
        ['Tạo device node', '`mknod` kiểm tra một capability của máy', 'Truyền một device có sẵn bằng `--device`, nếu bạn được phép dùng nó'],
        ['Một số giới hạn tài nguyên', 'Bạn chỉ dùng được những cgroup controller mà systemd đã **uỷ quyền** cho phiên của bạn. Không có cgroup v2 thì hoàn toàn không có controller nào', '`Delegate=` trong một drop-in cho `user@.service`. Mặc định là `cpu memory pids`; trước systemd 252 thì thiếu `cpu`'],
        ['Chạy tiếp sau khi đăng xuất', 'systemd kết thúc user manager của bạn cùng với phiên cuối cùng', '`loginctl enable-linger deploy`'],
        ['Lưu image trong thư mục home nằm trên NFS', 'Server không biết gì về bảng ánh xạ ID của bạn và từ chối các chủ sở hữu đó', 'Đặt đường dẫn lưu trữ sang một ổ đĩa cục bộ'],
      ],
    },
    {
      type: 'p',
      text: 'Root trong container có một tập capability rút gọn (đủ mọi capability nếu dùng `--privileged`), và chỉ với những thứ thuộc namespace của nó. Đó là cái lợi: với Docker chạy bằng root, một tiến trình thoát ra ngoài với quyền root **chính là** root trên máy. Với rootless, nó chỉ là `deploy`. Đừng kỳ vọng hơn thế. `deploy` vẫn đọc được SSH key và token trong thư mục home của mình, và kernel vẫn là kernel dùng chung. Hãy giữ các biện pháp khác: `USER` không phải root, bỏ bớt capability, seccomp, root filesystem chỉ đọc.',
    },
    {
      type: 'list',
      items: [
        '**File database không thuộc về overlay.** Hãy dùng volume: không có copy-up, và dữ liệu sống lâu hơn container.',
        '**Xem `ls -ln`, đừng xem `ls -l`.** Kernel so sánh các con số. Sau đó xem `/proc/PID/uid_map` của tiến trình liên quan.',
        '**Vừa sửa `/etc/subuid`?** Podman giữ một tiến trình để namespace luôn mở. Hãy chạy `podman system migrate`, lệnh này cũng dừng các container của bạn.',
        '**Chuẩn bị rootless trên máy mới theo thứ tự này:** ID phụ (65.536 số, vì image chứa `nobody` với số 65534), linger, uỷ quyền controller, cổng.',
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá điều gì',
      text: 'Mô hình coi group giống như chủ sở hữu, mang cùng con số. File thật có cả hai, và `/etc/subgid` có thể chứa một dải khác. Copy-up được vẽ thành một bước; với tuỳ chọn `metacopy`, đổi chủ sở hữu hoặc mode chỉ chép metadata. Các ví dụ dùng Podman 5. Docker rootless dùng cùng loại ID phụ, nhưng chạy một daemon cho mỗi user trong namespace riêng. Cách kẻ tấn công thoát khỏi container là chủ đề của đảo Hacking.',
    },
  ],
  check: [
    {
      question: 'Dòng trong `/etc/subuid` là `ci:200000:65536`. Một container Podman rootless không kèm tuỳ chọn nào khác ghi một file bằng uid 33. `ls -ln` trên máy cho thấy chủ sở hữu nào?',
      options: ['33', '200032', '200033', 'uid của user ci'],
      answer: 1,
      explanation: 'uid 0 là user ci, còn 1 là 200000. Vậy 33 là 200000 + 33 - 1. Chỉ root trong container mới ghi ra file thuộc về ci.',
    },
    {
      question: 'Một Dockerfile chép một file 900 MB ở một bước và xoá nó ở bước kế tiếp. Điều nào đúng?',
      options: [
        'Image chứa file đó, cộng thêm một whiteout che nó đi.',
        'Trình build nhận ra file không được dùng và bỏ nó ra ngoài.',
        'Image nhỏ đi 900 MB, nhưng build cache vẫn giữ file.',
        'File biến mất ngay khi image được push, vì các layer được gộp lại.',
      ],
      answer: 0,
      explanation: 'Một layer đã xong thì không bao giờ bị sửa. Layer sau chỉ che được những gì ở dưới. File vẫn được truyền đi và lưu lại, và ai cũng lấy được nó ra từ layer.',
    },
    {
      question: 'Một image có `USER 999` và một file cấu hình mode 0400 thuộc về 999. Với `--userns=keep-id`, service không khởi động được nữa. Vì sao?',
      options: [
        'keep-id gỡ bỏ mọi file không thuộc về người gọi.',
        'uid 999 không còn trong bảng ánh xạ.',
        'keep-id cần một dải 100.000 ID phụ.',
        'Tiến trình giờ chạy với uid của người gọi, ví dụ 1000, nên không được đọc file.',
      ],
      answer: 3,
      explanation: 'keep-id ghi đè `USER`. 999 vẫn được ánh xạ, nhưng tiến trình đã là người khác. `keep-id:uid=999,gid=999` ánh xạ người gọi thành 999, nên tiến trình lại sở hữu file.',
    },
    {
      question: 'Thay đổi nào cho phép một container rootless trả lời ở cổng 443 mà ít ảnh hưởng tới máy nhất?',
      options: [
        '`--privileged`, vì khi đó container có mọi capability.',
        '`net.ipv4.ip_unprivileged_port_start=0`.',
        'Publish 127.0.0.1:8443 và để web server của máy chuyển tiếp tới đó.',
        '`User=0`, để tiến trình trong container là root.',
      ],
      answer: 2,
      explanation: 'Web server vốn đã có quyền dùng cổng 443, và không có gì khác thay đổi. Capability bên trong user namespace, có hay không có --privileged, đều không được tính trong network namespace của máy. Giá trị 0 mở mọi cổng cho mọi user.',
    },
  ],
};
