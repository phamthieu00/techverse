import { L } from '@techverse/i18n';
import { shellBuiltins, type Command, type Manual } from '@techverse/practice-room';

const MANUAL: Manual = [
  {
    title: L('See what is going on', 'Xem chuyện gì đang diễn ra'),
    entries: [
      ['kubectl get', 'kubectl get pods -o wide', L('list objects; -A for every namespace, -w to watch', 'liệt kê đối tượng; -A cho mọi namespace, -w để theo dõi')],
      ['kubectl describe', 'kubectl describe pod NAME', L('one object in detail, with its events at the bottom', 'chi tiết một đối tượng, event nằm ở cuối')],
      ['kubectl logs', 'kubectl logs deploy/api --previous', L('what a container wrote; --previous is the run before the crash', 'log của container; --previous là lần chạy trước khi crash')],
      ['kubectl events', 'kubectl events --types=Warning', L('recent events, oldest first', 'các event gần đây, cũ nhất đứng đầu')],
      ['kubectl top', 'kubectl top pods', L('CPU and memory in use', 'CPU và bộ nhớ đang dùng')],
      ['kubectl explain', 'kubectl explain deploy.spec.strategy', L('what a field means, from the cluster itself', 'ý nghĩa của một trường, do chính cluster trả lời')],
      ['curl', 'curl -i https://shop.paperboat.example/', L('ask the shop the way a customer does', 'gọi vào shop như một khách hàng')],
    ],
  },
  {
    title: L('Release and configure', 'Phát hành và cấu hình'),
    entries: [
      ['kubectl apply', 'kubectl apply -f shop/k8s/api.yaml', L('make the cluster match a file; `diff -f` shows the change first', 'làm cluster khớp với file; `diff -f` cho xem thay đổi trước')],
      ['kubectl set', 'kubectl set image deploy/api api=IMAGE', L('change image, env or resources', 'đổi image, biến môi trường hoặc resources')],
      ['kubectl rollout', 'kubectl rollout status deploy/api', L('status, history, undo, restart, pause, resume', 'status, history, undo, restart, pause, resume')],
      ['kubectl scale', 'kubectl scale deploy/api --replicas=5', L('change the number of pods', 'đổi số lượng pod')],
      ['kubectl edit', 'kubectl edit configmap api-config', L('change a live object in the editor', 'sửa đối tượng đang chạy trong trình soạn thảo')],
      ['helm', 'helm upgrade --install redis …', L('install and upgrade charts', 'cài và nâng cấp chart')],
      ['docker', 'docker build -t notify:0.3.0 notify', L('build, run and push images on this machine', 'build, chạy và đẩy image trên máy này')],
      ['docker compose', 'docker compose up -d', L('several containers from one file; run it where compose.yaml lies', 'nhiều container từ một file; chạy ở nơi có compose.yaml')],
    ],
  },
  {
    title: L('Work inside', 'Làm việc bên trong'),
    entries: [
      ['kubectl exec', 'kubectl exec -it deploy/api -- sh', L('a shell in a running container', 'mở shell trong container đang chạy')],
      ['kubectl debug', 'kubectl debug -it POD --image=busybox', L('a helper container next to one that has no shell', 'container trợ giúp đặt cạnh container không có shell')],
      ['kubectl port-forward', 'kubectl port-forward svc/api 8080:80', L('reach a pod from this machine', 'truy cập một pod từ máy này')],
      ['kubectl drain', 'kubectl drain NODE --ignore-daemonsets', L('empty a node before you work on it; `uncordon` opens it again', 'dọn trống một node trước khi bảo trì; `uncordon` để mở lại')],
      ['ssh', 'ssh worker-1', L('log in to a node: systemctl, journalctl, crictl, df', 'đăng nhập vào node: systemctl, journalctl, crictl, df')],
      ['psql', 'kubectl exec -it postgres-0 -- psql -U shop', L('talk to the database', 'làm việc với database')],
      ['nginx', 'kubectl exec deploy/web -- nginx -t', L('check a configuration; `nginx -s reload` loads it', 'kiểm tra cấu hình; `nginx -s reload` để nạp nó')],
    ],
  },
  {
    title: L('Around the shell', 'Trong shell'),
    entries: [
      ['nano', 'nano shop/k8s/api.yaml', L('edit a file', 'sửa một file')],
      ['cat', "cat > app.yaml <<'EOF'", L('write a file at the prompt, up to a line with EOF; you can paste a whole manifest', 'ghi file ngay tại prompt, tới dòng EOF thì dừng; dán cả một manifest cũng được')],
      ['for', 'for i in {1..5}; do curl -sI URL; done', L('repeat commands for each word', 'lặp lại lệnh cho từng từ')],
      ['jq', "kubectl get pods -o json | jq '.items[].metadata.name'", L('take values out of JSON; base64 -d opens a secret', 'lấy giá trị từ JSON; base64 -d để đọc secret')],
      ['watch', 'watch -n 5 kubectl get pods', L('repeat a command for a few rounds', 'lặp lại một lệnh trong vài vòng')],
      ['sleep', 'sleep 30', L('let the cluster work for a while', 'để cluster làm việc một lúc')],
    ],
  },
];

const FOOTER = L('Every command has --help: kubectl rollout --help. `k` is short for kubectl. Time here moves only when you type; `sleep 30` lets it pass.', 'Lệnh nào cũng có --help: kubectl rollout --help. `k` là viết tắt của kubectl. Thời gian ở đây chỉ trôi khi bạn gõ lệnh; `sleep 30` để cho nó trôi.');

const k: Command = (ctx, args) => ctx.session.exec(ctx, ['kubectl', ...args]);
export const BUILTINS: Record<string, Command> = { ...shellBuiltins(MANUAL, FOOTER), k };
