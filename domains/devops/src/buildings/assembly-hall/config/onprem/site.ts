import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { all, doc, file, rows, spaced, upTo, type ConfigFile } from '../file';
import { dbLimit, INTERNAL, IP, PUBLIC, shards, SITE } from '../net';

/** The building itself: the door for the team, electricity, and the second site. */

export function access(): ConfigFile[] {
  const tunnel = doc`
    # /etc/wireguard/wg0.conf on the bastion, ${IP.bastion}
    [Interface]
    Address = 10.20.90.1/24
    ListenPort = 51820
    PostUp = wg set %i private-key /etc/wireguard/private.key
    PostUp = nft -f /etc/wireguard/allow.nft

    # one block for each person and laptop
    [Peer]
    # an, laptop
    PublicKey = <public key of an>
    AllowedIPs = 10.20.90.11/32

    [Peer]
    # binh, laptop
    PublicKey = <public key of binh>
    AllowedIPs = 10.20.90.12/32
  `;
  const door = doc`
    # /etc/ssh/sshd_config.d/50-bastion.conf
    ListenAddress 10.20.90.1
    PermitRootLogin no
    PasswordAuthentication no
    KbdInteractiveAuthentication yes
    UsePAM yes

    # a key that expires, and a code from the phone
    AuthenticationMethods publickey,keyboard-interactive
    TrustedUserCAKeys /etc/ssh/team-ca.pub
    AllowGroups operators

    # this host is only a way through
    AllowTcpForwarding yes
    X11Forwarding no
    PermitTunnel no
    ClientAliveInterval 300
    ClientAliveCountMax 2
    LogLevel VERBOSE
  `;
  const laptop = doc`
    # ~/.ssh/config on the laptop of an engineer
    Host bastion
        HostName 10.20.90.1
        User an
        CertificateFile ~/.ssh/id_ed25519-cert.pub
        ControlMaster auto
        ControlPath ~/.ssh/%C
        ControlPersist 30m

    Host *.${INTERNAL}
        ProxyJump bastion
        User an
        CertificateFile ~/.ssh/id_ed25519-cert.pub
        ForwardAgent no
  `;
  return [
    file('/etc/wireguard/wg0.conf', 'wireguard', tunnel, [
      ['ListenPort', L('The only port of the team that the Internet sees. WireGuard does not even answer someone without a known key.', 'Cổng duy nhất của đội mà Internet thấy. Ai không có khoá quen thuộc thì WireGuard còn không thèm trả lời.')],
      ['AllowedIPs = 10.20.90.11', L('This key may only use this one address. In every log you can see who it was.', 'Khoá này chỉ được dùng đúng địa chỉ này. Xem log là biết ngay ai.')],
      ['PublicKey = <public key of an>', L('Somebody leaves the team: delete the block, and the door is closed for them.', 'Ai rời đội thì xoá khối của người đó, thế là cửa đóng.')],
      ['private-key /etc', L('The private key is in a file of its own that only root can read.', 'Khoá riêng nằm trong một file khác, chỉ root đọc được.')],
    ]),
    file('/etc/ssh/sshd_config.d/50-bastion.conf', 'ssh', door, [
      ['ListenAddress', L('SSH only listens inside the VPN. From the Internet the port does not exist.', 'SSH chỉ lắng nghe bên trong VPN. Nhìn từ Internet thì cổng này không tồn tại.')],
      ['AuthenticationMethods', L('Two factors: a key and a code. A stolen laptop alone is not enough.', 'Hai lớp: khoá và mã. Chỉ lấy được laptop thì chưa vào được.')],
      ['TrustedUserCAKeys', L('Keys are signed for a day, so no server needs a list of keys.', 'Khoá được ký có hạn trong ngày, nên không máy chủ nào phải giữ danh sách khoá.')],
      ['LogLevel VERBOSE', L('The log shows which key was used, not only which user name.', 'Log ghi rõ khoá nào đã được dùng, không chỉ tên người dùng.')],
    ]),
    file('~/.ssh/config', 'ssh', laptop, [
      ['ProxyJump', L('Every connection to a server goes through the bastion by itself.', 'Mọi kết nối tới máy chủ đều tự động đi qua bastion.')],
      ['ForwardAgent no', L('The key stays on the laptop. Somebody on the bastion cannot borrow it.', 'Khoá ở lại trên laptop. Người đang ở trên bastion không mượn được.')],
      ['ControlPersist', L('Half an hour long, you do not have to type the code again.', 'Trong nửa tiếng không phải nhập lại mã.')],
    ]),
  ];
}

