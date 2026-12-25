import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { deletedLater, leakedCache, secretMount } from './leak-scenarios';
import { recipeLab } from './recipe-lab';
import { runAndConnectLab } from './run-lab';
import { multiStageBuild, orderedBuild, unorderedBuild } from './scenarios';
import { staleTag } from './stale-tag';
import { wrongBinary } from './wrong-binary';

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
    'devops.container-yard.building-images-well': theoryUnit({
      en: () => import('./lessons/building-images-well.en'),
      vi: () => import('./lessons/building-images-well.vi'),
    }),
    'devops.container-yard.where-secrets-stay': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'npm ci needs a token for the private registry, and the token must not be in anything you push. Follow three Dockerfiles that all look careful: one deletes the file, one throws the whole stage away, one never writes it to a layer. Then see what somebody with pull rights can find.',
        'npm ci cần một token cho registry riêng, và token không được nằm trong bất cứ thứ gì bạn push. Hãy theo ba Dockerfile trông đều cẩn thận: một cái xoá file đi, một cái bỏ hẳn stage, một cái không bao giờ ghi nó vào layer. Rồi xem người có quyền pull tìm được gì.',
      ),
      scenarios: [
        { id: 'deleted', label: L('Delete it afterwards', 'Xoá đi sau đó'), description: L('The file is invisible in the container and complete in its layer.', 'File vô hình trong container nhưng còn nguyên trong layer của nó.'), build: deletedLater },
        { id: 'cache', label: L('Throw the stage away', 'Bỏ cả stage'), description: L('The image is clean, and the exported cache keeps the stage.', 'Image sạch, còn cache xuất ra thì giữ lại stage đó.'), build: leakedCache },
        { id: 'secret', label: L('Secret mount', 'Secret mount'), description: L('The token is there for one command and in no layer.', 'Token có mặt trong đúng một lệnh và không nằm trong layer nào.'), build: secretMount },
      ],
    },
    'devops.container-yard.build-recipe': { kind: 'lab', lab: recipeLab },
    'devops.container-yard.wrong-binary': { kind: 'challenge', challenge: wrongBinary },
  },
};
