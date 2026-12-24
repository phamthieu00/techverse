import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'What a certificate is' },
    {
      type: 'p',
      text: 'Encryption alone does not tell you **who** is at the other end: you could be exchanging perfectly encrypted data with an impostor. A **certificate** closes that gap. It binds a **public key** to one or more **names**, such as `shop.techverse.example`, and the binding is signed by a **certificate authority** (CA) that verified the applicant really controls those names. If you trust the CA, you can trust the binding.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Subject', definition: 'Who the certificate describes. For web servers, modern clients no longer use its Common Name to match the hostname.' },
        {
          term: 'Subject Alternative Name (SAN)',
          definition: 'The list of DNS names the certificate is valid for. This is the only place a client looks for the hostname. A wildcard such as `*.techverse.example` covers exactly one label.',
        },
        { term: 'Issuer', definition: 'The CA that signed the certificate. It equals the Subject of the next certificate up the chain.' },
        { term: 'Validity', definition: 'Two timestamps, `notBefore` and `notAfter`. Outside that window the certificate is rejected.' },
        { term: 'Public key', definition: 'The key whose private half the server must prove it holds.' },
        { term: 'Signature', definition: 'The signature of the issuer over all of the above. Change a single byte and it no longer verifies.' },
      ],
    },
    {
      type: 'code',
      title: 'The fields of a leaf certificate',
      code: [
        '$ openssl x509 -in shop.pem -noout -subject -issuer -dates -ext subjectAltName',
        'subject=CN = shop.techverse.example',
        'issuer=O = Lighthouse Trust, CN = Lighthouse Issuing CA 1',
        'notBefore=Nov 10 00:00:00 2026 GMT',
        'notAfter=Feb  8 23:59:59 2027 GMT',
        'X509v3 Subject Alternative Name:',
        '    DNS:shop.techverse.example, DNS:api.techverse.example',
      ].join('\n'),
    },
    { type: 'heading', text: 'The chain of trust' },
    {
      type: 'stack',
      title: 'Certificate chain',
      layers: [
        { label: 'Leaf: shop.techverse.example', detail: 'Sent by the server. Signed by the intermediate.', tone: 'primary' },
        { label: 'Intermediate: Lighthouse Issuing CA 1', detail: 'Sent by the server together with the leaf. Signed by the root.', tone: 'accent' },
        { label: 'Root: Lighthouse Root CA', detail: 'Self-signed. Not sent: it is already in the trust store of the client.', tone: 'good' },
      ],
    },
    {
      type: 'p',
      text: 'A **root** certificate is self-signed: nobody vouches for it. It is trusted only because it is already in the **trust store**, the list of root CAs shipped with your operating system or browser. Root keys are kept offline, so everyday certificates are signed by an **intermediate** CA instead. The server must send its own **leaf** certificate together with the intermediates; the client supplies the root from its store.',
    },
    { type: 'heading', text: 'What the client checks' },
    {
      type: 'list',
      ordered: true,
      items: [
        'A **chain** can be built from the leaf, through the intermediates, up to a root in the trust store.',
        'Every **signature** verifies with the public key of the certificate above it, and every issuer is itself allowed to act as a CA.',
        'The current **time** lies inside the validity period of every certificate in the chain.',
        'The **hostname** the client wanted to reach matches an entry in the SAN list of the leaf.',
        'No certificate in the chain has been **revoked** (checked through CRLs or OCSP, more or less strictly depending on the client).',
      ],
    },
    { type: 'heading', text: 'Where it happens: the TLS 1.3 handshake' },
    {
      type: 'sequence',
      title: 'TLS 1.3 handshake with shop.techverse.example:443: one round trip',
      actors: ['Client', 'Server'],
      messages: [
        { from: 0, to: 1, label: 'ClientHello', note: 'plaintext: SNI shop.techverse.example, key share' },
        { from: 1, to: 0, label: 'ServerHello', note: 'server key share: handshake keys derived' },
        { from: 1, to: 0, label: 'EncryptedExtensions', note: 'everything from here on is encrypted' },
        { from: 1, to: 0, label: 'Certificate', note: 'leaf and intermediate' },
        { from: 1, to: 0, label: 'CertificateVerify', note: 'transcript signed with the private key' },
        { from: 1, to: 0, label: 'Finished', note: 'MAC over the whole transcript' },
        { from: 0, to: 1, label: 'Finished', note: 'only after the certificate checks pass' },
        { from: 0, to: 1, label: 'Application data', note: 'the HTTP request, encrypted' },
      ],
    },
    {
      type: 'p',
      text: 'The whole exchange costs **one round trip**, and the certificate already travels encrypted. All five checks must pass before the client sends its `Finished`; a single failure aborts the handshake. Notice what never crosses the wire: the **private key**. A certificate is public, and anyone can copy it. What an impostor cannot produce is `CertificateVerify`: a signature over the transcript of this very handshake, made with the private key that matches the public key in the certificate. Because the transcript contains fresh random values from both sides, an old signature cannot be replayed.',
    },
    { type: 'heading', text: 'Common failures' },
    {
      type: 'table',
      head: ['Error', 'What it means', 'What to do'],
      rows: [
        [
          'Certificate has expired',
          'The current time is after `notAfter`, or the clock of the client is wrong.',
          'Renew, and automate renewal so it cannot be forgotten. Check the clock.',
        ],
        [
          'Hostname mismatch',
          'The chain is fine, but the requested name is not in the SAN list. Often the server presents the certificate of another site.',
          'Issue a certificate that lists the name, or fix which certificate the server selects for that SNI.',
        ],
        [
          'Unknown issuer ("unable to get local issuer certificate")',
          'The client could not build a chain to a root it trusts. Most often the server did not send the intermediate.',
          'Serve the full chain: leaf plus intermediates. For a private CA, install its root in the trust store of the clients.',
        ],
        [
          'Self-signed certificate',
          'The certificate is signed with its own key, so no CA vouches for it.',
          'Use a certificate issued by a CA. In test environments, trust that one certificate explicitly.',
        ],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: '"It works in my browser" is not proof',
      text: 'Browsers cache intermediates and can often fetch a missing one by themselves, so an incomplete chain may work in a browser and fail in `curl`, in a Java service or in a mobile app. Test with `openssl s_client -connect shop.techverse.example:443 -servername shop.techverse.example`, and never fix a certificate error by switching verification off.',
    },
  ],
  check: [
    {
      question: 'A site works in a desktop browser, but curl and a Java client fail with "unable to get local issuer certificate". What is the most likely cause?',
      options: [
        'The certificate has expired',
        'The server sends only the leaf certificate and leaves out the intermediate',
        'The hostname is missing from the SAN list',
        'The private key on the server is wrong',
      ],
      answer: 1,
      explanation: 'The error says that no chain to a trusted root could be built. Browsers often hide this mistake because they have the intermediate cached or download it themselves, while other clients use only what the server sends. Expiry or a name mismatch would fail in the browser as well.',
    },
    {
      question: 'An attacker copies the public certificate of shop.techverse.example and presents it from their own server. Why does the handshake still fail?',
      options: [
        'Certificates are encrypted, so they cannot be copied',
        'The certificate contains the IP address of the real server',
        'The root CA is contacted during every handshake to confirm who the server is',
        'Without the private key the attacker cannot produce a valid CertificateVerify signature over this handshake',
      ],
      answer: 3,
      explanation: 'A certificate is public information. What authenticates the server is the proof that it holds the matching private key: a signature over the transcript of the current handshake, which includes fresh random values and therefore cannot be reused from an earlier session.',
    },
    {
      question: 'A valid, unexpired certificate lists only shop.techverse.example in its SAN. A user opens https://api.techverse.example, which is served by the same machine with the same certificate. What happens?',
      options: [
        'The client rejects the connection: the name it asked for matches no SAN entry',
        'The connection succeeds, because the chain and the dates are valid',
        'The connection succeeds, because both names belong to the same domain',
        'The client automatically retries with shop.techverse.example',
      ],
      answer: 0,
      explanation: 'Every check has to pass, and a valid chain does not make up for a wrong name. Without the hostname check, any valid certificate for any site could be used to impersonate any other site.',
    },
    {
      question: 'Why would it add no trust if the server also sent the root certificate?',
      options: [
        'Root certificates are too large for the handshake',
        'A root sent by the server is checked against DNS first',
        'Clients trust only the roots already in their own trust store; anybody can create a self-signed root and send it',
        'Root certificates contain no public key',
      ],
      answer: 2,
      explanation: 'Trust has to start from something the client already holds. A root received over the same connection it is supposed to vouch for proves nothing, so the client always uses its own copy from the trust store.',
    },
  ],
};
