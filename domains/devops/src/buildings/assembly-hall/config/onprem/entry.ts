import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { doc, file, type ConfigFile } from '../file';
import { count, IP, NET, PUBLIC } from '../net';

/** The way into the building: the border router and the firewall. */

const PROVIDERS = [
  { letter: 'A', as: 64501, theirs: '198.51.100.1', ours: '198.51.100.2', preference: 200 },
  { letter: 'B', as: 64502, theirs: '198.51.100.5', ours: '198.51.100.6', preference: 100 },
];

export function line(plan: Plan): ConfigFile[] {
  const providers = PROVIDERS.slice(0, count(plan, 'line'));
  const two = providers.length > 1;
  const speed = sizeOf(plan, 'line').label.en;
  const text = doc`
    ! /etc/frr/frr.conf on the border router, FRRouting 10
    frr defaults traditional
    hostname border1
    !
    ${providers.flatMap(({ letter, ours }, index) => [`interface wan${index}`, ` description provider ${letter}, ${speed}`, ` ip address ${ours}/30`])}
    interface lan0
     description to the firewall
     ip address ${PUBLIC.router}/27
    !
    ip route ${PUBLIC.prefix} blackhole
    ip prefix-list OWN seq 5 permit ${PUBLIC.prefix}
    ip prefix-list DEFAULT seq 5 permit 0.0.0.0/0
    !
    ${providers.flatMap(({ letter, preference }) => [`route-map FROM-${letter} permit 10`, ' match ip address prefix-list DEFAULT', ` set local-preference ${preference}`])}
    ${two && ['route-map TO-B permit 10', ' set as-path prepend 64500 64500']}
    !
    router bgp 64500
     bgp router-id ${PUBLIC.router}
     ${providers.flatMap(({ letter, as, theirs }) => [`neighbor ${theirs} remote-as ${as}`, `neighbor ${theirs} description provider ${letter}`, `neighbor ${theirs} timers 10 30`])}
     address-family ipv4 unicast
      network ${PUBLIC.prefix}
      ${providers.flatMap(({ letter, theirs }) => [`neighbor ${theirs} prefix-list OWN out`, `neighbor ${theirs} route-map FROM-${letter} in`])}
      ${two && `neighbor ${PROVIDERS[1].theirs} route-map TO-B out`}
     exit-address-family
  `;
  return [
    file('/etc/frr/frr.conf', 'frr', text, [
      ['remote-as 64501', L('The conversation with provider A. AS 64501 is their number on the Internet, 64500 is yours.', 'Phiên BGP với nhà mạng A. AS 64501 là số hiệu của họ trên Internet, 64500 là của bạn.')],
      two && ['remote-as 64502', L('The second provider. If the first line is cut, the world finds the same addresses through this one.', 'Nhà mạng thứ hai. Đường thứ nhất đứt thì thế giới tìm tới đúng các địa chỉ đó qua đường này.')],
      [`  network ${PUBLIC.prefix}`, L('You announce your own block of addresses. A /24 is the smallest block that the rest of the Internet accepts.', 'Bạn công bố khối địa chỉ của mình. /24 là khối nhỏ nhất mà phần còn lại của Internet chấp nhận.')],
      ['prefix-list OWN out', L('Announce this block and nothing else. Without the filter, you could offer the whole Internet a way through your line.', 'Chỉ công bố khối này, ngoài ra không gì khác. Thiếu bộ lọc, bạn có thể vô tình mời cả Internet đi nhờ đường truyền của mình.')],
      two
        ? ['set local-preference 100', L('Provider A has 200, provider B 100. Outgoing traffic takes A and changes to B only when A is gone.', 'Nhà mạng A được 200, nhà mạng B 100. Dữ liệu đi ra dùng A, và chỉ chuyển sang B khi A mất.')]
        : ['timers 10 30', L('After 30 seconds of silence the line counts as dead. With only one provider, there is nowhere to go then.', 'Im lặng 30 giây thì coi như đường truyền đã chết. Chỉ có một nhà mạng thì lúc đó không còn lối nào khác.')],
      two && ['prepend', L('Makes the way through B look longer, so that incoming traffic prefers A as well.', 'Làm đường qua B trông dài hơn, để dữ liệu đi vào cũng ưu tiên A.')],
    ]),
  ];
}

/** Where a request from outside goes first. */
function front(plan: Plan): string {
  if (has(plan, 'lb')) return IP.vip;
  return has(plan, 'gateway') ? IP.gateway(1) : IP.app(1);
}