export function power(plan: Plan): ConfigFile[] {
  const generator = sizeOf(plan, 'power').id === 'generator';
  const units = doc`
    # /etc/nut/ups.conf on the monitoring server
    maxretry = 3
    pollinterval = 5

    ${spaced(rows(plan.zones, (n) => [`[ups-room${n}]`, '    driver = snmp-ups', `    port = 10.20.60.${80 + n}`, '    mibs = ietf', '    snmp_version = v3', `    desc = "Batteries in room ${n}"`, '    ignorelb', '    override.battery.charge.low = 40', '    override.battery.runtime.low = 420'].join('\n')))}
  `;
  const reaction = doc`
    # /etc/nut/upssched.conf: what happens when the electricity fails
    CMDSCRIPT /usr/local/bin/power-event
    PIPEFN /run/nut/upssched.pipe
    LOCKFN /run/nut/upssched.lock

    # shorter than ten seconds: nothing
    AT ONBATT * START-TIMER on-battery 10
    AT ONLINE * CANCEL-TIMER on-battery

    ${
      generator
        ? ['# the generator needs about 30 seconds. Still on battery after 90: it did not start', 'AT ONBATT * START-TIMER generator-failed 90', 'AT ONLINE * CANCEL-TIMER generator-failed']
        : ['# without a generator the batteries last about 15 minutes', 'AT ONBATT * START-TIMER stop-workers 180', 'AT ONLINE * CANCEL-TIMER stop-workers', 'AT ONBATT * START-TIMER stop-shop 480', 'AT ONLINE * CANCEL-TIMER stop-shop']
    }

    # 7 minutes left: databases write everything to disk and stop
    AT LOWBATT * EXECUTE stop-databases
  `;
  const test = doc`
    # /etc/cron.d/power-test on the monitoring server
    SHELL=/bin/bash
    PATH=/usr/local/bin:/usr/bin:/bin
    MAILTO=oncall@${SITE}

    # every Monday: a short test of the batteries
    ${upTo(plan.zones).map((n) => `${n * 10} 9 * * 1  nut  ups-test ups-room${n} test.battery.start.quick`)}

    ${
      generator
        ? ['# first Tuesday of the month, 10 o\'clock: the generator carries the building for an hour', '0 10 1-7 * *  root  [ "$(date +\\%u)" = 2 ] && generator-test --load --minutes 60', '', '# every morning: is there enough diesel, and is the starter battery charged?', '0 7 * * *  nut  generator-check --fuel-min 70']
        : ['# twice a year: how long do the batteries really last?', '0 6 1 3,9 *  nut  ups-test ups-room1 test.battery.start.deep', '', '# every hour: write down the load, so that you see it grow', '5 * * * *  nut  ups-log ups.load battery.runtime battery.charge']
    }
  `;
  return [
    file('/etc/nut/ups.conf', 'ini', units, [
      ['[ups-room1]', L('One entry for each room, because every room has its own batteries.', 'Mỗi phòng một mục, vì phòng nào có bộ lưu điện của phòng đó.')],
      ['battery.runtime.low = 420', L('At seven minutes left the alarm goes off, not when the batteries are empty. Databases need time to stop.', 'Còn bảy phút là báo động, không đợi tới lúc cạn pin. Cơ sở dữ liệu cần thời gian để dừng.')],
      ['driver', L('The UPS is asked over the network. The names and keys for that come from the secrets store.', 'UPS được hỏi qua mạng. Tên và khoá cho việc đó lấy từ kho bí mật.')],
    ]),
    file('/etc/nut/upssched.conf', 'conf', reaction, [
      ['START-TIMER on-battery 10', L('Most power failures last less than ten seconds. The batteries cover them, and nobody is called.', 'Phần lớn lần mất điện kéo dài dưới mười giây. Pin gánh được, không cần gọi ai.')],
      generator
        ? ['START-TIMER generator-failed', L('If the generator does not start, somebody must know while the batteries still last.', 'Máy phát không nổ thì phải có người biết ngay khi pin vẫn còn.')]
        : ['START-TIMER stop-workers', L('After three minutes the workers stop. Everything that can wait gives its electricity to the shop.', 'Sau ba phút worker dừng. Việc gì chờ được thì nhường điện cho cửa hàng.')],
      ['AT LOWBATT', L('The databases stop last, but in good order. A server that simply goes dark can damage data.', 'Cơ sở dữ liệu dừng sau cùng, nhưng dừng đàng hoàng. Máy tắt phụt có thể làm hỏng dữ liệu.')],
    ]),
    file('/etc/cron.d/power-test', 'cron', test, [
      ['ups-room1 test.battery.start.quick', L('Batteries age without a word. After three to five years they have to be replaced.', 'Pin già đi trong im lặng. Sau ba tới năm năm là phải thay.')],
      generator
        ? ['--load', L('With the real load of the building. An engine that only idles does not show its problems.', 'Chạy với tải thật của toà nhà. Máy chỉ nổ không tải thì không lộ ra vấn đề.')]
        : ['test.battery.start.deep', L('Runs the batteries down far. Only then do you know how many minutes you really have.', 'Xả pin xuống sâu. Chỉ khi đó bạn mới biết mình thật sự có bao nhiêu phút.')],
      generator ? ['--fuel-min', L('Diesel goes bad, too. Use it up and refill it at least once a year.', 'Dầu diesel cũng hỏng theo thời gian. Mỗi năm nên dùng hết và đổ mới ít nhất một lần.')] : ['MAILTO', L('The result goes to the person on duty, also when it is good.', 'Kết quả được gửi cho người trực, kể cả khi mọi thứ ổn.')],
    ]),
  ];
}

