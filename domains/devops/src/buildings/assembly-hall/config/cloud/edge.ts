import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { file, hcl, type ConfigFile } from '../file';
import { SITE } from '../net';
import { entrance, managedGateway, REGION } from './ref';

/** Names, the CDN and the filter. */

/** The record that leads to the first region. With a second one, it is only valid while the first is healthy. */
function record(plan: Plan, resource: string, name: string): string {
  const target = entrance(plan);
  const active = has(plan, 'dr') && sizeOf(plan, 'dr').id === 'active';
  return hcl`
    resource "aws_route53_record" "${resource}" {
      zone_id = aws_route53_zone.shop.zone_id
      name = "${name}"
      type = "A"
      ${'address' in target && ['ttl = 60', `records = [${target.address}]`]}
      ${has(plan, 'dr') && ['set_identifier = "first-region"', 'health_check_id = var.health_check_id # see failover.tf', '', active ? `latency_routing_policy {\n  region = "${REGION}"\n}` : 'failover_routing_policy {\n  type = "PRIMARY"\n}']}
      ${'name' in target && ['', 'alias {', `  name = ${target.name}`, `  zone_id = ${target.zone}`, '  evaluate_target_health = true', '}']}
    }
  `;
}

export function dns(plan: Plan): ConfigFile[] {
  const cdn = has(plan, 'cdn');
  const target = entrance(plan);
  const name = cdn ? `origin.${SITE}` : SITE;
  const text = hcl`
    # modules/shop/dns.tf
    resource "aws_route53_zone" "shop" {
      name = "${SITE}"
    }

    ${
      cdn &&
      hcl`
        # customers go to the CDN
        resource "aws_route53_record" "site" {
          for_each = toset(["${SITE}", "www.${SITE}"])
          zone_id = aws_route53_zone.shop.zone_id
          name = each.key
          type = "A"

          alias {
            name = aws_cloudfront_distribution.shop.domain_name
            zone_id = aws_cloudfront_distribution.shop.hosted_zone_id
            evaluate_target_health = false
          }
        }

        # only the CDN asks for this name
      `
    }
    ${record(plan, cdn ? 'origin' : 'site', name)}
  `;
  return [
    file('modules/shop/dns.tf', 'hcl', text, [
      ['aws_route53_zone" "shop"', L('The name servers of AWS answer for this domain, from many places in the world.', 'Name server của AWS trả lời cho tên miền này, từ nhiều nơi trên thế giới.')],
      cdn && ['aws_cloudfront_distribution.shop.domain_name', L('An alias: Route 53 fills in the current addresses of the CDN. Asking for it costs nothing.', 'Đây là alias: Route 53 tự điền địa chỉ hiện tại của CDN. Truy vấn tới nó không tính tiền.')],
      'address' in target
        ? [target.address, L('A fixed address on a single server. If the server dies, somebody has to move the address.', 'Một địa chỉ cố định gắn vào đúng một máy chủ. Máy chết thì phải có người chuyển địa chỉ đi.')]
        : [`name = ${target.name}`, L('The entrance of the region. Its addresses change, so the record points to the name and not to an IP.', 'Cửa vào của region. Địa chỉ của nó thay đổi, nên bản ghi trỏ tới tên chứ không trỏ tới IP.')],
      has(plan, 'dr') && ['health_check_id', L('If this check fails, Route 53 stops giving out this answer. The record of the second region takes over.', 'Health check này hỏng thì Route 53 ngừng trả lời bằng bản ghi này. Bản ghi của region thứ hai thay thế.')],
      'address' in target
        ? ['ttl = 60', L('Resolvers ask again after a minute. After a change, the last customers arrive that much later.', 'Sau một phút resolver sẽ hỏi lại. Khi đổi địa chỉ, những khách cuối cùng tới trễ chừng đó.')]
        : ['evaluate_target_health = true', L('The record only counts as long as something healthy stands behind it.', 'Bản ghi chỉ có hiệu lực khi phía sau nó còn thứ khoẻ mạnh.')],
    ]),
  ];
}

