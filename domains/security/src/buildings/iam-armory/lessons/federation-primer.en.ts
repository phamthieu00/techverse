import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One identity, many systems' },
    {
      type: 'p',
      text: 'A company with sixty applications and a password for each has sixty places to forget when somebody leaves. **Federation** moves the login to one **identity provider** (IdP). Every other system, the **service provider** (SP) or relying party, stops checking passwords and trusts signed statements from the IdP instead. **Single sign-on** (SSO) is what people notice: one login opens everything. What the company gains is one place to enforce MFA, one place to switch an account off, and one log. It also gains one system whose failure or compromise reaches everywhere, and the second half of this lesson is about that.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Assertion', definition: 'The signed statement of the IdP about a user. In SAML an XML document, in OIDC an ID token (a JWT).' },
        { term: 'Trust', definition: 'A configuration on the receiving side: whose signature is accepted, for which audience, and what the claims are allowed to become here.' },
        { term: 'JIT provisioning', definition: 'Just-in-time: the application creates an account when somebody logs in for the first time. Not to be confused with JIT **access**, which means temporary rights.' },
        { term: 'SCIM', definition: 'System for Cross-domain Identity Management (RFC 7643 and 7644): a REST API with which the IdP creates, changes and deactivates users and groups in applications.' },
        { term: 'Break-glass account', definition: 'An emergency account that works when federation does not. Sealed, tested, and loud when used.' },
      ],
    },
    { type: 'heading', text: 'SAML in outline' },
    {
      type: 'p',
      text: 'SAML 2.0 dates from 2005 and still connects most enterprise software. The browser carries every message: the application sends an `AuthnRequest`, the IdP authenticates the user and returns a page that posts a signed `SAMLResponse` to the **Assertion Consumer Service** (ACS) URL of the application. You will rarely write SAML code, and you should not, because verifying XML signatures correctly is notoriously hard. You will often debug a trust, so you need to be able to read an assertion.',
    },
    {
      type: 'code',
      title: 'The parts of an assertion that decide',
      code: [
        '<saml:Assertion ID="_a91c" IssueInstant="2026-12-21T09:00:00Z">',
        '  <saml:Issuer>https://idp.shop.example</saml:Issuer>',
        '  <ds:Signature>…</ds:Signature>',
        '  <saml:Subject>',
        '    <saml:NameID>linh@shop.example</saml:NameID>',
        '    <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">',
        '      <saml:SubjectConfirmationData InResponseTo="_r7f3"',
        '          Recipient="https://reports.example/saml/acs" NotOnOrAfter="2026-12-21T09:05:00Z"/>',
        '    </saml:SubjectConfirmation>',
        '  </saml:Subject>',
        '  <saml:Conditions NotBefore="2026-12-21T09:00:00Z" NotOnOrAfter="2026-12-21T09:05:00Z">',
        '    <saml:AudienceRestriction><saml:Audience>https://reports.example/saml</saml:Audience></saml:AudienceRestriction>',
        '  </saml:Conditions>',
        '  <saml:AttributeStatement>',
        '    <saml:Attribute Name="groups"><saml:AttributeValue>finance-readers</saml:AttributeValue></saml:Attribute>',
        '  </saml:AttributeStatement>',
        '</saml:Assertion>',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Check', 'If you skip it', 'How it usually breaks'],
      rows: [
        ['The signature covers **this** assertion', 'Signature wrapping: a signed assertion and a forged one in the same document, and the code reads the forged one', 'The IdP rotated its signing certificate and nobody imported the new one'],
        ['Audience is this application', 'An assertion for another application of the company opens yours', 'Entity ID with or without a trailing slash'],
        ['`NotBefore` and `NotOnOrAfter`', 'A captured response works for ever', '**Clock skew**: the server clock is a minute slow, so the assertion is "not yet valid"'],
        ['`InResponseTo`, and one use per ID', 'Replay, and login CSRF', 'IdP-initiated login, which has no request to refer to'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Clock errors come in waves',
      text: 'When some users get "assertion is not yet valid" and a retry helps, look at the clocks before you look at the certificates: `chronyc tracking` on the server of the application. Allow a skew of one or two minutes, not more, because the allowance also lengthens the life of a captured assertion. Fix time synchronization rather than raising it.',
    },
    { type: 'heading', text: 'The same idea with OIDC' },
    {
      type: 'p',
      text: 'OIDC federation replaces the XML with a JWT and the hand-copied metadata with a discovery document: the application reads `/.well-known/openid-configuration` and fetches the current keys from the `jwks_uri`, so a key rotation needs no ticket. The login itself is the code flow from the Identity Gatehouse. Prefer OIDC for new applications. In both protocols, identify people by a stable id, not by e-mail address: addresses change on marriage, and get reassigned to the next person with the same name.',
    },
    { type: 'heading', text: 'Groups become roles, and must also stop being roles' },
    {
      type: 'p',
      text: 'The IdP knows that Minh is in `platform-team`; only the application knows what `platform-admin` means. The **mapping** between the two belongs in version control and should be boring: one group, one role, no nested surprises. Two mistakes are common. If the mapping only **adds** roles at login, a person who changes teams twice owns the rights of three teams. The groups in the token should replace what is stored, not extend it. And if a missing or unknown group falls back to a default role, that default must be "nothing".',
    },
    { type: 'heading', text: 'Leaving is harder than arriving' },
    {
      type: 'p',
      text: 'A new colleague who cannot log in tells you within five minutes. A former colleague who still can does not. When the account is disabled at the IdP, no **new** login succeeds. But every application gave the browser a session of its own, and many handed out personal API tokens, SSH keys and refresh tokens that never pass the IdP again. With accounts created at login only, the application never hears about it: there is no login that says goodbye.',
    },
    {
      type: 'code',
      title: 'SCIM: what the IdP sends when somebody leaves',
      code: [
        'PATCH /scim/v2/Users/8f3a21 HTTP/1.1',
        'Authorization: Bearer …',
        'Content-Type: application/scim+json',
        '',
        '{ "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],',
        '  "Operations": [{ "op": "replace", "path": "active", "value": false }] }',
        '',
        '# What your handler has to do, and what many do not:',
        '#   1. refuse new logins           2. delete the open sessions',
        '#   3. revoke API and refresh tokens, SSH keys, webhooks owned by the user',
        '#   4. keep the row: the audit log and scheduled jobs still refer to it',
      ].join('\n'),
    },
    {
      type: 'list',
      items: [
        '**It is not instant.** IdPs push changes in cycles; Microsoft Entra ID documents about 40 minutes for a custom application. For a dismissal, have a button that ends sessions now, or accept the OpenID **Shared Signals** events (CAEP) that announce a revoked session at once.',
        '**Deactivate, do not delete.** Deleting the row removes the name behind old audit entries and takes reports and pipelines with it. Hand over ownership first, delete after the retention period.',
        '**Look for the accounts SCIM cannot see.** Shared logins, local administrators, a personal cloud account paid by card, a deploy key on somebody\'s laptop. Compare the user list of each application with the IdP every quarter.',
        '**Test it.** Disable a test user each month and try the old session cookie and the old API token. It is the only proof that step 2 and step 3 exist.',
      ],
    },
    { type: 'heading', text: 'Rights that arrive just in time, and a door that does not need the IdP' },
    {
      type: 'p',
      text: 'An administrator needs administrator rights for a few hours a week. With **just-in-time access** the standing role is an ordinary one, and elevation is requested with a reason, approved (or approved automatically for on-call), logged and removed after a few hours. A session stolen at any other moment is worth much less. The duration has to cover the longest real task: if it runs out in the middle of a migration, people will ask for permanent rights again, and they will get them.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Break-glass: two accounts, local, loud',
      text: 'If the console trusts only the IdP, an outage of the IdP locks you out of the tool you need to repair it. Keep two **local** accounts that do not use federation or conditional access, each with its own hardware key, stored in different places. Any login raises an alarm. Rehearse twice a year, because a sealed envelope nobody has opened since 2023 contains an expired key.',
    },
    { type: 'heading', text: 'Workload federation: CI without a stored key' },
    {
      type: 'p',
      text: 'A cloud access key in the settings of a CI system is a permanent credential that every workflow, and every compromised action in a workflow, can read. **Workload identity federation** removes it. The CI platform signs an OIDC token that describes the running job, and the cloud exchanges it for credentials that last an hour. The first lesson showed the same exchange for a pod in Kubernetes. There is one important difference: your cluster is an issuer of your own, while a public CI platform signs for **all** its customers. The signature proves "a job on this platform". Whether it is **your** job is decided by the condition on `sub`, and by nothing else.',
    },
    {
      type: 'table',
      head: ['Condition on `sub` (GitHub Actions)', 'Who can assume the role'],
      rows: [
        ['none, or `repo:*`', 'Any repository on the platform. This has been found in real accounts again and again'],
        ['`StringLike` `repo:shop-example*`', 'Also `shop-example-labs`, an organization a stranger registered this morning'],
        ['`StringLike` `repo:shop-example/*`', 'Every repository, branch and same-repository pull request of your organization'],
        ['`StringEquals` `repo:shop-example/orders-app:ref:refs/heads/main`', 'Jobs on `main`, unless they name an environment'],
        ['`StringEquals` `repo:shop-example/orders-app:environment:production`', 'Jobs that use the environment, under the rules of that environment'],
      ],
    },
    {
      type: 'p',
      text: 'The subject has a shape worth knowing. If a job names an **environment**, the environment replaces the branch in `sub`, so protect the environment itself: required reviewers, protected branches only. And names can be reused. When an organization is renamed or deleted, somebody else can register the old name and produce the old subject. For that reason GitHub introduced **immutable subjects** for repositories created after 15 July 2026, for example `repo:shop-example@8812034/payments-app@991204417:ref:refs/heads/main`; older repositories can opt in, and renaming or transferring one after that date switches it as well, so update the trust policy at the same time. If you have both kinds, the policy needs both formats, each written out in full.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What to watch once this runs',
      text: 'Alert on an `AssumeRoleWithWebIdentity` whose subject you have never seen, on any login of a break-glass account, on a new trusted certificate or identity provider in a federation setting (an attacker with administrator rights adds their own to come back later), and on the expiry date of every SAML signing certificate.',
    },
  ],
  check: [
    {
      question: 'Linh\'s account is disabled at the identity provider at 17:00. At 18:00 her personal API token for the reports app still works. Why?',
      options: ['The identity provider needs a day to disable an account', 'API tokens are signed by the identity provider and stay valid until it rotates its keys', 'The app issued the token itself and never asks the identity provider about it again; something has to tell the app and the app has to revoke it', 'SAML assertions are valid for 24 hours'],
      answer: 2,
      explanation: 'Disabling the account stops new logins. Sessions and tokens that the application issued live by its own rules until it is told, by SCIM or an event, and acts on it.',
    },
    {
      question: 'A deploy role trusts tokens with StringLike sub = "repo:shop-example*". Who can assume it?',
      options: ['Only repositories of the organization shop-example', 'Any organization whose name starts with shop-example as well, including one a stranger registers today', 'Nobody, because a wildcard is not allowed in a trust policy', 'Only the main branch of each repository in shop-example'],
      answer: 1,
      explanation: 'The wildcard starts right after the name, so shop-example-labs matches too. The token of the stranger is genuine: the platform signs for every customer.',
    },
    {
      question: 'Some users see "assertion is not yet valid" for a minute or so, and then it works. What do you check first?',
      options: ['The clock of the application server', 'The signing certificate of the identity provider', 'The mapping of groups to roles', 'The audience of the assertion'],
      answer: 0,
      explanation: 'A wrong certificate or audience fails every time. A failure that heals after a moment means that the receiving server believes it is earlier than it is.',
    },
    {
      question: 'What makes a good break-glass account for the cloud console?',
      options: ['A shared password in the team chat, so that everybody can find it', 'A group in the identity provider with administrator rights', 'A personal administrator account of the most senior engineer', 'A local account outside federation with a hardware key, an alarm on every use and a regular rehearsal'],
      answer: 3,
      explanation: 'The account is for the day federation fails, so it must not depend on it. The alarm keeps it from becoming a convenient back door, and the rehearsal shows that it still works.',
    },
  ],
};
