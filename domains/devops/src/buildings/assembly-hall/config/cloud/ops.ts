import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { argo } from '../common/argo';
import { doc, file, hcl, type ConfigFile } from '../file';
import { REGION, SECOND_REGION, subnets } from './ref';

/** What works behind the scenes: backups, the pipeline, secrets, and the door for the team. */

export function backup(plan: Plan): ConfigFile[] {
  const far = sizeOf(plan, 'backup').id === 'far';
  const text = hcl`
    # modules/shop/backup.tf
    resource "aws_backup_vault" "near" {
      name = "shop"
      ${has(plan, 'secrets') && 'kms_key_arn = aws_kms_key.shop.arn'}
    }
    resource "aws_backup_vault_lock_configuration" "near" {
      backup_vault_name = aws_backup_vault.near.name
      min_retention_days = 14
      changeable_for_days = 3
    }
    ${
      far &&
      hcl`

        # the second copy, 5,000 km away
        resource "aws_backup_vault" "far" {
          region = "${SECOND_REGION}"
          name = "shop-copy"
        }
      `
    }

    resource "aws_backup_plan" "shop" {
      name = "shop"
      rule {
        rule_name = "every-night"
        target_vault_name = aws_backup_vault.near.name
        schedule = "cron(0 18 * * ? *)" # 01:00 in Vietnam
        start_window = 60
        lifecycle {
          delete_after = 35
        }
        ${far && ['copy_action {', '  destination_vault_arn = aws_backup_vault.far.arn', '  lifecycle {', '    delete_after = 90', '  }', '}']}
      }
    }

    # everything with this tag is included, also what is added next year
    resource "aws_backup_selection" "tagged" {
      name = "tagged"
      plan_id = aws_backup_plan.shop.id
      iam_role_arn = aws_iam_role.backup.arn
      selection_tag {
        type = "STRINGEQUALS"
        key = "backup"
        value = "nightly"
      }
    }
  `;
  return [
    file('modules/shop/backup.tf', 'hcl', text, [
      ['min_retention_days', L('For 14 days nobody can delete a copy, not even an administrator. That also stops a blackmailer. After three days, this rule itself is final.', 'Trong 14 ngày không ai xoá được bản sao, kể cả quản trị viên. Kẻ tống tiền cũng chịu. Sau ba ngày thì chính luật này cũng không sửa được nữa.')],
      far
        ? ['copy_action {', L('Every copy also goes to another region. Better still is a vault in another account.', 'Mỗi bản sao còn được gửi sang một region khác. Tốt hơn nữa là một vault ở tài khoản khác.')]
        : ['name        = "shop"', L('All copies lie in the same region as the shop. If the region is lost, so are they.', 'Mọi bản sao nằm cùng region với cửa hàng. Mất region là mất cả chúng.')],
      ['delete_after = 35', L('Five weeks back. For taxes, orders must be kept much longer, and that is a job of its own.', 'Lùi lại được năm tuần. Luật thuế bắt giữ đơn hàng lâu hơn nhiều, đó là việc khác.')],
      ['selection_tag', L('The tag decides, not a list. A new database only has to carry it.', 'Tag quyết định, không phải danh sách. Cơ sở dữ liệu mới chỉ cần gắn tag này.')],
    ]),
  ];
}

