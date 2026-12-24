import { L } from '@techverse/i18n';
import type { Box } from '../../../ops/docker/engine';
import type { OpsLab } from '../../../ops/lab';
import { did } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const boxes = (lab: OpsLab): Box[] => [...lab.docker.boxes.values()];
const running = (lab: OpsLab, name: string): Box | undefined => boxes(lab).find((box) => box.spec.name === name && box.state === 'running');
const BUILT_IN = ['bridge', 'host', 'none'];

export const dockerContainers = bench({
  id: 'docker-containers',
  brief: L(
    'Before a container lands in a cluster it runs on one machine, and there you can touch everything. Start one, look inside, and find out what is lost when it goes away and what stays.',
    'Trước khi vào cluster, container chạy trên một máy, và ở đó bạn chạm được vào mọi thứ. Hãy khởi động một cái, nhìn vào bên trong, và tìm hiểu cái gì mất đi, cái gì ở lại khi nó biến mất.',
  ),
  debrief: L(
    'A container is a process with its own view of the world: files from the image, ports only if you publish them, names from its network. What has to outlive it belongs in a volume. In Kubernetes you will meet all of it again: Service, PersistentVolumeClaim, limits.',
    'Container là một tiến trình có cái nhìn riêng về thế giới: file lấy từ image, cổng chỉ mở khi bạn publish, tên lấy từ mạng của nó. Thứ gì cần sống lâu hơn nó thì phải nằm trong volume. Sang Kubernetes bạn sẽ gặp lại tất cả: Service, PersistentVolumeClaim, limit.',
  ),
  objectives: [
    step(
      'learn',
      'run',
      L('Run `nginx:1.29-alpine` in the background as `web`, and publish its port 80 as 8080', 'Chạy nền `nginx:1.29-alpine` với tên `web`, publish cổng 80 của nó thành 8080'),
      L('`-d` puts it in the background, `--name` gives it a name, and `-p` takes HOST:CONTAINER, in this order.', '`-d` cho chạy nền, `--name` đặt tên, còn `-p` nhận HOST:CONTAINER, đúng theo thứ tự này.'),
      ['docker run -d --name web -p 8080:80 nginx:1.29-alpine', 'docker ps'],
      (lab) => running(lab, 'web')?.spec.ports.some((port) => port.host === 8080 && port.container === 80) === true,
    ),
    step('learn', 'ask', L('Ask it for its page on `localhost:8080`', 'Gọi trang của nó ở `localhost:8080`'), L('`curl -i` shows the status line and the headers as well.', '`curl -i` cho xem cả dòng trạng thái và header.'), ['curl -i localhost:8080'], (lab) => did(lab, 'http:localhost:8080/:200')),
    step('learn', 'logs', L('Find your visit in its log', 'Tìm lượt truy cập của bạn trong log'), L('A container writes its log to standard output, and Docker keeps it. No file, no login.', 'Container ghi log ra standard output, và Docker giữ lại. Không cần file, không cần đăng nhập.'), ['docker logs web'], (lab) => did(lab, 'docker:logs:web')),
    step(
      'learn',
      'inside',
      L('Go inside and replace the page `/usr/share/nginx/html/index.html`', 'Vào bên trong và thay trang `/usr/share/nginx/html/index.html`'),
      L('`docker exec -it web sh` opens a shell in the running container. Write the file there, then ask for the page again.', '`docker exec -it web sh` mở shell trong container đang chạy. Ghi file ở đó, rồi gọi lại trang.'),
      [`docker exec web sh -c "echo '<h1>Changed inside</h1>' > /usr/share/nginx/html/index.html"`, 'curl localhost:8080'],
      (lab) => {
        const web = running(lab, 'web');
        return web !== undefined && did(lab, 'docker:exec:web') && web.spec.mounts.length === 0 && !web.host.fs.read('/usr/share/nginx/html/index.html').includes('Welcome to nginx');
      },
    ),
    step(
      'practice',
      'mount',
      L('Replace `web` by a container that reads its page from the folder `~/site` on this machine, read only', 'Thay `web` bằng một container đọc trang từ thư mục `~/site` trên máy này, chỉ đọc'),
      L('What you changed inside is gone with the container. Remove it with `docker rm -f`, make the folder and a page in it, and mount the folder with `-v ~/site:/usr/share/nginx/html:ro`.', 'Những gì bạn sửa bên trong mất theo container. Xoá nó bằng `docker rm -f`, tạo thư mục và một trang trong đó, rồi mount thư mục bằng `-v ~/site:/usr/share/nginx/html:ro`.'),
      ['docker rm -f web', 'mkdir -p site', `echo '<h1>Paperboat</h1>' > site/index.html`, 'docker run -d --name web -p 8080:80 -v ~/site:/usr/share/nginx/html:ro nginx:1.29-alpine', 'curl localhost:8080'],
      (lab) => running(lab, 'web')?.spec.mounts.some((mount) => mount.kind === 'bind' && mount.source === '/home/ops/site' && mount.readOnly) === true && lab.bastion.fs.exists('/home/ops/site/index.html'),
    ),
    step(
      'practice',
      'network',
      L('Make a network `shopnet`, run Redis on it as `cache` without publishing a port, and reach it by name from a second container', 'Tạo mạng `shopnet`, chạy Redis trên đó với tên `cache` mà không publish cổng, rồi gọi nó bằng tên từ một container thứ hai'),
      L('On a network of your own, containers find each other by name. For a single question use `docker run --rm`: it cleans up after itself. `redis-cli -h cache ping` asks the question.', 'Trên một mạng tự tạo, các container tìm thấy nhau bằng tên. Chỉ hỏi một câu thì dùng `docker run --rm`: nó tự dọn sau khi xong. `redis-cli -h cache ping` là câu hỏi đó.'),
      ['docker network create shopnet', 'docker run -d --name cache --network shopnet redis:8.4-alpine', 'docker run --rm --network shopnet redis:8.4-alpine redis-cli -h cache ping'],
      (lab) => {
        const cache = running(lab, 'cache');
        return cache !== undefined && cache.spec.networks.has('shopnet') && cache.spec.ports.length === 0 && did(lab, 'dial:cache:6379');
      },
    ),
    step(
      'practice',
      'volume',
      L('Run PostgreSQL as `db` with a named volume `notes`, and create a table in it', 'Chạy PostgreSQL với tên `db`, dùng volume có tên `notes`, và tạo một bảng trong đó'),
      L('`postgres:18.1-alpine` wants `POSTGRES_PASSWORD` in its environment and keeps its data in `/var/lib/postgresql`. Give it a few seconds to start before you talk to it.', '`postgres:18.1-alpine` cần `POSTGRES_PASSWORD` trong biến môi trường và giữ dữ liệu ở `/var/lib/postgresql`. Cho nó vài giây để khởi động trước khi nói chuyện.'),
      ['docker volume create notes', 'docker run -d --name db -e POSTGRES_PASSWORD=paper -v notes:/var/lib/postgresql postgres:18.1-alpine', 'sleep 5', 'docker exec db psql -U postgres -c "CREATE TABLE notes (id int)"'],
      (lab) => running(lab, 'db') !== undefined && Object.keys(lab.docker.volumes.get('notes')?.data ?? {}).some((key) => key.startsWith('table:')),
    ),
    step(
      'practice',
      'survive',
      L('Throw `db` away, start a new one on the same volume, and see that the table is still there', 'Bỏ `db` đi, khởi động một cái mới trên cùng volume, và xem bảng vẫn còn đó'),
      L('The container is new, the volume is not. List the tables with `psql -c "\\dt"`.', 'Container thì mới, volume thì không. Liệt kê bảng bằng `psql -c "\\dt"`.'),
      ['docker rm -f db', 'docker run -d --name db -e POSTGRES_PASSWORD=paper -v notes:/var/lib/postgresql postgres:18.1-alpine', 'sleep 5', 'docker exec db psql -U postgres -c "\\dt"'],
      (lab) => {
        const { docker } = lab;
        const volume = docker.volumes.get('notes');
        const db = running(lab, 'db');
        // The first container came right after the volume; this one has to be younger than the table.
        return db !== undefined && did(lab, 'docker:rm') && Object.keys(volume?.data ?? {}).some((key) => key.startsWith('table:')) && did(lab, 'docker:exec:db') && db.created - (volume?.created ?? 0) > 12_000;
      },
    ),
    step(
      'practice',
      'limits',
      L('Start one more container that may use at most 64 MB of memory and comes back by itself, then read `docker stats`', 'Khởi động thêm một container chỉ được dùng tối đa 64 MB bộ nhớ và tự sống lại, rồi xem `docker stats`'),
      L('`--memory 64m` and `--restart unless-stopped`. `docker stats --no-stream` prints one picture instead of a film.', '`--memory 64m` và `--restart unless-stopped`. `docker stats --no-stream` in một khung hình thay vì cả bộ phim.'),
      ['docker run -d --name small --memory 64m --restart unless-stopped redis:8.4-alpine', 'docker stats --no-stream', "docker inspect small --format '{{.HostConfig.Memory}}'"],
      (lab) => did(lab, 'docker:stats') && boxes(lab).some((box) => box.state === 'running' && box.spec.memoryMi !== null && box.spec.memoryMi <= 64 && ['always', 'unless-stopped'].includes(box.spec.restart)),
    ),
    step(
      'build',
      'clean',
      L('Leave the machine as you found it: no container, no volume, no network of your own', 'Trả lại máy như lúc ban đầu: không container, không volume, không mạng tự tạo'),
      L('`docker ps -aq` lists every container by its ID, and `docker rm -f` takes the whole list. Volumes are not removed along with containers, and that is on purpose.', '`docker ps -aq` liệt kê ID của mọi container, và `docker rm -f` nhận cả danh sách đó. Volume không bị xoá theo container, và đó là chủ ý.'),
      ['docker rm -f $(docker ps -aq)', 'docker network rm shopnet', 'docker volume rm notes', 'docker ps -a'],
      (lab) => boxes(lab).length === 0 && lab.docker.volumes.size === 0 && [...lab.docker.networks.keys()].every((name) => BUILT_IN.includes(name)),
    ),
  ],
});
