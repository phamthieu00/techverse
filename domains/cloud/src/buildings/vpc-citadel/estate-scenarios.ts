import { L, same } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { PRICE } from '../cost-observatory/prices';
import { buildEstate, drawTrip, estateStage, estateTrace, roundTrip, S3_IP, s3Call, SECRETS_NAME, secretCall, send, SITES, vpcRoutes } from './estate';

/**
 * Visualization: a chain of peerings that does not forward, a transit gateway
 * with separate tables for the way there and the way back, and three roads to
 * AWS services that all start with the same name.
 */

export function peeringScenario(): Trace {
  const estate = buildEstate('peering');
  const stage = estateStage('cloud-vpc-peering-chain', L('Two peerings are not a chain', 'Hai peering không thành một chuỗi'), estate, { sites: ['orders', 'search', 'shared'] });
  stage.t.phase(L('One peering', 'Một peering'));
  drawTrip(stage, 'orders', 'shared', say('`{ip}` is inside the peer, so the route to the peering connection is the right one.', '`{ip}` nằm trong VPC bên kia, nên tuyến tới peering connection là đúng.', { ip: SITES.shared.host }), { showReply: true });
  drawTrip(stage, 'search', 'shared', L('The second VPC has its own peering with shared services. It works just as well.', 'VPC thứ hai có peering riêng với dịch vụ dùng chung. Nó cũng chạy tốt như vậy.'));
  stage.t.phase(L('Through the middle', 'Đi xuyên qua ở giữa'));
  const trip = drawTrip(stage, 'orders', 'search', L('Orders now calls search. Somebody added a wide route, `10.0.0.0/8`, in the hope that shared services passes the packet on.', 'Giờ orders gọi search. Ai đó đã thêm một tuyến rộng, `10.0.0.0/8`, với hy vọng dịch vụ dùng chung sẽ chuyển gói tin đi tiếp.'));
  stage.t.local('orders', { status: 'error', title: L('Connection timed out', 'Hết thời gian chờ kết nối'), detail: L('No error, no reset. A peering connection joins exactly two VPCs. Orders and search need a peering of their own, and five fully connected VPCs would need ten. That is the point at which a transit gateway pays off.', 'Không báo lỗi, không reset. Một peering connection nối đúng hai VPC. Orders và search cần một peering riêng, và năm VPC nối đầy đủ với nhau sẽ cần mười cái. Đó là lúc một transit gateway trở nên đáng tiền.') });
  stage.t.phase(undefined);
  return estateTrace(stage, { ok: trip.ok, code: trip.forward.code, summary: L('Orders cannot reach search through a VPC that both are peered with.', 'Orders không tới được search qua một VPC mà cả hai cùng peering.') });
}

export function transitScenario(): Trace {
  const good = buildEstate('tgw-split');
  const stage = estateStage('cloud-vpc-transit-tables', L('Two lookups, two tables', 'Hai lần tra cứu, hai bảng'), good, { sites: ['orders', 'search', 'staging', 'shared'], tgw: true });
  stage.t.phase(L('Production to production', 'Production tới production'));
  drawTrip(stage, 'orders', 'search', L('The VPC sends all private addresses to the transit gateway. The second decision is made there.', 'VPC gửi mọi địa chỉ private tới transit gateway. Quyết định thứ hai được đưa ra ở đó.'), { showReply: true });
  stage.t.phase(L('Staging to shared services', 'Staging tới dịch vụ dùng chung'));
  const allowed = drawTrip(stage, 'staging', 'shared', L('Staging uses another table, which knows shared services and nothing else.', 'Staging dùng một bảng khác, bảng này chỉ biết dịch vụ dùng chung.'), { showReply: true });
  stage.t.phase(L('Staging to production', 'Staging tới production'));
  const blocked = drawTrip(stage, 'staging', 'orders', L('The route in the staging VPC is the same wide one. It is the missing route in the transit gateway that keeps the two apart.', 'Tuyến trong VPC staging vẫn là tuyến rộng đó. Chính tuyến còn thiếu trong transit gateway giữ hai bên tách rời.'), { shouldFail: true });
  stage.t.phase(undefined);
  const lost = roundTrip(buildEstate('tgw-one-way'), 'staging', 'shared');
  return estateTrace(stage, { ok: allowed.ok && !blocked.ok, code: 'segmented', summary: L('The table of the sender decides. The reply is decided by the table of the other side.', 'Bảng của bên gửi quyết định. Gói trả lời do bảng của phía bên kia quyết định.') }, { withoutReturn: lost.ok });
}

export const COST_GB = 2000;

