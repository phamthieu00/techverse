import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { endpointScenario, peeringScenario, transitScenario } from './estate-scenarios';
import { gatesLab } from './gates-lab';
import { natChallenge } from './nat-challenge';
import { networksLab } from './networks-lab';
import { privateNameChallenge } from './private-name-challenge';
import { databaseBlocked, requestAllowed } from './scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.vpc-citadel.vpc-primer': theoryUnit({
      en: () => import('./lessons/vpc-primer.en'),
      vi: () => import('./lessons/vpc-primer.vi'),
    }),
    'cloud.vpc-citadel.vpc-request-path': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A three-tier VPC, 10.0.0.0/16: a load balancer in a public subnet, an EC2 instance in a private subnet and RDS in a data subnet. Follow one request to the database and back, then break a single security group rule and see what the user gets.',
        'Một VPC ba tầng, 10.0.0.0/16: load balancer trong public subnet, EC2 instance trong private subnet và RDS trong subnet dữ liệu. Hãy theo một yêu cầu tới cơ sở dữ liệu rồi quay về, sau đó làm hỏng đúng một luật security group và xem người dùng nhận được gì.',
      ),
      scenarios: [
        {
          id: 'request-allowed',
          label: L('Every tier allows it', 'Mọi tầng đều cho qua'),
          description: L(
            'Each security group has the rule the next hop needs, and the response returns as 200 OK.',
            'Mỗi security group đều có luật mà chặng kế tiếp cần, và phản hồi quay về với 200 OK.',
          ),
          build: requestAllowed,
        },
        {
          id: 'database-blocked',
          label: L('Database security group blocks 5432', 'Security group của cơ sở dữ liệu chặn cổng 5432'),
          description: L(
            'The SYN to PostgreSQL is dropped without a reply, the app hangs, and the load balancer answers 504.',
            'Gói SYN tới PostgreSQL bị drop mà không có hồi âm, ứng dụng bị treo, và load balancer trả về 504.',
          ),
          build: databaseBlocked,
        },
      ],
    },
    'cloud.vpc-citadel.open-the-gates': { kind: 'lab', lab: gatesLab },
    'cloud.vpc-citadel.no-way-out': { kind: 'challenge', challenge: natChallenge },
    'cloud.vpc-citadel.connecting-networks': theoryUnit({
      en: () => import('./lessons/connecting-networks.en'),
      vi: () => import('./lessons/connecting-networks.vi'),
    }),
    'cloud.vpc-citadel.roads-between-networks': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three ways to leave a VPC without the internet. First, a chain of **peerings** that looks like a path and is none. Then a **transit gateway** with one table for the way there and another for the way back. Finally, three roads to **AWS services** that all start with the same public name.',
        'Ba cách rời khỏi VPC mà không cần Internet. Đầu tiên là một chuỗi **peering** trông như một con đường nhưng không phải. Tiếp theo là một **transit gateway** với một bảng cho chiều đi và một bảng khác cho chiều về. Cuối cùng là ba con đường tới **dịch vụ AWS**, tất cả bắt đầu bằng cùng một cái tên công cộng.',
      ),
      scenarios: [
        { id: 'peering-chain', label: L('A chain of peerings', 'Một chuỗi peering'), description: L('Orders reaches shared, search reaches shared, and orders still cannot reach search.', 'Orders tới được shared, search tới được shared, vậy mà orders vẫn không tới được search.'), build: peeringScenario },
        { id: 'transit-tables', label: L('Transit gateway with separate tables', 'Transit gateway với các bảng riêng'), description: L('Production talks to production, staging gets Git and nothing else, and each reply uses the table of the other side.', 'Production nói chuyện với production, staging chỉ có Git, và mỗi gói trả lời dùng bảng của phía bên kia.'), build: transitScenario },
        { id: 'endpoint-roads', label: L('Three roads to AWS services', 'Ba con đường tới dịch vụ AWS'), description: L('NAT gateway, gateway endpoint and interface endpoint: what changes is the price, the route or the DNS answer.', 'NAT gateway, gateway endpoint và interface endpoint: thứ thay đổi là giá, tuyến đường hay câu trả lời DNS.'), build: endpointScenario },
      ],
    },
    'cloud.vpc-citadel.join-the-networks': { kind: 'lab', lab: networksLab },
    'cloud.vpc-citadel.private-name-timeout': { kind: 'challenge', challenge: privateNameChallenge },
  },
};