export function cdn(plan: Plan): ConfigFile[] {
  const files = has(plan, 'storage');
  const text = hcl`
    # modules/shop/cdn.tf
    data "aws_cloudfront_cache_policy" "managed" {
      for_each = toset(["CachingOptimized", "CachingDisabled"])
      name = "Managed-\${each.key}"
    }
    data "aws_cloudfront_origin_request_policy" "all" {
      name = "Managed-${managedGateway(plan) ? 'AllViewerExceptHostHeader' : 'AllViewer'}"
    }

    resource "aws_cloudfront_distribution" "shop" {
      enabled = true
      http_version = "http2and3"
      aliases = ["${SITE}", "www.${SITE}"]
      ${has(plan, 'waf') && 'web_acl_id = aws_wafv2_web_acl.shop.arn'}

      origin {
        origin_id = "shop"
        domain_name = "origin.${SITE}"
        custom_origin_config {
          origin_protocol_policy = "https-only"
          origin_ssl_protocols = ["TLSv1.2"]
          http_port = 80
          https_port = 443
        }
      }
      ${files && ['origin {', '  origin_id                = "files"', '  domain_name              = aws_s3_bucket.files.bucket_regional_domain_name', '  origin_access_control_id = aws_cloudfront_origin_access_control.files.id', '}']}

      default_cache_behavior {
        target_origin_id = "shop"
        viewer_protocol_policy = "redirect-to-https"
        allowed_methods = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
        cached_methods = ["GET", "HEAD"]
        cache_policy_id = data.aws_cloudfront_cache_policy.managed["CachingDisabled"].id
        origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all.id
      }

      ordered_cache_behavior {
        path_pattern = "/static/*"
        target_origin_id = "${files ? 'files' : 'shop'}"
        viewer_protocol_policy = "redirect-to-https"
        allowed_methods = ["GET", "HEAD"]
        cached_methods = ["GET", "HEAD"]
        cache_policy_id = data.aws_cloudfront_cache_policy.managed["CachingOptimized"].id
      }

      viewer_certificate {
        acm_certificate_arn = aws_acm_certificate.edge.arn
        ssl_support_method = "sni-only"
        minimum_protocol_version = "TLSv1.2_2021"
      }
      restrictions {
        geo_restriction {
          restriction_type = "none"
        }
      }
    }
  `;
  return [
    file('modules/shop/cdn.tf', 'hcl', text, [
      ['path_pattern', L('Images, scripts and styles. CloudFront keeps them at the edge and hardly ever asks the origin.', 'Ảnh, script và style. CloudFront giữ chúng ở biên và gần như không hỏi lại máy chủ gốc.')],
      ['managed["CachingDisabled"]', L('All other pages pass through and are not stored. A basket must never be shown to the next visitor.', 'Mọi trang khác chỉ đi qua, không được lưu. Giỏ hàng của người này không bao giờ được hiện cho người kế tiếp.')],
      files
        ? ['origin_access_control_id', L('CloudFront signs its requests to S3. The bucket itself stays closed to the world.', 'CloudFront ký các request gửi tới S3. Bản thân bucket vẫn đóng với thế giới.')]
        : ['target_origin_id       = "shop"', L('Without object storage, the application servers also deliver the files. The CDN takes most of that off them.', 'Chưa có kho đối tượng thì máy ứng dụng phải trả cả file. CDN gánh đỡ phần lớn việc này.')],
      has(plan, 'waf') && ['web_acl_id', L('Every request is checked at the edge, before it costs you anything.', 'Mọi request được kiểm tra ngay ở biên, trước khi làm bạn tốn tài nguyên.')],
      ['acm_certificate_arn', L('The certificate for CloudFront has to be in us-east-1, wherever the shop runs.', 'Chứng chỉ cho CloudFront phải nằm ở us-east-1, dù cửa hàng chạy ở đâu.')],
    ]),
  ];
}

export function waf(plan: Plan): ConfigFile[] {
  const edge = has(plan, 'cdn');
  // Behind API Gateway all requests seem to come from AWS, so counting by address makes no sense there.
  const counts = edge || !managedGateway(plan);
  const metrics = (name: string) => ['visibility_config {', `  metric_name                = "${name}"`, '  cloudwatch_metrics_enabled = true', '  sampled_requests_enabled   = true', '}'];
  const text = hcl`
    # modules/shop/waf.tf
    resource "aws_wafv2_web_acl" "shop" {
      name = "shop"
      ${edge ? ['region = "us-east-1" # rules for CloudFront live there', 'scope = "CLOUDFRONT"'] : 'scope = "REGIONAL"'}

      default_action {
        allow {}
      }

      ${
        counts &&
        hcl`
          rule {
            name = "too-many-requests"
            priority = 1
            action {
              block {}
            }
            statement {
              rate_based_statement {
                limit = 300
                evaluation_window_sec = 60
                aggregate_key_type = "IP"
              }
            }
            ${metrics('too-many-requests')}
          }
        `
      }

      rule {
        name = "known-attacks"
        priority = 2
        override_action {
          none {}
        }
        statement {
          managed_rule_group_statement {
            vendor_name = "AWS"
            name = "AWSManagedRulesCommonRuleSet"
          }
        }
        ${metrics('known-attacks')}
      }

      ${metrics('shop')}
    }
    ${!edge && !has(plan, 'lb') && ['', '# Not in use yet: it needs a CDN or a load balancer that it can be attached to.']}
    ${!edge && has(plan, 'lb') && ['', 'resource "aws_wafv2_web_acl_association" "lb" {', '  resource_arn = aws_lb.web.arn', '  web_acl_arn  = aws_wafv2_web_acl.shop.arn', '}']}
  `;
  return [
    file('modules/shop/waf.tf', 'hcl', text, [
      edge
        ? ['scope  = "CLOUDFRONT"', L('The rules run at the edge, in hundreds of places. The attack never reaches your region.', 'Luật chạy ở biên, tại hàng trăm địa điểm. Cuộc tấn công không tới được region của bạn.')]
        : ['scope = "REGIONAL"', has(plan, 'lb') ? L('Without a CDN, the rules sit at the load balancer in the region.', 'Chưa có CDN nên luật nằm ở load balancer trong region.') : L('The rules exist, but nothing uses them. Servers with an address of their own cannot carry a web ACL.', 'Luật đã có nhưng chưa nơi nào dùng. Máy chủ có địa chỉ riêng thì không gắn web ACL được.')],
      counts && ['limit ', L('300 requests a minute from one address. A busy visitor makes about 30.', '300 request một phút từ một địa chỉ. Một khách bấm liên tục cũng chỉ khoảng 30.')],
      ['AWSManagedRulesCommonRuleSet', L('AWS keeps this list of known attacks up to date. Try new rules with "count" before they block.', 'AWS cập nhật danh sách tấn công đã biết này. Luật mới nên chạy thử ở chế độ "count" trước khi chặn thật.')],
      ['allow {}', L('What no rule catches gets through. A filter in front of a shop forbids what is known to be bad, not everything else.', 'Thứ gì không dính luật nào thì được đi qua. Bộ lọc trước cửa hàng chỉ cấm thứ đã biết là xấu.')],
      ['sampled_requests_enabled', L('Keeps examples of blocked requests. That is how you find out when a real customer was blocked.', 'Giữ lại vài request bị chặn làm mẫu. Nhờ đó bạn biết khi nào khách thật bị chặn nhầm.')],
    ]),
  ];
}
