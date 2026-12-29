import { L } from '@techverse/i18n';
import { visitorsAt } from '../../engine/flow';
import { has, type Plan } from '../../model/plan';
import { doc, file, hcl, type ConfigFile } from '../file';
import { num, PUBLIC, SITE } from '../net';
import { nginx } from './nginx';

/** What stands outside the building: names, the CDN and the filter. All three are rented. */

const outside = (plan: Plan): boolean => has(plan, 'cdn') || has(plan, 'waf');

export function dns(plan: Plan): ConfigFile[] {
  const edge = outside(plan);
  const ttl = has(plan, 'dr') ? 60 : 300;
  const text = doc`
    ; Zone file of ${SITE}, imported at the DNS provider
    $ORIGIN ${SITE}.
    $TTL ${ttl}
    @        IN SOA   ns1.dns.example.net. hostmaster.${SITE}. (
                      2026120101 ; serial, goes up with every change
                      7200       ; refresh
                      900        ; retry
                      1209600    ; expire
                      300 )      ; how long "there is no such name" is remembered
    @        IN NS    ns1.dns.example.net.
    @        IN NS    ns2.dns.example.net.

    ; what customers type
    @        IN A     ${edge ? PUBLIC.edge : PUBLIC.web}
    www      IN CNAME ${SITE}.

    ${edge && `; the building itself, asked by the ${has(plan, 'cdn') ? 'CDN' : 'filter'} only`}
    ${edge && `origin   IN A     ${PUBLIC.web}`}
    ${edge && has(plan, 'storage') && `origin-files IN A ${PUBLIC.files}`}
    ${has(plan, 'storage') && `files    IN A     ${edge ? PUBLIC.edge : PUBLIC.files}`}
    ${has(plan, 'access') && `vpn      IN A     ${PUBLIC.vpn}`}

    ; the only authority that may issue certificates for this name
    @        IN CAA   0 issue "letsencrypt.org"
  `;
  return [
    file(`dns/${SITE}.zone`, 'zone', text, [
      [
        `$TTL ${ttl}`,
        has(plan, 'dr')
          ? L('Resolvers may keep an answer for 60 seconds. It is this short because the address has to change quickly when the first site is lost.', 'Resolver được giữ câu trả lời trong 60 giây. Để ngắn như vậy vì địa chỉ phải đổi thật nhanh khi mất địa điểm thứ nhất.')
          : L('Resolvers may keep an answer for five minutes. After a change, some customers still go to the old address for that long.', 'Resolver được giữ câu trả lời trong năm phút. Sau khi bạn đổi địa chỉ, một số khách vẫn tới địa chỉ cũ trong khoảng thời gian đó.'),
      ],
      ['ns2.dns', L('At least two name servers, in different networks. If none of them answers, nobody finds the shop.', 'Ít nhất hai name server, nằm ở hai mạng khác nhau. Không máy nào trả lời thì không ai tìm được cửa hàng.')],
      [
        `@        IN A `,
        edge
          ? L('The name leads to the rented edge. Customers never see the address of your building.', 'Tên miền trỏ tới dịch vụ biên thuê ngoài. Khách không bao giờ thấy địa chỉ toà nhà của bạn.')
          : L('The name leads straight to your building. This is the address that the load balancer or the server answers on.', 'Tên miền trỏ thẳng tới toà nhà của bạn. Đây là địa chỉ mà load balancer hoặc máy chủ trả lời.'),
      ],
      edge && ['origin   IN A', L('The real address. Anyone can look it up, so the firewall must only let the rented edge in.', 'Địa chỉ thật. Ai cũng tra ra được, nên tường lửa chỉ được cho dịch vụ biên đi vào.')],
      ['IN CAA', L('Other certificate authorities have to refuse a request for this name.', 'Các nhà cấp chứng chỉ khác buộc phải từ chối khi có người xin chứng chỉ cho tên miền này.')],
    ]),
  ];
}

