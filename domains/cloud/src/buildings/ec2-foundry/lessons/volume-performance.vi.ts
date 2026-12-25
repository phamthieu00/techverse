import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Ba con số kìm một ổ đĩa' },
    {
      type: 'p',
      text: 'Bài đầu tiên của toà nhà này giới thiệu EBS như một ổ đĩa nằm trên mạng. Bài này nói về tốc độ của nó, và về việc lấy lại nó sau sự cố. Tốc độ không phải là một con số. Volume có giới hạn về **IOPS**, tức số thao tác mỗi giây, và giới hạn về **throughput**, tức số MiB mỗi giây. Instance mà nó gắn vào lại có giới hạn riêng cho cả hai, dùng chung cho mọi volume. Ứng dụng của bạn nhận được con số thấp nhất trong đó. Phần lớn tiền phí phạm cho ổ đĩa là tiền nâng một con số vốn không phải con số thấp nhất.',
    },
    {
      type: 'stack',
      title: 'Một lần đọc, và ai có thể làm nó chậm',
      layers: [
        { label: 'Ứng dụng', detail: 'kích thước request, số request đang bay', tone: 'primary' },
        { label: 'Instance', detail: 'IOPS và Mbps tới EBS: một baseline, và ở size nhỏ thì thêm burst', tone: 'warn' },
        { label: 'Volume', detail: 'IOPS và MiB/s được cấp', tone: 'accent' },
        { label: 'Snapshot trong S3', detail: 'chỉ với các block chưa ai đọc của một volume vừa khôi phục', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'Kích thước request nối hai giới hạn với nhau: throughput = IOPS × kích thước. Một volume gp3 nguyên bản, với 3.000 IOPS và 125 MiB/s, phục vụ các lần đọc ngẫu nhiên 16 KiB ở mức 3.000 lần mỗi giây, tức chỉ 47 MiB/s: nó hết thao tác. Cũng volume đó phục vụ một lần quét tuần tự bằng request 256 KiB ở mức 125 MiB/s mà chỉ cần 500 thao tác mỗi giây: nó hết throughput. Volume SSD tính một request tới 256 KiB là một thao tác, và request 1 MiB là bốn. Volume HDD tính tới 1 MiB là một.',
    },
    { type: 'heading', text: 'Chọn loại volume' },
    {
      type: 'table',
      head: ['', 'gp3', 'io2', 'st1'],
      rows: [
        ['Phương tiện', 'SSD', 'SSD', 'HDD'],
        ['Bạn trả tiền cho', 'GiB; IOPS trên mức 3.000; MiB/s trên mức 125', 'GiB và từng IOPS được cấp', 'Chỉ GiB'],
        ['Tối đa của một volume', '80.000 IOPS, 2.000 MiB/s', '256.000 IOPS, 4.000 MiB/s', '500 MiB/s'],
        ['Tốc độ do đâu', 'Do mức bạn cấp: tới 500 IOPS mỗi GiB và 0,25 MiB/s mỗi IOPS', 'Do mức bạn cấp: tới 1.000 IOPS mỗi GiB', 'Do dung lượng: 40 MiB/s mỗi TiB, kèm burst'],
        ['Độ trễ', 'Vài mili giây', 'Trung bình dưới 500 µs với 16 KiB', 'Chỉ hợp với đọc tuần tự khối lớn'],
        ['Độ bền', '99,8 tới 99,9 %', '99,999 %', '99,8 tới 99,9 %'],
        ['Hợp với', 'Gần như mọi thứ', 'Cơ sở dữ liệu cần độ trễ dưới một mili giây và ổn định', 'Log và các lần quét lớn; không làm boot volume được'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Càng lớn càng nhanh là quy tắc của gp2',
      text: 'Loại gp2 cũ cho 3 IOPS trên mỗi GiB, nên người ta tăng dung lượng để volume nhanh hơn. Với gp3, dung lượng chỉ mua được chỗ chứa. Một volume gp3 2.000 GiB để mặc định cũng chỉ nhanh bằng cái 100 GiB. Hãy để ý loại bạn đang tạo: console đưa gp3 lên đầu, còn `create-volume` không kèm `--volume-type` vẫn tạo ra gp2.',
    },
    {
      type: 'p',
      text: 'Tốn bao nhiêu? Ở eu-west-1, tại thời điểm viết, giá niêm yết của gp3 là $0.088 mỗi GiB mỗi tháng, cộng $0.0055 cho mỗi IOPS trên mức 3.000 và $0.044 cho mỗi MiB/s trên mức 125. Vậy một volume 500 GiB với 8.000 IOPS và 250 MiB/s tốn $44.00 + $27.50 + $5.50 = **$77.00**. Nếu là io2 với cùng số IOPS thì là $69.00 + $576.00. Hãy chọn io2 vì bạn đã đo và thấy mình cần độ trễ hay độ bền của nó, không phải vì nó nghe có vẻ nghiêm túc hơn. Còn có các loại *adaptive* mới hơn là gp3a và io2a, tính tiền theo dung lượng bạn thật sự dùng thay vì dung lượng được cấp.',
    },
    { type: 'heading', text: 'Instance cũng là một đường ống' },
    {
      type: 'table',
      head: ['Instance', 'Baseline tới EBS', 'Baseline theo MiB/s', 'Baseline IOPS', 'Tối đa, trong 30 phút'],
      rows: [
        ['m7g.large', '630 Mbps', '75', '3.600', '10.000 Mbps, 40.000 IOPS'],
        ['m7g.xlarge', '1.250 Mbps', '149', '6.000', '10.000 Mbps, 40.000 IOPS'],
        ['m7g.2xlarge', '2.500 Mbps', '298', '12.000', '10.000 Mbps, 40.000 IOPS'],
        ['m7g.4xlarge', '5.000 Mbps', '596', '20.000', '10.000 Mbps, 40.000 IOPS'],
      ],
    },
    {
      type: 'p',
      text: 'Các size nhỏ được quảng cáo là "tới 10.000 Mbps". Chúng giữ được mức đó 30 phút, ít nhất một lần mỗi 24 giờ, rồi rơi về baseline. Một bài load test mười phút không bao giờ thấy cú rơi; một lần nhập dữ liệu hai giờ thì thấy. Hãy chọn instance sao cho **baseline** của nó gánh được phần tải kéo dài, và coi burst là phần trợ giúp cho lúc khởi động, sao lưu hay một job ngắn. Lệnh `aws ec2 describe-instance-types --query "InstanceTypes[].EbsInfo"` in các con số này cho mọi loại instance.',
    },
    { type: 'heading', text: 'Đang chạm giới hạn nào? Hãy hỏi CloudWatch' },
    {
      type: 'code',
      title: 'Một phút của một volume bận rộn, và phép tính',
      code: [
        'VolumeReadOps    (Sum, 60 s)       180,000   → 180,000 / 60  = 3,000 IOPS',
        'VolumeReadBytes  (Sum, 60 s)  2,949,120,000   → byte / thao tác = 16 KiB mỗi lần đọc',
        'VolumeQueueLength                      48.0   → 48 / 3,000/s = 16 ms mỗi lần đọc',
        '',
        'VolumeIOPSExceededCheck                   1   ← giới hạn nằm ở đây',
        'VolumeThroughputExceededCheck             0',
        'InstanceEBSIOPSExceededCheck              0',
        'InstanceEBSThroughputExceededCheck        0',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Bốn chỉ số, một câu trả lời.** Mỗi `…ExceededCheck` bằng 1 trong phút mà tải cố vượt giới hạn tương ứng. Chúng có cho volume gắn vào instance Nitro, và hai chỉ số của instance nằm trong namespace `AWS/EC2`.',
        '**Kích thước request trung bình** quyết định nên mua gì. Request nhỏ cần IOPS, request lớn cần throughput.',
        '**Hàng đợi (queue length)** tự nó không xấu. Volume SSD cần có vài request đang bay mới đạt hết tốc độ; khoảng một request trên mỗi 1.000 IOPS được cấp là điểm khởi đầu thường dùng. Hàng đợi dài trong khi IOPS chạm trần thì đúng là cảnh xếp hàng trước quầy.',
        '**Trung bình theo phút che mất đỉnh.** Một volume bị dội tải năm giây rồi rảnh 55 giây sẽ có con số trung bình rất hiền. Các exceeded check thì vẫn cho thấy.',
        '**`EBSIOBalance%` và `EBSByteBalance%`** cho biết burst của instance còn bao nhiêu, ở những size có burst. `BurstBalance` làm việc đó cho volume gp2, st1 và sc1.',
      ],
    },
    { type: 'heading', text: 'Snapshot, và volume chưa thật sự có mặt' },
    {
      type: 'p',
      text: 'Snapshot đầu tiên của một volume lưu mọi block từng được ghi. Mỗi snapshot sau chỉ lưu các block đã thay đổi và vẫn trỏ tới các block cũ, nên snapshot nào cũng khôi phục được trọn volume, và bạn xoá cái nào cũng được. Điều bất ngờ nằm ở lúc khôi phục. Volume tạo từ snapshot sẵn sàng rất nhanh, nhưng mỗi block chỉ được lấy về từ S3 khi có ai đọc nó lần đầu. Cơ sở dữ liệu khởi động, health check xanh, và những khách hàng đầu tiên ngồi chờ. Volume mới và **trống** thì không gặp chuyện này.',
    },
    {
      type: 'table',
      head: ['Cách nạp các block', 'Khi nào volume đạt đủ tốc độ', 'Giá'],
      rows: [
        ['Không làm gì', 'Từng block một, khi có thứ gì đó đọc tới', 'Miễn phí, người dùng trả giá'],
        ['Đọc cả thiết bị bằng `fio` hoặc `dd`', 'Sau một lượt đọc trọn, theo tốc độ của volume', 'Miễn phí, nhưng bạn phải tự làm'],
        ['Đặt initialization rate, 100 tới 300 MiB/s', 'Dữ liệu trong snapshot ÷ tốc độ: 600 GiB ở 300 MiB/s mất khoảng 34 phút', 'Theo GiB dữ liệu snapshot, mỗi lần khôi phục'],
        ['Fast snapshot restore', 'Ngay lập tức', '$0.825 mỗi giờ, cho từng snapshot ở từng AZ, chừng nào còn bật: khoảng $602 mỗi tháng'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Đo việc phục hồi, đừng đo việc restore',
      text: 'Một bài diễn tập kết thúc khi `describe-volumes` báo `available` là đo sai thời điểm. Hãy bấm dừng đồng hồ khi ứng dụng trở lại độ trễ bình thường, và ghi con số đó làm thời gian phục hồi của bạn.',
    },
    { type: 'heading', text: 'Tăng dung lượng, mã hoá và chỗ đặt' },
    {
      type: 'code',
      title: 'Thêm chỗ thì nhiều bước, thêm tốc độ thì một',
      code: [
        '# thêm chỗ: volume, rồi partition, rồi file system',
        '$ aws ec2 modify-volume --volume-id vol-0d4e7a19c2b85f360 --size 800',
        '$ sudo growpart /dev/nvme1n1 1',
        '$ sudo xfs_growfs -d /var/lib/pgsql      # ext4: sudo resize2fs /dev/nvme1n1p1',
        '',
        '# thêm tốc độ: chỉ volume',
        '$ aws ec2 modify-volume --volume-id vol-0d4e7a19c2b85f360 --iops 8000 --throughput 250',
        '$ aws ec2 describe-volumes-modifications --volume-ids vol-0d4e7a19c2b85f360 \\',
        "    --query 'VolumesModifications[].[ModificationState,Progress]' --output text",
        'optimizing	41',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Không phải dừng máy, cũng không có đường lui.** Dung lượng mới dùng được ngay khi trạng thái là `optimizing`, thường sau vài giây. Hiệu năng mới có thể mất vài phút tới vài giờ. Volume không bao giờ thu nhỏ được.',
        '**Mỗi lúc một thay đổi.** Lần thay đổi trước phải `completed` thì lần sau mới bắt đầu được, và mỗi volume nhận bốn lần trong 24 giờ. Hãy đặt dung lượng, IOPS và throughput trong cùng một lời gọi.',
        '**Mã hoá được quyết định lúc tạo.** Không thể bật mã hoá cho một volume có sẵn chưa mã hoá. Hãy tạo volume mã hoá từ snapshot, hoặc tạo một bản copy có mã hoá của volume. Bật *encryption by default* ở mọi Region bạn dùng để khỏi phải nghĩ lại chuyện này. Một snapshot được chép sang KMS key khác là bản đầy đủ, không phải bản tăng dần.',
        '**Placement group** quyết định các instance nằm ở đâu so với nhau: *cluster* đặt chúng gần nhau để độ trễ mạng thấp, *spread* đặt mỗi cái trên phần cứng riêng, *partition* tách chúng theo nhóm, dành cho các hệ thống tự nhân bản dữ liệu như Kafka.',
      ],
    },
  ],
  check: [
    {
      question: 'Một volume gp3 có 3.000 IOPS và 125 MiB/s phục vụ một lần quét ban đêm bằng request 256 KiB. Nó mất quá lâu, còn instance thì cách giới hạn của mình rất xa. Điều gì giúp được?',
      options: ['Cấp thêm IOPS và để nguyên throughput', 'Tăng dung lượng volume lên gấp bốn', 'Cấp thêm throughput', 'Dùng hàng đợi sâu hơn'],
      answer: 2,
      explanation: 'Với 256 KiB, volume chạm 125 MiB/s khi mới dùng 500 thao tác mỗi giây. Throughput là giới hạn thấp nhất. Dung lượng của gp3 không ảnh hưởng tới tốc độ.',
    },
    {
      question: 'Một lần nhập dữ liệu trên m7g.xlarge chạy 500 MiB/s trong nửa giờ rồi còn khoảng 149 MiB/s. Volume gp3 được cấp 500 MiB/s. Vì sao?',
      options: ['Instance đã dùng hết burst tới EBS và trở về baseline', 'Volume đã dùng hết burst credit', 'Snapshot vẫn đang nạp block', 'CloudWatch siết volume sau 30 phút'],
      answer: 0,
      explanation: 'Các size nhỏ giữ băng thông EBS tối đa trong 30 phút rồi trở về baseline, với loại này là 1.250 Mbps. Volume gp3 hoàn toàn không có burst credit.',
    },
    {
      question: 'Bạn khôi phục volume của cơ sở dữ liệu từ snapshot. Nó `available` sau một phút, nhưng truy vấn rất chậm suốt nhiều giờ. Chuyện gì đang xảy ra?',
      options: ['Snapshot tăng dần chỉ khôi phục các block đã đổi', 'Volume mới được mã hoá, và mã hoá làm chậm mọi lần đọc', 'Phải mở rộng file system trước đã', 'Block được lấy từ S3 khi được đọc lần đầu'],
      answer: 3,
      explanation: 'Volume nạp dữ liệu theo kiểu lười. Initialization rate, fast snapshot restore hoặc một lượt đọc trọn thiết bị sẽ chuyển cái giá đó khỏi người dùng của bạn.',
    },
    {
      question: 'Phát biểu nào về việc thay đổi volume là đúng?',
      options: ['Volume lỡ tạo quá lớn có thể thu nhỏ khi đang gắn', 'Tăng volume xong, bạn vẫn phải mở rộng partition và file system', 'Tăng IOPS cần khởi động lại máy', 'Mã hoá một volume chưa mã hoá bằng cách đặt KMS key cho nó'],
      answer: 1,
      explanation: '`modify-volume` chỉ thay đổi thiết bị khối. Chỗ trống dùng được sau khi chạy `growpart` và `xfs_growfs` hoặc `resize2fs`. Volume không bao giờ thu nhỏ, còn mã hoá thì cần volume mới, tạo từ snapshot hoặc bằng một bản copy có mã hoá.',
    },
  ],
};