export function firewall(plan: Plan): ConfigFile[] {
  const pair = count(plan, 'firewall') > 1;
  const web = has(plan, 'cluster') ? 30080 : 8080;
  const data = [has(plan, 'cache') && '6379', has(plan, 'pooler') && '6432', has(plan, 'pooler') && has(plan, 'replica') && '5433', has(plan, 'storage') && '9000', has(plan, 'queue') && '9092', has(plan, 'search') && '9200'].filter((port) => port !== false);
  const pooled = has(plan, 'pooler');
  const ops = [plan.parts.db?.standby && '2379', has(plan, 'secrets') && '8200', has(plan, 'backup') && '8432', plan.parts.cache?.standby && '26379'].filter((port) => typeof port === 'string');
  const rules = doc`
    #!/usr/sbin/nft -f
    # /etc/nftables.conf${pair ? ', the same on both firewalls' : ''}
    flush ruleset
    define APPS = { ${has(plan, 'worker') ? `${NET.app}, ${NET.worker}` : NET.app} }

    table inet filter {
        chain input {
            type filter hook input priority filter; policy drop;
            ct state established,related accept
            iifname { "lo"${pair ? ', "ha0"' : ''} } accept
            ip saddr ${NET.ops} tcp dport { 22, 9100 } accept
            icmp type echo-request limit rate 10/second accept
        }

        chain forward {
            type filter hook forward priority filter; policy drop;
            ct state established,related accept
            ct state invalid drop
            iifname "wan0" ip daddr ${front(plan)} tcp dport { 80, 443 } accept
            ${has(plan, 'storage') && `iifname "wan0" ip daddr ${IP.files} tcp dport 9000 accept`}
            ${has(plan, 'access') && `iifname "wan0" ip daddr ${IP.bastion} udp dport 51820 accept`}
            ${(has(plan, 'lb') || has(plan, 'gateway')) && `ip saddr ${NET.edge} ip daddr ${NET.app} tcp dport ${web} accept`}
            ${data.length > 0 && `ip saddr $APPS ip daddr ${NET.data} tcp dport { ${data.join(', ')} } accept`}
            ${has(plan, 'cache') && has(plan, 'gateway') && `ip saddr ${NET.edge} ip daddr ${NET.data} tcp dport 6379 accept`}
            ${has(plan, 'db') && `ip saddr ${pooled ? NET.data : '$APPS'} ip daddr ${NET.db} tcp dport 5432 accept`}
            ${ops.length > 0 && `ip saddr 10.20.0.0/18 ip daddr ${NET.ops} tcp dport { ${ops.join(', ')} } accept`}
            ip saddr $APPS oifname "wan0" tcp dport 443 accept
            ip saddr ${NET.ops} accept
        }
    }

    table ip nat {
        chain prerouting {
            type nat hook prerouting priority dstnat; policy accept;
            ip daddr ${PUBLIC.web} tcp dport { 80, 443 } dnat to ${front(plan)}
            ${has(plan, 'storage') && `ip daddr ${PUBLIC.files} tcp dport 443 dnat to ${IP.files}:9000`}
            ${has(plan, 'access') && `ip daddr ${PUBLIC.vpn} udp dport 51820 dnat to ${IP.bastion}`}
        }
        chain postrouting {
            type nat hook postrouting priority srcnat; policy accept;
            oifname "wan0" snat to ${PUBLIC.firewall}
        }
    }
    ${has(plan, 'waf') && 'include "/etc/nftables.d/*.nft"'}
  `;
  const files = [
    file('/etc/nftables.conf', 'nftables', rules, [
      ['hook forward', L('Everything between the networks passes here. The default is drop: what no line below allows does not happen.', 'Mọi thứ đi giữa các mạng đều qua đây. Mặc định là drop: điều gì không được dòng nào bên dưới cho phép thì không xảy ra.')],
      ['ct state invalid drop', L('Packets that belong to no known connection are thrown away.', 'Gói tin không thuộc kết nối nào đã biết thì bị bỏ.')],
      [`iifname "wan0" ip daddr ${front(plan)}`, L('From outside there is one way in for customers: the web ports of a single address.', 'Từ bên ngoài, khách chỉ có một lối vào: cổng web của đúng một địa chỉ.')],
      has(plan, 'db') && [
        'tcp dport 5432 accept',
        pooled
          ? L('Only the network with the connection pooler may open connections to the primary database.', 'Chỉ mạng có bộ gộp kết nối mới được mở kết nối tới cơ sở dữ liệu chính.')
          : L('Only the application may talk to the database. The Internet has no such line.', 'Chỉ ứng dụng được nói chuyện với cơ sở dữ liệu. Internet thì không có dòng nào như vậy.'),
      ],
      ['oifname "wan0" snat', L('Servers have private addresses. On the way out they all use this public one.', 'Máy chủ chỉ có địa chỉ riêng. Khi đi ra, tất cả dùng chung địa chỉ công khai này.')],
    ]),
  ];
  if (pair) files.push(shared(plan), sync());
  return files;
}

