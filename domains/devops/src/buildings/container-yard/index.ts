import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { runAndConnectLab } from './run-lab';
import { multiStageBuild, orderedBuild, unorderedBuild } from './scenarios';
import { staleTag } from './stale-tag';

export const content: BuildingContent = {
  units: {
    'devops.container-yard.images-and-layers': theoryUnit({
      en: () => import('./lessons/images-and-layers.en'),
      vi: () => import('./lessons/images-and-layers.vi'),
    }),
    'devops.container-yard.build-cache': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Yesterday your laptop built checkout-api 1.4.1 and pushed it. Today you change one line in src/total.ts and build 1.4.2. Do it with three Dockerfiles and watch which steps BuildKit takes from its cache, which it reruns, and how much docker push has to upload.',
        'Hôm qua laptop của bạn đã build checkout-api 1.4.1 và push lên. Hôm nay bạn sửa một dòng trong src/total.ts rồi build 1.4.2. Hãy làm điều đó với ba Dockerfile và xem bước nào BuildKit lấy từ cache, bước nào phải chạy lại, và docker push phải tải lên bao nhiêu.',
      ),
      scenarios: [
        { id: 'ordered', label: L('Dependencies first', 'Cài dependency trước'), description: L('Package files and npm ci come before the source: the install stays cached.', 'Các file package và npm ci đứng trước mã nguồn: bước cài đặt vẫn nằm trong cache.'), build: orderedBuild },
        { id: 'unordered', label: L('Source copied first', 'Chép mã nguồn trước'), description: L('COPY . . comes first: a one-line edit reruns npm ci and re-uploads the dependencies.', 'COPY . . đứng đầu: sửa một dòng cũng làm npm ci chạy lại và tải dependency lên lần nữa.'), build: unorderedBuild },
        { id: 'multi-stage', label: L('Multi-stage', 'Multi-stage'), description: L('Build in one stage, ship only production dependencies and dist/ from another.', 'Build ở một stage, chỉ phát hành dependency production và dist/ từ một stage khác.'), build: multiStageBuild },
      ],
    },
    'devops.container-yard.run-and-connect': { kind: 'lab', lab: runAndConnectLab },
    'devops.container-yard.stale-tag': { kind: 'challenge', challenge: staleTag },
  },
};
