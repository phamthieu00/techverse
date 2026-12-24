import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Seven machines and one shop' },
    {
      type: 'p',
      text: 'On a laptop, Kubernetes is one program that somebody has packed for you. In production it is a group of machines on which some thirty programs work together, and each of them can fail on its own. This room gives you such a cluster: the stationery shop Paperboat runs on it, customers included. Here is what stands in front of you.',
    },
    {
      type: 'table',
      head: ['Machine', 'How many', 'What it does'],
      rows: [
        ['**bastion**', '1', 'Your desk. kubectl, helm and docker are installed here, and only from here can you reach the other machines.'],
        ['**cp-1 to cp-3**', '3', 'The control plane. It stores what should be running and sees to it. The applications do not run here.'],
        ['**worker-1 to worker-4**', '4', 'They run the pods: the shop, a small copy of it called staging, and the platform around both.'],
      ],
    },
    { type: 'heading', text: 'The control plane: who decides' },
    {
      type: 'table',
      head: ['Part', 'What it does', 'What you notice when it is gone'],
      rows: [
        ['**etcd**', 'The only memory of the cluster. A change counts once a majority of its members has written it down.', 'With one of three gone: nothing. With two gone: nothing can be changed any more.'],
        ['**kube-apiserver**', 'The only door to etcd. Everybody goes through it: you, the kubelets, the controllers.', 'kubectl gets no answer. The pods go on running.'],
        ['**kube-scheduler**', 'Chooses a machine for every new pod.', 'New pods stay `Pending`, and there is not even an event that says why.'],
        ['**kube-controller-manager**', 'Compares what is wanted with what exists, and closes the gap.', 'Rollouts stand still, and nobody replaces a dead pod.'],
        ['**kubelet**, on every machine', 'Starts containers, runs the probes and reports back.', 'The node becomes `NotReady`. About five minutes later its pods are replaced elsewhere.'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'No control plane does not mean no shop',
      text: 'Containers that run go on running, and the network rules on the machines stay in place. What you lose is the ability to react: no rollout, no replacement, no scaling. That makes it urgent, but it leaves you time to think.',
    },
    { type: 'heading', text: 'What Kubernetes leaves to you' },
    {
      type: 'p',
      text: 'Most of what you see with `kubectl get pods -A` is not part of Kubernetes. Kubernetes defines the plug; you choose what goes into it. Another company has other names in this table, but the same rows.',
    },
    {
      type: 'table',
      head: ['Job', 'Here it is done by', 'Without it'],
      rows: [
        ['Pod network and NetworkPolicy', 'Calico', 'Nodes stay `NotReady`. Without a plugin that enforces them, policies are just text.'],
        ['Names inside the cluster', 'CoreDNS', 'Programs run, but no longer find each other.'],
        ['An address for the outside', 'MetalLB', 'A Service of type LoadBalancer waits for its `EXTERNAL-IP` for ever. In a cloud, the provider does this.'],
        ['The front door', 'Traefik', 'An Ingress is only a wish until a controller reads it.'],
        ['Certificates', 'cert-manager', 'Somebody has to remember the date of expiry.'],
        ['Disks', 'a CSI driver', 'Claims stay `Pending`.'],
        ['CPU and memory in use', 'metrics-server', '`kubectl top` and the autoscaler are blind.'],
        ['Watching and waking', 'Prometheus and Alertmanager', 'Customers are your monitoring.'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'Why Traefik and not Ingress NGINX',
      text: 'For years, Ingress NGINX was the usual front door, and many guides still use it. The project was retired in March 2026 and gets no more security fixes. The Ingress objects themselves are the same for every controller; what differs are the annotations. New clusters often go straight to the Gateway API, the successor of Ingress.',
    },
    { type: 'heading', text: 'The way of a request' },
    {
      type: 'p',
      text: 'When something cannot be reached, walk this way from the outside to the inside and stop at the first step that is not right. Each step has a command that shows it.',
    },
    {
      type: 'code',
      title: 'From a customer to a pod',
      code: [
        'curl -i https://shop.paperboat.example/api/products',
        '',
        'MetalLB        kubectl get svc -n traefik          is there an EXTERNAL-IP?',
        'Traefik        kubectl get pods -n traefik         does the front door run?',
        'Ingress        kubectl describe ingress shop       which Service for /api?',
        'Service        kubectl get svc api -o wide         which labels does it look for?',
        'EndpointSlice  kubectl get endpointslices          which pods stand behind it?',
        'Pod            kubectl logs deploy/api             did the request arrive?',
      ].join('\n'),
    },
    { type: 'heading', text: 'What makes it production' },
    {
      type: 'list',
      items: [
        '**More than one of everything.** Three api pods, and `topologySpreadConstraints` that keep them on different machines.',
        '**Requests and limits.** The scheduler plans with requests. Limits keep one program from taking everything.',
        '**Probes.** Readiness decides who gets customers. Liveness decides who is restarted.',
        '**A PodDisruptionBudget.** It keeps maintenance from taking too many pods at the same time.',
        '**An autoscaler and a quota.** One adds pods when there is a lot to do, the other says where that ends.',
        '**Closed by default.** A `default-deny` policy for the network, and roles that allow only what is needed.',
        '**A backup outside the database.** Replicas protect you from machines, backups from people.',
      ],
    },
    { type: 'heading', text: 'How the Command Deck works' },
    {
      type: 'list',
      items: [
        '**Everything is simulated in your browser.** Seven machines, a registry, a Docker engine and customers. No command leaves this page.',
        '**Time moves when you type.** Every command takes a few seconds, `kubectl rollout status` as long as it has to wait, and `sleep 30` lets half a minute pass.',
        '**The result counts, not the command.** The list on the side looks at the state of the cluster. patch, edit or apply: whatever gets you there is right.',
        '**You cannot break anything for good.** “Start over” builds the whole cluster again.',
        '**It is a small version of the real tools.** The common commands and options are there. What is missing says so, and `--help` shows what exists.',
      ],
    },
    { type: 'heading', text: 'Cheat sheet' },
    {
      type: 'table',
      head: ['You want to', 'Type', 'Good to know'],
      rows: [
        ['See what is there', '`kubectl get pods -o wide`', '`-A` for all namespaces, `-l app=api` for one program'],
        ['Know why', '`kubectl describe pod NAME`', 'The events at the bottom are the most useful part'],
        ['Hear the program', '`kubectl logs deploy/api`', '`--previous` shows the run before the crash'],
        ['Change something', '`kubectl diff -f FILE`, then `apply -f FILE`', 'What is not in the file is gone with the next apply'],
        ['Release', '`kubectl set image deploy/api api=IMAGE`', '`kubectl rollout status deploy/api` waits for the end'],
        ['Go back', '`kubectl rollout undo deploy/api`', '`rollout history` shows how far you can go'],
        ['Look inside', '`kubectl exec -it deploy/api -- sh`', 'No shell in the image? `kubectl debug` brings one along'],
        ['Ask for the manual', '`kubectl explain deployment.spec.strategy`', 'It comes from the cluster and fits its version'],
        ['Build an image', '`docker build -t NAME:TAG FOLDER`', '`docker history` shows where the size comes from'],
        ['Work on a machine', '`ssh worker-1`', 'systemctl, journalctl and crictl work without the API server'],
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Quorum', definition: 'The majority that has to agree. Of three etcd members, two are enough. That is why their number is odd: a fourth would not let you lose one more.' },
        { term: 'Control loop', definition: 'Compare what is wanted with what is there, do one step, and start again. Nearly everything in Kubernetes works like this.' },
        { term: 'DaemonSet', definition: 'One pod on every machine: for the network, for disks, for measuring.' },
        { term: 'Static pod', definition: 'A pod the kubelet starts from a file on the machine. That is how the control plane itself starts, before there is an API server to ask.' },
        { term: 'Bastion', definition: 'The one machine from which the others can be administered.' },
      ],
    },
  ],
  check: [
    {
      question: 'Two of the three etcd members are down. What happens to the shop?',
      options: [
        'All pods are stopped, because the cluster has lost its state',
        'The pods go on serving customers, but nothing can be changed or replaced',
        'Nothing at all, the last member takes over',
        'The workers restart to look for a new control plane',
      ],
      answer: 1,
      explanation: 'One of three is no majority, so no change can be written down any more. Running containers do not need etcd. The shop is up, but it has lost everything that repairs it.',
    },
    {
      question: 'New pods stay Pending, and `kubectl describe pod` shows no events at all. Where do you look?',
      options: ['At the memory of the nodes', 'At the image name', 'At the kube-scheduler', 'At the readiness probe'],
      answer: 2,
      explanation: 'A scheduler that finds no room says so in an event. Silence means that nobody has even tried. Look at the scheduler pods in kube-system.',
    },
    {
      question: 'You apply an Ingress in a new cluster, and nothing happens. What is the most likely reason?',
      options: ['No ingress controller is installed that feels responsible for it', 'An Ingress needs a day to become active', 'The Service has to be of type LoadBalancer', 'Ingress works only with HTTPS'],
      answer: 0,
      explanation: 'Kubernetes stores the object and does nothing with it. A controller such as Traefik has to run, and the Ingress has to name its class.',
    },
    {
      question: 'What does a PodDisruptionBudget with `minAvailable: 2` protect the api from?',
      options: ['From a machine that loses its power', 'From a release that crashes at the start', 'From too much load', 'From a drain that would take too many pods at once'],
      answer: 3,
      explanation: 'The budget is asked before pods are evicted on purpose, for example by `kubectl drain`. A power cut asks nobody, and a rollout follows its own strategy.',
    },
  ],
};
