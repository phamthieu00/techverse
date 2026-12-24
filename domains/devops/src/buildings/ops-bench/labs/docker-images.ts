import { L } from '@techverse/i18n';
import type { Image } from '../../../ops/cluster/registry';
import type { OpsLab } from '../../../ops/lab';
import { did } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench, typed } from './lab';

export const REMOTE = 'registry.paperboat.example/shop/notify:0.3.0';
/** What the first Dockerfile gets wrong, one line each. */
export const GOOD_DOCKERFILE = `FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER node
CMD ["node", "server.js"]
`;

const image = (lab: OpsLab, ref: string): Image | undefined => lab.docker.images.get(ref);
const LIMIT_MI = 260;
/** Small, not root, stops when it is asked to. */
export const isLean = (found: Image | undefined): boolean => found !== undefined && found.sizeMi < LIMIT_MI && found.user !== '' && found.user !== 'root' && found.user !== '0';
const project = (lab: OpsLab) => [...lab.docker.boxes.values()].filter((box) => box.spec.labels['com.docker.compose.project'] === 'shop-dev');

export const dockerImages = bench({
  id: 'docker-images',
  brief: L(
    'In ~/notify lies a small service with a Dockerfile written in a hurry. It works, and it is slow, huge, runs as root and carries a password. Look first, then build it the way production wants it.',
    'Trong ~/notify có một dịch vụ nhỏ với Dockerfile viết vội. Nó chạy được, nhưng chậm, nặng, chạy bằng root và mang theo cả mật khẩu. Hãy xem trước, rồi build lại đúng như production cần.',
  ),
  debrief: L(
    'Same program, a fraction of the size, no secret inside, and it stops within a second when it is asked to. The registry holds it now, so any machine can run it. Compose is right for one machine; for seven of them there is Kubernetes.',
    'Vẫn chương trình đó, dung lượng chỉ còn một phần, không có bí mật bên trong, và dừng trong một giây khi được yêu cầu. Registry đã giữ nó, nên máy nào cũng chạy được. Compose hợp với một máy; còn với bảy máy thì có Kubernetes.',
  ),
  objectives: [
    step('learn', 'first', L('Build ~/notify as `notify:dev`, just as it is', 'Build ~/notify thành `notify:dev`, giữ nguyên như hiện tại'), L('`docker build -t NAME:TAG FOLDER`. The folder is what the build can see: its context.', '`docker build -t TÊN:TAG THƯ_MỤC`. Thư mục là những gì quá trình build thấy được: context của nó.'), ['docker build -t notify:dev notify'], (lab) => image(lab, 'notify:dev') !== undefined),
    step(
      'learn',
      'layers',
      L('Read what it is made of: its size, and the layers with `docker history`', 'Xem nó được làm từ gì: dung lượng, và các lớp bằng `docker history`'),
      L('Every line of a Dockerfile that changes files is a layer. The largest ones are where to save. While you are there, look for .env in the finished image.', 'Mỗi dòng Dockerfile làm thay đổi file là một lớp. Lớp lớn nhất là chỗ để tiết kiệm. Nhân tiện, hãy tìm .env trong image đã build.'),
      ['docker images', 'docker history notify:dev', 'docker run --rm notify:dev cat .env'],
      (lab) => did(lab, 'docker:history:notify'),
    ),
    step(
      'practice',
      'ignore',
      L('Keep `node_modules` and `.env` out of the build with a `.dockerignore`', 'Giữ `node_modules` và `.env` ngoài quá trình build bằng `.dockerignore`'),
      L('The file lies next to the Dockerfile and has one pattern per line, like .gitignore.', 'File nằm cạnh Dockerfile, mỗi dòng một mẫu, giống .gitignore.'),
      [`printf 'node_modules\\n.env\\n' > notify/.dockerignore`],
      ({ bastion: { fs } }) => {
        const path = '/home/ops/notify/.dockerignore';
        const lines = fs.exists(path) ? fs.read(path).split('\n').map((line) => line.trim().replace(/^\/|\/$/g, '')) : [];
        return ['node_modules', '.env'].every((name) => lines.some((line) => line === name || line === `**/${name}`));
      },
    ),
    step(
      'practice',
      'lean',
      L('Rewrite the Dockerfile and build `notify:0.3.0`: small base image, dependencies in a layer of their own, no root, and a CMD that hears the signal to stop', 'Viết lại Dockerfile và build `notify:0.3.0`: image nền nhỏ, dependency nằm ở lớp riêng, không dùng root, và CMD nghe được tín hiệu dừng'),
      L('Start from node:24-alpine. Copy package.json and the lock file first and run `npm ci --omit=dev`: that layer is built again only when they change. `USER node` exists in the image already. Write CMD as a list, or a shell stands between Docker and your program.', 'Bắt đầu từ node:24-alpine. Copy package.json và file lock trước rồi chạy `npm ci --omit=dev`: lớp này chỉ build lại khi hai file đó đổi. `USER node` đã có sẵn trong image. Viết CMD dạng danh sách, nếu không sẽ có một shell chắn giữa Docker và chương trình.'),
      [...typed('notify/Dockerfile', GOOD_DOCKERFILE), 'docker build -t notify:0.3.0 notify', 'docker images'],
      (lab) => isLean(image(lab, 'notify:0.3.0')),
    ),
    step(
      'practice',
      'run',
      L('Run it as `notify` with the settings from `notify/.env` on port 8080, and ask for `/healthz`', 'Chạy nó với tên `notify`, dùng thiết lập trong `notify/.env`, cổng 8080, rồi gọi `/healthz`'),
      L('`--env-file` reads the settings when the container starts. That is where a secret belongs: next to the image, never in it.', '`--env-file` đọc thiết lập lúc container khởi động. Bí mật thuộc về chỗ đó: bên cạnh image, không bao giờ nằm trong image.'),
      ['docker run -d --name notify --env-file notify/.env -p 8080:8080 notify:0.3.0', 'sleep 3', 'curl -i localhost:8080/healthz'],
      (lab) => did(lab, 'http:localhost:8080/healthz:200') && [...lab.docker.boxes.values()].some((box) => box.spec.name === 'notify' && box.spec.ref === 'notify:0.3.0'),
    ),
    step(
      'practice',
      'stop',
      L('Stop it, and see that it leaves with exit code 0', 'Dừng nó, và xem nó thoát với mã 0'),
      L('`docker stop` asks politely with SIGTERM and pulls the plug after ten seconds. Code 137 would mean that nobody had listened.', '`docker stop` lịch sự yêu cầu bằng SIGTERM và rút phích sau mười giây. Mã 137 nghĩa là chẳng ai nghe.'),
      ['docker stop notify', 'docker ps -a', 'docker rm notify'],
      (lab) => did(lab, 'docker:stop') && did(lab, 'docker:rm') && ![...lab.docker.boxes.values()].some((box) => box.spec.name === 'notify' && box.state === 'running'),
    ),
    step(
      'practice',
      'push',
      L(`Push it to the company registry as \`${REMOTE}\``, `Đẩy nó lên registry của công ty với tên \`${REMOTE}\``),
      L('The name of an image says where it lives, so give it a second name with `docker tag`. The registry wants a login: user `deployer`, password `boat-pull-7731`.', 'Tên image cho biết nó nằm ở đâu, nên hãy đặt cho nó tên thứ hai bằng `docker tag`. Registry cần đăng nhập: user `deployer`, mật khẩu `boat-pull-7731`.'),
      [`docker tag notify:0.3.0 ${REMOTE}`, 'echo boat-pull-7731 | docker login registry.paperboat.example -u deployer --password-stdin', `docker push ${REMOTE}`],
      (lab) => did(lab, `docker:push:${REMOTE}`) && lab.cluster.registry.find(REMOTE) !== undefined,
    ),
    step(
      'build',
      'compose',
      L('Start the whole shop for development from ~/shop-dev with Compose, until all four services run', 'Khởi động cả shop để phát triển từ ~/shop-dev bằng Compose, tới khi cả bốn dịch vụ đều chạy'),
      L('Go into the folder and run `docker compose up -d`. It builds, makes a network and a volume, and waits for the database before it starts notify. `docker compose ps` shows the health.', 'Vào thư mục và chạy `docker compose up -d`. Nó build, tạo mạng và volume, rồi đợi database trước khi khởi động notify. `docker compose ps` cho xem tình trạng.'),
      ['cd shop-dev', 'docker compose up -d', 'docker compose ps', 'curl localhost:8000'],
      (lab) => project(lab).filter((box) => box.state === 'running').length >= 4,
      { once: true },
    ),
    step(
      'build',
      'down',
      L('Take it down again and keep the data of the database', 'Hạ nó xuống và giữ lại dữ liệu của database'),
      L('`docker compose down` removes containers and the network. The volume stays unless you add `-v`, which is the option people regret.', '`docker compose down` xoá container và mạng. Volume ở lại trừ khi bạn thêm `-v`, tuỳ chọn mà người ta hay hối hận.'),
      ['docker compose down', 'docker volume ls'],
      (lab, since) => lab.world.now >= since && project(lab).length === 0 && lab.docker.volumes.has('shop-dev_db-data'),
      { final: true },
    ),
  ],
});
