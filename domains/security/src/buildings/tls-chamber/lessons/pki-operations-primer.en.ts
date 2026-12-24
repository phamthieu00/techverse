import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'Running a PKI is an operations job' },
    {
      type: 'p',
      text: 'The TLS Lighthouse on the Networking island covers the handshake and how a client validates a server certificate: chain, name, dates. This building is about what comes after you decide to use TLS **between your own services**: issuing certificates to hundreds of workloads, making services prove who they are to each other with **mutual TLS**, rotating every certificate and every CA before it expires, and dealing with a key that leaks. Almost every TLS outage in a mature system is one of these, not a broken cipher.',
    },
    {
      type: 'stack',
      title: 'An internal CA hierarchy',
      layers: [
        { label: 'Root CA', detail: 'Self-signed, 10 to 20 years, `pathlen:1`. The key lives in an offline HSM and signs only intermediates and CRLs, a few times a year', tone: 'primary' },
        { label: 'Issuing intermediate', detail: 'Signed by the root, 1 to 3 years, `pathlen:0`. Online in Vault, step-ca or a cloud private CA; rotated well before it expires', tone: 'accent' },
        { label: 'Workload certificate', detail: 'Hours to days. Identity in a URI SAN such as `spiffe://prod.example.internal/ns/orders/sa/orders`; EKU `clientAuth` and `serverAuth`', tone: 'good' },
      ],
    },
    {
      type: 'terms',
      items: [
        { term: 'Mutual TLS (mTLS)', definition: 'TLS in which the server also asks for a certificate (`CertificateRequest`) and the client proves it holds the matching key (`CertificateVerify`). Both ends are authenticated by the same handshake.' },
        { term: 'Trust anchor', definition: 'A certificate a verifier accepts without further proof, where chain building stops. Usually a root. The file or pool that holds them is the **trust bundle**.' },
        { term: 'SPIFFE ID', definition: 'A URI naming a workload, `spiffe://<trust domain>/<path>`, carried in the certificate\'s SAN. Istio, Linkerd and SPIRE all use it as the workload\'s identity.' },
        { term: 'ACME', definition: 'The Automatic Certificate Management Environment protocol (RFC 8555): a client proves control of a name with an `http-01`, `dns-01` or `tls-alpn-01` challenge, sends a CSR and downloads the certificate. Let\'s Encrypt speaks it, and so can step-ca and Vault.' },
        { term: 'CRL', definition: 'A certificate revocation list: serial numbers the CA has revoked, signed by the CA, with a `nextUpdate` after which it is stale.' },
        { term: 'OCSP', definition: 'The Online Certificate Status Protocol: the verifier asks the CA\'s responder about one serial and gets back a signed `good`, `revoked` or `unknown`, valid until its own `nextUpdate`.' },
        { term: 'Pinning', definition: 'Accepting only specific certificates or keys rather than anything a trusted CA signed. It narrows trust and, done at the wrong level, breaks on the next rotation.' },
      ],
    },
    { type: 'heading', text: 'What a server checks in a client certificate' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**The chain reaches a client CA you chose.** Not the operating system\'s public roots: any public CA would then be able to authenticate callers. Configure a dedicated pool (`ClientCAs` in Go, `ssl_client_certificate` in nginx, `trusted_ca` in Envoy) and have clients send their intermediate along with the leaf.',
        '**Dates and key usage.** The leaf and every CA above it must be current, and the leaf must carry the `clientAuth` extended key usage. Go enforces both by default.',
        '**Revocation, if you rely on it.** A CRL or OCSP check, done in a hook such as Go\'s `VerifyConnection` or by the proxy. It is not on by default anywhere.',
        '**Authorization of the identity.** The chain proves only that your CA issued the certificate, and your CA issues certificates to every service. Read the SPIFFE ID or SAN and check it against what this route allows. Without this step, any compromised pod can call anything.',
      ],
    },
    {
      type: 'code',
      title: 'Go: an mTLS server that verifies, then authorizes',
      code: [
        'roots := x509.NewCertPool()',
        'roots.AppendCertsFromPEM(mustRead("/etc/ssl/internal/root.pem")) // the root, not ca.crt',
        '',
        'srv := &http.Server{Addr: ":8443", Handler: allow(handler,',
        '    "spiffe://prod.example.internal/ns/orders/sa/orders")}',
        'srv.TLSConfig = &tls.Config{',
        '    ClientAuth: tls.RequireAndVerifyClientCert, // not RequireAnyClientCert',
        '    ClientCAs:  roots,',
        '    VerifyConnection: checkCRL,                // revocation is your job',
        '    MinVersion: tls.VersionTLS13,',
        '}',
        'srv.ListenAndServeTLS("/etc/tls/tls.crt", "/etc/tls/tls.key")',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Options that ask for a certificate and then ignore it',
      text: 'Go\'s `tls.RequireAnyClientCert`, nginx\'s `ssl_verify_client optional_no_ca` and Envoy\'s `trust_chain_verification: ACCEPT_UNTRUSTED` all accept a certificate without verifying who signed it. An attacker can make one with `openssl req -x509 -subj "/CN=orders"` in a second and put any SAN in it, so any identity check that follows is checking text the attacker wrote.',
    },
    { type: 'heading', text: 'Why the root stays offline, and what to trust' },
    {
      type: 'p',
      text: 'Every verifier in the company holds the root, so replacing it means touching every trust store: images, ConfigMaps, laptops, partner systems. An intermediate is cheap to replace by comparison: revoke it, sign a new one, and the next renewal moves everyone over. That is why the root key is generated in an HSM, used in a recorded **key ceremony** with several people present, and kept offline; and why it signs intermediates with `pathlen:0`, so they cannot create further CAs. **Name constraints** (`permitted;DNS:.internal.example`) can further limit what an intermediate may issue.',
    },
    {
      type: 'p',
      text: 'The other half is that verifiers should trust the **root** and let clients send the intermediate. A trap with cert-manager: the `ca.crt` key of a Secret issued by a CA issuer holds the CA that signed **that** certificate, which is the current intermediate. Use it as a trust bundle and you have pinned an intermediate without deciding to; the next rotation breaks every caller that renews before you do. Distribute the root separately, which is what trust-manager\'s `Bundle` resource does.',
    },
    { type: 'heading', text: 'Issuance and automated rotation' },
    {
      type: 'code',
      title: 'cert-manager: a short-lived workload certificate',
      code: [
        'apiVersion: cert-manager.io/v1',
        'kind: Certificate',
        'metadata: { name: orders-tls, namespace: orders }',
        'spec:',
        '  secretName: orders-tls',
        '  duration: 24h               # the default is 2160h (90 days)',
        '  renewBeforePercentage: 70   # renew with 70% left; default is a third',
        '  uris: [spiffe://prod.example.internal/ns/orders/sa/orders]',
        '  usages: [client auth, server auth]',
        '  privateKey: { algorithm: ECDSA, size: 256, rotationPolicy: Always }',
        '  issuerRef: { kind: ClusterIssuer, name: internal-ca }',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Automation changes what the lifetime is for. Public certificates are trending the same way: the CA/Browser Forum has voted to cut the maximum lifetime of public TLS certificates in steps from 398 days to 47 days by 2029, which nobody can manage by hand. When issuance is automatic, a short lifetime costs signing load and makes you depend on the CA being up; in return a stolen key goes stale on its own. The **renewal window**, the time between when renewal starts and when the certificate expires, is what decides whether a CA outage becomes your outage. cert-manager retries a failed issuance with exponential backoff, 1h, 2h, 4h and so on up to 32h, so after a 10-hour outage the next attempt may not come until 15 hours after the first.',
    },
    {
      type: 'table',
      head: ['Lifetime', 'Renew with a third left', 'Renewals per workload per day', 'A stolen key works for'],
      rows: [
        ['90 days', '30 days before expiry', '1/60', 'up to 90 days, unless revocation reaches every verifier'],
        ['7 days', '56 hours before', '1/4.7', 'up to 7 days'],
        ['24 hours', '8 hours before', '1.5', 'up to 24 hours'],
        ['1 hour', '20 minutes before', '36', 'up to 1 hour, but any CA hiccup is an outage'],
      ],
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'Rules of thumb for the window',
      text: 'Make the renewal window longer than your worst CA outage plus the retry backoff, and alert on the certificate\'s remaining life, not on the renewal job. A metric such as `certmanager_certificate_expiration_timestamp_seconds` minus the current time crossing a threshold is the page you want, long before clients see `certificate has expired`.',
    },
    { type: 'heading', text: 'Revocation, and why short lifetimes sidestep it' },
    {
      type: 'table',
      head: ['Mechanism', 'How the verifier learns', 'If the CA is unreachable', 'Weakness'],
      rows: [
        ['CRL', 'Downloads the whole list, refreshes before `nextUpdate`', 'Keeps the cached list until it expires, then must choose to fail open or closed', 'Revocation takes effect only at the next refresh; lists grow large'],
        ['OCSP', 'Asks the responder about each certificate', 'Soft-fail accepts; hard-fail rejects every certificate', 'Soft-fail is bypassed by anyone who can drop the request; it also tells the CA who connects to whom'],
        ['OCSP stapling', 'The certificate\'s owner fetches a signed response and sends it in the handshake', 'Stapled responses stay valid until their `nextUpdate`', 'Mostly for server certificates; a missing staple is accepted unless Must-Staple is set'],
        ['Short-lived certificates', 'Nothing to learn: the certificate expires', 'Nothing changes until renewals start failing', 'Exposure equals the lifetime; renewal depends on the CA'],
      ],
    },
    {
      type: 'p',
      text: 'Soft-fail OCSP was famously described as a seat belt that snaps when you crash: the attacker who has your key usually also sits where they can block the OCSP request. Hard-fail fixes that by making the responder part of every handshake, so the CA\'s availability becomes everyone\'s availability. This is why browsers mostly ship their own revocation lists instead, why Let\'s Encrypt ended its OCSP service in 2025 in favour of CRLs, and why service meshes issue certificates that live for hours and do not check revocation at all. Revocation still matters for long-lived certificates, and for intermediates: revoking a compromised intermediate is what the root\'s CRL is for.',
    },
    {
      type: 'sequence',
      title: 'OCSP stapling',
      actors: ['client', 'server', 'OCSP responder'],
      messages: [
        { from: 1, to: 2, label: 'OCSP request for its own serial', note: 'every hour or so, in the background' },
        { from: 2, to: 1, label: 'signed "good", nextUpdate in 4 days' },
        { from: 0, to: 1, label: 'ClientHello with status_request' },
        { from: 1, to: 0, label: 'Certificate with the stapled response', note: 'the client never contacts the responder' },
      ],
    },
    { type: 'heading', text: 'Protecting keys' },
    {
      type: 'list',
      items: [
        '**Generate the key where it is used.** The workload or cert-manager creates the key and sends only a CSR. A private key that travels by e-mail, ticket or CI variable must be treated as leaked.',
        '**Give it a new key on every renewal.** `rotationPolicy: Always` in cert-manager. Renewing with the old key extends the life of a key that may already be stolen.',
        '**Keep CA keys non-exportable.** An HSM, a cloud KMS key or a Vault transit or PKI mount signs for you and never returns the key. Limit who may call sign, and log every call.',
        '**Narrow the file.** Mount the Secret read-only with mode `0400` or `0600`, readable by the service user only, and never bake keys into images or commit them; the most common leak is a key pasted into a log or a repository.',
      ],
    },
    { type: 'heading', text: 'Pinning pitfalls' },
    {
      type: 'p',
      text: 'Pinning means trusting less than your trust bundle would. Pin too low and rotation breaks you. Pinning a **leaf** certificate breaks at every renewal, which with 24-hour certificates is every day. Pinning an **intermediate**, often by accident as with `ca.crt` above, breaks at the next intermediate rotation for whichever side renews first. Browsers tried public-key pinning with HPKP and abandoned it, Chrome removed it in version 67, because a wrong pin locked users out of a site for as long as the header\'s `max-age`. For your own services, the private root is already a pin: only your CA can issue under it. If a mobile app must pin, pin the public keys (SPKI hashes) of your CA or of a key you will rotate to, always with at least one backup pin, and ship a way to update the pins without a new release.',
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What the simulations simplify',
      text: 'The simulations use a whole-minute clock that starts at 2026-01-01, and chain building follows a single path. As in Go, every certificate in `ClientCAs` is a trust anchor; OpenSSL accepts a non-self-signed anchor only with `X509_V_FLAG_PARTIAL_CHAIN`. The lab\'s fleet renews at evenly spread times, its CA has a fixed quota, and the attacker is assumed to steal a key just after its certificate was issued. The error strings, cert-manager fields and defaults are the real ones; check the exact backoff and field availability against the cert-manager version you run.',
    },
  ],
  check: [
    {
      question: 'payments-api uses tls.RequireAndVerifyClientCert with ClientCAs holding your internal root. A pod of the reports service, with a genuine certificate from your CA, calls POST /v1/charges. What should stop it?',
      options: ['The TLS handshake, because reports is not in the chain', 'Nothing: a valid certificate from our CA is enough', 'An authorization check on the SPIFFE ID in the certificate', 'The CRL, because reports should be revoked'],
      answer: 2,
      explanation: 'Chain verification proves only that your CA issued the certificate, and it issues one to every service. Deciding whether this identity may call this route is a separate step the server must perform.',
    },
    {
      question: 'Why do verifiers trust the root and not the current issuing intermediate?',
      options: [
        'Roots use stronger keys than intermediates',
        'The root does not change when an intermediate rotates, so verifiers need no change; clients send the intermediate with their leaf',
        'Go cannot use an intermediate as a trust anchor',
        'Intermediates cannot sign client certificates',
      ],
      answer: 1,
      explanation: 'Trusting an intermediate pins it: the first caller to renew from its successor is rejected with unknown authority. Go would accept the intermediate as an anchor, which is exactly why the mistake works until the rotation.',
    },
    {
      question: 'The issuing CA can be down for up to 10 hours, and cert-manager retries failed issuances after 1h, 2h, 4h, 8h. For 24-hour certificates, which renewal setting keeps every certificate valid through the outage?',
      options: ['The default: renew with a third (8 hours) left', 'Renew with 50% (12 hours) left', 'Renew with 70% (about 17 hours) left', 'Lifetime does not matter as long as renewal is automated'],
      answer: 2,
      explanation: 'A renewal that starts just as the CA goes down retries at +1h, +3h, +7h and succeeds at +15h. Only a window longer than 15 hours covers that; 8 or 12 hours leaves certificates expired before the CA is back.',
    },
    {
      question: 'What is the main problem with soft-fail OCSP as a defence against a stolen key?',
      options: [
        'OCSP responses are not signed',
        'An attacker who can intercept traffic can also block the OCSP request, and soft-fail then accepts the certificate',
        'It only works for root certificates',
        'It makes every handshake depend on the CA being available',
      ],
      answer: 1,
      explanation: 'Soft-fail treats no answer as good, and the attacker using a stolen key is often in a position to make sure there is no answer. Depending on the CA for every handshake is the problem of hard-fail, the opposite choice.',
    },
    {
      question: 'Which of these does not reduce the damage of a leaked workload private key?',
      options: [
        'Generating keys on the workload and sending only CSRs',
        'rotationPolicy: Always, so each renewal gets a new key',
        'Shorter certificate lifetimes',
        'Pinning the workload\'s leaf certificate in every caller',
      ],
      answer: 3,
      explanation: 'Pinning the leaf does nothing against a thief who holds that very key and certificate, and it breaks every caller at the next renewal. The other three either keep keys from travelling or make a stolen one go stale quickly.',
    },
  ],
};
