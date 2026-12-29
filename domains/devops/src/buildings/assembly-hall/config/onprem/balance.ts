import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { kong, kongConf } from '../common/kong';
import { doc, file, rows, type ConfigFile } from '../file';
import { cores, count, IP, NET, num, PUBLIC, SITE } from '../net';

/** The load balancer pair and the gateways. */

export function lb(plan: Plan): ConfigFile[] {
  const pair = count(plan, 'lb') > 1;
  const gateways = has(plan, 'gateway');
  // Behind a firewall the balancer has a private address, otherwise the public one.
  const address = has(plan, 'firewall') ? IP.vip : PUBLIC.web;
  const alone = !gateways && !has(plan, 'db');
  const slots = cores(plan, 'app') * 16;
  const servers = gateways
    ? rows(count(plan, 'gateway'), (n) => `server gw${n} ${IP.gateway(n)}:8000 check port 8100`)
    : rows(count(plan, 'app'), (n) => (has(plan, 'cluster') ? `server node${n} ${IP.app(n)}:30080` : `server app${n} ${IP.app(n)}:8080${alone && n > 1 ? ' disabled' : ''}`));
  const backend = gateways ? 'gateway' : 'app';
  const open = (sizeOf(plan, 'lb').carries ?? 0) >= 100_000 ? 500_000 : 100_000;
  const text = doc`
    # /etc/haproxy/haproxy.cfg${pair ? ', the same on lb1 and lb2' : ''}
    global
        log /dev/log local0
        maxconn ${open}
        stats socket /run/haproxy/admin.sock mode 660 level admin
        ssl-default-bind-options ssl-min-ver TLSv1.2 no-tls-tickets

    defaults
        mode http
        log global
        option httplog
        option redispatch
        retries 2
        timeout connect 3s
        timeout client 30s
        timeout server 15s
        timeout http-request 10s
        timeout queue 5s

    frontend web
        bind ${address}:80
        bind ${address}:443 ssl crt /etc/haproxy/certs/${SITE}.pem alpn h2,http/1.1
        http-request redirect scheme https code 301 unless { ssl_fc }
        http-response set-header Strict-Transport-Security "max-age=31536000"
        option forwardfor
        default_backend ${backend}

    backend ${backend}
        balance leastconn
        option httpchk
        http-check send meth GET uri ${gateways ? '/status/ready' : '/healthz'} ver HTTP/1.1 hdr Host ${SITE}
        http-check expect status 200
        ${gateways ? 'default-server check inter 2s fall 3 rise 2' : `default-server check inter 2s fall 3 rise 2 maxconn ${slots} slowstart 30s`}
        ${alone && count(plan, 'app') > 1 && '# The database lives on app1. The others would have a truth of their own.'}
        ${servers}

    frontend metrics
        bind :8405
        http-request use-service prometheus-exporter if { path /metrics }
  `;
  const config = file('/etc/haproxy/haproxy.cfg', 'haproxy', text, [
    [
      `bind ${address}:443`,
      pair
        ? L('The shared address, not that of the machine. TLS ends here, and the servers behind it get plain HTTP.', 'Địa chỉ dùng chung, không phải của riêng máy này. TLS kết thúc ở đây, máy chủ phía sau nhận HTTP thường.')
        : L('The one address that customers reach. TLS ends here, and the servers behind it get plain HTTP.', 'Địa chỉ duy nhất mà khách tới. TLS kết thúc ở đây, máy chủ phía sau nhận HTTP thường.'),
    ],
    ['balance leastconn', L('The next request goes to the server with the fewest open connections.', 'Request tiếp theo tới máy đang có ít kết nối mở nhất.')],
    ['default-server check', L('Every two seconds each server is asked how it is. After three wrong answers it gets no more requests.', 'Cứ hai giây mỗi máy chủ được hỏi thăm một lần. Sai ba lần liền thì không nhận request nữa.')],
    [
      servers[0],
      gateways
        ? L('One line for each gateway. The application servers are in the file of the gateway.', 'Mỗi gateway một dòng. Các máy chủ ứng dụng nằm trong file của gateway.')
        : alone && count(plan, 'app') > 1
          ? L('Only this server gets work, because the database is on it. The others are switched off.', 'Chỉ máy này có việc, vì cơ sở dữ liệu nằm trên nó. Các máy khác bị tắt.')
          : L('One line for each server. A new server gets work as soon as it is listed here.', 'Mỗi máy chủ một dòng. Máy mới có việc ngay khi được ghi vào đây.'),
    ],
    !gateways && ['timeout queue', L(`A server gets at most ${num(slots).en} requests at a time. More wait here, for five seconds at most.`, `Mỗi máy nhận nhiều nhất ${num(slots).vi} request cùng lúc. Phần dư chờ ở đây, tối đa năm giây.`)],
  ]);
  return pair ? [config, keepalived(plan, address)] : [config];
}

