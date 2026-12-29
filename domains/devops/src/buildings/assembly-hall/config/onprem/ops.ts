import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { argo } from '../common/argo';
import { doc, file, rows, spaced, type ConfigFile } from '../file';
import { count, dbCores, INTERNAL, IP, shards, SITE } from '../net';

/** What works behind the scenes: backups, the pipeline and the secrets. */

export function backup(plan: Plan): ConfigFile[] {
  const far = sizeOf(plan, 'backup').id === 'far';
  const total = shards(plan, 'db');
  const standby = plan.parts.db?.standby === true;
  const local = has(plan, 'db') ? IP.db : () => IP.app(1);
  const config = doc`
    # /etc/pgbackrest/pgbackrest.conf on the backup server, ${IP.backup}
    [global]
    repo1-path=/var/lib/pgbackrest
    repo1-retention-full=4
    repo1-bundle=y
    repo1-cipher-type=aes-256-cbc
    ${
      far && [
        '',
        '# the second copy, in another building',
        'repo2-type=s3',
        'repo2-path=/shop',
        'repo2-s3-bucket=paperboat-backup',
        `repo2-s3-endpoint=files.second.${INTERNAL}`,
        'repo2-s3-region=second-site',
        'repo2-retention-full=12',
        'repo2-cipher-type=aes-256-cbc',
        '',
      ]
    }
    # keys come as PGBACKREST_REPO1_CIPHER_PASS${far ? ' and so on' : ''} from the secrets store
    compress-type=zst
    process-max=${Math.max(4, dbCores(plan) / 4)}
    start-fast=y
    ${standby && 'backup-standby=y'}

    ${spaced(rows(total, (n) => [`[shop-${n}]`, `pg1-host=${local(n)}`, 'pg1-host-type=tls', 'pg1-path=/var/lib/postgresql/17/main', ...(standby ? [`pg2-host=${IP.db(n, 2)}`, 'pg2-host-type=tls', 'pg2-path=/var/lib/postgresql/17/main'] : [])].join('\n'), '#', 4))}
  `;
  const schedule = doc`
    # /etc/cron.d/pgbackrest on the backup server
    SHELL=/bin/bash
    MAILTO=oncall@${SITE}

    # a full copy on Sunday, only the changes on the other nights
    10 2 * * 0    pgbackrest  pgbackrest --stanza=shop-1 --type=full backup
    10 2 * * 1-6  pgbackrest  pgbackrest --stanza=shop-1 --type=diff backup
    ${far && ['', '# the same into the other building', '10 4 * * 0    pgbackrest  pgbackrest --stanza=shop-1 --repo=2 --type=full backup', '10 4 * * 1-6  pgbackrest  pgbackrest --stanza=shop-1 --repo=2 --type=diff backup']}

    # every night: are all pieces of the log there, and are they readable?
    30 6 * * *    pgbackrest  pgbackrest --stanza=shop-1 check

    # on the first of the month, the backup is really restored on a test machine
    0 9 1 * *     pgbackrest  ssh restore-test.${INTERNAL} /usr/local/bin/restore-and-count shop-1
  `;
  return [
    file('/etc/pgbackrest/pgbackrest.conf', 'ini', config, [
      ['repo1-retention-full', L('Four full copies stay, so you can go back about four weeks. Older ones are deleted.', 'Giữ bốn bản đầy đủ, tức là quay lại được khoảng bốn tuần. Bản cũ hơn bị xoá.')],
      ['repo1-cipher-type', L('The copies are encrypted. A stolen backup disk is then only a disk. Keep the key somewhere else.', 'Bản sao được mã hoá. Có mất ổ sao lưu thì cũng chỉ mất một ổ đĩa. Hãy cất khoá ở nơi khác.')],
      far
        ? ['repo2-type=s3', L('The second repository is in another building. It survives a fire in the first one.', 'Kho thứ hai nằm ở toà nhà khác. Toà nhà đầu tiên cháy thì nó vẫn còn.')]
        : ['repo1-path', L('The only copy is on this server, in the same room as the database. A fire takes both.', 'Bản sao duy nhất nằm trên máy này, cùng phòng với cơ sở dữ liệu. Một đám cháy là mất cả hai.')],
      standby && ['backup-standby', L('The files are read from the standby. The primary has its hands free for customers.', 'File được đọc từ standby. Primary rảnh tay phục vụ khách.')],
      ['[shop-1]', L('One section for each database server. The name must be the same as in the archive_command of PostgreSQL.', 'Mỗi máy chủ cơ sở dữ liệu một mục. Tên phải trùng với tên trong archive_command của PostgreSQL.')],
    ]),
    file('/etc/cron.d/pgbackrest', 'cron', schedule, [
      ['--type=full', L('At night, when few customers are there. With the log on top, you can still return to any minute of the day.', 'Chạy ban đêm khi vắng khách. Cộng thêm log thì vẫn quay lại được bất kỳ phút nào trong ngày.')],
      ['shop-1 check', L('Finds out early when the log no longer arrives.', 'Phát hiện sớm khi log không còn tới nơi.')],
      ['restore-and-count', L('A backup that nobody has ever restored is only a hope. This also shows how long it takes.', 'Bản sao lưu chưa ai khôi phục thử thì chỉ là hy vọng. Bước này còn cho biết khôi phục mất bao lâu.')],
      far && ['--repo=2 --type=full', L('Goes to the other building on its own. A mistake in the first repository is not copied along.', 'Được sao lưu riêng sang toà nhà kia. Lỗi trong kho thứ nhất không bị chép theo.')],
    ]),
  ];
}

