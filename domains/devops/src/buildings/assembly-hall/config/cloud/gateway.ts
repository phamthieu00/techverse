import { L } from '@techverse/i18n';
import { sizeOf } from '../../model/parts';
import { has, type Plan } from '../../model/plan';
import { kong, kongConf } from '../common/kong';
import { file, hcl, type ConfigFile } from '../file';
import { count, instance, num, SITE } from '../net';
import { group, managedGateway, subnets } from './ref';

/** The gateway: the service of AWS, or Kong on instances of your own. */

function managed(plan: Plan): ConfigFile[] {
  const balanced = has(plan, 'lb');
  const limit = sizeOf(plan, 'gateway').carries ?? 10_000;
  const api = hcl`
    # modules/shop/gateway.tf
    resource "aws_apigatewayv2_api" "shop" {
      name = "shop"
      protocol_type = "HTTP"
      disable_execute_api_endpoint = true
    }

    resource "aws_apigatewayv2_stage" "live" {
      api_id = aws_apigatewayv2_api.shop.id
      name = "$default"
      auto_deploy = true

      default_route_settings {
        throttling_rate_limit = ${limit}
        throttling_burst_limit = ${limit / 2}
      }
      route_settings {
        route_key = aws_apigatewayv2_route.orders.route_key
        throttling_rate_limit = ${limit / 10}
        throttling_burst_limit = ${limit / 20}
      }
    }

    resource "aws_apigatewayv2_authorizer" "customers" {
      api_id = aws_apigatewayv2_api.shop.id
      name = "customers"
      authorizer_type = "JWT"
      identity_sources = ["$request.header.Authorization"]
      jwt_configuration {
        issuer = "https://auth.${SITE}"
        audience = ["shop"]
      }
    }

    # everybody may look around
    resource "aws_apigatewayv2_route" "catalogue" {
      api_id = aws_apigatewayv2_api.shop.id
      route_key = "$default"
      target = "integrations/\${aws_apigatewayv2_integration.shop.id}"
    }

    # an order needs a valid token
    resource "aws_apigatewayv2_route" "orders" {
      api_id = aws_apigatewayv2_api.shop.id
      route_key = "POST /api/orders"
      target = "integrations/\${aws_apigatewayv2_integration.shop.id}"
      authorization_type = "JWT"
      authorizer_id = aws_apigatewayv2_authorizer.customers.id
    }
  `;
  const link = hcl`
    # modules/shop/gateway-link.tf: from the gateway into the private network
    resource "aws_apigatewayv2_vpc_link" "shop" {
      name = "shop"
      subnet_ids = ${subnets('app')}
      security_group_ids = [aws_security_group.tier["app"].id]
    }

    resource "aws_apigatewayv2_integration" "shop" {
      api_id = aws_apigatewayv2_api.shop.id
      integration_type = "HTTP_PROXY"
      integration_method = "ANY"
      connection_type = "VPC_LINK"
      connection_id = aws_apigatewayv2_vpc_link.shop.id
      ${balanced ? 'integration_uri = aws_lb_listener.https.arn' : ['# without a load balancer, Cloud Map knows the addresses of the servers', 'integration_uri = aws_service_discovery_service.shop.arn']}
      timeout_milliseconds = 15000
      ${balanced && ['', 'tls_config {', `  server_name_to_verify = "${SITE}"`, '}']}
    }

    resource "aws_apigatewayv2_domain_name" "shop" {
      domain_name = "${has(plan, 'cdn') ? `origin.${SITE}` : SITE}"
      domain_name_configuration {
        certificate_arn = aws_acm_certificate.site.arn
        endpoint_type = "REGIONAL"
        security_policy = "TLS_1_2"
      }
    }

    resource "aws_apigatewayv2_api_mapping" "shop" {
      api_id = aws_apigatewayv2_api.shop.id
      domain_name = aws_apigatewayv2_domain_name.shop.id
      stage = aws_apigatewayv2_stage.live.id
    }
  `;
  return [
    file('modules/shop/gateway.tf', 'hcl', api, [
      ['default_route_settings {', L(`The most that may come in: ${num(limit).en} requests per second. That is also the default limit of the whole account in a region.`, `Mức tối đa được vào: ${num(limit).vi} request mỗi giây. Đó cũng là giới hạn mặc định của cả tài khoản trong một region.`)],
      ['authorizer_type', L('The gateway checks the token itself. A request without a valid one never reaches your servers.', 'Gateway tự kiểm tra token. Request không có token hợp lệ thì không bao giờ tới máy chủ của bạn.')],
      ['issuer', L('Whose signature counts. The gateway fetches the public keys from this address.', 'Chữ ký của ai thì được tin. Gateway tự lấy khoá công khai từ địa chỉ này.')],
      ['route_key = "$default"', L('All paths without a rule of their own go this way, without a token.', 'Mọi đường dẫn không có luật riêng đều đi lối này, không cần token.')],
      [' route_settings {', L('Limits hold for everybody together, not for each client. A limit for each address belongs in the WAF.', 'Giới hạn này tính chung cho mọi người, không phải cho từng client. Muốn giới hạn theo địa chỉ thì đặt ở WAF.')],
    ]),
    file('modules/shop/gateway-link.tf', 'hcl', link, [
      ['aws_apigatewayv2_vpc_link" "shop"', L('A bridge into the private subnets. The servers behind it need no public address.', 'Cây cầu nối vào các subnet riêng. Máy chủ phía sau không cần địa chỉ công khai.')],
      balanced
        ? ['integration_uri', L('The gateway hands the request to the load balancer, and that one picks a server.', 'Gateway chuyển request cho load balancer, và load balancer chọn máy chủ.')]
        : ['integration_uri', L('A list of addresses that the servers enter themselves into. It works, but it does not notice a slow server.', 'Một danh sách địa chỉ do các máy chủ tự ghi vào. Dùng được, nhưng không nhận ra máy nào đang chậm.')],
      ['timeout_milliseconds', L('After 15 seconds the gateway gives up. The visitor has done so long before.', 'Sau 15 giây gateway bỏ cuộc. Khách thì đã bỏ từ lâu rồi.')],
      ['aws_apigatewayv2_domain_name" "shop"', L('The name under which the gateway answers, with its certificate.', 'Tên mà gateway trả lời, kèm chứng chỉ của nó.')],
    ]),
  ];
}

