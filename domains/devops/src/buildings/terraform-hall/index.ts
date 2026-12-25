import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forgottenBucket } from './forgotten-bucket';
import { freshPlan, savedPlan, stalePlan } from './pipeline-scenarios';
import { pipelineWeekLab } from './pipeline-week-lab';
import { refactorIntoModuleLab } from './refactor-lab';
import { driftScenario, lockScenario, replaceScenario } from './scenarios';
import { unseenChange } from './unseen-change';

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
    'devops.terraform-hall.environments-and-pipelines': theoryUnit({
      en: () => import('./lessons/environments-and-pipelines.en'),
      vi: () => import('./lessons/environments-and-pipelines.vi'),
    }),
    'devops.terraform-hall.what-gets-applied': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A pull request makes the web server one size bigger. Its plan is read and approved at 10:00 and applied at 16:00, and the world does not stand still in between. Watch the same pull request end in three ways, and compare what was read with what was applied.',
        'Một pull request nâng web server lên một cỡ. Plan của nó được đọc và duyệt lúc 10:00, apply lúc 16:00, và thế giới bên ngoài không đứng yên trong lúc đó. Hãy xem cùng một pull request kết thúc theo ba cách, và so thứ đã được đọc với thứ được apply.',
      ),
      scenarios: [
        { id: 'saved', label: L('Apply the saved plan', 'Apply plan đã lưu'), description: L('The file that was reviewed is the file that runs.', 'File đã được review chính là file được chạy.'), build: savedPlan },
        { id: 'fresh', label: L('Plan again and say yes', 'Plan lại rồi tự đồng ý'), description: L('A module release and a new image slip in between review and apply.', 'Một bản phát hành module và một image mới lọt vào giữa review và apply.'), build: freshPlan },
        { id: 'stale', label: L('Overtaken by a colleague', 'Bị đồng nghiệp vượt mặt'), description: L('Another run writes the state first, and Terraform refuses the old plan.', 'Một lượt chạy khác ghi state trước, và Terraform từ chối plan cũ.'), build: stalePlan },
      ],
    },
    'devops.terraform-hall.pipeline-week': { kind: 'lab', lab: pipelineWeekLab },
    'devops.terraform-hall.unseen-change': { kind: 'challenge', challenge: unseenChange },
  },
};
