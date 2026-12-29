import { L } from '@techverse/i18n';
import { has, type Plan } from '../../model/plan';
import { file, hcl, type ConfigFile } from '../file';
import { cores, count, instance, most } from '../net';
import { subnets } from './ref';

/** EKS: AWS runs the control plane, the machines below it are yours. */

export function cluster(plan: Plan): ConfigFile[] {
  const eks = hcl`
    # modules/shop/eks.tf
    resource "aws_eks_cluster" "shop" {
      name = "shop"
      version = "1.37"
      role_arn = aws_iam_role.eks.arn

      access_config {
        authentication_mode = "API"
      }
      vpc_config {
        subnet_ids = ${subnets('data')}
        endpoint_private_access = true
        endpoint_public_access = false
      }
      ${has(plan, 'secrets') && ['encryption_config {', '  resources = ["secrets"]', '  provider {', '    key_arn = aws_kms_key.shop.arn', '  }', '}']}
      enabled_cluster_log_types = ["api", "audit"]
    }

    resource "aws_eks_addon" "core" {
      for_each = toset(["vpc-cni", "kube-proxy", "coredns", "eks-pod-identity-agent"])
      cluster_name = aws_eks_cluster.shop.name
      addon_name = each.key
      resolve_conflicts_on_update = "PRESERVE"
    }

    # pods of the shop get the rights of this role, without a stored key
    resource "aws_eks_pod_identity_association" "shop" {
      cluster_name = aws_eks_cluster.shop.name
      namespace = "shop"
      service_account = "default"
      role_arn = aws_iam_role.app.arn
    }
  `;
  const pools = (['app', 'worker'] as const).filter((id) => has(plan, id));
  const nodes = hcl`
    # modules/shop/nodes.tf: the machines the pods run on
    locals {
      pools = {
        ${pools.map((id) => `${id} = { label = "${id === 'app' ? 'web' : 'jobs'}", type = "${instance(plan, id)}", least = ${count(plan, id)}, most = ${most(plan, id)}, price = "${id === 'app' ? 'ON_DEMAND' : 'SPOT'}" }`)}
      }
    }

    resource "aws_eks_node_group" "pool" {
      for_each = local.pools
      cluster_name = aws_eks_cluster.shop.name
      node_group_name = each.key
      node_role_arn = aws_iam_role.node.arn
      subnet_ids = ${subnets('app')}
      ami_type = "AL2023_ARM_64_STANDARD"
      instance_types = [each.value.type]
      capacity_type = each.value.price
      labels = { pool = each.value.label }

      launch_template {
        id = aws_launch_template.node[each.key].id
        version = aws_launch_template.node[each.key].latest_version
      }
      scaling_config {
        min_size = each.value.least
        max_size = each.value.most
        desired_size = each.value.least
      }
      update_config {
        max_unavailable_percentage = 25
      }
      lifecycle {
        ignore_changes = [scaling_config[0].desired_size]
      }
    }

    resource "aws_launch_template" "node" {
      for_each = local.pools
      name_prefix = "shop-node-"
      vpc_security_group_ids = [
        aws_security_group.tier[each.key].id,
        aws_eks_cluster.shop.vpc_config[0].cluster_security_group_id,
      ]
    }
  `;
  return [
    file('modules/shop/eks.tf', 'hcl', eks, [
      ['version', L('The version of the control plane. Each one is supported for 14 months, then an extra charge begins.', 'Phiên bản của control plane. Mỗi bản được hỗ trợ 14 tháng, sau đó bắt đầu tính thêm phí.')],
      ['subnet_ids', L('AWS runs the control plane in its own network and puts a door to it into these subnets. They have to be in two zones.', 'AWS chạy control plane trong mạng của họ và mở một cửa vào các subnet này. Chúng phải nằm ở hai zone.')],
      ['endpoint_public_access', L('The API of the cluster cannot be reached from the Internet.', 'Từ Internet không gọi được API của cluster.')],
      ['eks-pod-identity-agent', L('Add-ons are updated by you, not by AWS. Networking and DNS of the cluster are among them.', 'Add-on do bạn cập nhật, không phải AWS. Trong đó có cả mạng và DNS của cluster.')],
      ['aws_eks_pod_identity_association', L('A pod shows who it is and gets temporary keys. No access key lies in a file.', 'Pod chứng minh danh tính rồi nhận khoá tạm thời. Không có access key nào nằm trong file.')],
    ]),
    file('modules/shop/nodes.tf', 'hcl', nodes, [
      ['app = {', L(`One line for each kind of machine. For the application: ${cores(plan, 'app')} vCPU, and up to ${most(plan, 'app')} machines.`, `Mỗi loại máy một dòng. Máy cho ứng dụng: ${cores(plan, 'app')} vCPU, nhiều nhất ${most(plan, 'app')} máy.`)],
      ['max_size', L('The cluster autoscaler adds a machine when pods find no room, up to this number.', 'Khi pod hết chỗ, cluster autoscaler thêm máy, tối đa tới con số này.')],
      ['max_unavailable_percentage', L('An update replaces at most a quarter of the machines at a time.', 'Mỗi lượt cập nhật thay nhiều nhất một phần tư số máy.')],
      ['aws_security_group.tier[each.key]', L('The rules of the design apply to these machines too. The second group lets them talk to the control plane.', 'Các luật mạng của thiết kế cũng áp dụng cho những máy này. Nhóm thứ hai cho phép chúng nói chuyện với control plane.')],
      ['ignore_changes', L('Terraform must not undo what the autoscaler has decided.', 'Terraform không được sửa lại điều autoscaler đã quyết định.')],
    ]),
  ];
}
