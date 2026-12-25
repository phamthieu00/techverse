import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'A password that knows when it ends' },
    {
      type: 'p',
      text: 'The first lesson in this building introduced dynamic credentials: a pod asks Vault, Vault runs `CREATE ROLE`, and the user disappears again when its lease ends. This lesson is about living with that. A fixed password fails rarely and badly. A leased one ends **every day, by design**, so the interesting questions move elsewhere: who extends it, what else can end it, what happens while Vault cannot answer, and how the very first login works without a secret.',
    },
    {
      type: 'code',
      title: 'The database engine, from admin login to leased user',
      code: [
        '$ vault write database/config/orders plugin_name=postgresql-database-plugin allowed_roles=orders \\',
        '    connection_url="postgresql://{{username}}:{{password}}@orders-db:5432/orders" \\',
        '    username=vault_admin password=…',
        '$ vault write -f database/rotate-root/orders      # from now on only Vault knows this password',
        '',
        '$ vault read database/creds/orders',
        'lease_id           database/creds/orders/EXAMPLExxxxxxxxxxxxxxxxx',
        'lease_duration     1h',
        'lease_renewable    true',
        'username           v-kubernet-orders-EXAMPLExxxxxxxxxxxxx-1798106400',
        '',
        '$ vault lease renew database/creds/orders/EXAMPLExxxxxxxxxxxxxxxxx',
        '$ vault lease revoke -prefix database/creds/orders   # incident: drop all of them now',
      ].join('\n'),
    },
    { type: 'heading', text: 'Two clocks, and the shorter one wins' },
    {
      type: 'p',
      text: 'A **lease** is the record Vault keeps about something it handed out. `default_ttl` says how long one period lasts, and a renewal starts a new period **from now**, not from the end of the old one. `max_ttl` caps the age of the credential: a renewal close to it is granted only what is left. The request succeeds, so a client that logs "renewed" without reading the returned duration learns nothing.',
    },
    {
      type: 'table',
      head: ['What ends', 'Set where', 'What it takes with it'],
      rows: [
        ['The lease of the credential', '`default_ttl` and `max_ttl` of the database role, capped by the mount', 'This one database user'],
        ['The Vault token that asked for it', '`token_ttl` and `token_max_ttl` of the auth role, capped by the mount', '**Every** lease that was created with this token'],
        ['Nothing is configured', 'The system maximum of Vault: 32 days unless changed', 'Token and lease alike'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Renewing the lease does not renew the token',
      text: 'The second row surprises almost everybody. A service token is the parent of the leases it creates, and when it expires or is revoked, they are revoked too, even if a lease was extended a minute ago. An application has to renew both, compare what it asked for with what it was granted, and act when the answer is shorter. For services that run for months, a **periodic token** (`token_period` on the auth role) has no maximum, but it still dies if one renewal is missed for a whole period.',
    },
    {
      type: 'p',
      text: 'So the end is normal, and the application needs a plan for it. Vault Agent renews at about two thirds of the lease, and when it cannot extend any further it logs in again, reads a new credential and renders the file. The other half is yours: **read the file again and move the connection pool over**. New connections use the new user, old ones finish their work and are closed, well before the old user is dropped. Most pools can do this with a maximum connection lifetime and a callback for the password. Killing the process works too, but it cuts off whatever was in flight.',
    },
    { type: 'heading', text: 'The first secret' },
    {
      type: 'p',
      text: 'If a workload needs a secret to fetch its secrets, you have moved the problem, not solved it. The way out is to let a **platform vouch for the workload**. On Kubernetes the pod shows its service-account token, and Vault asks the API server whether it is genuine. On AWS the instance signs a request with its role, and Vault sends that request to AWS to learn who signed it. In CI the job presents the OIDC token of the run. Bind the Vault role tightly: service account **and** namespace, a role ARN, a repository **and** a branch. A role bound to `*` hands your secrets to every pod in the cluster.',
    },
    {
      type: 'p',
      text: 'A server in your own rack has no such platform. There, AppRole splits the login into a RoleID and a SecretID, and **response wrapping** protects the handover. Vault keeps the answer and returns a token that opens it once. A thief can still be faster, but then the real server gets `wrapping token is not valid or does not exist`, and that must raise an alarm, not a retry. Before opening, the server should also look the token up and check that its creation path is the expected one, or somebody may have read the content and wrapped it again.',
    },
    { type: 'heading', text: 'Policies and audit: what a stolen pod can ask for, and who will know' },
    {
      type: 'p',
      text: 'A policy lists paths and capabilities, everything else is denied, and an explicit `deny` beats every other capability on the same path. But the most specific path is chosen first, so a `deny` on `secret/*` does not stop a grant on `secret/app`. `*` matches a prefix and only at the end of a path; `+` stands for one path segment. `database/creds/*` looks tidy until somebody adds a role called `admin`, and from that day every pod may ask for it. Check with `vault token capabilities <token> <path>`, on a token that has only this policy and never on a root token: root passes everything. The root token from the initialisation belongs in the bin once the first admin login works; `vault operator generate-root` makes a new one when enough key holders agree; since Vault 2.0 it also needs a valid token, so keep a second way to log in.',
    },
    {
      type: 'p',
      text: 'An **audit device** records every request and response, with most values replaced by a keyed hash, so you can check whether a known secret appears without the log containing it. Vault insists on this, which leads to a surprising outage: if audit devices are enabled and none of them can write, it refuses to answer. A full log disk therefore stops Vault for everybody. HashiCorp recommends at least two devices; put them on different paths, for example a file and a socket, rotate the file, and alert on free space.',
    },
    { type: 'heading', text: 'Sealed: when Vault cannot read its own disk' },
    {
      type: 'stack',
      title: 'Keys behind keys',
      layers: [
        { label: 'Unseal key', detail: 'Split with Shamir\'s scheme into 5 shares by default, any 3 of which are enough; or replaced by a key in a cloud KMS or HSM (auto-unseal)', tone: 'warn' },
        { label: 'Root key', detail: 'Decrypted by the unseal key and kept in memory only', tone: 'primary' },
        { label: 'Encryption key (keyring)', detail: 'Decrypted by the root key', tone: 'accent' },
        { label: 'Storage', detail: 'Everything Vault writes: secrets, leases, policies. Unreadable without the layers above', tone: 'muted' },
      ],
    },
    {
      type: 'p',
      text: 'After every restart Vault is **sealed**: the process runs, but the root key existed only in memory. With Shamir shares, people must unseal each node by hand. With **auto-unseal** the node asks a KMS key at start-up. That is far more practical, and it is a new dependency: if the KMS key is deleted for good, the data in Vault is gone, backups included. The recovery keys you receive with auto-unseal authorise operations such as generating a root token; they cannot unseal anything. Protect the KMS key against deletion, and rehearse a restart.',
    },
    {
      type: 'table',
      head: ['While Vault is down or sealed', 'What happens'],
      rows: [
        ['A running application with a valid credential', 'Keeps working. Vault is not in the path to the database'],
        ['Its next renewal', 'Fails with 503. The credential ends when its TTL runs out, because Postgres knows the date from `VALID UNTIL`'],
        ['A new pod, a deployment, autoscaling', 'Cannot log in, so it cannot start. Usually the first thing people notice'],
        ['Expired leases', 'Are cleaned up after Vault returns, and may fail then if the database is unreachable'],
        ['Services that use transit', 'Stop at once: every encryption is a request to Vault'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Choose TTLs from two questions',
      text: 'How long may Vault be away without anybody noticing? In the worst case it disappears just before a renewal, so a client that renews after two thirds of the TTL has a third left: an 8-hour TTL covers an outage of about 2 hours and 40 minutes. How long may a stolen copy work? That is `max_ttl`, not the TTL, because the rightful owner keeps extending it. A short TTL with a long maximum gives you the worst of both.',
    },
    { type: 'heading', text: 'Transit: encryption without the key' },
    {
      type: 'p',
      text: 'Some data has to be encrypted by the application itself, for example tax numbers in a table that many people may query. The **transit** engine holds the key and does the arithmetic: the application sends plaintext and receives `vault:v1:…`. The number is the key version. After a rotation, old values stay readable, `rewrap` moves them to the new version without revealing them to the job that does it, and `min_decryption_version` finally closes the old one. For large objects ask for a data key instead and encrypt locally, which is the envelope encryption from the first lesson. OpenBao, the open-source fork of Vault, has the same engine and the same ideas.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations simplify',
      text: 'Token and credential are obtained at the same moment and renewed on one schedule, and a client replaces its credential at the first renewal that is cut short. Revocation takes no time; in reality a database that cannot be reached leaves leases that Vault retries and finally marks as irrevocable. Defaults and messages are those of Vault 1.x and 2.x at the time of writing.',
    },
  ],
  check: [
    {
      question: 'A database role has max_ttl=24h. The auth role has token_max_ttl=4h. The application renews both on time. When does its database user disappear?',
      options: ['After 24 hours, the maximum of the lease', 'Never, because both are renewed on time', 'After 28 hours, the sum of the two', 'After 4 hours, when the token ends and Vault revokes the leases it created'],
      answer: 3,
      explanation: 'The lease belongs to the token. Once the token reaches its own maximum, everything it created is revoked, however much time the lease had left.',
    },
    {
      question: 'Vault is sealed after a reboot at night. Which of these fails first?',
      options: ['A pod that is being started on a new node', 'A running pod whose credential still has six hours', 'Queries over connections that are already open', 'Reading old rows from Postgres'],
      answer: 0,
      explanation: 'A new pod has nothing yet and must log in to Vault. Running pods live on what they already hold until the TTL runs out.',
    },
    {
      question: 'A new server tries to unwrap its wrapping token and gets "wrapping token is not valid or does not exist". What should happen?',
      options: ['Retry every few seconds until it works', 'Ask the deployment tool for the SecretID in plain text', 'Stop, raise an alarm and find out from the audit log who opened it', 'Extend the wrap TTL to one day, so that it cannot expire'],
      answer: 2,
      explanation: 'The token may simply have expired, but it may also have been opened by somebody else, and showing exactly that is its purpose. Treat it as an incident until the audit log says otherwise.',
    },
    {
      question: 'Every request to Vault suddenly fails, although it is unsealed and its storage is healthy. The one audit device writes to a file. What is a likely cause?',
      options: ['The root token has expired', 'The disk with the audit log is full, and Vault refuses to work unaudited', 'All leases ended at the same time', 'The policy named default was deleted'],
      answer: 1,
      explanation: 'If no enabled audit device can record a request, Vault does not serve it. A second device on another path keeps one full disk from becoming an outage.',
    },
  ],
};
