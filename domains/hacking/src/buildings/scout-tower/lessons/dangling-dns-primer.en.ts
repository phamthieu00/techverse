import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'The sign stays up after the shop has moved out' },
    {
      type: 'p',
      text: 'The first lesson in this tower ended with a server nobody remembered. This one is about the opposite case: the server is gone, and only its **name** is left. A DNS record is a sign that says “over there”. It does not know who lives there today. When a cloud resource is deleted and the record that points at it stays, the sign leads to an empty lot, and in a public cloud somebody else can rent that lot within minutes. Such a record is called **dangling**, and using it is called a **subdomain takeover**. No password is stolen and no flaw is exploited. The new tenant simply receives your visitors.',
    },
    {
      type: 'sequence',
      title: 'How a name changes hands without a break-in',
      actors: ['web team', 'DNS zone', 'provider', 'stranger'],
      messages: [
        { from: 0, to: 2, label: 'create site paperboat-promo', note: 'June' },
        { from: 0, to: 1, label: 'promo CNAME paperboat-promo.pagehost.example' },
        { from: 0, to: 2, label: 'delete the site', note: 'September; the record is forgotten' },
        { from: 3, to: 2, label: 'create site paperboat-promo', note: 'the label is free again' },
        { from: 1, to: 3, label: 'visitors of promo.paperboat.example', note: 'the record still says so' },
      ],
    },
    { type: 'heading', text: 'Which records can dangle' },
    {
      type: 'p',
      text: 'The question to ask of every record is: **what is reused when we let go of the target?** A label at a hosting provider, an address from a shared pool, a hosted zone. The answer decides who can end up behind your name, and how hard they have to try.',
    },
    {
      type: 'table',
      head: ['Record', 'What was deleted', 'How somebody else gets there', 'What they control'],
      rows: [
        ['`CNAME`', 'A site, bucket or application with a name that anyone can register', 'By creating a resource with the same name; often a matter of minutes', 'Web content under your name, and certificates for it'],
        ['`A` / `AAAA`', 'A virtual machine or a reserved public address', 'The address returns to the pool and is handed to another customer; mostly chance, sometimes patience', 'Every service on that address'],
        ['`NS`', 'The hosted zone a subdomain was delegated to', 'By creating a zone with that name at the same DNS provider and being given one of the name servers you still list', 'Every name below it, including `MX` and `TXT`'],
        ['`MX`', 'A mail service that was cancelled', 'By registering your domain there as a new customer, if the service does not ask for proof', 'Mail to that name, password resets included'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Wildcards multiply the problem',
      text: 'With `*.paperboat.example CNAME sites.pagehost.example`, every name you can think of leads to the provider, including names nobody ever used. If the provider hands out names without proof, a stranger can pick any of them. Avoid wildcards that point at services shared with other customers.',
    },
    { type: 'heading', text: 'Why it is worse than a wrong page' },
    {
      type: 'list',
      items: [
        '**Certificates.** An automated authority issues a certificate to whoever controls what a name serves. The stranger does, so the padlock is genuine. TLS proves that you are talking to the holder of the name, not that the holder is the company you have in mind.',
        '**Cookies.** A cookie set with `Domain=paperboat.example` is sent to every subdomain. The strange server receives it over a properly encrypted connection. `Secure` and `HttpOnly` do not prevent this, because the server reads the cookie, not a script. `SameSite` does not either: subdomains of one registrable domain count as the same site.',
        '**Trust between your own systems.** CORS rules, content security policies and OAuth redirect lists often allow `*.paperboat.example`. Each of them now includes the stranger.',
        '**People.** Staff and customers are taught to look at the domain. Here the domain is right.',
      ],
    },
    {
      type: 'code',
      title: 'The same cookie, wide and narrow',
      code: [
        '# reaches shop, promo, status and every name you have forgotten',
        'Set-Cookie: session=…; Domain=paperboat.example; Path=/; Secure; HttpOnly',
        '',
        '# goes back to the host that set it, and nowhere else',
        'Set-Cookie: __Host-session=…; Path=/; Secure; HttpOnly; SameSite=Lax',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'The prefix `__Host-` is an instruction to the browser: accept this cookie only if it is `Secure`, has `Path=/` and has no `Domain` attribute. It also stops a taken-over subdomain from planting a cookie of that name for the shop. If two applications really have to share a sign-in, let them use an identity provider instead of a shared cookie.',
    },
    { type: 'heading', text: 'What the owner can see' },
    {
      type: 'p',
      text: 'The signs are easy to read for someone who compares two lists. On one side stands every record in your zones, on the other every resource in your cloud accounts. A record whose target is not in the second list is either somebody else\'s service that you use on purpose, or a finding.',
    },
    {
      type: 'code',
      title: 'A nightly comparison (excerpt)',
      code: [
        'NAME                      TYPE   TARGET                              OWNED  ANSWERS',
        'shop.paperboat.example    A      192.0.2.20                          yes    200',
        'status.paperboat.example  CNAME  paperboat-status.pagehost.example   yes    200',
        'promo.paperboat.example   CNAME  paperboat-promo.pagehost.example    NO     404 no such site',
        'demo.paperboat.example    A      198.51.100.80                       NO     200',
        'events.paperboat.example  NS     ns-12.dnshost.example               NO     REFUSED',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'Look at `demo`: it answers with 200, so an uptime check is satisfied. But the address is no longer yours, and you are watching a stranger\'s server. **Reachable is not the same as owned.** That is why the check has to ask the API of the cloud provider for your resources, and not just whether something replies.',
    },
    { type: 'heading', text: 'Certificate transparency as an inventory you did not write' },
    {
      type: 'p',
      text: 'Publicly trusted certificates are recorded in public logs, and the big browsers insist on it. For a defender this is a list of names that needs no discipline from anyone. It finds names in zones you delegated to an agency, names on a provider account that a department opened with its own card, and a certificate you did not order for a name you had forgotten. Services such as crt.sh let you search the logs by domain, and several monitors send a message for each new entry.',
    },
    {
      type: 'table',
      head: ['Source', 'Finds', 'Misses'],
      rows: [
        ['Spreadsheet kept by hand', 'What somebody remembered to write down', 'Everything that goes wrong, since the same person forgot both'],
        ['Records in your DNS zone', 'Every name in that zone, old ones included', 'Names inside a delegated zone; you only see the `NS` record'],
        ['Certificate logs', 'Any name with a public certificate, wherever it is hosted', 'Names without a certificate, and names hidden behind a wildcard certificate'],
        ['API of the cloud accounts', 'What you own right now', 'Accounts you do not know about'],
      ],
    },
    {
      type: 'callout',
      tone: 'info',
      title: 'What a CAA record can and cannot do here',
      text: 'A `CAA` record names the authorities that may issue for your domain. It does not stop a stranger who uses the same authority as you. Some authorities, Let\'s Encrypt among them, support the `accounturi` parameter (RFC 8657), which limits issuing to your own account. That takes the certificate away from the stranger. It does not take the name away.',
    },
    { type: 'heading', text: 'Taking things down in the right order' },
    {
      type: 'list',
      ordered: true,
      items: [
        '**Look for users first.** Check the access log and search code, e-mail templates and redirect lists for the name.',
        '**Delete the record,** or point it at a page of your own that says goodbye.',
        '**Wait for at least the TTL.** Resolvers may answer from their cache until it has run out. An `A` record often has minutes or hours; a delegation is frequently cached for a day or two.',
        '**Then release the resource,** and with it the bucket name, the site label or the address.',
        '**Clean up what trusted the name:** allowed origins, redirect addresses, SPF includes, certificates that renew themselves.',
      ],
    },
    {
      type: 'p',
      text: 'It is the reverse of building, where the resource comes first and the name last. If both are described in one infrastructure-as-code project, the tool knows that the record depends on the resource and destroys them in this order by itself. It does not wait for the TTL, though. Some DNS services tie a record to its resource: an alias record in Azure DNS becomes empty when the public address or the Traffic Manager profile behind it is deleted.',
    },
    { type: 'heading', text: 'Let the provider ask for proof' },
    {
      type: 'p',
      text: 'Order depends on people, and people forget. The stronger control sits at the provider: it serves a custom domain only for the account that has proven ownership with a `TXT` record. GitHub Pages calls this a verified domain, and verifying `paperboat.example` also protects the names directly below it, though not names two levels down. Azure App Service uses a `TXT` record named `asuid.<subdomain>`. Leave these records in place. They protect you precisely in the time after the site is gone.',
    },
    {
      type: 'code',
      title: 'Records that prove ownership and are meant to stay',
      code: [
        '_github-pages-challenge-paperboat.paperboat.example.  TXT  "…code from the GitHub settings…"',
        'asuid.status.paperboat.example.                       TXT  "…verification ID of the Azure subscription…"',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'tip',
      title: 'If a name is already in foreign hands',
      text: 'Delete the record first. It is yours, and it works faster than any abuse form. Save the certificate entry, the DNS answers and a copy of the page as evidence. End the sessions that could have reached the page, look for passwords typed there, and tell the people affected. Then write to the provider.',
    },
  ],
  check: [
    {
      question: 'A team deletes a hosted site and removes its CNAME (TTL 4 hours) ten minutes later. What is left of the risk?',
      options: [
        'None: after ten minutes both are gone',
        'For up to four hours, some resolvers still send visitors to a name that anyone can register',
        'The risk stays until the certificate of the old site expires',
        'Only visitors with a stored cookie are affected',
      ],
      answer: 1,
      explanation: 'A resolver that fetched the record just before it was deleted may keep it for the whole TTL. With the opposite order and a wait of four hours, the resource disappears when nobody is sent there any more.',
    },
    {
      question: 'The uptime monitor shows demo.paperboat.example as healthy. Why can it still be a dangling record?',
      options: [
        'Uptime monitors ignore records of type A',
        'A dangling record always answers with 200',
        'The monitor uses a cached answer that is several days old',
        'The address may belong to another customer now, and their server answers',
      ],
      answer: 3,
      explanation: 'The monitor asks whether something replies. The right question is whether the target is in the list of resources you own, and only your cloud accounts can answer it.',
    },
    {
      question: 'Which change keeps the session of the shop away from a subdomain that has been taken over?',
      options: [
        'Setting the cookie without a Domain attribute, with the __Host- prefix',
        'Adding Secure and HttpOnly to the cookie',
        'Setting SameSite=Strict on the cookie',
        'Using HTTPS with HSTS on every subdomain',
      ],
      answer: 0,
      explanation: 'Without Domain the cookie belongs to one host. The stranger can have a valid certificate, so Secure and HSTS are satisfied; HttpOnly only concerns scripts; and a subdomain is the same site, so SameSite does not hold the cookie back.',
    },
    {
      question: 'An agency runs events.paperboat.example in a zone that you delegated to it. Which source shows you a host name it created and forgot?',
      options: [
        'An export of your own zone paperboat.example',
        'The list of sites in your own cloud account',
        'The certificate transparency logs, if the host ever had a public certificate',
        'The access log of your main web server',
      ],
      answer: 2,
      explanation: 'Your zone contains only the NS record of the delegation. The logs are searchable by domain and do not care who runs the zone. A host that never had a public certificate stays invisible there too, so ask the agency for its records as well.',
    },
  ],
};
