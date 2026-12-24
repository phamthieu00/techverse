import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { gatesLab } from './gates-lab';
import { natChallenge } from './nat-challenge';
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
  },
};
