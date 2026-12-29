import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { all, doc, file, type ConfigFile } from '../file';
import { SITE } from '../net';

/** The rules of the gateway. The same file on both sides; only the addresses behind it differ. */
export function kong(plan: Plan, behind: { host: string; port?: number; targets?: string[] }, redis: string | null): ConfigFile {
  const text = doc`
    # kong/kong.yml, rendered with "deck file render" and copied to every gateway
    _format_version: "3.0"

    ${behind.targets && ['upstreams:', '  - name: shop', '    algorithm: least-connections', '    healthchecks:', '      active:', '        http_path: /healthz', '        healthy: { interval: 5, successes: 2 }', '        unhealthy: { interval: 5, http_failures: 3, tcp_failures: 3, timeouts: 3 }', '    targets:', ...behind.targets.map((target) => (target.startsWith('#') ? `      ${target}` : `      - target: ${target}`)), '']}
    services:
      - name: shop
        host: ${behind.host}
        ${behind.port !== undefined && `port: ${behind.port}`}
        protocol: http
        connect_timeout: 3000
        read_timeout: 15000
        retries: 2
        routes:
          - name: catalogue
            paths: [/]
            methods: [GET, HEAD]
          - name: orders
            paths: [/api/orders, /api/account]
            plugins:
              - name: jwt
                config:
                  claims_to_verify: [exp]

    plugins:
      - name: rate-limiting
        config:
          minute: 300
          limit_by: ip
          policy: ${redis ? 'redis' : 'local'}
          ${redis && [`redis: { host: ${redis}, port: 6379 }`, 'fault_tolerant: true']}
      - name: prometheus

    consumers:
      - username: storefront
        jwt_secrets:
          - key: https://auth.${SITE}
            algorithm: RS256
            rsa_public_key: \${{ env "DECK_AUTH_PUBLIC_KEY" }}
  `;
  return file('kong/kong.yml', 'yaml', text, [
    behind.targets
      ? ['algorithm', L('A new request goes to the server with the fewest open ones. A slow server gets less.', 'Request mới tới máy đang có ít request dở dang nhất. Máy chậm sẽ nhận ít hơn.')]
      : ['host: ', L('The gateway does not know the servers. It asks this name, and a second load balancer inside spreads the requests.', 'Gateway không biết từng máy chủ. Nó gọi tới tên này, và một load balancer thứ hai bên trong chia request.')],
    ['- name: jwt', L('Only these paths need a token. The gateway checks signature and expiry, so the application no longer has to.', 'Chỉ những đường dẫn này cần token. Gateway kiểm tra chữ ký và hạn dùng, ứng dụng không phải làm nữa.')],
    ['minute: 300', L('300 requests a minute for each address. After that, the gateway answers 429 and the application hears nothing of it.', 'Mỗi địa chỉ được 300 request một phút. Quá số đó, gateway trả về 429 và ứng dụng không hề hay biết.')],
    redis
      ? ['policy: redis', L('All gateways count together in the cache.', 'Mọi gateway đếm chung trong cache.')]
      : ['policy: local', L('Without a cache, every gateway counts for itself. With three gateways, a client gets up to three times the limit.', 'Không có cache thì mỗi gateway tự đếm. Có ba gateway là một client được tới gấp ba giới hạn.')],
    redis !== null && ['fault_tolerant', L('If the cache is gone, requests pass without being counted. The shop stays open.', 'Cache mất thì request vẫn đi qua, chỉ là không được đếm. Cửa hàng vẫn mở.')],
    has(plan, 'gateway') && ['retries: 2', L('A request that found no connection is tried on another server, at most twice.', 'Request không nối được sẽ thử máy khác, nhiều nhất hai lần.')],
  ]);
}

/** The settings of the gateway process itself. */
export function kongConf(count: number, trusted: string, tls: boolean): ConfigFile {
  const text = doc`
    # /etc/kong/kong.conf${count > 1 ? `, the same on ${all(count, 'gateways')}` : ''}
    database = off
    declarative_config = /etc/kong/kong.yml

    ${tls ? ['proxy_listen = 0.0.0.0:80, 0.0.0.0:443 ssl http2 reuseport', `ssl_cert = /etc/kong/certs/${SITE}.pem`, `ssl_cert_key = /etc/kong/certs/${SITE}.key`] : 'proxy_listen = 0.0.0.0:8000 reuseport backlog=16384'}
    admin_listen = 127.0.0.1:8001
    status_listen = 0.0.0.0:8100

    trusted_ips = ${trusted}
    real_ip_header = X-Forwarded-For
    real_ip_recursive = on

    nginx_worker_processes = auto
    upstream_keepalive_pool_size = 512
    mem_cache_size = 256m
    log_level = notice
  `;
  return file('/etc/kong/kong.conf', 'conf', text, [
    ['database = off', L('No database behind the gateway. Its rules are one file, so every new machine is ready at once.', 'Phía sau gateway không có cơ sở dữ liệu nào. Luật nằm gọn trong một file, nên máy mới dựng lên là dùng được ngay.')],
    ['admin_listen', L('Only the machine itself may change the gateway. This port open to the network would be a second front door.', 'Chỉ chính máy đó được đổi cấu hình gateway. Mở cổng này ra mạng là có thêm một cửa chính thứ hai.')],
    ['status_listen', L('The load balancer asks here whether this gateway is ready.', 'Load balancer hỏi ở đây xem gateway này đã sẵn sàng chưa.')],
    ['trusted_ips', L('Take the client address from the header only when the request comes from here. The limit per address depends on it.', 'Chỉ lấy địa chỉ client từ header khi request đến từ đây. Giới hạn theo địa chỉ dựa vào điều này.')],
  ]);
}