export function cicd(plan: Plan): ConfigFile[] {
  const cluster = has(plan, 'cluster');
  const servers = count(plan, 'app');
  const wave = Math.max(1, Math.ceil(servers / 4));
  const pipeline = doc`
    # .gitlab-ci.yml
    stages: [test, build, scan, release]

    ${cluster && ['variables:', `  IMAGE: harbor.${INTERNAL}/shop/web:$CI_COMMIT_SHORT_SHA`]}

    test:
      stage: test
      image: node:24
      script:
        - npm ci
        - npm test

    build:
      stage: build
      ${
        cluster
          ? ['tags: [docker]', 'script:', `  - docker login --username "$HARBOR_USER" --password-stdin harbor.${INTERNAL} < "$HARBOR_TOKEN_FILE"`, '  - docker build --pull --tag "$IMAGE" .', '  - docker push "$IMAGE"']
          : ['image: node:24', 'script:', '  - npm ci', '  - npm run build', '  - tar -czf shop.tgz bin dist node_modules package.json', 'artifacts:', '  paths: [shop.tgz]', '  expire_in: 30 days']
      }

    scan:
      stage: scan
      image: { name: aquasec/trivy, entrypoint: [""] }
      script:
        - trivy ${cluster ? 'image' : 'fs'} --exit-code 1 --severity HIGH,CRITICAL ${cluster ? '"$IMAGE"' : '.'}

    release:
      stage: release
      environment: production
      resource_group: production
      rules:
        - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      script:
        ${
          cluster
            ? ['- git clone "https://gitlab.' + INTERNAL + '/shop/deploy.git" && cd deploy', '- (cd k8s/shop && kustomize edit set image "$IMAGE")', '- git commit --all --message "Release $CI_COMMIT_SHORT_SHA" && git push']
            : ['- ansible-playbook deploy/rolling.yml ' + (has(plan, 'worker') ? 'deploy/workers.yml ' : '') + '--extra-vars "release=$CI_COMMIT_SHORT_SHA"']
        }
  `;
  const rolling = doc`
    # deploy/rolling.yml: ${wave} of ${servers} at a time
    - name: Release the shop
      hosts: app
      serial: ${wave}
      max_fail_percentage: 0
      become: true
      tasks:
        - name: Make a folder for the release
          ansible.builtin.file: { path: "/opt/shop/{{ release }}", state: directory }

        - name: Unpack the release into it
          ansible.builtin.unarchive: { src: ../shop.tgz, dest: "/opt/shop/{{ release }}" }

        ${
          has(plan, 'lb') && [
            '- name: Take the server out of the load balancer',
            '  community.general.haproxy: &haproxy',
            '    state: drain',
            '    backend: app',
            '    host: "{{ inventory_hostname }}"',
            '    socket: /run/haproxy/admin.sock',
            '    wait: true',
            '  delegate_to: "{{ item }}"',
            "  loop: \"{{ groups['lb'] }}\"",
            '',
          ]
        }
        - name: Point the link to the new release
          ansible.builtin.file:
            src: "/opt/shop/{{ release }}"
            dest: /opt/shop/current
            state: link

        - name: Restart the application
          ansible.builtin.systemd_service: { name: shop, state: restarted }

        - name: Wait until it answers
          ansible.builtin.uri: { url: "http://{{ ansible_host }}:8080/healthz" }
          register: health
          until: health.status == 200
          retries: 30
          delay: 2
        ${
          has(plan, 'lb') && [
            '',
            '- name: Put it back',
            '  community.general.haproxy:',
            '    <<: *haproxy',
            '    state: enabled',
            '  delegate_to: "{{ item }}"',
            "  loop: \"{{ groups['lb'] }}\"",
          ]
        }
  `;
  return [
    file('.gitlab-ci.yml', 'yaml', pipeline, [
      ['npm test', L('A change that breaks a test goes no further.', 'Thay đổi làm hỏng test thì dừng lại ở đây.')],
      cluster
        ? ['IMAGE:', L('Every build gets the number of its commit. Going back means naming an older number.', 'Mỗi bản build mang mã commit của nó. Muốn quay lại thì chỉ cần gọi mã cũ hơn.')]
        : ['tar -czf shop.tgz', L('Built once, here. Every server gets exactly the same file, so none of them has to build anything.', 'Chỉ build một lần, tại đây. Máy chủ nào cũng nhận đúng một file như nhau và không phải tự build gì.')],
      ['--exit-code 1', cluster ? L('Known holes in the image stop the release.', 'Image có lỗ hổng đã biết thì không được phát hành.') : L('Known holes in the libraries stop the release.', 'Thư viện có lỗ hổng đã biết thì không được phát hành.')],
      ['resource_group', L('Two releases at the same time are not possible. The second one waits.', 'Không thể có hai lần phát hành cùng lúc. Lần sau phải chờ.')],
      cluster
        ? ['kustomize edit', L('The pipeline does not touch the cluster. It writes the new version into Git, and Argo CD does the rest.', 'Pipeline không chạm vào cluster. Nó ghi phiên bản mới vào Git, phần còn lại Argo CD lo.')]
        : ['ansible-playbook', L('The same steps on every server, a few at a time. Nobody copies files by hand any more.', 'Mọi máy chủ làm đúng các bước như nhau, mỗi lượt vài máy. Không còn ai chép file bằng tay.')],
    ]),
    cluster
      ? argo(`https://gitlab.${INTERNAL}/shop/deploy.git`)
      : file('deploy/rolling.yml', 'ansible', rolling, [
          ['serial:', servers > 1 ? L(`${wave === 1 ? 'One server' : `${wave} servers`} at a time. The others carry the load meanwhile.`, `Mỗi lượt ${wave} máy. Trong lúc đó các máy còn lại gánh tải.`) : L('There is only one server, so every release is a short interruption.', 'Chỉ có một máy chủ, nên lần phát hành nào cũng gián đoạn một chút.')],
          ['max_fail_percentage', L('If one server does not come back, the release stops. The remaining ones keep the old version.', 'Một máy không lên lại được thì việc phát hành dừng. Các máy còn lại giữ phiên bản cũ.')],
          ['dest: /opt/shop/current', L('A release is a folder, and this link says which one counts. Going back only changes the link.', 'Mỗi bản phát hành là một thư mục, link này cho biết bản nào đang dùng. Quay lại chỉ là đổi link.')],
          has(plan, 'lb') && ['state: drain', L('No new requests for this server. The open ones may finish first.', 'Máy này không nhận request mới. Các request đang dở được làm cho xong.')],
        ]),
  ];
}

