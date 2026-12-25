import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { followsEveryWave, growsInTime, neverScales } from './hpa-scenarios';
import { queueBlindHpa } from './queue-blind-hpa';
import { restartStorm } from './restart-storm';
import { applyDeployment, deletePod, scaleBeyondFit } from './scenarios';
import { saleDayLab } from './sale-day-lab';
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
    'devops.cluster-harbor.autoscaling': theoryUnit({
      en: () => import('./lessons/autoscaling.en'),
      vi: () => import('./lessons/autoscaling.vi'),
    }),
    'devops.cluster-harbor.how-many-pods': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Every 15 seconds the HorizontalPodAutoscaler compares one measurement with one target and writes a number into the Deployment. Watch it answer a rush in time, then stand still because its measurement does not exist, then chase every wave because it was told to forget the last one.',
        'Cứ 15 giây, HorizontalPodAutoscaler so một số đo với một mục tiêu rồi ghi một con số vào Deployment. Hãy xem nó đáp ứng kịp một đợt cao điểm, rồi đứng yên vì số đo của nó không tồn tại, rồi đuổi theo từng đợt sóng vì bị yêu cầu quên đợt vừa qua.',
      ),
      scenarios: [
        { id: 'grows', label: L('Four times the load', 'Tải tăng gấp bốn'), description: L('The formula, the speed limit and why starting pods are not ordered twice.', 'Công thức, giới hạn tốc độ, và vì sao pod đang khởi động không bị đặt hai lần.'), build: growsInTime },
        { id: 'unknown', label: L('No number to work with', 'Không có số để làm việc'), description: L('A sidecar without a CPU request, and three weeks of silence.', 'Một sidecar không có CPU request, và ba tuần im lặng.'), build: neverScales },
        { id: 'waves', label: L('Chasing every wave', 'Đuổi theo từng đợt sóng'), description: L('Load that comes and goes every two minutes, without a stabilization window.', 'Tải lên xuống mỗi hai phút, khi không có cửa sổ ổn định.'), build: followsEveryWave },
      ],
    },
    'devops.cluster-harbor.sale-day': { kind: 'lab', lab: saleDayLab },
    'devops.cluster-harbor.queue-blind-hpa': { kind: 'challenge', challenge: queueBlindHpa },
  },
};
