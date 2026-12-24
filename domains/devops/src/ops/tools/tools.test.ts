import { describe, expect, it } from 'vitest';
import { openLab } from '../lab';
import { put } from '../room/checks';
import { typeIn } from '../room/solve';

describe('tools on the bastion', () => {
  const lab = openLab();
  const type = (...lines: string[]) => typeIn(lab, ...lines);

  it('ask the shop from outside', () => {
    expect(type('curl -i https://shop.paperboat.example/api/products')).toContain('200');
    expect(type('curl https://nobody.example/')).toContain('Could not resolve host');
    expect(type('curl -m 3 http://10.96.0.10/')).toMatch(/timed out/i);
    expect(type('dig +short shop.paperboat.example')).toBe('203.0.113.80');
  });

  it('take JSON apart', () => {
    expect(type("kubectl get deploy -o json | jq -r '.items[].metadata.name' | head -2")).toBe('api\npayments');
    expect(type(`echo '{"a":[1,2,3]}' | jq '.a | length'`)).toBe('3');
    expect(type("kubectl get secret -o json | jq '.items | length > 0'")).toBe('true');
    expect(type('echo aGVsbG8= | base64 -d')).toBe('hello');
  });
});

describe('tools on a node', () => {
  it('show the services, the containers and the disk', () => {
    const lab = openLab();
    typeIn(lab, 'ssh worker-1');
    expect(typeIn(lab, 'systemctl status kubelet')).toContain('active (running)');
    expect(typeIn(lab, 'journalctl -u kubelet -n 5')).toContain('Started kubelet.service');
    expect(typeIn(lab, 'sudo crictl ps')).toContain('kube-proxy');
    expect(typeIn(lab, 'df -h /')).toMatch(/\d+%/);
    typeIn(lab, 'sudo systemctl stop kubelet');
    expect(typeIn(lab, 'systemctl is-active kubelet')).toContain('inactive');
    typeIn(lab, 'sudo systemctl start kubelet', 'exit');
    expect(typeIn(lab, 'hostname')).toBe('bastion');
  });
});

describe('the data tools', () => {
  it('talk to PostgreSQL', () => {
    const lab = openLab();
    const psql = (sql: string) => typeIn(lab, `kubectl exec postgres-0 -- psql -U shop -d shop -c "${sql}"`);
    expect(psql('SELECT count(*) FROM orders')).toContain('(1 row)');
    expect(psql('SELECT * FROM nothing')).toContain('relation "nothing" does not exist');
    expect(typeIn(lab, 'kubectl exec postgres-0 -- pg_isready')).toContain('accepting connections');
    typeIn(lab, 'kubectl exec postgres-0 -- pg_dump -U shop shop > dump.sql');
    expect(typeIn(lab, 'ls -l dump.sql')).toMatch(/ \d{6,} /);
  });

  it('talk to Redis', () => {
    const lab = openLab();
    const redis = (words: string) => typeIn(lab, `kubectl exec deploy/redis -- redis-cli ${words}`);
    expect(redis('ping')).toContain('PONG');
    expect(redis('config get maxmemory')).toMatch(/maxmemory/);
    expect(redis('config get maxmemory-policy')).toContain('noeviction');
  });

  it('check a configuration of nginx before it is loaded', () => {
    const lab = openLab();
    put(lab, 'site/default.conf', 'server {\n  listen 80;\n  location = /ping { return 200 "pong"; }\n}\n');
    typeIn(lab, 'docker run -d --name web -p 8080:80 -v ~/site:/etc/nginx/conf.d nginx:1.29-alpine');
    expect(typeIn(lab, 'docker exec web nginx -t')).toContain('test is successful');
    expect(typeIn(lab, 'curl -s localhost:8080/ping')).toBe('pong');
    put(lab, 'site/default.conf', 'server {\n  listen 80;\n  location = /ping { return 200 "again"; }\n}\n');
    expect(typeIn(lab, 'curl -s localhost:8080/ping')).toBe('pong');
    typeIn(lab, 'docker exec web nginx -s reload');
    expect(typeIn(lab, 'curl -s localhost:8080/ping')).toBe('again');
    put(lab, 'site/default.conf', 'server {\n  listen 80\n}\n');
    expect(typeIn(lab, 'docker exec web nginx -t')).toContain('test failed');
    expect(typeIn(lab, 'curl -s localhost:8080/ping')).toBe('again');
  });
});
