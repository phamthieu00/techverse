import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { bootstrapChallenge } from './bootstrap-challenge';
import { fleetLab } from './fleet-lab';
import { credentialsScenario, spotScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.ec2-foundry.ec2-primer': theoryUnit({
      en: () => import('./lessons/ec2-primer.en'),
      vi: () => import('./lessons/ec2-primer.vi'),
    }),
    'cloud.ec2-foundry.boot-to-credentials': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'An Auto Scaling group asks EC2 for one instance. Follow it from the RunInstances call through placement, the root EBS volume, first boot and cloud-init, to the moment the app in its container asks the metadata service for the role\'s credentials. Then change one number, the hop limit, and watch the token die one hop short. Finally, see what two minutes\' notice means for a Spot instance and its disks.',
        'Một Auto Scaling group xin EC2 một instance. Hãy theo nó từ lời gọi RunInstances qua bước đặt chỗ, root EBS volume, lần khởi động đầu và cloud-init, tới lúc ứng dụng trong container hỏi dịch vụ metadata credential của role. Sau đó đổi đúng một con số, hop limit, và xem token chết khi chỉ còn cách đích một chặng. Cuối cùng, xem hai phút báo trước có ý nghĩa gì với một Spot instance và các ổ đĩa của nó.',
      ),
      scenarios: [
        { id: 'imdsv2-credentials', label: L('IMDSv2, hop limit 2', 'IMDSv2, hop limit 2'), description: L('The token reply reaches the container and the SDK reads the role\'s temporary credentials.', 'Phản hồi token tới được container và SDK đọc credential tạm thời của role.'), build: () => credentialsScenario(2) },
        { id: 'hop-limit-1', label: L('Hop limit 1 from a container', 'Hop limit 1 từ trong container'), description: L('The token reply is dropped at the docker0 bridge; the IMDSv1 fallback gets 401.', 'Phản hồi token bị drop tại bridge docker0; đường lùi IMDSv1 nhận 401.'), build: () => credentialsScenario(1) },
        { id: 'spot-interruption', label: L('Spot interruption', 'Spot bị gián đoạn'), description: L('A two-minute warning, a checkpoint, and which disks survive termination.', 'Cảnh báo hai phút, một checkpoint, và ổ đĩa nào còn sống sau khi instance bị kết thúc.'), build: spotScenario },
      ],
    },
    'cloud.ec2-foundry.healthy-fleet': { kind: 'lab', lab: fleetLab },
    'cloud.ec2-foundry.silent-user-data': { kind: 'challenge', challenge: bootstrapChallenge },
  },
};