export function endpointScenario(): Trace {
  const before = buildEstate('peering');
  const after = buildEstate('peering', 'private', true);
  const stage = estateStage('cloud-vpc-endpoint-roads', L('Same name, three roads', 'Cùng một tên, ba con đường'), after, { sites: ['orders', 'search', 'shared'], outside: ['nat', 's3', 'secrets'] });
  const { t } = stage;
  const natCost = `$${(COST_GB * PRICE.natGB).toFixed(2)}`;
  t.phase(L('S3 through the NAT gateway', 'S3 đi qua NAT gateway'));
  t.hop('orders', 'nat', { title: same('GET s3.eu-west-1.amazonaws.com'), detail: L('The name resolves to a public address of S3, and `0.0.0.0/0` is the only route that covers it.', 'Tên này phân giải ra một địa chỉ công cộng của S3, và `0.0.0.0/0` là tuyến duy nhất phủ nó.'), state: [vpcRoutes(before, 'orders', send(before, 'orders', S3_IP).route)] });
  t.hop('nat', 's3', { status: s3Call(before, 'full', 'own').path === 'nat' ? 'delivered' : 'error', title: say('{c} for {g} GB', '{c} cho {g} GB', { c: natCost, g: COST_GB }), detail: L('It works. The NAT gateway charges for every gigabyte it processes, in both directions.', 'Nó chạy được. NAT gateway tính tiền trên từng gigabyte nó xử lý, theo cả hai chiều.') });
  t.phase(L('S3 through a gateway endpoint', 'S3 đi qua gateway endpoint'));
  t.hop('orders', 's3', { status: 'success', title: L('Same request, a more specific route', 'Vẫn yêu cầu đó, một tuyến cụ thể hơn'), detail: L('The endpoint is a line in the route table: the prefix list holds the public addresses of S3 in this Region. The name and the address have not changed, only the road has. No charge per hour or per gigabyte.', 'Endpoint là một dòng trong bảng định tuyến: prefix list chứa các địa chỉ công cộng của S3 trong Region này. Tên và địa chỉ không đổi, chỉ con đường đổi. Không tính tiền theo giờ hay theo gigabyte.'), state: [vpcRoutes(after, 'orders', send(after, 'orders', S3_IP).route)] });
  t.hop('search', 'shared', { title: L('Another VPC wants to use it too', 'Một VPC khác cũng muốn dùng'), detail: L('Search has no NAT gateway and hopes to borrow a gateway endpoint over peering.', 'Search không có NAT gateway và hy vọng mượn được một gateway endpoint qua peering.') });
  t.local('shared', { status: 'dropped', title: L('A route cannot be borrowed', 'Không mượn được một tuyến'), detail: L('A gateway endpoint works only for the VPC it was made in: not over peering, not over a transit gateway or a VPN. It costs nothing, so create one in every VPC.', 'Gateway endpoint chỉ dùng được cho VPC mà nó được tạo trong đó: không qua peering, không qua transit gateway hay VPN. Nó miễn phí, nên hãy tạo một cái trong mỗi VPC.') });
  t.phase(L('Secrets Manager through an interface endpoint', 'Secrets Manager đi qua interface endpoint'));
  const open = secretCall(after, { privateDns: true, allowFrom: [SITES.orders.cidr] }, SITES.orders.host);
  const noDns = secretCall(after, { privateDns: false, allowFrom: [SITES.orders.cidr] }, SITES.orders.host);
  t.local('orders', { title: say('Without private DNS: {ip}', 'Không có private DNS: {ip}', { ip: noDns.ip }), detail: say('The endpoint exists, but `{n}` still resolves to a public address. SDKs use that name, so nothing changes: the traffic goes through the NAT gateway, and the endpoint is paid for on top.', 'Endpoint đã có, nhưng `{n}` vẫn phân giải ra địa chỉ công cộng. SDK dùng tên đó, nên không có gì thay đổi: lưu lượng vẫn qua NAT gateway, và endpoint thì vẫn tính tiền thêm.', { n: SECRETS_NAME }) });
  t.local('orders', { title: say('With private DNS: {ip}', 'Có private DNS: {ip}', { ip: open.ip }), detail: L('Inside this VPC the same name now means a network interface in one of its own subnets. No code changes.', 'Trong VPC này, vẫn tên đó giờ chỉ tới một network interface trong chính subnet của nó. Không phải sửa mã.') });
  t.hop('orders', 'secrets', { status: open.ok ? 'success' : 'error', title: same('GetSecretValue'), detail: say('The interface has a security group, and port 443 must be open for the caller. List price at the time of writing: ${h} per hour in every Availability Zone, plus ${g} per GB.', 'Interface này có security group, và cổng 443 phải mở cho bên gọi. Giá niêm yết lúc viết bài: ${h} mỗi giờ ở mỗi Availability Zone, cộng ${g} mỗi GB.', { h: PRICE.interfaceEndpointHour, g: PRICE.interfaceEndpointGB }) });
  t.phase(undefined);
  return estateTrace(stage, { ok: open.ok, code: 'private-roads', summary: L('A gateway endpoint changes the route. An interface endpoint with private DNS changes the answer to the name.', 'Gateway endpoint đổi tuyến đường. Interface endpoint có private DNS đổi câu trả lời cho cái tên.') });
}