export function cicd(plan: Plan): ConfigFile[] {
  const cluster = has(plan, 'cluster');
  const workflow = doc`
    # .github/workflows/release.yml
    name: Release
    on:
      push:
        branches: [main]

    permissions:
      contents: ${cluster ? 'write' : 'read'}
      id-token: write

    concurrency: production

    jobs:
      release:
        runs-on: ubuntu-24.04-arm
        environment: production
        steps:
          - uses: actions/checkout@v7
          - run: npm ci && npm test

          - uses: aws-actions/configure-aws-credentials@v6
            with:
              role-to-assume: arn:aws:iam::111122223333:role/shop-release
              aws-region: ${REGION}
          - uses: aws-actions/amazon-ecr-login@v2
            id: ecr

          - uses: docker/build-push-action@v7
            with:
              push: true
              tags: \${{ steps.ecr.outputs.registry }}/shop/web:\${{ github.sha }}

          ${
            cluster
              ? ['# Argo CD sees the commit and brings it into the cluster', '- run: |', '    cd k8s/shop', '    kustomize edit set image "${{ steps.ecr.outputs.registry }}/shop/web:${{ github.sha }}"', '    git config user.name release-bot', '    git config user.email release-bot@users.noreply.github.com', '    git commit --all --message "Release ${{ github.sha }} [skip ci]"', '    git push']
              : ['# a new launch template, then the machines are replaced step by step', '- uses: hashicorp/setup-terraform@v3', '- run: |', '    terraform init', '    terraform apply -auto-approve -var "release=${{ github.sha }}"']
          }
  `;
  const trust = hcl`
    # modules/release/oidc.tf
    resource "aws_iam_openid_connect_provider" "github" {
      url = "https://token.actions.githubusercontent.com"
      client_id_list = ["sts.amazonaws.com"]
    }

    data "aws_iam_policy_document" "github" {
      statement {
        actions = ["sts:AssumeRoleWithWebIdentity"]
        principals {
          type = "Federated"
          identifiers = [aws_iam_openid_connect_provider.github.arn]
        }
        condition {
          test = "StringEquals"
          variable = "token.actions.githubusercontent.com:aud"
          values = ["sts.amazonaws.com"]
        }
        condition {
          test = "StringEquals"
          variable = "token.actions.githubusercontent.com:sub"
          values = ["repo:paperboat-example/shop:environment:production"]
        }
      }
    }

    resource "aws_iam_role" "release" {
      name = "shop-release"
      assume_role_policy = data.aws_iam_policy_document.github.json
      max_session_duration = 3600
    }
  `;
  return [
    file('.github/workflows/release.yml', 'yaml', workflow, [
      ['id-token: write', L('GitHub may issue a token for this run. AWS exchanges it for rights that last an hour.', 'GitHub được phép cấp token cho lần chạy này. AWS đổi nó lấy quyền có hạn một giờ.')],
      ['role-to-assume', L('The role of the pipeline. No access key is stored at GitHub, so none can be stolen there.', 'Role của pipeline. GitHub không lưu access key nào, nên cũng không có gì để lộ.')],
      ['concurrency', L('Only one release at a time. The next one waits.', 'Mỗi lúc chỉ một lần phát hành. Lần sau phải chờ.')],
      ['npm test', L('A change that breaks a test stops here.', 'Thay đổi làm hỏng test thì dừng ở đây.')],
      cluster
        ? ['kustomize edit', L('The pipeline only changes a line in Git. It has no rights in the cluster.', 'Pipeline chỉ sửa một dòng trong Git. Nó không có quyền gì trong cluster.')]
        : ['terraform apply', L('The infrastructure goes through the same door as the code.', 'Hạ tầng đi qua cùng một cánh cửa với mã nguồn.')],
    ]),
    file('modules/release/oidc.tf', 'hcl', trust, [
      ['repo:paperboat-example/shop', L('Only this repository, and only its production environment. The line is easy to get wrong: with a star, any repository could get in.', 'Chỉ repository này, và chỉ environment production của nó. Dòng này rất dễ viết sai: thêm dấu sao là repository nào cũng vào được.')],
      ['aws_iam_openid_connect_provider" "github"', L('AWS trusts tokens that GitHub has signed.', 'AWS tin các token do GitHub ký.')],
      ['max_session_duration', L('After an hour the rights are gone.', 'Sau một giờ là hết quyền.')],
    ]),
    ...(cluster ? [argo('https://github.com/paperboat-example/shop.git')] : []),
  ];
}

