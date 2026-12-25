import { validateTrace, type Trace } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { lesson } from '../buildings/tls-lighthouse/lessons/certificates.en';
import { content } from '../buildings/tls-lighthouse';
import { parseIp } from './addr';
import { createSim } from './engine';
import { ADDR, homeNetwork } from './networks';
import { connect } from './tcp';
import { CERTS, checkCertificates, flightBytes, formatCertDate, hostnameMatches, opensslSClient, opensslX509, SIM_NOW, tlsHandshake, type Certificate, type TlsClientConfig } from './tls';

const web = () => parseIp(ADDR.web) ?? 0;
const title = { en: 't', vi: 't' };
const FULL = [CERTS.shopApi, CERTS.intermediate];

function run(chain: Certificate[], client: TlsClientConfig, deferFinished = false) {
  const sim = createSim(homeNetwork({ id: 'tls', title, servers: ['web'] }));
  const connected = connect(sim, { client: 'laptop', serverIp: web(), port: 443 });
  if (connected.status !== 'established') throw new Error('no connection');
  const result = tlsHandshake(connected.conn, { client, server: { chain }, deferFinished });
  return { sim, result, trace: sim.build({ ok: result.ok, code: 'x', summary: title }) };
}

/** One title per TLS packet, in order, ignoring the extra hops of the same packet. */
const tlsMessages = (trace: Trace) => {
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const step of trace.steps) {
    if (step.kind !== 'hop' || step.packet?.tone !== 'tls') continue;
    const key = step.packet.summary.replace(/^\S+ → \S+ /, '').replace(/^.*?TCP/, 'TCP');
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(step.title.en);
  }
  return titles;
};

describe('hostname matching', () => {
  test('exact names, case-insensitively', () => {
    expect(hostnameMatches('shop.techverse.example', 'SHOP.techverse.example')).toBe(true);
    expect(hostnameMatches('shop.techverse.example', 'api.techverse.example')).toBe(false);
    expect(hostnameMatches('shop.techverse.example', 'shop.techverse.example.')).toBe(true);
  });

  test('a wildcard covers exactly one left-most label', () => {
    expect(hostnameMatches('*.techverse.example', 'api.techverse.example')).toBe(true);
    expect(hostnameMatches('*.techverse.example', 'techverse.example')).toBe(false);
    expect(hostnameMatches('*.techverse.example', 'v2.api.techverse.example')).toBe(false);
    expect(hostnameMatches('*.example', 'techverse.example')).toBe(false);
  });
});

describe('certificate validation', () => {
  test('the lesson certificate with its intermediate verifies for both SAN names', () => {
    for (const name of ['shop.techverse.example', 'api.techverse.example']) {
      const check = checkCertificates(FULL, { serverName: name });
      expect(check.ok).toBe(true);
      expect(check.path.map((cert) => cert.id)).toEqual(['shop-api', 'intermediate', 'root']);
      expect(check.nameMatch).toBe(name);
    }
  });

  test('without the intermediate there is no chain: unknown_ca', () => {
    const check = checkCertificates([CERTS.shopApi], { serverName: 'api.techverse.example' });
    expect(check.chainOk).toBe(false);
    expect(check.chainError).toEqual({ code: 20, depth: 0 });
    expect(check.alert).toEqual({ code: 48, name: 'unknown_ca' });
    expect(check.datesOk && check.nameOk).toBe(true);
  });

  test('a client holding the intermediate builds the chain anyway', () => {
    const check = checkCertificates([CERTS.shopApi], { serverName: 'api.techverse.example', knownIntermediates: [CERTS.intermediate] });
    expect(check.ok).toBe(true);
    expect(check.fromClient.map((cert) => cert.id)).toEqual(['intermediate']);
  });

  test('an intermediate without its root in the trust store stops one level up', () => {
    const check = checkCertificates(FULL, { serverName: 'shop.techverse.example', trustStore: [] });
    expect(check.chainError).toEqual({ code: 20, depth: 1 });
    expect(check.alert?.name).toBe('unknown_ca');
  });

  test('each failure maps to its alert', () => {
    expect(checkCertificates([CERTS.selfSigned], { serverName: 'shop.techverse.example' })).toMatchObject({ problem: 'self-signed', chainError: { code: 18, depth: 0 }, alert: { code: 48 } });
    expect(checkCertificates([CERTS.expired, CERTS.intermediate], { serverName: 'shop.techverse.example' })).toMatchObject({ problem: 'expired', alert: { code: 45, name: 'certificate_expired' } });
    expect(checkCertificates([CERTS.shopOnly, CERTS.intermediate], { serverName: 'api.techverse.example' })).toMatchObject({ problem: 'name-mismatch', alert: { code: 42, name: 'bad_certificate' } });
    expect(checkCertificates([CERTS.shopApi, CERTS.intermediate], { serverName: 'shop.techverse.example', now: '2026-11-09T23:59:59Z' })).toMatchObject({ problem: 'not-yet-valid', alert: { code: 42 } });
    expect(checkCertificates([CERTS.wildcard, CERTS.intermediate], { serverName: 'api.techverse.example' }).ok).toBe(true);
  });

  test('dates are compared against the fixed now', () => {
    expect(SIM_NOW).toBe('2026-12-23T09:15:00Z');
    expect(checkCertificates([CERTS.expired, CERTS.intermediate], { serverName: 'shop.techverse.example', now: '2026-12-10T23:59:59Z' }).datesOk).toBe(true);
    expect(formatCertDate(CERTS.shopApi.notAfter)).toBe('Feb  8 23:59:59 2027 GMT');
  });
});

