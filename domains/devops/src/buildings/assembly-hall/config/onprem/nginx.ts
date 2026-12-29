import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { all, doc, file, type ConfigFile } from '../file';
import { count, NET, SITE } from '../net';

/** Without a load balancer or a gateway in front, the first application server opens the TLS connections itself. */
export const exposed = (plan: Plan): boolean => !has(plan, 'lb') && !has(plan, 'gateway');

/** The web server that stands in front of the application process on every application server. */
export function nginx(plan: Plan): ConfigFile {
  const alone = exposed(plan);
  const files = !has(plan, 'storage');
  const cached = has(plan, 'cdn');
  const text = doc`
    # ${count(plan, 'app') > 1 ? `The same file on ${all(count(plan, 'app'), 'application servers')}` : 'On the application server'}
    upstream shop {
        server unix:/run/shop/web.sock;
        keepalive 32;
    }

    server {
        ${alone ? 'listen 443 ssl;' : 'listen 8080;'}
        ${alone && ['http2 on;', `ssl_certificate     /etc/nginx/certs/${SITE}.pem;`, `ssl_certificate_key /etc/nginx/certs/${SITE}.key;`, 'ssl_protocols       TLSv1.2 TLSv1.3;']}
        server_name ${SITE} www.${SITE};
        ${!alone && [`set_real_ip_from ${NET.edge};`, 'real_ip_header X-Forwarded-For;']}

        ${
          files && [
            'location /static/ {',
            '    root /opt/shop/current/public;',
            cached ? '    add_header Cache-Control "public, max-age=31536000, immutable";' : '    add_header Cache-Control "public, max-age=3600";',
            '    access_log off;',
            '}',
          ]
        }
        location / {
            proxy_pass http://shop;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header Host $host;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_read_timeout 15s;
            add_header Cache-Control "private, no-store";
        }
    }
  `;
  return file(has(plan, 'cluster') ? 'image/nginx.conf' : '/etc/nginx/conf.d/shop.conf', 'nginx', text, [
    alone
      ? ['listen 443', L('Nobody stands in front of this server, so it opens the encrypted connections itself. That costs processor time.', 'Không có gì đứng trước máy chủ này, nên nó tự mở kết nối mã hoá. Việc đó tốn CPU.')]
      : ['listen 8080', L('Plain HTTP inside the building. TLS already ended at the machine in front.', 'Trong toà nhà chỉ dùng HTTP thường. TLS đã kết thúc ở máy đứng phía trước.')],
    !alone && ['set_real_ip_from', L('Believe the X-Forwarded-For header only if it comes from this network. Anyone else could invent an address.', 'Chỉ tin header X-Forwarded-For khi nó đến từ mạng này. Người ngoài có thể bịa ra địa chỉ bất kỳ.')],
    files &&
      (cached
        ? ['immutable', L('Keep the file for a year and do not ask again. This header is what makes the CDN useful. A changed file needs a new name.', 'Giữ file một năm và không hỏi lại. Chính header này làm CDN có ích. File thay đổi thì phải có tên mới.')]
        : ['max-age=3600', L('Browsers keep the file for an hour. Every new visitor still loads it from here.', 'Trình duyệt giữ file trong một giờ. Khách mới vẫn phải tải từ đây.')]),
    ['proxy_read_timeout', L('If the application needs more than 15 seconds, the visitor has left. Better to give up than to collect waiting requests.', 'Ứng dụng cần hơn 15 giây thì khách đã bỏ đi. Thà dừng lại còn hơn để request chờ chất đống.')],
    ['private, no-store', L('Pages made for one visitor must not be kept by anyone on the way.', 'Trang làm riêng cho một khách thì không ai trên đường đi được phép giữ lại.')],
  ]);
}