export function secrets(plan: Plan): ConfigFile[] {
  const policy = doc`
    # policies/shop-app.hcl: what the application may do in Vault

    # a database user of its own, valid for one hour
    path "database/creds/shop-app" {
      capabilities = ["read"]
    }

    # keys for payment and mail
    path "kv/data/shop/*" {
      capabilities = ["read"]
    }

    # encrypt and decrypt, without ever seeing the key
    path "transit/encrypt/customer-data" {
      capabilities = ["update"]
    }
    path "transit/decrypt/customer-data" {
      capabilities = ["update"]
    }
  `;
  const server = doc`
    # /etc/vault.d/vault.hcl on vault1, one of three
    api_addr     = "https://vault1.${INTERNAL}:8200"
    cluster_addr = "https://${IP.vault(1)}:8201"

    listener "tcp" {
      address       = "${IP.vault(1)}:8200"
      tls_cert_file = "/etc/vault.d/tls/vault.crt"
      tls_key_file  = "/etc/vault.d/tls/vault.key"
    }

    storage "raft" {
      path    = "/var/lib/vault"
      node_id = "vault1"
      retry_join {
        leader_api_addr = "https://vault2.${INTERNAL}:8200"
      }
      retry_join {
        leader_api_addr = "https://vault3.${INTERNAL}:8200"
      }
    }
  `;
  const setup = doc`
    #!/usr/bin/env bash
    # setup-database.sh: Vault creates database users by itself
    set -euo pipefail

    vault secrets enable database
    vault write database/config/shop \\
      plugin_name=postgresql-database-plugin \\
      allowed_roles=shop-app \\
      connection_url="postgresql://{{username}}:{{password}}@${plan.parts.db?.standby ? `${IP.db(1)}:5432,${IP.db(1, 2)}:5432/shop?target_session_attrs=read-write&` : `${has(plan, 'db') ? IP.db(1) : IP.app(1)}:5432/shop?`}sslmode=verify-full" \\
      username=vault password="$VAULT_DB_PASSWORD"

    # from now on, nobody but Vault knows this password
    vault write -force database/rotate-root/shop

    vault write database/roles/shop-app db_name=shop \\
      creation_statements=@create-user.sql \\
      default_ttl=1h max_ttl=24h
    vault audit enable file file_path=/var/log/vault/audit.log
  `;
  return [
    file('policies/shop-app.hcl', 'hcl', policy, [
      ['database/creds/shop-app', L('Each server gets a database user of its own that ends after an hour. A stolen password is soon worthless.', 'Mỗi máy chủ có một người dùng database riêng, hết hạn sau một giờ. Mật khẩu bị lộ cũng nhanh chóng vô dụng.')],
      ['kv/data/shop/*', L('Only secrets under this path. Everything not listed here is forbidden.', 'Chỉ các bí mật dưới đường dẫn này. Thứ gì không ghi ở đây đều bị cấm.')],
      ['transit/encrypt', L('Vault encrypts for the application. The key never leaves Vault.', 'Vault mã hoá giúp ứng dụng. Khoá không bao giờ rời khỏi Vault.')],
    ]),
    file('/etc/vault.d/vault.hcl', 'hcl', server, [
      ['storage "raft"', L('The three servers keep the encrypted data themselves. One may fail.', 'Ba máy chủ tự giữ dữ liệu đã mã hoá. Hỏng một máy vẫn chạy.')],
      ['vault2', L('After a start, this server looks for the others and joins them.', 'Khởi động xong, máy này đi tìm các máy kia và nhập nhóm.')],
      ['tls_cert_file', L('Secrets only travel encrypted, also inside the building. There is no "seal" block here: after a restart, people have to open it with their keys.', 'Bí mật chỉ đi trên đường truyền mã hoá, kể cả trong toà nhà. Ở đây không có khối "seal": sau khi khởi động lại phải có người mở bằng khoá của họ.')],
    ]),
    file('setup-database.sh', 'shell', setup, [
      ['rotate-root', L('Vault changes its own password at once. After this line, no person knows it.', 'Vault đổi ngay mật khẩu của chính nó. Sau dòng này không người nào biết mật khẩu đó.')],
      ['default_ttl=1h', L('A user lives for one hour and can be extended up to a day.', 'Mỗi người dùng sống một giờ, gia hạn được tới một ngày.')],
      ['audit enable', L('Who read which secret, and when. The values themselves are not written down.', 'Ghi lại ai đọc bí mật nào, lúc nào. Bản thân giá trị thì không ghi ra.')],
    ]),
  ];
}