describe('the TLS 1.3 handshake', () => {
  test('messages go in order and everything after ServerHello is encrypted', () => {
    const { result, trace } = run(FULL, { serverName: 'shop.techverse.example' });
    expect(result.ok).toBe(true);
    expect(tlsMessages(trace)).toEqual(['ClientHello', 'ServerHello, {EncryptedExtensions}, {Certificate} 1/2', '{Certificate} 2/2, {CertificateVerify}, {Finished}', '{Finished}']);
    const hello = trace.steps.find((step) => step.title.en === 'ClientHello')?.packet;
    const tls = hello?.layers.find((layer) => layer.name === 'TLS');
    expect(tls?.fields.find((field) => field.name === 'Content type')?.value).toBe('22 (handshake)');
    expect(tls?.fields.find((field) => field.name === 'Version')?.value).toBe('0x0303 (TLS 1.2)');
    expect(tls?.fields.find((field) => field.name === 'server_name (SNI)')?.value).toBe('shop.techverse.example');
    const flight = trace.steps.find((step) => step.title.en.startsWith('{Certificate} 2/2'))?.packet;
    const records = flight?.layers.filter((layer) => layer.name === 'TLS' && layer.summary?.startsWith('Application Data')) ?? [];
    expect(records.length).toBe(2);
    expect(records.every((layer) => layer.fields[0]?.value === '23 (application_data)')).toBe(true);
    expect(validateTrace(trace)).toEqual([]);
  });

  test('record sizes: the full chain needs two segments, the leaf alone one', () => {
    expect(flightBytes(FULL)).toBe(2425);
    expect(flightBytes([CERTS.shopApi])).toBe(1368);
    const { trace } = run([CERTS.shopApi], { serverName: 'api.techverse.example', knownIntermediates: [CERTS.intermediate] });
    expect(tlsMessages(trace)[1]).toBe('ServerHello, {EncryptedExtensions}, {Certificate}, {CertificateVerify}, {Finished}');
  });

  test.each([
    ['missing intermediate', [CERTS.shopApi], 'api.techverse.example', 'unknown_ca', 48],
    ['self-signed', [CERTS.selfSigned], 'shop.techverse.example', 'unknown_ca', 48],
    ['expired', [CERTS.expired, CERTS.intermediate], 'shop.techverse.example', 'certificate_expired', 45],
    ['name mismatch', [CERTS.shopOnly, CERTS.intermediate], 'api.techverse.example', 'bad_certificate', 42],
  ] as const)('%s ends in a fatal alert and no Finished', (_name, chain, serverName, alert, code) => {
    const { result, trace } = run([...chain], { serverName });
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== 'alert') return;
    expect(result.alert).toEqual({ code, name: alert });
    const messages = tlsMessages(trace);
    expect(messages[messages.length - 1]).toBe(`Alert: ${alert} (${code})`);
    expect(messages).not.toContain('{Finished}');
    expect(validateTrace(trace)).toEqual([]);
  });

  test('switching verification off completes the handshake with an unverified session', () => {
    const { result, trace } = run([CERTS.selfSigned], { serverName: 'shop.techverse.example', insecure: true });
    expect(result.ok && result.session.verified).toBe(false);
    expect(result.ok).toBe(true);
    expect(trace.steps.some((step) => step.title.en === 'Verification skipped' && step.status === 'error')).toBe(true);
  });

  test('is deterministic', () => {
    expect(JSON.stringify(run(FULL, { serverName: 'shop.techverse.example' }).trace)).toBe(JSON.stringify(run(FULL, { serverName: 'shop.techverse.example' }).trace));
  });
});

