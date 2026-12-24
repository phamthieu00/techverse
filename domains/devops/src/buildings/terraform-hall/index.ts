import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forgottenBucket } from './forgotten-bucket';
import { refactorIntoModuleLab } from './refactor-lab';
import { driftScenario, lockScenario, replaceScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'devops.terraform-hall.state-and-plan': theoryUnit({
      en: () => import('./lessons/state-and-plan.en'),
      vi: () => import('./lessons/state-and-plan.vi'),
    }),
    'devops.terraform-hall.plan-and-apply': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The shop runs one web server in `envs/prod`, with state in S3. Run `terraform plan` and `terraform apply` three times: after someone resized the server in the console, after a one-line AMI bump, and while a CI pipeline holds the state lock. Watch what Terraform reads, what it decides and what it writes back.',
        'Cửa hàng chạy một web server trong `envs/prod`, với state lưu trên S3. Hãy chạy `terraform plan` và `terraform apply` ba lần: sau khi ai đó đổi cỡ server trên console, sau một lần nâng AMI chỉ một dòng, và trong lúc một pipeline CI đang giữ khoá state. Hãy xem Terraform đọc gì, quyết định gì và ghi lại gì.',
      ),
      scenarios: [
        { id: 'drift', label: L('Drift', 'Drift'), description: L('A console change that the next plan quietly reverts.', 'Một thay đổi trên console mà lần plan sau lặng lẽ hoàn tác.'), build: driftScenario },
        { id: 'replace', label: L('Forces replacement', 'Buộc thay thế'), description: L('A ForceNew argument turns a one-line change into destroy, then create.', 'Một đối số ForceNew biến thay đổi một dòng thành xoá rồi tạo lại.'), build: replaceScenario },
        { id: 'lock', label: L('State lock', 'Khoá state'), description: L('A second apply while CI holds the lock, and the fresh plan after it.', 'Lần apply thứ hai khi CI đang giữ khoá, và plan mới sau đó.'), build: lockScenario },
      ],
    },
    'devops.terraform-hall.refactor-into-module': { kind: 'lab', lab: refactorIntoModuleLab },
    'devops.terraform-hall.forgotten-bucket': { kind: 'challenge', challenge: forgottenBucket },
  },
};
