/** Charts: the ones of the company's repository, and the one next to the notify service. */
export interface Chart {
  name: string;
  version: string;
  appVersion: string;
  description: string;
  /** Path below the chart → text. */
  files: Record<string, string>;
}

export const REPO = { name: 'paperboat', url: 'https://charts.paperboat.example' };

const HELPERS = (chart: string) => `{{- define "${chart}.labels" -}}
app.kubernetes.io/name: ${chart}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
`;

const redis = (version: string, appVersion: string, tag: string, maxMemory: boolean): Chart => ({
  name: 'redis',
  version,
  appVersion,
  description: 'An in-memory store for carts and queues',
  files: {
    'Chart.yaml': `apiVersion: v2\nname: redis\ndescription: An in-memory store for carts and queues\ntype: application\nversion: ${version}\nappVersion: "${appVersion}"\n`,
    'values.yaml': `image:\n  repository: redis\n  # The app version when empty.\n  tag: "${tag}"\nreplicas: 1\nservice:\n  port: 6379\n${maxMemory ? '# Redis drops old keys before it needs more than this.\nmaxmemory: 100mb\n' : ''}resources:\n  requests:\n    cpu: 100m\n    memory: 64Mi\n  limits:\n    cpu: 250m\n    memory: 128Mi\n`,
    'templates/_helpers.tpl': HELPERS('redis'),
    'templates/service.yaml': `apiVersion: v1
kind: Service
metadata:
  name: {{ .Release.Name }}
  labels:
    {{- include "redis.labels" . | nindent 4 }}
spec:
  selector:
    app.kubernetes.io/name: redis
  ports:
    - name: redis
      port: {{ .Values.service.port }}
`,
    'templates/deployment.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}
  labels:
    {{- include "redis.labels" . | nindent 4 }}
spec:
  replicas: {{ .Values.replicas }}
  selector:
    matchLabels:
      app.kubernetes.io/name: redis
  template:
    metadata:
      labels:
        app.kubernetes.io/name: redis
        app.kubernetes.io/instance: {{ .Release.Name }}
    spec:
      containers:
        - name: redis
          image: {{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
${maxMemory ? '          args: ["redis-server", "--maxmemory", {{ .Values.maxmemory | quote }}, "--maxmemory-policy", "allkeys-lru"]\n' : ''}          ports:
            - name: redis
              containerPort: 6379
          readinessProbe:
            exec:
              command: ["redis-cli", "ping"]
            periodSeconds: 5
          resources:
            {{- toYaml .Values.resources | nindent 12 }}
`,
    'templates/NOTES.txt': `Redis is reachable inside the cluster at\n\n  redis://{{ .Release.Name }}.{{ .Release.Namespace }}.svc.cluster.local:{{ .Values.service.port }}\n`,
  },
});

/** Newest first, as `helm search repo -l` shows them. */
export const REPO_CHARTS: readonly Chart[] = [redis('1.5.0', '8.4.0', '8.4-alpine', true), redis('1.4.2', '8.4.0', '8.4-alpine', false)];

export const NOTIFY_CHART: Record<string, string> = {
  'Chart.yaml': 'apiVersion: v2\nname: notify\ndescription: Sends an e-mail when an order leaves the warehouse\ntype: application\nversion: 0.1.0\nappVersion: "0.2.0"\n',
  'values.yaml': `replicaCount: 2

image:
  repository: registry.paperboat.example/shop/notify
  # The app version of the chart when empty.
  tag: ""

imagePullSecrets:
  - name: regcred

service:
  port: 80
  targetPort: 8080

config:
  CHANNEL: email

# Name of a Secret with the key MAIL_TOKEN. Leave it empty to run without one.
mailSecret: ""

resources:
  requests:
    cpu: 50m
    memory: 64Mi
  limits:
    memory: 128Mi

autoscaling:
  enabled: false
  minReplicas: 2
  maxReplicas: 6
  targetCPU: 70
`,
  'values-production.yaml': 'replicaCount: 3\n\nconfig:\n  CHANNEL: sms\n',
  'templates/_helpers.tpl': HELPERS('notify'),
  'templates/configmap.yaml': `apiVersion: v1
kind: ConfigMap
metadata:
  name: {{ .Release.Name }}-config
  labels:
    {{- include "notify.labels" . | nindent 4 }}
data:
  {{- range $key, $value := .Values.config }}
  {{ $key }}: {{ $value | quote }}
  {{- end }}
`,
  'templates/deployment.yaml': `apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}
  labels:
    {{- include "notify.labels" . | nindent 4 }}
spec:
  {{- if not .Values.autoscaling.enabled }}
  replicas: {{ .Values.replicaCount }}
  {{- end }}
  selector:
    matchLabels:
      app.kubernetes.io/instance: {{ .Release.Name }}
  template:
    metadata:
      labels:
        app.kubernetes.io/name: notify
        app.kubernetes.io/instance: {{ .Release.Name }}
      annotations:
        # A changed ConfigMap changes this line, and that rolls the pods.
        checksum/config: {{ .Values.config | toYaml | sha256sum | trunc 16 }}
    spec:
      {{- with .Values.imagePullSecrets }}
      imagePullSecrets:
        {{- toYaml . | nindent 8 }}
      {{- end }}
      containers:
        - name: notify
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
          envFrom:
            - configMapRef:
                name: {{ .Release.Name }}-config
            {{- if .Values.mailSecret }}
            - secretRef:
                name: {{ .Values.mailSecret }}
            {{- end }}
          ports:
            - name: http
              containerPort: {{ .Values.service.targetPort }}
          readinessProbe:
            httpGet:
              path: /healthz
              port: http
            periodSeconds: 5
          resources:
            {{- toYaml .Values.resources | nindent 12 }}
`,
  'templates/service.yaml': `apiVersion: v1
kind: Service
metadata:
  name: {{ .Release.Name }}
  labels:
    {{- include "notify.labels" . | nindent 4 }}
spec:
  selector:
    app.kubernetes.io/instance: {{ .Release.Name }}
  ports:
    - name: http
      port: {{ .Values.service.port }}
      targetPort: http
`,
  'templates/hpa.yaml': `{{- if .Values.autoscaling.enabled }}
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ .Release.Name }}
  labels:
    {{- include "notify.labels" . | nindent 4 }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ .Release.Name }}
  minReplicas: {{ .Values.autoscaling.minReplicas }}
  maxReplicas: {{ .Values.autoscaling.maxReplicas }}
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: {{ .Values.autoscaling.targetCPU }}
{{- end }}
`,
  'templates/NOTES.txt': 'notify {{ .Values.image.tag | default .Chart.AppVersion }} is on its way.\n\n  kubectl -n {{ .Release.Namespace }} rollout status deploy/{{ .Release.Name }}\n',
};
