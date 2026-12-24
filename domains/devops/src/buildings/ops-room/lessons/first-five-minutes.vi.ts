import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Quan sát trước, hành động sau' },
    {
      type: 'p',
      text: 'Máy báo động reo, cửa hàng sập, và ai cũng muốn bạn làm một điều gì đó. Trong nhiều sự cố, những phút tệ nhất lại do chính việc làm tiếp theo của ai đó gây ra. Người vận hành giỏi không gõ phím nhanh hơn. Họ hỏi cùng những câu hỏi theo cùng một thứ tự, kể cả lúc ba giờ sáng.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Nhận báo động.** Giờ mọi người biết đã có người xử lý.',
        '**Ai đang bị ảnh hưởng?** Hỏi cửa hàng như một khách hàng, bằng `curl`. Một pod đỏ mà không ai nhận ra thì có thể chờ. Một cluster toàn màu xanh mà thanh toán lỗi thì không.',
        '**Cái gì vừa thay đổi?** Phần lớn sự cố bắt đầu bằng một thay đổi: một bản phát hành, một thiết lập, một chứng chỉ hết hạn. Cột tuổi trong `kubectl get` và lịch sử rollout cho biết từ khi nào.',
        '**Nó nói gì?** Xem event trước, rồi tới log. Nguyên nhân thường đã được ghi sẵn, bằng lời lẽ rõ ràng.',
        '**Chặn thiệt hại.** Chọn bước nhỏ nhất vừa giúp được khách vừa hoàn tác được. Thường đó là `rollout undo`.',
        '**Sửa nguyên nhân, và kiểm tra từ bên ngoài.** Vẫn lệnh `curl` như lúc đầu, trong một khoảng thời gian chứ không chỉ một lần.',
        '**Ghi lại.** Nếu không, người sau sẽ bắt đầu từ con số không, mà người đó có thể là bạn.',
      ],
    },
    { type: 'heading', text: 'Trạng thái của pod là một biển chỉ đường' },
    {
      type: 'table',
      head: ['Bạn thấy', 'Nghĩa là', 'Hỏi tiếp'],
      rows: [
        ['`Pending`', 'Không máy nào nhận, hoặc thiếu volume', '`kubectl describe pod`: scheduler liệt kê các lý do'],
        ['`ImagePullBackOff`', 'Không tải được image: sai tên, hoặc không có quyền', 'Event trích nguyên câu trả lời của registry'],
        ['`CrashLoopBackOff`', 'Chương trình khởi động rồi kết thúc, lặp đi lặp lại', '`kubectl logs POD --previous`'],
        ['`Running` nhưng `0/1`', 'Chương trình đang chạy mà readiness probe thất bại', 'Probe hỏi đường dẫn và cổng nào? Chương trình trả lời gì ở đó?'],
        ['`OOMKilled`, mã thoát 137', 'Nó cần nhiều bộ nhớ hơn limit cho phép', '`kubectl top pods` trong vài phút: rò rỉ thì tăng dần, limit quá chật thì chạm ngay'],
        ['`Terminating` mãi không xong', 'Một finalizer đang đợi ai đó, hoặc node đã mất', '`kubectl get … -o yaml`, rồi tìm `finalizers`'],
      ],
    },
    { type: 'heading', text: 'Mã trạng thái cho biết ai đang nói' },
    {
      type: 'table',
      head: ['Câu trả lời', 'Ai trả lời', 'Nhìn vào đâu'],
      rows: [
        ['404 dạng chữ thường', 'Traefik không có route nào cho địa chỉ này', 'Ingress: host, path, class'],
        ['503 “no available server”', 'Traefik có route, nhưng phía sau không có pod nào sẵn sàng', 'EndpointSlice, rồi tới selector và readiness probe'],
        ['502', 'Đã tìm thấy pod, nhưng nó từ chối kết nối', '`targetPort` và cổng mà chương trình lắng nghe'],
        ['504', 'Không ai trả lời kịp', 'Tải, CPU limit, NetworkPolicy'],
        ['500, 502 hoặc 503 dạng JSON', 'Chính chương trình trả lời', 'Log của nó. Mạng không có vấn đề.'],
      ],
    },
    { type: 'heading', text: 'Quay lại, hay sửa?' },
    {
      type: 'p',
      text: 'Nếu lỗi do một bản phát hành, hãy quay lại trước rồi mới tìm lý do. Undo chỉ mất vài giây, vì ReplicaSet cũ vẫn còn đó. Sửa dưới áp lực chính là phát hành thêm một bản chưa được kiểm thử.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Những gì undo không đưa về được',
      text: '`kubectl rollout undo` chỉ khôi phục template của pod, ngoài ra không gì khác. ConfigMap hay Secret đã đổi thì vẫn đổi, migration của database đã chạy rồi, và volume đã xoá thì mất hẳn. Nếu file trong Git vẫn ghi khác đi, lần `apply` sau sẽ đưa lỗi trở lại.',
    },
    { type: 'heading', text: 'Những lệnh cần nghĩ hai lần' },
    {
      type: 'list',
      items: [
        '**`kubectl delete pvc`** xoá dữ liệu cùng với claim, khi storage class ghi `Delete`. Một pod bị treo không phải là lý do để làm việc này.',
        '**`kubectl delete namespace`** xoá mọi thứ bên trong, không hỏi lại.',
        '**`--force --grace-period=0`** chỉ gỡ cái tên khỏi danh sách. Trên một máy không liên lạc được, chương trình có thể vẫn đang chạy, và hai database trên cùng một volume còn tệ hơn không có cái nào.',
        '**`kubectl rollout restart`** như phản xạ đầu tiên. Nó thường giúp được một giờ, và mang theo luôn bằng chứng.',
        '**`kubectl apply`** với file từ tuần trước sẽ âm thầm lấy lại những gì người khác đã đổi từ đó tới nay. Hãy dùng `kubectl diff` trước.',
      ],
    },
    { type: 'heading', text: 'Phòng trực hoạt động thế nào' },
    {
      type: 'code',
      title: 'Máy báo động',
      code: [
        'pager            báo động đang mở, và mọi cảnh báo',
        'pager ack        bạn nhận xử lý',
        'pager causes     bốn nguyên nhân có thể',
        'pager cause 2    chỉ ra nguyên nhân mà bạn có bằng chứng',
        'pager resolve    đóng báo động',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**Chỉ sai nguyên nhân bị tính là lỗi.** Đừng đoán, hãy tìm bằng chứng. Báo động chỉ đóng được khi nguyên nhân đã được nêu và khách đã được phục vụ tốt trong hai mươi giây.',
        '**Cách sửa nào bền thì đều đúng.** Căn phòng nhìn vào cluster và khách hàng, không nhìn vào lệnh của bạn.',
        '**Mất dữ liệu cũng bị tính.** Đơn hàng biến mất là một lỗi, dù sau đó cửa hàng có xanh trở lại.',
        '**Bãi diễn tập** có 32 sự cố, từ sai tên image tới scheduler im lặng. `drill` liệt kê chúng, `drill 7` bắt đầu một bài, `drill hint` để được gợi ý.',
      ],
    },
    { type: 'heading', text: 'Sau sự cố' },
    {
      type: 'p',
      text: 'Một sự cố chỉ thật sự kết thúc khi lần sau khó xảy ra hơn. Hãy ghi lại những gì đã diễn ra, theo thứ tự thời gian và không nêu tên ai. Câu hỏi không bao giờ là ai đã làm, mà là vì sao điều đó có thể xảy ra, và vì sao mất nhiều thời gian đến thế mới nhận ra.',
    },
    {
      type: 'code',
      title: 'postmortem.md',
      code: [
        'Ảnh hưởng     Thanh toán lỗi trong 11 phút, khoảng 4.000 request',
        'Diễn biến     14:05  phát hành api 1.9.0',
        '              14:07  cảnh báo ShopErrorsHigh',
        '              14:09  đã nhận báo động, tìm thấy nguyên nhân trong log',
        '              14:16  rollout undo, khách được phục vụ trở lại',
        'Nguyên nhân   1.9.0 cần CHECKOUT_TIMEOUT_MS mà chưa ai đặt',
        'Vì sao nặng   Strategy Recreate: không còn pod cũ nào để đỡ',
        'Tiếp theo     1. RollingUpdate với maxUnavailable 0         tuần này',
        '              2. Pipeline kiểm tra các thiết lập bắt buộc   tháng này',
      ].join('\n'),
    },
    {
      type: 'terms',
      items: [
        { term: 'On-call', definition: 'Là người sẽ bị đánh thức. Việc này nên luân phiên, và nên đủ hiếm để còn chịu được.' },
        { term: 'Runbook', definition: 'Các bước viết sẵn cho một tình huống đã biết, để không ai phải thông minh vào nửa đêm.' },
        { term: 'Mitigation', definition: 'Việc chấm dứt thiệt hại. Sửa nguyên nhân có thể làm sau.' },
        { term: 'Blast radius', definition: 'Phạm vi bị ảnh hưởng khi một thứ hỏng.' },
        { term: 'Blameless postmortem', definition: 'Bản báo cáo tìm điểm yếu của hệ thống chứ không tìm người có lỗi. Nếu không, chẳng ai kể lại điều thật sự đã xảy ra.' },
      ],
    },
  ],
  check: [
    {
      question: 'Sau một lần phát hành, một nửa số pod api bị crash. Nửa còn lại là pod cũ và vẫn chạy, khách không nhận ra gì. Việc nào làm trước?',
      options: [
        'Khởi động lại mọi pod để chúng bắt đầu từ trạng thái sạch',
        'Undo bản phát hành, rồi đọc log của các pod đã crash',
        'Xoá các pod bị crash cho tới khi chúng khởi động được',
        'Tăng số replica',
      ],
      answer: 1,
      explanation: 'Undo vừa nhanh, vừa an toàn, vừa lặp lại được. Nó còn giữ cho những pod khoẻ cuối cùng không bị mất ở bước kế tiếp. Restart sẽ đặt cả nửa đang chạy tốt vào rủi ro.',
    },
    {
      question: 'Cửa hàng trả 503 kèm “no available server”, trong khi mọi pod api đều Running và 1/1. Lệnh nào đưa bạn tới gần nguyên nhân nhất?',
      options: ['`kubectl logs deploy/api`', '`kubectl top pods`', '`kubectl get endpointslices`', '`kubectl rollout undo deploy/api`'],
      answer: 2,
      explanation: 'Các pod đã sẵn sàng, nhưng Traefik không thấy pod nào sau Service. EndpointSlice cho biết Service có nhìn thấy chúng không. Nếu nó trống, selector và label không khớp nhau.',
    },
    {
      question: 'Cần rollback một bản phát hành của payments. Bản đó còn mang theo một giá trị mới trong ConfigMap. `kubectl rollout undo` làm gì với giá trị ấy?',
      options: ['Không làm gì, ConfigMap giữ nguyên như hiện tại', 'Khôi phục luôn giá trị cũ', 'Xoá ConfigMap', 'Từ chối chạy cho tới khi ConfigMap được khôi phục'],
      answer: 0,
      explanation: 'Undo chỉ đổi template của pod. Phiên bản cũ sẽ khởi động với thiết lập mới, và đó có thể là sự kết hợp chưa ai từng kiểm thử.',
    },
    {
      question: 'postgres-0 nằm ở Terminating từ lúc máy của nó mất mạng. Vì sao không nên ép xoá ngay?',
      options: [
        'Vì ép xoá sẽ xoá luôn volume',
        'Vì scheduler sẽ từ chối pod mới',
        'Vì StatefulSet không thể tạo lại pod trùng tên',
        'Vì database cũ có thể vẫn đang chạy ở đó và ghi vào volume của nó',
      ],
      answer: 3,
      explanation: 'Kubernetes không nhìn thấy được chương trình trên cỗ máy mất liên lạc đã dừng hay chưa. Hãy chắc chắn điều đó trước: tắt máy, hoặc báo cho cluster rằng máy đã ngừng phục vụ. Khi đó việc thay thế mới an toàn.',
    },
  ],
};