export function cdn(plan: Plan): ConfigFile[] {
  const rules = hcl`
    # The rules at the CDN provider, kept as code like everything else
    resource "cloudflare_ruleset" "cache" {
      zone_id = var.zone_id
      name = "What the CDN keeps"
      kind = "zone"
      phase = "http_request_cache_settings"

      rules = [
        {
          description = "Baskets, orders and accounts are different for everybody"
          expression = "starts_with(http.request.uri.path, \\"/api/\\") or http.cookie contains \\"session=\\""
          action = "set_cache_settings"
          action_parameters = { cache = false }
        },
        {
          description = "Images, scripts and styles, as long as the origin allows"
          expression = "${has(plan, 'storage') ? `http.host eq \\"files.${SITE}\\"` : 'starts_with(http.request.uri.path, \\"/static/\\")'}"
          action = "set_cache_settings"
          action_parameters = {
            cache = true
            edge_ttl = { mode = "respect_origin" }
          }
        },
      ]
    }
  `;
  const upload = doc`
    #!/usr/bin/env bash
    # Runs in the pipeline after every build. File names contain a hash of the content.
    set -euo pipefail

    # Files with a hash in the name never change: keep them for a year.
    mc mirror --overwrite \\
      --attr "Cache-Control=public, max-age=31536000, immutable" \\
      dist/static/ shop/static/

    # Product photos can be replaced: ask again after a day.
    mc mirror --overwrite \\
      --attr "Cache-Control=public, max-age=86400" \\
      photos/ shop/photos/
  `;
  return [
    file('edge/cache.tf', 'hcl', rules, [
      ['phase', L('These rules run when the CDN decides whether to keep an answer. Other phases are for the firewall or for redirects.', 'Nhóm luật này chạy lúc CDN quyết định có giữ câu trả lời hay không. Các phase khác dành cho tường lửa hoặc chuyển hướng.')],
      ['edge_ttl', L('The origin says how long a file may be kept, through its Cache-Control header. The rule is then the same for every file.', 'Máy chủ gốc quyết định file được giữ bao lâu qua header Cache-Control. Nhờ vậy một luật dùng được cho mọi file.')],
      ['description = "Images', L('This rule stands last, because the last one that matches wins. A picture is also kept when a visitor is signed in.', 'Luật này đứng cuối, vì luật khớp sau cùng sẽ thắng. Nhờ vậy ảnh vẫn được giữ kể cả khi khách đã đăng nhập.')],
      ['{ cache = false }', L('A page with somebody\'s basket must never be stored. Otherwise the next visitor sees it.', 'Trang có giỏ hàng của một người thì tuyệt đối không được lưu. Nếu lưu, khách kế tiếp sẽ thấy giỏ hàng đó.')],
    ]),
    has(plan, 'storage')
      ? file('scripts/publish-files.sh', 'shell', upload, [
          ['immutable', L('One year in the CDN and in the browser. That is safe because a changed file gets a new name.', 'Giữ một năm ở CDN và ở trình duyệt. Làm vậy an toàn vì file thay đổi thì có tên mới.')],
          ['max-age=86400', L('Photos keep their name, so they may only be kept for a day.', 'Ảnh sản phẩm giữ nguyên tên, nên chỉ được giữ một ngày.')],
          ['set -euo pipefail', L('The script stops at the first error. Half an upload would be worse than none.', 'Script dừng ngay ở lỗi đầu tiên. Tải lên một nửa còn tệ hơn là không tải.')],
        ])
      : nginx(plan),
  ];
}

export function waf(plan: Plan): ConfigFile[] {
  // An active visitor asks this often in a minute; ten times as much is no longer a person.
  const person = 60 / visitorsAt(1).atOnce;
  const limit = num(person * 10);
  const rules = hcl`
    # Known attacks: the list is maintained by the provider
    resource "cloudflare_ruleset" "attacks" {
      zone_id = var.zone_id
      name = "Known attacks"
      kind = "zone"
      phase = "http_request_firewall_managed"

      rules = [{
        description = "Provider's managed rules"
        expression = "true"
        action = "execute"
        action_parameters = { id = var.managed_ruleset_id }
      }]
    }

    # Too many requests from one address: a visitor makes about ${person} a minute
    resource "cloudflare_ruleset" "flood" {
      zone_id = var.zone_id
      name = "Too many requests"
      kind = "zone"
      phase = "http_ratelimit"

      rules = [{
        description = "One address, more than ${person * 10} pages a minute"
        expression = "not starts_with(http.request.uri.path, \\"/static/\\")"
        action = "managed_challenge"
        ratelimit = {
          characteristics = ["ip.src", "cf.colo.id"]
          period = 60
          requests_per_period = ${person * 10}
          mitigation_timeout = 600
        }
      }]
    }
  `;
  const lock = doc`
    # /etc/nftables.d/origin-lock.nft on the first machine behind the line
    # Whoever knows the address of the building must not get past the filter.
    table inet origin_lock {
        set scrubbing {
            type ipv4_addr
            flags interval
            elements = { ${PUBLIC.scrubbing.join(', ')} }
            ${has(plan, 'dr') && ['# health checks of the DNS provider, or it would always choose the second site', `elements = { ${PUBLIC.checks} }`]}
        }

        chain prerouting {
            type filter hook prerouting priority raw; policy accept;
            ip daddr ${has(plan, 'storage') ? `{ ${PUBLIC.web}, ${PUBLIC.files} }` : PUBLIC.web} ip saddr != @scrubbing drop
        }
    }
  `;
  return [
    file('edge/waf.tf', 'hcl', rules, [
      ['action_parameters = { id', L('Switches on the rules of the provider: SQL injection, known holes in common software, and so on. They update them, not you.', 'Bật bộ luật của nhà cung cấp: SQL injection, lỗ hổng đã biết của phần mềm phổ biến, v.v. Họ cập nhật, không phải bạn.')],
      ['requests_per_period', L(`Ten times what a busy visitor does. ${limit.en} requests in a minute is a script.`, `Gấp mười lần một khách đang bấm liên tục. ${limit.vi} request trong một phút thì là script rồi.`)],
      ['managed_challenge', L('Suspicious clients have to prove that they are a browser. A whole office behind one address can still go on working.', 'Client đáng ngờ phải chứng minh mình là trình duyệt. Cả một văn phòng dùng chung một địa chỉ vẫn làm việc được.')],
      ['mitigation_timeout', L('The rule stays active for that address for ten minutes.', 'Luật còn hiệu lực với địa chỉ đó trong mười phút.')],
    ]),
    file('/etc/nftables.d/origin-lock.nft', 'nftables', lock, [
      ['elements', L('The addresses from which the filter service fetches pages. The provider publishes the list, and it can change.', 'Các địa chỉ mà dịch vụ lọc dùng để lấy trang. Nhà cung cấp công bố danh sách này, và nó có thể thay đổi.')],
      ['priority raw', L('This runs before connections are tracked, so dropped packets cost almost nothing.', 'Bước này chạy trước khi kết nối được theo dõi, nên gói bị bỏ gần như không tốn gì.')],
      ['!= @scrubbing drop', L('Without this line, an attacker goes around the filter and talks to your address directly.', 'Thiếu dòng này, kẻ tấn công đi vòng qua bộ lọc và gọi thẳng tới địa chỉ của bạn.')],
    ]),
  ];
}