export function dr(plan: Plan): ConfigFile[] {
  const kind = sizeOf(plan, 'dr').id;
  const active = kind === 'active';
  const managed = plan.parts.db?.standby === true;
  const total = shards(plan, 'db');
  const edge = has(plan, 'cdn') || has(plan, 'waf');
  const source = has(plan, 'db') ? IP.db(1) : IP.app(1);
  const follow = managed
    ? doc`
        # /etc/patroni/patroni.yml on ${IP.second(1)}, second site${total > 1 ? `, shard 1 of ${total}` : ''}
        # This cluster has a leader, but the leader only follows the first site.
        scope: shop-1-site2
        name: db1-site2

        restapi:
          listen: ${IP.second(1)}:8008
          connect_address: ${IP.second(1)}:8008
        # an etcd of its own: the sites must not need each other
        etcd3:
          hosts: [10.20.100.51:2379, 10.20.100.52:2379, 10.20.100.53:2379]

        bootstrap:
          dcs:
            ttl: 30
            loop_wait: 10
            retry_timeout: 10
            standby_cluster:
              host: ${IP.db(1)},${IP.db(1, 2)}
              port: 5432
              primary_slot_name: site2
              create_replica_methods: [basebackup]
            postgresql:
              parameters:
                max_connections: ${dbLimit(plan)}

        postgresql:
          listen: ${IP.second(1)}:5432
          connect_address: ${IP.second(1)}:5432
          data_dir: /var/lib/postgresql/17/main
          bin_dir: /usr/lib/postgresql/17/bin
          authentication:
            replication: { username: replicator }
      `
    : doc`
        # /etc/postgresql/17/main/conf.d/site2.conf on ${IP.second(1)}, second site${total > 1 ? `, shard 1 of ${total}` : ''}
        # An empty file named standby.signal in the data directory makes it a standby.
        listen_addresses = '${IP.second(1)}'
        primary_conninfo = 'host=${source} user=replicator passfile=/etc/postgresql/replica.pgpass sslmode=verify-full application_name=site2'
        primary_slot_name = 'site2'
        recovery_target_timeline = 'latest'
        hot_standby = on

        # as on the primary, otherwise it does not start
        max_connections = ${dbLimit(plan)}

        # On the primary, once:
        #   SELECT pg_create_physical_replication_slot('site2', true);
        #   ALTER SYSTEM SET max_slot_wal_keep_size = '200GB';
      `;
  const record = edge ? 'origin' : "''";
  const names = active
    ? doc`
        # dns/${SITE}.yaml, sent to the DNS provider by octoDNS
        ${record}:
          type: A
          ttl: 60
          value: ${PUBLIC.web}
          dynamic:
            pools:
              both:
                values:
                  - { value: ${PUBLIC.web}, weight: 1 }
                  - { value: ${PUBLIC.second}, weight: 1 }
            rules:
              - pool: both
          octodns:
            healthcheck: { protocol: HTTPS, port: 443, host: ${SITE}, path: /healthz }
      `
    : doc`
        # dns/${SITE}.yaml, sent to the DNS provider by octoDNS
        ${record}:
          type: A
          ttl: 60
          value: ${PUBLIC.web}
          dynamic:
            pools:
              first-site:
                fallback: second-site
                values:
                  - value: ${PUBLIC.web}
              second-site:
                values:
                  - value: ${PUBLIC.second}
            rules:
              - pool: first-site
          octodns:
            healthcheck: { protocol: HTTPS, port: 443, host: ${SITE}, path: /healthz }
      `;
  const promote = managed ? ['ssh db1.second patronictl promote-cluster shop-1-site2 --force'] : [`ssh db1.second psql --command="'SELECT pg_promote()'"`];
  const runbook = doc`
    #!/usr/bin/env bash
    # runbooks/switch-to-site-2.sh: practised twice a year
    set -euo pipefail

    # 1. A person decides. Is the first site really gone, or only the line to it?
    read -rp "First site confirmed down by two people? (yes) " answer
    [ "$answer" = yes ]

    # 2. The first site must not write any more, even if it comes back.
    ssh console.site1 fence-databases || echo "not reachable, check by phone"

    # 3. The copy becomes the real database.${total > 1 ? ` The same for ${all(total, 'shards')}.` : ''}
    ${promote}

    ${
      kind === 'pilot'
        ? ['# 4. Only the data is here. Install the servers from the backup images.', 'ansible-playbook site.yml --limit second_site']
        : kind === 'warm'
          ? ['# 4. The small copy is running. Start the remaining servers.', 'ansible-playbook scale-up.yml --limit second_site']
          : ['# 4. The servers here are already working. They only need the new database address.', 'ansible-playbook point-to-local-db.yml --limit second_site']
    }

    # 5. Customers follow within a minute, when the DNS check fails over.
    curl --fail --resolve ${SITE}:443:${PUBLIC.second} https://${SITE}/healthz
  `;
  return [
    managed
      ? file('/etc/patroni/patroni.yml', 'yaml', follow, [
          ['standby_cluster:', L('As long as this block is there, the second site only copies. Removing it turns the copy into the real database.', 'Còn khối này thì địa điểm thứ hai chỉ sao chép. Bỏ nó đi là bản sao thành cơ sở dữ liệu thật.')],
          [`host: ${IP.db(1)},`, L('Both servers of the first site. The copy follows whichever is the primary.', 'Cả hai máy của địa điểm thứ nhất. Máy nào là primary thì bản sao bám theo máy đó.')],
          ['primary_slot_name', L('The first site keeps the log until it has arrived here, also when the line is down for an hour.', 'Địa điểm thứ nhất giữ log cho tới khi nó tới đây, kể cả khi đường truyền đứt một tiếng.')],
          ['etcd3:', L('Own witnesses. If this site needed those of the first one, it could not take over.', 'Có nhân chứng riêng. Nếu phải dựa vào nhân chứng của nơi thứ nhất thì không thể tiếp quản.')],
        ])
      : file('/etc/postgresql/17/main/conf.d/site2.conf', 'conf', follow, [
          ['primary_conninfo', L('The database here gets every change over the line between the sites, a moment later. An order from the last second can be lost.', 'Cơ sở dữ liệu ở đây nhận mọi thay đổi qua đường nối hai nơi, chậm một nhịp. Đơn hàng của giây cuối cùng có thể mất.')],
          ['primary_slot_name', L('The first site keeps the log until it has arrived here, also when the line is down for an hour.', 'Địa điểm thứ nhất giữ log cho tới khi nó tới đây, kể cả khi đường truyền đứt một tiếng.')],
          ['max_slot_wal_keep_size', L('A limit for that. A second site that is gone for days must not fill the disk of the first one.', 'Giới hạn cho việc đó. Địa điểm thứ hai vắng mặt nhiều ngày thì không được làm đầy đĩa của nơi thứ nhất.')],
        ]),
    file(`dns/${SITE}.yaml`, 'yaml', names, [
      active
        ? ['pools:', L('Both sites are in one pool, and each gets half of the visitors.', 'Cả hai nơi nằm trong một pool, mỗi nơi nhận một nửa khách.')]
        : ['fallback:', L('As long as the first site is healthy, everybody goes there. When it is not, DNS gives out the address of the second one.', 'Nơi thứ nhất còn khoẻ thì mọi người tới đó. Khi nó không ổn, DNS đưa ra địa chỉ của nơi thứ hai.')],
      ['healthcheck', L('The DNS provider asks from outside, from several countries. It sees what customers see.', 'Nhà cung cấp DNS kiểm tra từ bên ngoài, từ nhiều nước. Nó thấy đúng điều khách thấy.')],
      ['ttl: 60', L('Resolvers ask again after a minute. Without this, customers would wait for hours at a dead address.', 'Sau một phút resolver sẽ hỏi lại. Nếu không, khách có thể chờ hàng giờ ở một địa chỉ đã chết.')],
    ]),
    file('runbooks/switch-to-site-2.sh', 'shell', runbook, [
      ['confirmed down by two people', L('If only the line between the sites is broken, an automatic switch would create two shops with two truths.', 'Nếu chỉ đứt đường nối giữa hai nơi, tự động chuyển sẽ tạo ra hai cửa hàng với hai sự thật.')],
      ['fence-databases', L('The most important step: the old database must not take orders any more.', 'Bước quan trọng nhất: cơ sở dữ liệu cũ không được nhận đơn nữa.')],
      [promote[0], L('From this line on, there is no simple way back. The first site has to be built again as a copy.', 'Từ dòng này trở đi không còn đường lui đơn giản. Nơi thứ nhất phải được dựng lại thành bản sao.')],
      ['curl --fail', L('First look yourself whether the second site works, before the customers do.', 'Tự kiểm tra nơi thứ hai có chạy không, trước khi khách vào.')],
    ]),
  ];
}
