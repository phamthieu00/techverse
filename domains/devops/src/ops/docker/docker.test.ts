import { describe, expect, it } from 'vitest';
import { openLab } from '../lab';
import { put } from '../room/checks';
import { typeIn } from '../room/solve';

describe('docker', () => {
  it('runs, looks inside, stops and removes', () => {
    const lab = openLab();
    expect(typeIn(lab, 'docker run -d --name web -p 8080:80 nginx:1.29-alpine')).toMatch(/[0-9a-f]{64}$/);
    expect(typeIn(lab, 'docker ps')).toMatch(/0\.0\.0\.0:8080->80\/tcp.* web/);
    expect(typeIn(lab, 'curl -s localhost:8080')).toContain('Welcome to nginx');
    expect(typeIn(lab, 'docker logs web')).toContain('GET / HTTP/1.1');
    expect(typeIn(lab, "docker inspect -f '{{.State.Status}}' web")).toBe('running');
    expect(typeIn(lab, "docker inspect -f '{{range $name, $net := .NetworkSettings.Networks}}{{$name}}{{end}}' web")).toBe('bridge');
    expect(typeIn(lab, "docker inspect -f '{{.State' web")).toContain('template parsing error');
    expect(typeIn(lab, 'docker rm web')).toContain('container is running');
    typeIn(lab, 'docker stop web');
    expect(typeIn(lab, 'docker ps')).not.toContain('web');
    expect(typeIn(lab, 'docker ps -a')).toContain('Exited (0)');
    expect(typeIn(lab, 'curl -s localhost:8080; echo $?').trim()).toMatch(/7$/);
    typeIn(lab, 'docker rm web');
    expect(typeIn(lab, 'docker ps -aq')).toBe('');
  });

  it('gives up a port only once', () => {
    const lab = openLab();
    typeIn(lab, 'docker run -d --name one -p 8080:80 nginx:1.29-alpine');
    expect(typeIn(lab, 'docker run -d --name two -p 8080:80 nginx:1.29-alpine')).toContain('port is already allocated');
    expect(typeIn(lab, 'docker run -d --name one nginx:1.29-alpine')).toContain('is already in use by container');
  });

  it('resolves names on networks of your own only', () => {
    const lab = openLab();
    typeIn(lab, 'docker run -d --name plain redis:8.4-alpine', 'docker network create net', 'docker run -d --name cache --network net redis:8.4-alpine');
    expect(typeIn(lab, 'docker run --rm --network net redis:8.4-alpine redis-cli -h cache ping')).toContain('PONG');
    expect(typeIn(lab, 'docker run --rm redis:8.4-alpine redis-cli -h plain ping')).not.toContain('PONG');
  });

  it('keeps a volume, and forgets what was written beside it', () => {
    const lab = openLab();
    typeIn(lab, 'docker run --name a -v keep:/data alpine:3.23 sh -c "echo kept > /data/x; echo lost > /tmp/y"', 'docker rm a');
    expect(typeIn(lab, 'docker run --rm -v keep:/data alpine:3.23 cat /data/x')).toContain('kept');
    expect(typeIn(lab, 'docker run --rm -v keep:/data alpine:3.23 cat /tmp/y')).toContain('No such file');
    expect(typeIn(lab, 'docker volume ls -q')).toContain('keep');
  });

  it('builds layer by layer and reuses what has not changed', () => {
    const lab = openLab();
    put(lab, 'site/index.html', '<h1>one</h1>');
    put(lab, 'site/Dockerfile', 'FROM nginx:1.29-alpine\nRUN apk add --no-cache curl\nCOPY index.html /usr/share/nginx/html/\n');
    expect(typeIn(lab, 'docker build -t site:1 site')).not.toContain('CACHED [2/3]');
    expect(typeIn(lab, 'docker build -t site:1 site')).toMatch(/CACHED \[2\/3\][\s\S]*CACHED \[3\/3\]/);
    put(lab, 'site/index.html', '<h1>two</h1>');
    const third = typeIn(lab, 'docker build -t site:2 site');
    expect(third).toContain('CACHED [2/3]');
    expect(third).not.toContain('CACHED [3/3]');
    typeIn(lab, 'docker run -d -p 8080:80 site:2');
    expect(typeIn(lab, 'curl -s localhost:8080')).toContain('two');
    expect(typeIn(lab, 'docker history site:2')).toContain('COPY index.html');
  });

  it('stops a build at the line that fails', () => {
    const lab = openLab();
    put(lab, 'bad/Dockerfile', 'FROM nginx:1.29-alpine\nCOPY missing.txt /\n');
    expect(typeIn(lab, 'docker build -t bad bad')).toMatch(/missing\.txt.*not found/);
    expect(typeIn(lab, 'docker images -q bad')).toBe('');
  });

  it('asks for a login before it pushes', () => {
    const lab = openLab();
    typeIn(lab, 'docker pull nginx:1.29-alpine', 'docker tag nginx:1.29-alpine registry.paperboat.example/shop/mine:1');
    expect(typeIn(lab, 'docker push registry.paperboat.example/shop/mine:1')).toMatch(/denied|no basic auth|unauthorized/);
    expect(typeIn(lab, 'echo boat-pull-7731 | docker login registry.paperboat.example -u deployer --password-stdin')).toContain('Login Succeeded');
    expect(typeIn(lab, 'docker push registry.paperboat.example/shop/mine:1')).toContain('digest: sha256:');
  });

  it('answers mistakes in the words of docker', () => {
    const lab = openLab();
    expect(typeIn(lab, 'docker logs nobody')).toContain('No such container: nobody');
    expect(typeIn(lab, 'docker run nginx:99')).toMatch(/not found|manifest unknown/);
    expect(typeIn(lab, 'docker frobnicate')).toContain('frobnicate');
  });
});

describe('docker compose', () => {
  it('starts what a file describes, in order, and takes it away again', () => {
    const lab = openLab();
    const dir = typeIn(lab, 'ls').split(/\s+/).find((name) => typeIn(lab, `ls ${name}`).includes('compose.yaml')) ?? '';
    expect(dir).not.toBe('');
    typeIn(lab, `cd ${dir}`);
    expect(typeIn(lab, 'docker compose config --services').split('\n').length).toBeGreaterThan(1);
    typeIn(lab, 'docker compose up -d --build', 'sleep 20');
    expect(typeIn(lab, 'docker compose ps')).toContain('Up');
    typeIn(lab, 'docker compose down');
    expect(typeIn(lab, 'docker compose ps -q')).toBe('');
  });
});
