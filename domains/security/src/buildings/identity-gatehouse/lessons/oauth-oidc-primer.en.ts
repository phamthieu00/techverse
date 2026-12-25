import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Where does the token come from?' },
    {
      type: 'p',
      text: 'The first lesson in this building started with a JWT already in the request. This one is about how the token gets there. The problem **OAuth 2.0** solves is delegation: an application should be able to call an API on your behalf without ever seeing your password. **OpenID Connect** (OIDC) is a thin layer on top that adds the missing half, a signed statement of who logged in. OAuth alone answers "what may this app do?"; OIDC answers "who is this?".',
    },
    {
      type: 'terms',
      items: [
        { term: 'Resource owner', definition: 'The person whose data it is. Here, Linh.' },
        { term: 'Client', definition: 'The application that wants access: `shop-web` in a browser, a mobile app, a backend. In OAuth "client" never means the person or the browser.' },
        { term: 'Authorization server', definition: 'Shows the login page and issues tokens. In OIDC it is called the **OpenID provider**. Keycloak, Microsoft Entra ID, Okta and Auth0 are all examples.' },
        { term: 'Resource server', definition: 'The API that accepts access tokens.' },
        { term: 'Confidential client', definition: 'A client that can keep a credential, because it runs on a server. It authenticates at the token endpoint with a secret or, better, a signed assertion (`private_key_jwt`) or a client certificate.' },
        { term: 'Public client', definition: 'A client whose code is in the hands of its users: a single-page app, a mobile app, a CLI. A "secret" shipped in it can be read by anybody, so it has none.' },
      ],
    },
    { type: 'heading', text: 'The authorization code flow with PKCE' },
    {
      type: 'sequence',
      title: 'One login, two channels',
      actors: ['browser', 'client', 'authorization server', 'API'],
      messages: [
        { from: 0, to: 1, label: 'GET /login' },
        { from: 1, to: 0, label: '302 /authorize?…&code_challenge=…&state=…&nonce=…', note: 'code_verifier stays in the client' },
        { from: 0, to: 2, label: 'GET /authorize, then log in' },
        { from: 2, to: 0, label: '302 /callback?code=…&state=…' },
        { from: 0, to: 1, label: 'GET /callback?code=…&state=…', note: 'client compares state' },
        { from: 1, to: 2, label: 'POST /token: code + code_verifier', note: 'back channel, not visible to the browser' },
        { from: 2, to: 1, label: 'id_token, access_token, refresh_token' },
        { from: 1, to: 3, label: 'Authorization: Bearer access_token' },
      ],
    },
    {
      type: 'p',
      text: 'Why the detour through a code? URLs leak. They end up in browser history, in access logs, in error trackers, in extensions. So the part that goes through the browser (the **front channel**) carries only a ticket that is worthless on its own, and the tokens travel over a direct connection (the **back channel**). **PKCE** (Proof Key for Code Exchange, RFC 7636, say "pixy") is what makes the ticket worthless: the client invents a random `code_verifier`, sends only its SHA-256 hash with the login request, and must show the original to redeem the code. Somebody who reads both URLs has the code and the hash, and neither gives them the verifier.',
    },
    {
      type: 'code',
      title: 'Redeeming the code (the PKCE pair is the example from RFC 7636)',
      code: [
        '$ curl -s https://login.shop.example/token \\',
        '    -d grant_type=authorization_code \\',
        '    -d code=SplxlOBeZQQYbYS6WxSbIA \\',
        '    -d redirect_uri=https://shop.example/callback \\',
        '    -d client_id=shop-web \\',
        '    -d code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
        '{"access_token":"eyJhbGciOiJSUzI1NiIs…","token_type":"Bearer","expires_in":600,',
        ' "scope":"openid orders:read","id_token":"eyJhbGciOiJSUzI1NiIs…","refresh_token":"8xLOxBtZp8"}',
        '',
        '# the same code a second time, or with the wrong verifier',
        '{"error":"invalid_grant"}',
      ].join('\n'),
    },
    {
      type: 'table',
      head: ['Value', 'Created by', 'Checked by', 'What it stops'],
      rows: [
        ['`state`', 'client, per login', 'client, at the callback', "Login CSRF: finishing the attacker's login in your browser"],
        ['`code_challenge`', 'client, per login', 'authorization server, at `/token`', 'Redeeming a code that was stolen or injected'],
        ['`nonce`', 'client, per login', 'client, inside the ID token', 'Replaying an ID token from another login'],
        ['`iss` in the callback (RFC 9207)', 'authorization server', 'client, at the callback', 'Mix-up between two providers that one client supports'],
      ],
    },
    { type: 'heading', text: 'ID token and access token are not interchangeable' },
    {
      type: 'p',
      text: 'Both are often JWTs from the same issuer, which is why they get confused. The **ID token** is a message to the client: `aud` is the client id, and it says who logged in, when (`auth_time`) and how (`amr`, `acr`). The **access token** is a message to the API: `aud` names the API, `scope` says what the client may do. The client should treat the access token as opaque. An API that accepts ID tokens accepts something issued to a frontend for a different purpose; if it does not check `aud` either, it also accepts the login of any other application that uses the same provider.',
    },
    { type: 'heading', text: 'Redirect URIs must match exactly' },
    {
      type: 'p',
      text: 'The redirect URI decides who receives the code, so it is the most attacked parameter in OAuth. RFC 9700, the current security best practice from January 2025, requires **exact string matching**, with one exception: the port of a localhost URI, because a native app cannot know in advance which port it will get. Prefix rules accept `https://shop.example.evil.example`. Wildcards such as `https://*.shop.example/*` trust every subdomain you have ever created, including the marketing page whose DNS record still points at a service you cancelled.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'PKCE does not replace this check',
      text: 'PKCE binds a code to **whoever started the login**. In an attack with a crafted link, the attacker started it, chose the challenge and knows the verifier. The visualization in this building plays that attack with PKCE switched on, and it succeeds. The two controls stop different attacks and you need both. For preview deployments, register each URL through the API of your provider instead of adding a wildcard.',
    },
    { type: 'heading', text: 'Refresh tokens: rotate them, and expect two tabs' },
    {
      type: 'p',
      text: 'Short access tokens limit the damage of a leak, because an API that verifies tokens by itself cannot be told to stop accepting one. A **refresh token** gets the client a new access token without a new login. That makes it the most valuable thing the client holds. For public clients RFC 9700 says it must be bound to a key the client holds (DPoP or mTLS) or **rotated**: every use returns a new refresh token and retires the old one. If a retired token shows up again, somebody has a copy. The server cannot tell which of the two is the thief, so it revokes the whole **family** and the real user logs in once more.',
    },
    {
      type: 'p',
      text: 'The trap is that honest clients also present a token twice. Two tabs wake up together; a phone loses the network after the server answered. With no tolerance, reuse detection logs these users out at random, and the usual "fix" is to turn rotation off. Most providers have a **grace window** (Auth0 calls it the rotation overlap period, Okta a grace period). Keep it at seconds, enough for a retry, and make the app take a lock (`navigator.locks` in browsers) so that only one tab refreshes at a time.',
    },
    {
      type: 'table',
      head: ['Old habit', 'What RFC 9700 says', 'Use instead'],
      rows: [
        ['Implicit flow (`response_type=token`)', 'SHOULD NOT be used: the token itself is in the URL', 'Authorization code with PKCE'],
        ['Resource owner password grant', 'MUST NOT be used: the app sees the password and MFA has no place', 'Authorization code; the device flow (RFC 8628) for a TV or a CLI'],
        ['PKCE only for mobile apps', 'MUST for public clients, RECOMMENDED for confidential ones', 'PKCE with `S256` everywhere'],
        ['Pattern matching of redirect URIs', 'MUST be exact string matching, except the localhost port', 'One registered URI per environment'],
        ['Long-lived, reusable refresh tokens', 'MUST be sender-constrained or rotated for public clients', 'Rotation, and an expiry after inactivity'],
        ['Answering a login form with status 307', 'MUST NOT: the browser would post the password again to the next site', '303 See Other'],
      ],
    },
    { type: 'heading', text: 'Where a browser app should keep its tokens' },
    {
      type: 'p',
      text: 'JavaScript that can read a token can also send it away, so one XSS bug or one bad dependency is enough to lose anything in `localStorage`. The strongest arrangement is a **backend for frontend** (BFF): a small server is the OAuth client, holds the tokens and gives the browser only a session cookie marked `HttpOnly`, `Secure` and `SameSite=Lax`. XSS can then still act while the page is open, but cannot carry a refresh token home. It also turns your public client into a confidential one.',
    },
    { type: 'heading', text: 'Multi-factor authentication: not all factors are equal' },
    {
      type: 'table',
      head: ['Factor', 'Stops a leaked password', 'Stops a phishing page that relays everything', 'Remarks'],
      rows: [
        ['SMS code', 'yes', 'no', 'Also falls to SIM swapping; better than nothing, never for administrators'],
        ['App code (TOTP)', 'yes', 'no', 'The code is typed into whatever page asks for it. How it is computed is taught on Hacking Island'],
        ['Push: "Approve?"', 'yes', 'no', 'People approve to make the prompts stop. **Number matching** and a limit on prompts help'],
        ['Passkey or security key (WebAuthn)', 'yes', '**yes**', 'The browser signs the origin it is really on, so a signature made for another domain is useless'],
      ],
    },
    {
      type: 'p',
      text: 'This is the difference that matters today: a **relay** page shows the real login page to the victim, passes on the password and the code within seconds, and keeps the session cookie. Any factor the user can type or approve can be relayed. A **passkey** cannot, because the private key is never shown to the user or the page, and the thing it signs contains the domain, which the browser fills in and the user cannot get wrong. Note what is left: if the account can still be recovered with an SMS, the SMS is the real strength of the login. Recovery and enrolment of a new factor need the same care as the login itself.',
    },
    { type: 'heading', text: 'Step-up: ask for more when more is at stake' },
    {
      type: 'code',
      title: 'RFC 9470: the API says what is missing',
      code: [
        'POST /orders/1042/refund HTTP/1.1',
        'Authorization: Bearer eyJhbGciOiJSUzI1NiIs…',
        '',
        'HTTP/1.1 401 Unauthorized',
        'WWW-Authenticate: Bearer error="insufficient_user_authentication",',
        '  error_description="A different authentication level is required",',
        '  acr_values="phr", max_age="300"',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Asking for MFA on every click teaches people to approve without looking. **Step-up authentication** keeps reading easy and protects the actions that hurt: refunds, a change of e-mail address, a new factor, an export. The client repeats the authorization request with the `acr_values` and `max_age` it was given. `acr` names the strength of the login (`phr` is the OIDC value for phishing-resistant) and `auth_time` its moment. Two details are often missed. `acr_values` is only a preference, so **the API must check the claims** in the token that comes back. And a silent single sign-on produces a new token with an old `auth_time`: check `auth_time`, not `iat`.',
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'A short checklist for a login you did not write',
      text: 'Use a certified OIDC library, not hand-written redirects. Load endpoints and keys from `/.well-known/openid-configuration` and compare its `issuer` with the one you configured. Try the callback with a changed `state`, a reused code and a redirect URI with one extra character: all three must fail. Alert on refresh-token reuse and on a new MFA factor followed by a sensitive action.',
    },
  ],
  check: [
    {
      question: 'An attacker sends Linh a link to the genuine login page with their own code_challenge and redirect_uri=https://shop.example.evil.example/callback. What stops the attack?',
      options: ['PKCE with S256, because the attacker does not know the verifier', 'The state parameter, because the app compares it', 'Exact matching of the redirect URI at the authorization server', 'A shorter lifetime for the access token'],
      answer: 2,
      explanation: 'The attacker started this login, so they made the verifier themselves, and the callback never reaches the app that would compare state. Only the authorization server can refuse to send the code to an address that was not registered.',
    },
    {
      question: 'After rotation was enabled, users with several tabs are logged out at random. What is the best fix?',
      options: ['A grace window of a few seconds, and only one tab refreshing at a time', 'Going back to reusable refresh tokens', 'Access tokens that live 24 hours, so that refreshes are rare', 'A grace window of one hour, to be on the safe side'],
      answer: 0,
      explanation: 'The second tab presents a token that was replaced a moment ago, which looks like theft. A few seconds of tolerance cover the race. An hour of tolerance also covers the thief, and the other two options give up the protection.',
    },
    {
      question: 'An API accepts any JWT signed by your identity provider, including ID tokens. What is wrong with that?',
      options: ['Nothing, as long as exp is checked', 'ID tokens are encrypted, so the API cannot read them', 'ID tokens cannot carry a user id', 'An ID token is addressed to a client; without an aud check, a login to any other app of the same provider opens this API'],
      answer: 3,
      explanation: 'The audience says who a token is for. An ID token is for the client that asked for it. The API should accept only access tokens whose aud is the API itself.',
    },
    {
      question: 'A phishing page relays everything between the victim and the real login page in real time. Which second factor still protects the account?',
      options: ['A six-digit code from an app', 'A passkey', 'A push notification with number matching', 'An SMS code'],
      answer: 1,
      explanation: 'Codes and approvals can be passed on, and number matching only shows the victim the number that the relay page displays. A passkey signs the origin the browser is on, so the signature made on the phishing domain is worthless on the real one.',
    },
  ],
};
