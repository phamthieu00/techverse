import { L } from '@techverse/i18n';
import { doc, file, type ConfigFile } from '../file';

/** Argo CD keeps the cluster the way Git describes it. */
export function argo(repository: string): ConfigFile {
  const text = doc`
    # argocd/shop.yaml
    apiVersion: argoproj.io/v1alpha1
    kind: Application
    metadata:
      name: shop
      namespace: argocd
    spec:
      project: default
      source:
        repoURL: ${repository}
        targetRevision: main
        path: k8s/shop
      destination:
        server: https://kubernetes.default.svc
        namespace: shop
      syncPolicy:
        automated: { prune: true, selfHeal: true }
        syncOptions: [CreateNamespace=true]
        retry: { limit: 3 }
  `;
  return file('argocd/shop.yaml', 'yaml', text, [
    ['repoURL', L('What is in this repository is what runs. To go back, you revert the commit.', 'Trong repository có gì thì trên cluster chạy đúng thứ đó. Muốn quay lại thì revert commit.')],
    ['automated', L('Argo CD brings every change into the cluster. If somebody changes something by hand, it is put back.', 'Argo CD tự đưa mọi thay đổi vào cluster. Ai sửa tay thứ gì thì nó sửa lại như cũ.')],
    ['path: k8s/shop', L('The folder with the Deployment, the Service and the autoscaler.', 'Thư mục chứa Deployment, Service và autoscaler.')],
  ]);
}
