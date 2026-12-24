import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Look first, then act' },
    {
      type: 'p',
      text: 'The pager rings, the shop is down, and everybody wants you to do something. The worst minutes of many outages are caused by what somebody did next. Good operators are not faster typists. They ask the same questions in the same order, even at three in the morning.',
    },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Take the page.** Now the others know that somebody is on it.',
        '**Who is hurt?** Ask the shop the way a customer does, with `curl`. A red pod that nobody notices can wait. A green cluster with failing payments cannot.',
        '**What has changed?** Most incidents begin with a change: a release, a setting, a certificate that has run out. Ages in `kubectl get` and the rollout history tell you when.',
        '**What does it say?** Events first, then logs. The cause is usually written down, in plain words.',
        '**Stop the damage.** Take the smallest step that helps customers and can be undone. Often that is `rollout undo`.',
        '**Repair the cause, and check from outside.** The same `curl` as at the beginning, for a while and not just once.',
        '**Write it down.** Otherwise the next person starts from nothing, and that may be you.',
      ],
    },
    { type: 'heading', text: 'The state of a pod is a signpost' },
    {
      type: 'table',
      head: ['You see', 'It means', 'Ask next'],
      rows: [
        ['`Pending`', 'No machine takes it, or its volume is missing', '`kubectl describe pod`: the scheduler lists its reasons'],
        ['`ImagePullBackOff`', 'The image cannot be fetched: wrong name, or no access', 'The event quotes the answer of the registry'],
        ['`CrashLoopBackOff`', 'The program starts and ends, again and again', '`kubectl logs POD --previous`'],
        ['`Running`, but `0/1`', 'The program runs and its readiness probe fails', 'Which path and port does the probe ask? What does the program answer there?'],
        ['`OOMKilled`, exit code 137', 'It wanted more memory than its limit allows', '`kubectl top pods` over some minutes: a leak grows, a tight limit is hit at once'],
        ['`Terminating`, for ever', 'A finalizer waits for somebody, or the node is gone', '`kubectl get … -o yaml`, and look for `finalizers`'],
      ],
    },
    { type: 'heading', text: 'The status code tells you who is talking' },
    {
      type: 'table',
      head: ['Answer', 'Who gives it', 'Where to look'],
      rows: [
        ['404 in plain text', 'Traefik knows no route for this address', 'Ingress: host, path, class'],
        ['503 “no available server”', 'Traefik has a route, but no ready pod behind it', 'EndpointSlice, then the selector and the readiness probe'],
        ['502', 'The pod was found and refused the connection', '`targetPort` and the port on which the program listens'],
        ['504', 'Nobody answered in time', 'Load, CPU limits, NetworkPolicy'],
        ['500, 502 or 503 as JSON', 'The program itself answers', 'Its log. The network is fine.'],
      ],
    },
    { type: 'heading', text: 'Go back, or repair?' },
    {
      type: 'p',
      text: 'If a release is to blame, go back first and look for the reason afterwards. An undo takes seconds, because the old ReplicaSet still exists. A repair under pressure is a second untested release.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'What an undo does not bring back',
      text: '`kubectl rollout undo` restores the template of the pods and nothing else. A changed ConfigMap or Secret stays changed, a database migration has happened, and a deleted volume is gone. And if a file in Git still says something else, the next `apply` brings the fault back.',
    },
    { type: 'heading', text: 'Commands to think about twice' },
    {
      type: 'list',
      items: [
        '**`kubectl delete pvc`** deletes the data together with the claim, when the storage class says `Delete`. A pod that hangs is no reason for it.',
        '**`kubectl delete namespace`** deletes everything in it, without asking.',
        '**`--force --grace-period=0`** only removes the entry from the list. On an unreachable machine the program may still be running, and two databases on one volume are worse than none.',
        '**`kubectl rollout restart`** as a first reaction. It often helps for an hour, and it takes away the evidence.',
        '**`kubectl apply`** with a file from last week silently takes back what others have changed since. Use `kubectl diff` first.',
      ],
    },
    { type: 'heading', text: 'How the ops room works' },
    {
      type: 'code',
      title: 'The pager',
      code: [
        'pager            the open page, and every alert',
        'pager ack        you take it',
        'pager causes     four possible causes',
        'pager cause 2    name the one you have evidence for',
        'pager resolve    close the page',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**A wrong cause counts as a mistake.** Do not guess, look for evidence. A page can be closed only when its cause is named and customers have been served well for twenty seconds.',
        '**Any repair that lasts is right.** The room looks at the cluster and the customers, not at your commands.',
        '**Lost data counts, too.** Orders that disappear are a mistake, even if the shop is green afterwards.',
        '**The drill range** has 32 faults, from a wrong image name to a silent scheduler. `drill` lists them, `drill 7` starts one, `drill hint` helps.',
      ],
    },
    { type: 'heading', text: 'Afterwards' },
    {
      type: 'p',
      text: 'An incident is over when the next one like it is less likely. Write down what happened, in the order of time and without names. The question is never who did it, but why it was possible, and why it took so long to notice.',
    },
    {
      type: 'code',
      title: 'postmortem.md',
      code: [
        'Impact      Checkout failed for 11 minutes, about 4,000 requests',
        'Timeline    14:05  api 1.9.0 is released',
        '            14:07  alert ShopErrorsHigh',
        '            14:09  page taken, cause found in the log',
        '            14:16  rollout undo, customers are served again',
        'Cause       1.9.0 needs CHECKOUT_TIMEOUT_MS, and nobody had set it',
        'Why so bad  Strategy Recreate: no old pod was left to help out',
        'Next        1. RollingUpdate with maxUnavailable 0       this week',
        '            2. Pipeline checks required settings         this month',
      ].join('\n'),
    },
    {
      type: 'terms',
      items: [
        { term: 'On-call', definition: 'Being the one who is woken. It should rotate, and it should be rare enough to be bearable.' },
        { term: 'Runbook', definition: 'Written steps for a known situation, so that nobody has to be clever at night.' },
        { term: 'Mitigation', definition: 'What ends the damage. The repair of the cause may come later.' },
        { term: 'Blast radius', definition: 'How much is hit when one thing breaks.' },
        { term: 'Blameless postmortem', definition: 'A report that looks for weak spots in the system and not for guilty people. Otherwise nobody would tell what really happened.' },
      ],
    },
  ],
  check: [
    {
      question: 'Half of the api pods crash after a release. The other half is old and works, and customers notice nothing. What comes first?',
      options: [
        'Restart all pods, so that they start in a clean state',
        'Undo the release, then read the log of the crashed pods',
        'Delete the crashed pods until they start',
        'Raise the number of replicas',
      ],
      answer: 1,
      explanation: 'The undo is quick, safe and can be repeated. It also keeps the last healthy pods from being lost with the next step. A restart would put the working half at risk.',
    },
    {
      question: 'The shop answers 503 with “no available server”, and all api pods are Running and 1/1. Which command brings you closest to the cause?',
      options: ['`kubectl logs deploy/api`', '`kubectl top pods`', '`kubectl get endpointslices`', '`kubectl rollout undo deploy/api`'],
      answer: 2,
      explanation: 'The pods are ready, but Traefik finds none behind the Service. The EndpointSlice shows whether the Service sees them. If it is empty, the selector and the labels do not match.',
    },
    {
      question: 'A payments release has to be rolled back. It also brought a new value in a ConfigMap. What does `kubectl rollout undo` do with that value?',
      options: ['Nothing, the ConfigMap stays as it is', 'It restores the old value as well', 'It deletes the ConfigMap', 'It refuses to run until the ConfigMap is restored'],
      answer: 0,
      explanation: 'The undo changes the pod template only. The old version then starts with the new setting, and that may be a combination nobody has ever tested.',
    },
    {
      question: 'postgres-0 has been hanging in Terminating since its machine lost its network. Why should you not force the deletion at once?',
      options: [
        'Because forced deletion also deletes the volume',
        'Because the scheduler would refuse the new pod',
        'Because a StatefulSet cannot create pods with the same name again',
        'Because the old database may still be running there and writing to its volume',
      ],
      answer: 3,
      explanation: 'Kubernetes cannot see whether the program on the unreachable machine has stopped. Make sure of that first: switch the machine off, or tell the cluster that it is out of service. Then the replacement is safe.',
    },
  ],
};
