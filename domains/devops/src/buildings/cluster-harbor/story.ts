import { APP, APP_PORT, NAMESPACE, type ClusterNode, type Toleration } from './kube';

/**
 * The cluster every Cluster Harbor unit runs on: three workers, the third
 * reserved for the nightly batch jobs with a `dedicated=batch:NoSchedule`
 * taint. The numbers are what `kubectl describe node` would report as
 * Allocatable and "Allocated resources" before checkout-api arrives.
 */

export const IMAGE = `registry.example.com/shop/${APP}:1.4.3`;
export const REPLICAS = 3;
export const CPU_REQUEST_M = 250;

export const CLUSTER: ClusterNode[] = [
  { name: 'worker-a', cidr: 1, allocatable: { cpuM: 1930, memMi: 3400 }, requested: { cpuM: 1100, memMi: 1880 }, taints: [] },
  { name: 'worker-b', cidr: 2, allocatable: { cpuM: 1930, memMi: 3400 }, requested: { cpuM: 1250, memMi: 2120 }, taints: [] },
  { name: 'worker-c', cidr: 3, allocatable: { cpuM: 1930, memMi: 3400 }, requested: { cpuM: 400, memMi: 600 }, taints: [{ key: 'dedicated', value: 'batch', effect: 'NoSchedule' }] },
];

export const NO_TOLERATIONS: Toleration[] = [];

export const POD_LABELS: Record<string, string> = { app: APP, tier: 'web' };

export interface DeploymentYaml {
  memRequest: string;
  memLimit: string;
  replicas?: number;
}

export function deploymentYaml({ memRequest, memLimit, replicas = REPLICAS }: DeploymentYaml): string {
  return [
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    `  name: ${APP}`,
    `  namespace: ${NAMESPACE}`,
    'spec:',
    `  replicas: ${replicas}`,
    '  selector:',
    '    matchLabels:',
    `      app: ${APP}`,
    '  template:',
    '    metadata:',
    '      labels:',
    ...Object.entries(POD_LABELS).map(([key, value]) => `        ${key}: ${value}`),
    '    spec:',
    '      containers:',
    '        - name: api',
    `          image: ${IMAGE}`,
    '          ports:',
    `            - containerPort: ${APP_PORT}`,
    '          resources:',
    '            requests:',
    `              cpu: ${CPU_REQUEST_M}m`,
    `              memory: ${memRequest}`,
    '            limits:',
    `              memory: ${memLimit}`,
  ].join('\n');
}

export function serviceYaml(selector: string, targetPort: number): string {
  const [key, value] = selector.split(': ');
  return ['apiVersion: v1', 'kind: Service', 'metadata:', `  name: ${APP}`, `  namespace: ${NAMESPACE}`, 'spec:', '  selector:', `    ${key ?? 'app'}: ${value ?? APP}`, '  ports:', '    - port: 80', `      targetPort: ${targetPort}`].join('\n');
}
