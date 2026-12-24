import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Bảy cỗ máy và một cửa hàng' },
    {
      type: 'p',
      text: 'Trên laptop, Kubernetes là một chương trình đã được ai đó đóng gói sẵn cho bạn. Trên production, nó là một nhóm máy với khoảng ba mươi chương trình cùng làm việc, và mỗi chương trình đều có thể hỏng riêng. Căn phòng này trao cho bạn một cluster như thế: cửa hàng văn phòng phẩm Paperboat đang chạy trên đó, có cả khách hàng. Trước mặt bạn là những thứ sau.',
    },
    {
      type: 'table',
      head: ['Máy', 'Số lượng', 'Làm gì'],
      rows: [
        ['**bastion**', '1', 'Bàn làm việc của bạn. kubectl, helm và docker được cài ở đây, và chỉ từ đây bạn mới tới được các máy khác.'],
        ['**cp-1 đến cp-3**', '3', 'Control plane. Nó lưu những gì cần chạy và lo cho điều đó thành hiện thực. Ứng dụng không chạy ở đây.'],
        ['**worker-1 đến worker-4**', '4', 'Chúng chạy các pod: cửa hàng, một bản sao nhỏ tên là staging, và phần nền tảng quanh cả hai.'],
      ],
    },
    { type: 'heading', text: 'Control plane: ai là người quyết định' },
    {
      type: 'table',
      head: ['Bộ phận', 'Làm gì', 'Khi nó biến mất, bạn thấy gì'],
      rows: [
        ['**etcd**', 'Trí nhớ duy nhất của cluster. Một thay đổi chỉ được tính khi đa số thành viên đã ghi lại.', 'Mất một trong ba: không thấy gì. Mất hai: không thay đổi được gì nữa.'],
        ['**kube-apiserver**', 'Cánh cửa duy nhất vào etcd. Ai cũng phải đi qua: bạn, các kubelet, các controller.', 'kubectl không nhận được trả lời. Các pod vẫn chạy.'],
        ['**kube-scheduler**', 'Chọn máy cho mỗi pod mới.', 'Pod mới nằm ở `Pending`, và thậm chí không có event nào nói vì sao.'],
        ['**kube-controller-manager**', 'So điều mong muốn với điều đang có, rồi lấp khoảng cách.', 'Rollout đứng yên, và không ai thay thế pod đã chết.'],
        ['**kubelet**, trên mỗi máy', 'Khởi động container, chạy các probe và báo cáo lại.', 'Node chuyển sang `NotReady`. Khoảng năm phút sau, pod của nó được thay ở nơi khác.'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Mất control plane không có nghĩa là mất cửa hàng',
      text: 'Container đang chạy vẫn chạy, và các quy tắc mạng trên từng máy vẫn còn đó. Thứ bạn mất là khả năng phản ứng: không rollout, không thay thế, không mở rộng. Việc này khẩn cấp, nhưng bạn vẫn có thời gian để suy nghĩ.',
    },
    { type: 'heading', text: 'Những gì Kubernetes để lại cho bạn' },
    {
      type: 'p',
      text: 'Phần lớn những gì bạn thấy trong `kubectl get pods -A` không thuộc về Kubernetes. Kubernetes định nghĩa ổ cắm; bạn chọn thứ gì cắm vào. Ở công ty khác, bảng này sẽ có những cái tên khác, nhưng vẫn là những hàng này.',
    },
    {
      type: 'table',
      head: ['Công việc', 'Ở đây do ai làm', 'Nếu thiếu'],
      rows: [
        ['Mạng cho pod và NetworkPolicy', 'Calico', 'Node nằm ở `NotReady`. Không có plugin thực thi thì policy chỉ là chữ.'],
        ['Tên bên trong cluster', 'CoreDNS', 'Chương trình vẫn chạy, nhưng không tìm thấy nhau nữa.'],
        ['Địa chỉ cho bên ngoài', 'MetalLB', 'Service kiểu LoadBalancer chờ `EXTERNAL-IP` mãi mãi. Trên cloud, nhà cung cấp lo việc này.'],
        ['Cửa trước', 'Traefik', 'Ingress chỉ là một điều ước cho tới khi có controller đọc nó.'],
        ['Chứng chỉ', 'cert-manager', 'Phải có người nhớ ngày hết hạn.'],
        ['Ổ đĩa', 'một CSI driver', 'Claim nằm ở `Pending`.'],
        ['CPU và bộ nhớ đang dùng', 'metrics-server', '`kubectl top` và autoscaler bị mù.'],
        ['Canh chừng và đánh thức', 'Prometheus và Alertmanager', 'Khách hàng chính là hệ thống giám sát của bạn.'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Vì sao là Traefik mà không phải Ingress NGINX',
      text: 'Nhiều năm liền, Ingress NGINX là cửa trước quen thuộc, và nhiều bài hướng dẫn vẫn dùng nó. Dự án này đã ngừng từ tháng 3 năm 2026 và không còn nhận bản vá bảo mật. Bản thân đối tượng Ingress thì giống nhau với mọi controller; khác nhau là ở các annotation. Cluster mới thường đi thẳng tới Gateway API, thế hệ kế tiếp của Ingress.',
    },
    { type: 'heading', text: 'Đường đi của một request' },
    {
      type: 'p',
      text: 'Khi có thứ gì không truy cập được, hãy đi con đường này từ ngoài vào trong và dừng ở bước đầu tiên không ổn. Mỗi bước đều có một lệnh để xem.',
    },
    {
      type: 'code',
      title: 'Từ khách hàng tới pod',
      code: [
        'curl -i https://shop.paperboat.example/api/products',
        '',
        'MetalLB        kubectl get svc -n traefik          có EXTERNAL-IP chưa?',
        'Traefik        kubectl get pods -n traefik         cửa trước có chạy không?',
        'Ingress        kubectl describe ingress shop       /api dẫn tới Service nào?',
        'Service        kubectl get svc api -o wide         nó tìm những label nào?',
        'EndpointSlice  kubectl get endpointslices          đứng sau nó là những pod nào?',
        'Pod            kubectl logs deploy/api             request đã tới nơi chưa?',
      ].join('\n'),
    },
    { type: 'heading', text: 'Điều gì làm nên production' },
    {
      type: 'list',
      items: [
        '**Thứ gì cũng có hơn một.** Ba pod api, cùng `topologySpreadConstraints` giữ chúng trên các máy khác nhau.',
        '**Request và limit.** Scheduler lập kế hoạch theo request. Limit không cho một chương trình lấy hết mọi thứ.',
        '**Probe.** Readiness quyết định ai được nhận khách. Liveness quyết định ai bị khởi động lại.',
        '**PodDisruptionBudget.** Nó không cho việc bảo trì lấy đi quá nhiều pod cùng lúc.',
        '**Autoscaler và quota.** Một bên thêm pod khi nhiều việc, bên kia nói tới đâu là hết.',
        '**Mặc định là đóng.** Một policy `default-deny` cho mạng, và những role chỉ cho phép đúng điều cần thiết.',
        '**Bản sao lưu nằm ngoài database.** Replica bảo vệ bạn khỏi máy móc hỏng, bản sao lưu bảo vệ bạn khỏi con người.',
      ],
    },
    { type: 'heading', text: 'Boong Thực Hành hoạt động thế nào' },
    {
      type: 'list',
      items: [
        '**Tất cả được mô phỏng trong trình duyệt.** Bảy cỗ máy, một registry, một Docker engine và cả khách hàng. Không lệnh nào rời khỏi trang này.',
        '**Thời gian trôi khi bạn gõ lệnh.** Mỗi lệnh mất vài giây, `kubectl rollout status` mất đúng thời gian nó phải đợi, và `sleep 30` cho nửa phút trôi qua.',
        '**Kết quả mới tính, không phải câu lệnh.** Danh sách bên cạnh nhìn vào trạng thái của cluster. patch, edit hay apply: cách nào tới đích cũng đúng.',
        '**Bạn không thể làm hỏng gì vĩnh viễn.** “Làm lại từ đầu” sẽ dựng lại toàn bộ cluster.',
        '**Đây là bản thu nhỏ của công cụ thật.** Các lệnh và tuỳ chọn thông dụng đều có. Thứ gì thiếu sẽ tự báo, và `--help` cho xem những gì đang có.',
      ],
    },
    { type: 'heading', text: 'Bảng tra nhanh' },
    {
      type: 'table',
      head: ['Bạn muốn', 'Gõ', 'Nên biết'],
      rows: [
        ['Xem đang có gì', '`kubectl get pods -o wide`', '`-A` cho mọi namespace, `-l app=api` cho một chương trình'],
        ['Biết vì sao', '`kubectl describe pod TÊN`', 'Các event ở cuối là phần hữu ích nhất'],
        ['Nghe chương trình nói', '`kubectl logs deploy/api`', '`--previous` cho xem lần chạy trước khi crash'],
        ['Thay đổi thứ gì đó', '`kubectl diff -f FILE`, rồi `apply -f FILE`', 'Thứ không có trong file sẽ mất ở lần apply sau'],
        ['Phát hành', '`kubectl set image deploy/api api=IMAGE`', '`kubectl rollout status deploy/api` đợi tới khi xong'],
        ['Quay lại', '`kubectl rollout undo deploy/api`', '`rollout history` cho biết lùi được tới đâu'],
        ['Nhìn vào bên trong', '`kubectl exec -it deploy/api -- sh`', 'Image không có shell? `kubectl debug` mang theo một cái'],
        ['Hỏi sách hướng dẫn', '`kubectl explain deployment.spec.strategy`', 'Nội dung lấy từ chính cluster nên đúng với phiên bản của nó'],
        ['Build image', '`docker build -t TÊN:TAG THƯ_MỤC`', '`docker history` cho biết dung lượng đến từ đâu'],
        ['Làm việc trên một máy', '`ssh worker-1`', 'systemctl, journalctl và crictl chạy được cả khi không có API server'],
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Quorum', definition: 'Đa số phải đồng ý. Trong ba thành viên etcd, hai là đủ. Vì thế số lượng của chúng là số lẻ: thêm máy thứ tư cũng không cho phép bạn mất thêm máy nào.' },
        { term: 'Control loop', definition: 'So điều mong muốn với điều đang có, làm một bước, rồi bắt đầu lại. Gần như mọi thứ trong Kubernetes hoạt động như vậy.' },
        { term: 'DaemonSet', definition: 'Mỗi máy một pod: cho mạng, cho ổ đĩa, cho việc đo đạc.' },
        { term: 'Static pod', definition: 'Pod mà kubelet khởi động từ một file trên máy. Chính control plane khởi động theo cách này, trước khi có API server nào để hỏi.' },
        { term: 'Bastion', definition: 'Cỗ máy duy nhất mà từ đó có thể quản trị các máy còn lại.' },
      ],
    },
  ],
  check: [
    {
      question: 'Hai trong ba thành viên etcd ngừng hoạt động. Điều gì xảy ra với cửa hàng?',
      options: [
        'Mọi pod bị dừng, vì cluster đã mất trạng thái',
        'Các pod vẫn phục vụ khách, nhưng không thay đổi hay thay thế được gì',
        'Không có gì cả, thành viên cuối cùng sẽ tiếp quản',
        'Các worker khởi động lại để tìm control plane mới',
      ],
      answer: 1,
      explanation: 'Một trên ba không phải đa số, nên không ghi lại được thay đổi nào nữa. Container đang chạy thì không cần etcd. Cửa hàng vẫn mở, nhưng đã mất mọi thứ có thể sửa chữa nó.',
    },
    {
      question: 'Pod mới nằm ở Pending, và `kubectl describe pod` không có event nào. Bạn nhìn vào đâu?',
      options: ['Bộ nhớ của các node', 'Tên image', 'kube-scheduler', 'Readiness probe'],
      answer: 2,
      explanation: 'Scheduler không tìm được chỗ thì sẽ nói ra bằng một event. Im lặng nghĩa là chưa ai thử cả. Hãy xem các pod scheduler trong kube-system.',
    },
    {
      question: 'Bạn apply một Ingress trong cluster mới, và không có gì xảy ra. Lý do nào dễ xảy ra nhất?',
      options: ['Chưa cài ingress controller nào nhận trách nhiệm về nó', 'Ingress cần một ngày mới có hiệu lực', 'Service phải là kiểu LoadBalancer', 'Ingress chỉ hoạt động với HTTPS'],
      answer: 0,
      explanation: 'Kubernetes lưu đối tượng đó lại và không làm gì với nó. Phải có một controller như Traefik đang chạy, và Ingress phải nêu đúng class của controller đó.',
    },
    {
      question: 'PodDisruptionBudget với `minAvailable: 2` bảo vệ api khỏi điều gì?',
      options: ['Khỏi một cỗ máy bị mất điện', 'Khỏi một bản phát hành crash ngay lúc khởi động', 'Khỏi tải quá cao', 'Khỏi một lần drain lấy đi quá nhiều pod cùng lúc'],
      answer: 3,
      explanation: 'Budget được hỏi trước khi pod bị evict một cách chủ động, ví dụ bởi `kubectl drain`. Mất điện thì chẳng hỏi ai, còn rollout đi theo strategy của riêng nó.',
    },
  ],
};