function keepalived(plan: Plan, address: string): ConfigFile {
  const text = doc`
    # /etc/keepalived/keepalived.conf on lb1
    # Both machines also need: sysctl net.ipv4.ip_nonlocal_bind=1
    global_defs {
        router_id lb1             # lb2: lb2
    }

    vrrp_script haproxy_alive {
        script "/usr/bin/pgrep -x haproxy"
        interval 1
        fall 2
        rise 2
    }

    vrrp_instance WEB {
        state MASTER              # lb2: BACKUP
        priority 101              # lb2: 100
        interface eth0
        virtual_router_id 51
        advert_int 1
        unicast_src_ip ${IP.lb(1)}  # lb2: ${IP.lb(2)}
        unicast_peer {
            ${IP.lb(2)}           # lb2: ${IP.lb(1)}
        }
        virtual_ipaddress {
            ${address}/${has(plan, 'firewall') ? 24 : 27}
        }
        track_script {
            haproxy_alive
        }
    }
  `;
  return file('/etc/keepalived/keepalived.conf', 'keepalived', text, [
    ['state MASTER', L('This machine starts with the address. The other one has the same file, with BACKUP and a lower priority.', 'Máy này giữ địa chỉ lúc khởi động. Máy kia có file y hệt, chỉ khác BACKUP và priority thấp hơn.')],
    ['advert_int 1', L('A sign of life every second. After about three seconds of silence, lb2 takes the address.', 'Mỗi giây báo một lần là còn sống. Im lặng khoảng ba giây thì lb2 nhận địa chỉ.')],
    [`    ${address}/`, L('The address that moves. Customers and DNS only know this one.', 'Địa chỉ di chuyển được. Khách và DNS chỉ biết địa chỉ này.')],
    ['pgrep -x haproxy', L('A machine that runs without HAProxy is of no use. Then it gives the address away, too.', 'Máy còn chạy mà HAProxy đã chết thì cũng vô dụng. Lúc đó nó cũng nhường địa chỉ.')],
    ['ip_nonlocal_bind', L('Without this setting, HAProxy on lb2 refuses to start, because the address is not there yet.', 'Thiếu thiết lập này, HAProxy trên lb2 không chịu khởi động vì địa chỉ chưa có ở đó.')],
  ]);
}

export function gateway(plan: Plan): ConfigFile[] {
  const port = has(plan, 'cluster') ? 30080 : 8080;
  // Without a shared database there is only one server that may take orders.
  const targets = rows(has(plan, 'db') ? count(plan, 'app') : 1, (n) => `${IP.app(n)}:${port}`);
  const trusted = [has(plan, 'lb') && NET.edge, (has(plan, 'cdn') || has(plan, 'waf')) && PUBLIC.scrubbing.join(', ')].filter((range) => range !== false);
  return [
    kong(plan, { host: 'shop', targets }, has(plan, 'cache') ? IP.cache(1) : null),
    kongConf(count(plan, 'gateway'), trusted.join(', ') || '127.0.0.1/32', !has(plan, 'lb')),
  ];
}