describe('openssl output', () => {
  test('x509 prints the lesson’s fields', () => {
    const block = lesson.blocks.find((block) => block.type === 'code');
    expect(block?.type === 'code' ? block.code : '').toBe(opensslX509(CERTS.shopApi, 'shop.pem'));
  });

  test.each([
    ['full chain', FULL, {}, 0, 'ok'],
    ['leaf only', [CERTS.shopApi], {}, 21, 'unable to verify the first certificate'],
    ['untrusted root', FULL, { trustStore: [] as Certificate[] }, 20, 'unable to get local issuer certificate'],
    ['expired', [CERTS.expired, CERTS.intermediate], {}, 10, 'certificate has expired'],
    ['self-signed', [CERTS.selfSigned], {}, 18, 'self-signed certificate'],
  ] as const)('s_client, %s', (_name, chain, extra, code, text) => {
    const output = opensslSClient({ host: 'shop.techverse.example', chain: [...chain], ...extra });
    expect(output).toContain(`Verify return code: ${code} (${text})`);
    for (const [index, cert] of chain.entries()) expect(output).toContain(` ${index} s:${cert.subject}\n   i:${cert.issuer}`);
  });

  test('s_client checks the name only when asked to', () => {
    const chain = [CERTS.shopOnly, CERTS.intermediate];
    expect(opensslSClient({ host: 'api.techverse.example', chain })).toContain('Verify return code: 0 (ok)');
    expect(opensslSClient({ host: 'api.techverse.example', chain, verifyHostname: 'api.techverse.example' })).toContain('Verify return code: 62 (hostname mismatch)');
  });
});

describe('TLS Lighthouse content', () => {
  test('every trace is sound and deterministic', () => {
    const traces: Trace[] = [];
    for (const unit of Object.values(content.units)) {
      if (unit.kind === 'visualization') traces.push(...unit.scenarios.map((scenario) => scenario.build()));
      if (unit.kind === 'challenge') traces.push(unit.challenge.symptom(), ...unit.challenge.fixes.map((fix) => unit.challenge.attempt(fix.id).trace));
    }
    for (const trace of traces) expect(validateTrace(trace)).toEqual([]);
    // Handshakes and certificate trouble (8), then resumption and the oversized hello (9).
    expect(traces.length).toBe(17);
  });

  test('the lab fails by default and passes with a matching certificate and full chain', () => {
    const unit = content.units['networking.tls-lighthouse.https-lab'];
    if (unit?.kind !== 'lab') throw new Error('lab missing');
    const failing = unit.lab.simulate({ certificate: 'shop-only', fullChain: false });
    expect(unit.lab.evaluate(failing, {}).every((check) => check.passed)).toBe(false);
    for (const certificate of ['shop-api', 'wildcard']) {
      const passing = unit.lab.simulate({ certificate, fullChain: true });
      expect(unit.lab.evaluate(passing, {}).every((check) => check.passed)).toBe(true);
      expect(validateTrace(passing)).toEqual([]);
    }
    for (const certificate of ['shop-api', 'expired', 'self-signed', 'shop-only']) {
      const trace = unit.lab.simulate({ certificate, fullChain: certificate !== 'shop-api' });
      expect(trace.outcome.ok).toBe(false);
    }
  });

  test('only serving the full chain solves the challenge; disabling verification does not', () => {
    const unit = content.units['networking.tls-lighthouse.certificate-trouble'];
    if (unit?.kind !== 'challenge') throw new Error('challenge missing');
    const solved = Object.fromEntries(unit.challenge.fixes.map((fix) => [fix.id, unit.challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ renew: false, 'add-san': false, 'full-chain': true, 'disable-verify': false });
    const outputs = Object.fromEntries(unit.challenge.diagnostics.map((diagnostic) => [diagnostic.id, diagnostic.run()]));
    expect(outputs['s-client']).toContain('Verify return code: 21 (unable to verify the first certificate)');
    expect(outputs.curl).toContain('curl: (60) SSL certificate problem: unable to get local issuer certificate');
    expect(outputs.x509).toContain('DNS:api.techverse.example');
    expect(outputs.date).toContain('Wed Dec 23 09:15:00 UTC 2026');
  });
});