/** The addresses that move to the second firewall. */
function shared(plan: Plan): ConfigFile {
  const text = doc`
    # /etc/keepalived/keepalived.conf on fw1
    global_defs {
        router_id fw1
    }

    vrrp_instance FIREWALL {
        state MASTER              # fw2: BACKUP
        priority 101              # fw2: 100
        interface ha0
        virtual_router_id 10
        advert_int 1
        track_interface {
            wan0
            lan0
        }
        virtual_ipaddress {
            ${PUBLIC.firewall}/27 dev wan0
            ${PUBLIC.web}/32 dev wan0
            ${has(plan, 'storage') && `${PUBLIC.files}/32 dev wan0`}
            ${has(plan, 'access') && `${PUBLIC.vpn}/32 dev wan0`}
            10.20.10.1/24 dev lan0.10
            10.20.20.1/24 dev lan0.20
            10.20.30.1/24 dev lan0.30
            10.20.40.1/24 dev lan0.40
            10.20.50.1/24 dev lan0.50
            10.20.60.1/24 dev lan0.60
        }
        notify_master "/etc/conntrackd/primary-backup.sh primary"
        notify_backup "/etc/conntrackd/primary-backup.sh backup"
        notify_fault  "/etc/conntrackd/primary-backup.sh fault"
    }
  `;
  return file('/etc/keepalived/keepalived.conf', 'keepalived', text, [
    ['advert_int 1', L('The active firewall says "I am here" every second. After three missed calls the other one takes over.', 'Tường lửa đang hoạt động báo "tôi còn đây" mỗi giây. Vắng ba lần thì chiếc kia tiếp quản.')],
    ['track_interface', L('A firewall that has lost one of its cables also gives up its role.', 'Tường lửa bị mất một sợi cáp cũng tự nhường vai trò.')],
    [`${PUBLIC.web}/32`, L('The public address of the shop is not tied to a machine. It moves together with all the others.', 'Địa chỉ công khai của cửa hàng không gắn với máy nào. Nó chuyển đi cùng tất cả các địa chỉ còn lại.')],
    ['10.20.20.1/24', L('The default gateway of the application servers. They do not notice that another machine now has it.', 'Default gateway của các máy chủ ứng dụng. Chúng không nhận ra địa chỉ này đã sang máy khác.')],
    ['notify_master', L('Tells conntrackd to load the copied connection table before traffic arrives.', 'Báo conntrackd nạp bảng kết nối đã sao chép trước khi dữ liệu đổ tới.')],
  ]);
}

/** The table of open connections, copied to the second firewall. */
function sync(): ConfigFile {
  const text = doc`
    # /etc/conntrackd/conntrackd.conf on fw1
    Sync {
        Mode FTFW {
            DisableExternalCache no
        }
        UDP {
            IPv4_address 10.20.99.1
            IPv4_Destination_Address 10.20.99.2
            Port 3780
            Interface ha0
            Checksum on
        }
    }

    General {
        Systemd on
        HashSize 65536
        HashLimit 524288
        LockFile /var/lock/conntrack.lock
        UNIX {
            Path /var/run/conntrackd.ctl
        }
        Filter From Userspace {
            Protocol Accept {
                TCP
            }
        }
    }
  `;
  return file('/etc/conntrackd/conntrackd.conf', 'conntrackd', text, [
    ['Mode FTFW', L('Every change in the connection table goes to the partner, with a confirmation. Lost messages are sent again.', 'Mọi thay đổi trong bảng kết nối được gửi sang máy kia, có xác nhận. Thông điệp bị mất sẽ được gửi lại.')],
    ['Interface ha0', L('A cable of its own between the two machines. The copy does not compete with customers for the line.', 'Một sợi cáp riêng giữa hai máy. Việc sao chép không tranh băng thông với khách.')],
    ['HashLimit', L('How many connections may be remembered. Beyond that, new ones are not copied and break at a failover.', 'Số kết nối được ghi nhớ. Vượt quá con số này, kết nối mới không được sao chép và sẽ đứt khi failover.')],
    ['TCP', L('Only TCP is copied. A customer in the middle of a payment keeps the connection when the firewall changes.', 'Chỉ sao chép TCP. Khách đang thanh toán vẫn giữ được kết nối khi đổi tường lửa.')],
  ]);
}
