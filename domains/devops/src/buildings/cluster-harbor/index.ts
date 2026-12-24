import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { restartStorm } from './restart-storm';
import { applyDeployment, deletePod, scaleBeyondFit } from './scenarios';
import { scheduleAndServeLab } from './schedule-lab';

export const content: BuildingContent = {
  units: {
    'devops.cluster-harbor.how-a-cluster-runs': theoryUnit({
      en: () => import('./lessons/how-a-cluster-runs.en'),
      vi: () => import('./lessons/how-a-cluster-runs.vi'),
    }),
    'devops.cluster-harbor.control-loop': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Nothing in Kubernetes runs your container because you asked it to. You write desired state into the API server, and independent controllers each watch for a difference and close it. Follow one `kubectl apply`, one deleted pod and one scale-up that does not fit, and watch who does what.',
        'Trong Kubernetes, không có gì chạy container chỉ vì bạn yêu cầu. Bạn ghi trạng thái mong muốn vào API server, và các controller độc lập, mỗi cái watch một sự khác biệt rồi lấp nó lại. Hãy theo một lệnh `kubectl apply`, một pod bị xoá và một lần scale vượt quá sức chứa, và xem ai làm việc gì.',
      ),
      scenarios: [
        { id: 'apply', label: L('Apply a Deployment', 'Apply một Deployment'), description: L('From YAML to three Ready pods behind a Service, through every controller.', 'Từ YAML tới ba pod Ready sau một Service, qua từng controller.'), build: applyDeployment },
        { id: 'self-heal', label: L('Delete a pod', 'Xoá một pod'), description: L('The ReplicaSet notices it is one short and makes a new pod, with a new name and IP.', 'ReplicaSet nhận ra mình thiếu một pod và tạo pod mới, với tên và IP mới.'), build: deletePod },
        { id: 'pending', label: L('Scale past capacity', 'Scale vượt sức chứa'), description: L('Two more replicas: one fits, one stays Pending, and the event says why.', 'Thêm hai replica: một pod vừa, một pod ở lại Pending, và event nói rõ lý do.'), build: scaleBeyondFit },
      ],
    },
    'devops.cluster-harbor.schedule-and-serve': { kind: 'lab', lab: scheduleAndServeLab },
    'devops.cluster-harbor.restart-storm': { kind: 'challenge', challenge: restartStorm },
  },
};