function own(plan: Plan): ConfigFile[] {
  const machines = count(plan, 'gateway');
  const balanced = has(plan, 'lb');
  const instances = hcl`
    # modules/shop/kong.tf
    resource "aws_launch_template" "gateway" {
      name_prefix = "shop-gateway-"
      image_id = var.kong_image_id
      instance_type = "${instance(plan, 'gateway')}"
      vpc_security_group_ids = [${group('gateway')}]

      metadata_options {
        http_tokens = "required"
      }
    }

    resource "aws_autoscaling_group" "gateway" {
      name = "shop-gateway"
      min_size = ${machines}
      max_size = ${machines + 1}
      desired_capacity = ${machines}
      vpc_zone_identifier = ${subnets(balanced ? 'app' : 'public')}
      ${balanced && ['target_group_arns = [aws_lb_target_group.gateway.arn]', 'health_check_type = "ELB"']}

      launch_template {
        id = aws_launch_template.gateway.id
        version = aws_launch_template.gateway.latest_version
      }
    }

    # the way from the gateways to the application
    resource "aws_lb" "inner" {
      name = "shop-inner"
      internal = true
      security_groups = [${group('gateway')}]
      subnets = ${subnets('data')}
    }
    resource "aws_lb_listener" "inner" {
      load_balancer_arn = aws_lb.inner.arn
      port = 8080
      protocol = "HTTP"
      default_action {
        type = "forward"
        target_group_arn = aws_lb_target_group.app.arn
      }
    }
    resource "aws_lb_target_group" "app" {
      name = "shop-app"
      vpc_id = aws_vpc.shop.id
      port = 8080
      protocol = "HTTP"
      target_type = "${has(plan, 'cluster') ? 'ip' : 'instance'}"
      health_check {
        path = "/healthz"
      }
    }
  `;
  return [
    file('modules/shop/kong.tf', 'hcl', instances, [
      ['min_size', L(`${machines === 1 ? 'One gateway' : `${machines} gateways`}. If one dies, the group starts a new one by itself.`, `${machines} gateway. Máy nào chết thì nhóm tự khởi động máy mới.`)],
      ['aws_lb" "inner"', L('The gateways need a load balancer of their own behind them, because the application servers come and go.', 'Gateway cần một load balancer riêng ở phía sau, vì máy ứng dụng lúc có lúc không.')],
      ['image_id', L('An image with Kong already in it. A new machine works after one or two minutes.', 'Image đã cài sẵn Kong. Máy mới làm việc được sau một hai phút.')],
      balanced
        ? ['health_check_type', L('The word of the load balancer counts. A machine that runs but does not answer is replaced as well.', 'Lấy theo đánh giá của load balancer. Máy còn chạy mà không trả lời cũng bị thay.')]
        : ['vpc_zone_identifier', L('In the public subnets, because nothing stands in front of the gateways.', 'Đặt ở subnet công khai, vì phía trước gateway không có gì.')],
    ]),
    kong(plan, { host: `app.internal.${SITE}`, port: 8080 }, has(plan, 'cache') ? `cache.internal.${SITE}` : null),
    kongConf(machines, balanced ? '10.20.0.0/22' : '127.0.0.1/32', !balanced),
  ];
}

export const gateway = (plan: Plan): ConfigFile[] => (managedGateway(plan) ? managed(plan) : own(plan));