export function secrets(): ConfigFile[] {
  const store = hcl`
    # modules/shop/secrets.tf
    resource "aws_kms_key" "shop" {
      description = "Encrypts the data of the shop"
      enable_key_rotation = true
      deletion_window_in_days = 30
    }

    # made up while Terraform runs, never written into its state
    ephemeral "aws_secretsmanager_random_password" "signing" {
      password_length = 48
      exclude_punctuation = true
    }

    resource "aws_secretsmanager_secret" "signing" {
      name = "shop/live/signing-key"
      kms_key_id = aws_kms_key.shop.arn
      recovery_window_in_days = 30
    }

    resource "aws_secretsmanager_secret_version" "signing" {
      secret_id = aws_secretsmanager_secret.signing.id
      secret_string_wo = ephemeral.aws_secretsmanager_random_password.signing.random_password
      secret_string_wo_version = 1
    }
  `;
  const access = hcl`
    # modules/shop/secrets-access.tf: who may read them
    data "aws_iam_policy_document" "app_secrets" {
      statement {
        actions = ["secretsmanager:GetSecretValue"]
        resources = ["arn:aws:secretsmanager:${REGION}:111122223333:secret:shop/live/*"]
      }
      statement {
        actions = ["kms:Decrypt"]
        resources = [aws_kms_key.shop.arn]
      }
    }

    resource "aws_iam_role_policy" "app_secrets" {
      name = "read-secrets"
      role = aws_iam_role.app.id
      policy = data.aws_iam_policy_document.app_secrets.json
    }

    resource "aws_iam_instance_profile" "app" {
      name = "shop-app"
      role = aws_iam_role.app.name
    }
  `;
  return [
    file('modules/shop/secrets.tf', 'hcl', store, [
      ['secret_string_wo =', L('"wo" means write-only: Terraform hands the value over and forgets it. It is not in the state file.', '"wo" nghĩa là chỉ ghi: Terraform đưa giá trị đi rồi quên ngay. Nó không nằm trong state file.')],
      ['secret_string_wo_version', L('Raise this number, and a new key is made.', 'Tăng con số này lên thì một khoá mới được tạo ra.')],
      ['enable_key_rotation', L('AWS changes the key behind the key every year. Old data stays readable.', 'Mỗi năm AWS đổi khoá gốc một lần. Dữ liệu cũ vẫn đọc được.')],
      ['recovery_window_in_days', L('A deleted secret can be brought back for 30 days.', 'Bí mật bị xoá vẫn lấy lại được trong 30 ngày.')],
    ]),
    file('modules/shop/secrets-access.tf', 'hcl', access, [
      ['secret:shop/live/*', L('The application may read its own secrets and no others.', 'Ứng dụng chỉ đọc được bí mật của chính nó.')],
      ['aws_iam_instance_profile" "app"', L('The machine shows this role instead of a password. So there is no first password that has to be hidden somewhere.', 'Máy đưa ra role này thay cho mật khẩu. Nhờ vậy không còn mật khẩu đầu tiên nào phải giấu.')],
      ['kms:Decrypt', L('Without this line it could fetch the secret but not read it.', 'Thiếu dòng này thì lấy được bí mật nhưng không giải mã được.')],
    ]),
  ];
}

