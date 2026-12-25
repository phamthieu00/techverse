import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Từ cái đĩa tới file' },
    {
      type: 'p',
      text: '**Block device** là một dãy block được đánh số, đọc và ghi theo thứ tự nào cũng được: ổ NVMe, volume trên cloud, phân vùng, và cả những thứ phần mềm tạo ra từ các block device khác. Vì thế chúng xếp chồng lên nhau được. Giữa một file và phần cứng có thể có file system, logical volume, volume group, mảng RAID, phân vùng và đĩa. Mỗi lớp tự ghi dung lượng của mình và không biết gì về thay đổi ở bên dưới. Phần lớn công việc với lưu trữ là báo cho đúng lớp, và phần lớn tai nạn là do báo nhầm lớp. `lsblk` vẽ ra cả chồng đó, nên hãy bắt đầu từ đây.',
    },
    {
      type: 'code',
      title: 'Một server, đủ mọi lớp',
      code: [
        '$ lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINTS',
        'NAME             SIZE TYPE  FSTYPE            MOUNTPOINTS',
        'vda               40G disk',
        '├─vda1             1G part  vfat              /boot/efi',
        '└─vda2            39G part  ext4              /',
        'sdb              7.3T disk  linux_raid_member',
        '└─md0           14.6T raid6 LVM2_member',
        '  ├─vg0-photos    12T lvm   xfs               /srv/photos',
        '  └─vg0-db       500G lvm   ext4              /var/lib/postgresql',
        'sdc              7.3T disk  linux_raid_member      # và hai đĩa nữa giống vậy',
        '└─md0           14.6T raid6 LVM2_member',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '**Phân vùng** (partition) chia đĩa thành những khoảng cố định. Hãy dùng **GPT**: định dạng MBR cũ không mô tả được quá 2 TiB với sector 512 byte và chỉ chứa bốn phân vùng chính, còn GPT thường có chỗ cho 128 phân vùng và giữ một bản sao thứ hai của bảng ở cuối đĩa. Khi một đĩa ảo lớn lên, bản sao đó bỗng nằm ở giữa, nên các công cụ mới đề nghị dời nó đi. Những tên như `/dev/sdb` phụ thuộc vào thứ tự kernel tìm thấy đĩa và có thể đổi ở lần khởi động sau. Với thứ gì lâu dài, hãy dùng UUID lấy từ `blkid`; còn khi gõ lệnh vào một thiết bị, hãy xem `/dev/disk/by-id/`, nơi số serial là một phần của tên.',
    },
    { type: 'heading', text: 'LVM: những volume lớn lên được' },
    {
      type: 'table',
      head: ['Thuật ngữ', 'Là gì', 'Lệnh'],
      rows: [
        ['Physical volume (PV)', 'Một đĩa, phân vùng hoặc mảng mà LVM được dùng', '`pvcreate`, `pvs`, `pvresize`'],
        ['Volume group (VG)', 'Một kho gồm một hoặc nhiều PV, chia thành các extent 4 MiB', '`vgcreate`, `vgs`, `vgextend`'],
        ['Logical volume (LV)', 'Các extent lấy từ kho, đưa ra dưới dạng một block device', '`lvcreate`, `lvs`, `lvextend`'],
        ['Thin pool', 'Một LV mà các LV khác chỉ lấy block từ đó khi có ghi', '`lvcreate --type thin-pool`, `lvs -o +data_percent,metadata_percent`'],
      ],
    },
    {
      type: 'code',
      title: 'Mở rộng một volume đang được dùng, từ dưới lên',
      code: [
        '$ sudo growpart /dev/vda 3                  # 1. phân vùng; chú ý dấu cách trước con số',
        '$ sudo pvresize /dev/vda3                   # 2. physical volume',
        '$ sudo lvextend -r -L +50G /dev/vg0/data    # 3. và 4. logical volume, và nhờ -r cả file system',
        '',
        '# không có -r thì file system cần lệnh riêng:',
        '$ sudo resize2fs /dev/vg0/data              # ext4: nhận tên thiết bị',
        '$ sudo xfs_growfs /srv/data                 # XFS: nhận mount point',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'ext4 và XFS đều lớn lên được khi đang mount. Thu nhỏ lại là chuyện khác. ext4 phải được unmount, và file system phải nhỏ lại **trước** volume, nếu không phần cuối của nó bị cắt mất. XFS trên thực tế không thu nhỏ được: `xfs_growfs` chỉ lấy lại được chỗ từ allocation group cuối cùng mà không gỡ bỏ nó, nên chuyển sang volume nhỏ hơn nghĩa là phải chép dữ liệu. Hệ quả rất đơn giản. Hãy cấp cho volume đủ dùng trong vài tháng tới, để phần còn lại trống trong group, rồi mở rộng sau. Việc mở rộng chỉ mất vài giây.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Snapshot và thin pool có thể bị đầy',
      text: 'Snapshot kiểu cũ (`lvcreate -s -L 10G`) lưu phiên bản cũ của mọi block thay đổi. Nếu thay đổi nhiều hơn chỗ chứa, nó trở nên **không hợp lệ** và mất luôn; bản gốc không sao. Thin pool nguy hiểm hơn, vì mọi volume trong đó dùng chung chỗ và có thể hứa nhiều hơn số đang có. Khi nó đầy, thao tác ghi vào **mọi** volume bên trong phải chờ tới 60 giây rồi thất bại, và có thể làm hỏng file system. Vùng metadata cũng có thể đầy riêng. Hãy đặt cảnh báo cho cả hai, và đặt `thin_pool_autoextend_threshold` dưới 100 khi group còn chỗ trống.',
    },
    { type: 'heading', text: 'RAID: chạy tiếp khi có đĩa chết' },
    {
      type: 'table',
      head: ['Mức', 'Dùng được trên n đĩa', 'Chịu được', 'Chi phí một lần ghi nhỏ', 'Hợp với'],
      rows: [
        ['0', 'n', 'Không gì cả. Một đĩa chết là mất toàn bộ dữ liệu', '1 thao tác', 'Dữ liệu tạo lại được'],
        ['1', '1', 'n - 1 đĩa', '1 trên mỗi đĩa', 'Đĩa khởi động, server nhỏ'],
        ['5', 'n - 1', '1 đĩa', '4: đọc dữ liệu và parity, ghi cả hai', 'Ít đĩa, đĩa nhỏ, ít ghi'],
        ['6', 'n - 2', '2 đĩa, hai đĩa bất kỳ', '6', 'Đĩa lớn, kho lưu trữ'],
        ['10', 'n / 2', '1 đĩa, hoặc hơn nếu không cặp nào mất cả hai', '2', 'Database, nhiều lượt ghi nhỏ'],
      ],
    },
    {
      type: 'code',
      title: 'mdadm: tạo một mảng và đọc trạng thái của nó',
      code: [
        '$ sudo mdadm --create /dev/md0 --level=6 --raid-devices=4 /dev/sd[b-e]',
        '$ sudo mdadm --detail --scan | sudo tee -a /etc/mdadm/mdadm.conf    # /etc/mdadm.conf trên RHEL',
        '$ sudo update-initramfs -u                                          # Debian và Ubuntu',
        '',
        '$ cat /proc/mdstat                                                  # về sau, sau một sự cố',
        'md0 : active raid6 sdf[4] sde[3] sdd[2] sdc[1](F) sdb[0]',
        '      15624999936 blocks super 1.2 level 6, 512k chunk, algorithm 2 [4/3] [U_UU]',
        '      [=====>...............]  recovery = 27.3% (2132812491/7812499968) finish=1615.6min speed=58594K/sec',
      ].join('\n'),
    },
    {
      type: 'p',
      text: '`[4/3]` nghĩa là: bốn vị trí, ba đang dùng. `U_UU` cho thấy vị trí nào thiếu, và `(F)` đánh dấu đĩa chết. Cho tới khi recovery xong, mảng ở trạng thái **suy giảm** (degraded), và đây là lúc nguy hiểm. Dựng lại RAID 5 phải đọc **mọi** sector của mọi đĩa còn lại. Tài liệu kỹ thuật của một ổ NAS hiện nay cam kết ít hơn một sector không đọc được trên 10^14 bit, tức 12,5 TB. Một mảng bốn đĩa, mỗi đĩa 8 TB, có 24 TB phải đọc. Con số đó là giới hạn trên và phần lớn ổ đĩa tốt hơn nhiều, nhưng rủi ro còn lại cũng có thật: các đĩa cùng lô có cùng tuổi và cùng mức tải, và việc dựng lại bắt chúng làm việc liên tục một ngày hoặc lâu hơn. Với đĩa lớn, hãy chọn RAID 6 hoặc RAID 10.',
    },
    {
      type: 'list',
      items: [
        '**Scrub hằng tháng.** `echo check > /sys/block/md0/md/sync_action` đọc tất cả và sửa những sector không đọc được bằng phần dư thừa, khi phần đó vẫn còn. mdadm có sẵn một timer cho việc này; hãy kiểm tra xem nó có đang bật không.',
        '**Phải có thông báo.** Khi một đĩa chết, mảng cứ lặng lẽ chạy tiếp. Hãy đặt `MAILADDR` trong `mdadm.conf` hoặc đưa trạng thái vào hệ thống giám sát, rồi thử bằng `mdadm --monitor --scan --oneshot --test`.',
        '**Đĩa dự phòng nóng rút ngắn thời gian chờ, không rút ngắn việc dựng lại.** Nó đáng tiền ở nơi cuối tuần không ai mang đĩa tới được.',
        '**Sau một lần sập, parity có thể đã cũ** (write hole). Write-intent bitmap làm việc sửa ngắn lại; thiết bị journal, hoặc PPL (chỉ cho RAID 5), lấp hẳn lỗ hổng này.',
      ],
    },
    { type: 'heading', text: 'SMART: đĩa tự nói gì về mình' },
    {
      type: 'p',
      text: '`smartctl -H` trả lời `PASSED` cho tới khi một giá trị vượt ngưỡng của nhà sản xuất, và nhiều đĩa chết khi vẫn đang đạt. Hãy xem các giá trị thô bằng `smartctl -a`: **5 Reallocated_Sector_Ct** (số sector đã được thay), **197 Current_Pending_Sector** (không đọc được, đang chờ một lần ghi) và **198 Offline_Uncorrectable**. Giá trị đứng yên ở 8 suốt nhiều năm là một vết sẹo. Giá trị tuần nào cũng tăng là một cái đĩa cần thay ngay, khi mảng còn khoẻ. Với NVMe, hãy xem `Percentage Used`, `Available Spare` và `Media and Data Integrity Errors`. `smartd` chạy self-test theo lịch và gửi mail.',
    },
    { type: 'heading', text: 'fstab: dòng quyết định server có quay lại hay không' },
    {
      type: 'code',
      title: '/etc/fstab',
      code: [
        'UUID=0b7d…  /            ext4  defaults                                     0 1',
        'UUID=7c1f…  /srv/photos  xfs   defaults,nofail,x-systemd.device-timeout=10s 0 0',
        '',
        '$ sudo findmnt --verify        # kiểm tra file: UUID lạ, thiếu thư mục, sai loại file system',
        '$ sudo systemctl daemon-reload && sudo mount -a',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'systemd tạo một unit từ mỗi dòng. Không có `nofail`, quá trình khởi động bắt buộc phải có nó: nếu thiếu đĩa, systemd chờ 90 giây rồi chuyển sang **emergency mode**, trước khi SSH kịp khởi động. Một ký tự sai trong dòng của đĩa dữ liệu vì thế lấy đi của bạn cả server. Có `nofail` thì quá trình khởi động chạy tiếp. Điều đó lại tạo ra một cái bẫy mới: `/srv/photos` giờ là một thư mục rỗng bình thường, và service nào vẫn khởi động sẽ ghi vào đĩa gốc. Hãy thêm `RequiresMountsFor=/srv/photos` vào unit của nó. Và chạy `mount -a` sau mỗi thay đổi. Lệnh này bỏ qua những gì đã mount, nên hãy thử tuỳ chọn vừa đổi bằng `mount -o remount /srv/photos`. Lỗi rất rẻ khi bạn vẫn còn đang đăng nhập.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'RAID không phải là backup',
      text: 'RAID và snapshot giữ cho service chạy tiếp hoặc cho bạn lùi lại một bước. Cả hai đều không bảo vệ khỏi `rm`, lỗi trong ứng dụng, ransomware, controller hỏng, hoả hoạn hay một lệnh `mdadm --create` gõ nhầm. Dư thừa thực hiện sai lầm của bạn trên mọi đĩa cùng lúc. Backup là một bản sao có lịch sử, trên phần cứng khác, ở nơi khác, mà chính server không xoá được, và bạn đã khôi phục thử ít nhất một lần.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Toà nhà này đơn giản hoá điều gì',
      text: 'Lab dùng tốc độ ghi và dựng lại cố định, và cho đĩa thứ hai chết vào một giờ định sẵn. Sự cố thật là chuyện xác suất, cache che bớt nhiều chi phí của parity, và SSD làm các con số thay đổi. Output được rút gọn, với dung lượng đĩa làm tròn. ZFS và Btrfs gộp quản lý volume, RAID và file system vào một, và còn phát hiện khi đĩa trả về dữ liệu sai, điều mà md không làm. Volume trên cloud đã có dư thừa ở bên dưới, nên ở đó LVM chủ yếu có ích để ghép và mở rộng.',
    },
  ],
  check: [
    {
      question: 'Đĩa của một VM đã được mở rộng. `lsblk` hiện `vda 200G`, `vda3 199G` và `vg0-data 169G`, nhưng `df` vẫn hiện 69G cho `/srv/data` trên XFS. Còn thiếu gì?',
      options: ['`growpart /dev/vda 3`', '`pvresize /dev/vda3`', '`resize2fs /dev/vg0/data`', '`xfs_growfs /srv/data`'],
      answer: 3,
      explanation: 'Phân vùng và logical volume đã có dung lượng mới. Chỉ file system là chưa biết. resize2fs dành cho ext4; XFS được mở rộng qua mount point.',
    },
    {
      question: 'Một RAID 5 gồm sáu đĩa đã mất một đĩa. Trong lúc dựng lại, một đĩa khác báo có sector không đọc được. Chuyện gì xảy ra với dữ liệu trong stripe đó?',
      options: [
        'Mất, vì thiếu hai mảnh mà chỉ có một parity.',
        'md tính lại từ parity, như với mọi lỗi đọc.',
        'Nó nằm trên đĩa dự phòng nóng.',
        'File system sửa lại từ journal.',
      ],
      answer: 0,
      explanation: 'Một parity thay được một mảnh thiếu trong mỗi stripe, và đĩa chết đã dùng mất phần đó. Scrub hằng tháng đã có thể tìm ra sector này khi vẫn còn dư thừa. RAID 6 thì còn parity thứ hai.',
    },
    {
      question: 'Câu nào về `nofail` trong fstab là đúng?',
      options: [
        'Nó thử mount lại cho tới khi đĩa xuất hiện.',
        'Nó chuyển file system sang chỉ đọc sau một lỗi.',
        'Server khởi động được dù thiếu đĩa, và khi đó service có thể ghi vào thư mục rỗng.',
        'Nó bỏ qua bước kiểm tra file system.',
      ],
      answer: 2,
      explanation: 'Mount này chỉ là mong muốn, không bắt buộc. Nhờ vậy server vẫn truy cập được. Service nào cần dữ liệu thì nên khai báo bằng RequiresMountsFor=.',
    },
    {
      question: 'Một thin pool 500 GiB chứa mười volume, mỗi volume 100 GiB. Pool đạt 100%. Ai bị ảnh hưởng?',
      options: [
        'Chỉ volume ghi sau cùng.',
        'Mọi volume trong pool: thao tác ghi cần block mới phải chờ rồi thất bại.',
        'Không ai cả. Mỗi volume đã được hứa 100 GiB.',
        'Chỉ các snapshot, chúng trở nên không hợp lệ.',
      ],
      answer: 1,
      explanation: 'Các volume dùng chung block. Lời hứa 1.000 GiB chưa bao giờ có đủ chỗ thật. Mở rộng pool kịp lúc, hoặc tự động, là một phần của việc vận hành nó.',
    },
  ],
};
