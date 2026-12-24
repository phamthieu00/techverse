import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Two questions at every gate' },
    {
      type: 'p',
      text: '**Authentication** answers "who are you?": the caller proves an identity with something only they should have, such as a password, a key or a signed token. **Authorization** answers "what may you do?": given that identity, the system decides whether this action on this resource is allowed. They are separate steps, done in that order, and passing the first says nothing about the second.',
    },
    {
      type: 'stack',
      title: 'One HTTPS request, checked layer by layer',
      layers: [
        { label: 'TLS termination', detail: 'The gateway decrypts the request and strips identity headers sent by the client', tone: 'muted' },
        { label: 'Authentication', detail: 'Verify the token: signature, expiry, issuer, audience', tone: 'accent' },
        { label: 'Authorization', detail: 'Does the role grant the permission this route requires?', tone: 'primary' },
        { label: 'Object check in the service', detail: 'Does this particular record belong to the caller?', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Session', definition: 'The server remembers a login and gives the browser a random **session ID** in a cookie. The ID means nothing by itself; the server looks it up on every request and can revoke it at once.' },
        { term: 'Bearer token', definition: 'A token sent in the `Authorization: Bearer …` header. Whoever holds it can use it, like cash, so it must only ever travel inside TLS and should expire quickly.' },
        { term: 'JWT', definition: 'JSON Web Token: a base64url header, payload and signature joined by dots. The payload carries **claims** such as `sub`, `exp` and `roles`, and the API can verify it without calling anyone.' },
        { term: 'Issuer and audience', definition: '`iss` names the identity provider that signed the token; `aud` names the API it was issued for. A token for another API must be refused even if its signature is valid.' },
        { term: 'Least privilege', definition: 'Every user, service and key gets only the permissions its job needs, and nothing by default. Access exists only where a rule grants it.' },
      ],
    },
    { type: 'heading', text: 'What a signature proves, and what it does not' },
    {
      type: 'code',
      title: 'The payload of the token in the request-gate scenario, decoded',
      code: [
        '{',
        '  "iss": "https://auth.example.com/",',
        '  "sub": "user_8f3a21",',
        '  "aud": "https://api.example.com",',
        '  "iat": 1798012800,',
        '  "exp": 1798013700,',
        '  "roles": ["support"],',
        '  "tenant": "acme"',
        '}',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Signed is not secret, and valid is not enough',
      text: 'A valid RS256 signature proves that the issuer created these exact claims and nobody changed them since. It does **not** hide them: anyone can base64url-decode the payload, so never put secrets in it. It does not prove the sender is the user either, only that they hold the token. And the verifier must still reject tokens whose `alg` is not on its own allow-list, whose `exp` has passed, or whose `iss` or `aud` is wrong.',
    },
    {
      type: 'table',
      head: ['', '401 Unauthorized', '403 Forbidden'],
      rows: [
        ['Meaning', 'We do not know who you are', 'We know who you are, and you may not do this'],
        ['Failed step', 'Authentication', 'Authorization'],
        ['Typical cause', 'Token missing, expired, forged or for another audience', 'The role lacks the permission, e.g. `support` asking for `orders:refund`'],
        ['Does logging in again help?', 'Yes, a fresh valid token fixes it', 'No, only a change in permissions does'],
      ],
    },
    { type: 'heading', text: 'Deciding what is allowed' },
    {
      type: 'table',
      head: ['', 'RBAC (role-based)', 'ABAC (attribute-based)'],
      rows: [
        ['Rule looks like', '`support` may `orders:read`', 'Allow if `user.tenant == order.tenant` and `order.total < 5000000`'],
        ['Decides on', 'The roles assigned to the user', 'Attributes of the user, the resource, the action and the context'],
        ['Strength', 'Easy to read and audit', 'Expresses ownership, tenancy, time and amount limits'],
        ['Weakness', 'Roles multiply to cover special cases', 'Policies are harder to test and to explain'],
      ],
    },
    {
      type: 'list',
      items: [
        '**Trusting client-supplied identity.** A header like `X-User-Role: admin` or a `role` field in the request body is just text the attacker typed. Take identity and roles only from the verified token, and strip such headers at the edge.',
        '**Checking authentication but not ownership.** `GET /orders/1043` from a logged-in user who does not own order 1043 must fail. Skipping that check is **IDOR** (insecure direct object reference): scope every query by the caller, e.g. `WHERE id = $1 AND tenant_id = $2`.',
        '**Hiding instead of enforcing.** Removing the Refund button from the UI protects nothing; the API must refuse `POST /orders/{id}/refund` itself.',
        '**Long-lived, broad tokens.** A token that lasts weeks and carries every scope turns one leak into a full compromise. Keep access tokens short (minutes) and scoped to what the client needs.',
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Default deny',
      text: 'Write policies so that anything not explicitly granted is refused. When a new route ships without a rule, the safe failure is a **403** that someone notices, not a silent allow that nobody does.',
    },
  ],
  check: [
    {
      question: 'A request carries a JWT with a valid signature, but exp is ten minutes in the past. What should the API answer?',
      options: [
        '200 OK, because the signature is valid.',
        '401 Unauthorized, because authentication fails on an expired token.',
        '403 Forbidden, because the user lacks a permission.',
        '404 Not Found, so the attacker learns nothing.',
      ],
      answer: 1,
      explanation: 'Expiry is part of authentication. A valid signature only proves the claims are genuine; one of those claims says the token is no longer valid, so the caller is not authenticated and gets 401. A 403 is for callers who are authenticated but lack a permission.',
    },
    {
      question: 'What does a valid RS256 signature on a JWT prove?',
      options: [
        'That the payload is encrypted and only the API can read it.',
        'That the person sending the request is the user named in sub.',
        'That the claims were created by the holder of the issuer\'s private key and have not been changed.',
        'That the user is allowed to perform the requested action.',
      ],
      answer: 2,
      explanation: 'A signature gives integrity and origin, nothing more. The payload is only base64url-encoded, so anyone can read it; whoever holds the token can send it; and what the user may do is decided afterwards, by authorization.',
    },
    {
      question: 'A logged-in user requests GET /orders/1043, an order that belongs to another customer, and receives it. What is the flaw?',
      options: [
        'TLS was not terminated at the gateway.',
        'The token signature was not verified.',
        'The user should have received 401 instead of 403.',
        'The API authenticated the user but never checked that this order belongs to them (IDOR).',
      ],
      answer: 3,
      explanation: 'The caller was correctly authenticated, which is exactly why the bug is easy to miss. Authorization must cover the object as well as the action: the query has to be scoped to the caller, or the request refused with 403 or 404.',
    },
  ],
};