export function access(): ConfigFile[] {
  const people = hcl`
    # modules/people/access.tf
    data "aws_ssoadmin_instances" "team" {}

    resource "aws_ssoadmin_permission_set" "operator" {
      instance_arn = data.aws_ssoadmin_instances.team.arns[0]
      name = "Operator"
      description = "Look at everything, open a session on a server"
      session_duration = "PT4H"
    }

    resource "aws_ssoadmin_managed_policy_attachment" "read" {
      instance_arn = data.aws_ssoadmin_instances.team.arns[0]
      permission_set_arn = aws_ssoadmin_permission_set.operator.arn
      managed_policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
    }

    resource "aws_ssoadmin_account_assignment" "oncall" {
      instance_arn = data.aws_ssoadmin_instances.team.arns[0]
      permission_set_arn = aws_ssoadmin_permission_set.operator.arn
      principal_type = "GROUP"
      principal_id = var.oncall_group_id
      target_type = "AWS_ACCOUNT"
      target_id = "111122223333"
    }
  `;
  const sessions = hcl`
    # modules/shop/sessions.tf
    # The agent on the machine calls out to Systems Manager. No port is open.
    resource "aws_iam_role_policy_attachment" "ssm" {
      role = aws_iam_role.app.name
      policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
    }

    # every session is written down
    resource "aws_ssm_document" "session" {
      name = "SSM-SessionManagerRunShell"
      document_type = "Session"
      document_format = "JSON"

      content = jsonencode({
        schemaVersion = "1.0"
        description = "Settings for sessions on servers"
        sessionType = "Standard_Stream"
        inputs = {
          cloudWatchLogGroupName = "/shop/sessions"
          cloudWatchEncryptionEnabled = true
          idleSessionTimeout = "20"
          runAsEnabled = false
        }
      })
    }

    # so that this also works when the NAT gateway is down
    resource "aws_vpc_endpoint" "ssm" {
      for_each = toset(["ssm", "ssmmessages"])
      vpc_id = aws_vpc.shop.id
      service_name = "com.amazonaws.${REGION}.\${each.key}"
      vpc_endpoint_type = "Interface"
      subnet_ids = ${subnets('app')}
      private_dns_enabled = true
      security_group_ids = [aws_security_group.endpoints.id]
    }
    resource "aws_security_group" "endpoints" {
      name_prefix = "shop-endpoints-"
      vpc_id = aws_vpc.shop.id
      ingress {
        from_port = 443
        to_port = 443
        protocol = "tcp"
        cidr_blocks = [aws_vpc.shop.cidr_block]
      }
    }
  `;
  const connect = doc`
    # ~/.aws/config on the laptop of an engineer
    [sso-session paperboat]
    sso_start_url = https://paperboat-example.awsapps.com/start
    sso_region = ${REGION}
    sso_registration_scopes = sso:account:access

    [profile shop]
    sso_session = paperboat
    sso_account_id = 111122223333
    sso_role_name = Operator
    region = ${REGION}

    # sign in, then open a session on a machine:
    #   aws sso login --profile shop
    #   aws ssm start-session --profile shop --target i-0123456789abcdef0
  `;
  return [
    file('modules/people/access.tf', 'hcl', people, [
      ['session_duration', L('After four hours everybody has to sign in again, with the second factor.', 'Sau bốn tiếng ai cũng phải đăng nhập lại, kèm lớp xác thực thứ hai.')],
      ['ReadOnlyAccess', L('On most days, looking is enough. More rights are given for an hour when they are needed.', 'Phần lớn các ngày chỉ cần xem là đủ. Khi cần thêm quyền thì cấp trong một giờ.')],
      ['principal_type', L('Rights go to a group, not to a person. Who leaves the group loses them at once.', 'Quyền cấp cho nhóm, không cấp cho từng người. Ai rời nhóm là mất quyền ngay.')],
    ]),
    file('modules/shop/sessions.tf', 'hcl', sessions, [
      ['AmazonSSMManagedInstanceCore', L('With this right, the agent on the machine calls out and waits for sessions. SSH and port 22 are not needed.', 'Có quyền này, agent trên máy tự gọi ra và chờ phiên làm việc. Không cần SSH, không cần cổng 22.')],
      ['cloudWatchLogGroupName', L('What was typed and what came back is in this log. It answers the question of who changed what last night.', 'Gõ gì, máy trả về gì đều nằm trong log này. Nó trả lời câu hỏi tối qua ai đã sửa gì.')],
      ['idleSessionTimeout', L('A forgotten session ends after 20 minutes.', 'Phiên bị bỏ quên sẽ kết thúc sau 20 phút.')],
    ]),
    file('~/.aws/config', 'ini', connect, [
      ['sso_role_name', L('The role from above. There is no access key on the laptop.', 'Role đã khai báo ở trên. Trên laptop không có access key nào.')],
      ['aws ssm start-session', L('Opens a shell on a machine that has no public address and no open port.', 'Mở shell trên một máy không có địa chỉ công khai và không mở cổng nào.')],
      ['aws sso login', L('Opens the browser. Sign in there with the account of the company and the second factor.', 'Mở trình duyệt để bạn đăng nhập bằng tài khoản công ty và lớp xác thực thứ hai.')],
    ]),
  ];
}
