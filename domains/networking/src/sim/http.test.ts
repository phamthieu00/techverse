import { validateTrace, type Trace } from '@techverse/lab-engine';
import { describe, expect, test } from 'vitest';
import { content } from '../buildings/http-exchange';
import { lesson } from '../buildings/http-exchange/lessons/http-and-https.en';
import { parseIp } from './addr';
import { createSim } from './engine';
import { buildRequest, byteLength, curlVerbose, headerValue, httpFetch, ORDER_BODY, PRODUCT_42, requestText, responseText, shopRouter, TOKENS, type HttpRequest } from './http';
import { ADDR, homeNetwork } from './networks';
import { CERTS } from './tls';

const SHOP = 'shop.techverse.example';
const title = { en: 't', vi: 't' };
const https = { scheme: 'https' as const, host: SHOP };

const lessonGet = () => buildRequest({ method: 'GET', path: '/products/42', host: SHOP, token: TOKENS.customer });

function fetch(scheme: 'http' | 'https', request: HttpRequest, chain = [CERTS.shopApi, CERTS.intermediate]) {
  const sim = createSim(homeNetwork({ id: 'http', title, servers: ['web'] }));
  const result = httpFetch(sim, { client: 'laptop', serverIp: parseIp(ADDR.web) ?? 0, scheme, host: SHOP, request, tls: { chain }, close: true });
  return { result, trace: sim.build({ ok: true, code: 'x', summary: title }) };
}

describe('HTTP messages', () => {
  test('the lesson exchange, byte for byte', () => {
    const request = lessonGet();
    const response = shopRouter(request, https);
    const block = lesson.blocks.find((block) => block.type === 'code');
    expect(requestText(request, '\n') + responseText(response, '\n')).toBe(block?.type === 'code' ? block.code : '');
    expect(byteLength(PRODUCT_42)).toBe(54);
    expect(headerValue(response, 'content-length')).toBe('54');
  });

  test('sizes count CRLF line endings', () => {
    const request = lessonGet();
    expect(byteLength(requestText(request))).toBe(byteLength(requestText(request, '\n')) + 6);
  });
});

describe('the shop router', () => {
  const route = (method: string, path: string, token?: string, body?: { type: string; text: string }, scheme: 'http' | 'https' = 'https') =>
    shopRouter(buildRequest({ method, path, host: SHOP, ...(token ? { token } : {}), ...(body ? { contentType: body.type, body: body.text } : {}) }), { scheme, host: SHOP });
  const json = { type: 'application/json', text: ORDER_BODY };

  test.each([
    ['plain HTTP redirects', route('GET', '/products/42', undefined, undefined, 'http'), 301],
    ['GET a product', route('GET', '/products/42'), 200],
    ['GET an unknown product', route('GET', '/products/99'), 404],
    ['unknown path', route('GET', '/admin'), 404],
    ['POST /orders without a token', route('POST', '/orders', undefined, json), 401],
    ['POST /orders without a body', route('POST', '/orders', TOKENS.customer), 400],
    ['POST /orders as a form', route('POST', '/orders', TOKENS.customer, { type: 'application/x-www-form-urlencoded', text: 'productId=42&quantity=1' }), 415],
    ['POST /orders with JSON', route('POST', '/orders', TOKENS.customer, json), 201],
    ['DELETE without a token', route('DELETE', '/products/42'), 401],
    ['DELETE as a customer', route('DELETE', '/products/42', TOKENS.customer), 403],
    ['DELETE as an admin', route('DELETE', '/products/42', TOKENS.admin), 204],
    ['PUT a product', route('PUT', '/products/42', TOKENS.admin), 405],
  ])('%s', (_name, response, status) => {
    expect(response.status).toBe(status);
  });

  test('headers that go with the status', () => {
    expect(headerValue(route('GET', '/', undefined, undefined, 'http'), 'Location')).toBe('https://shop.techverse.example/');
    expect(headerValue(route('POST', '/orders', TOKENS.customer, json), 'Location')).toBe('/orders/1001');
    expect(headerValue(route('POST', '/orders'), 'WWW-Authenticate')).toBe('Bearer realm="shop"');
    expect(headerValue(route('PUT', '/orders'), 'Allow')).toBe('GET, POST');
  });
});

describe('HTTP on the wire', () => {
  test('over TLS the request is application data with a decrypted HTTP view', () => {
    const { result, trace } = fetch('https', lessonGet());
    expect(result.stage).toBe('done');
    expect(result.response?.status).toBe(200);
    const get = trace.steps.find((step) => step.title.en === 'GET /products/42')?.packet;
    expect(get?.tone).toBe('tls');
    expect(get?.layers.find((layer) => layer.name === 'TLS')?.fields[0]?.value).toBe('23 (application_data)');
    expect(get?.layers.some((layer) => layer.name === 'HTTP · decrypted view' && layer.summary === 'GET /products/42 HTTP/1.1')).toBe(true);
    // The request record: the plaintext plus 22 bytes of record header and AEAD overhead.
    expect(get?.summary).toContain(`len=${byteLength(requestText(lessonGet())) + 22}`);
    expect(validateTrace(trace)).toEqual([]);
  });

  test('plain HTTP shows the HTTP layer directly', () => {
    const { result, trace } = fetch('http', lessonGet());
    expect(result.response?.status).toBe(301);
    const get = trace.steps.find((step) => step.title.en === 'GET /products/42')?.packet;
    expect(get?.tone).toBe('http');
    expect(get?.layers.some((layer) => layer.name === 'HTTP')).toBe(true);
    expect(validateTrace(trace)).toEqual([]);
  });

  test('a failed handshake means the request is never sent', () => {
    const { result, trace } = fetch('https', lessonGet(), [CERTS.shopApi]);
    expect(result.stage).toBe('tls');
    expect(trace.steps.some((step) => step.title.en === 'GET /products/42')).toBe(false);
    expect(validateTrace(trace)).toEqual([]);
  });

  test('curl -v output follows the fetch', () => {
    expect(curlVerbose(fetch('https', lessonGet()).result)).toContain('< HTTP/1.1 200 OK');
    expect(curlVerbose(fetch('http', lessonGet()).result)).toContain('< Location: https://shop.techverse.example/products/42');
    const failed = curlVerbose(fetch('https', lessonGet(), [CERTS.shopApi]).result);
    expect(failed).toContain('* TLSv1.3 (OUT), TLS alert, unknown CA (560):');
    expect(failed).toContain('curl: (60) SSL certificate problem: unable to get local issuer certificate');
    expect(failed).not.toContain('> GET');
    const wildcard = curlVerbose(fetch('https', buildRequest({ method: 'GET', path: '/health', host: SHOP }), [CERTS.wildcard, CERTS.intermediate]).result);
    expect(wildcard).toContain('matched cert\'s "*.techverse.example"');
  });

  test('is deterministic', () => {
    expect(JSON.stringify(fetch('https', lessonGet()).trace)).toBe(JSON.stringify(fetch('https', lessonGet()).trace));
  });
});

describe('HTTP Exchange content', () => {
  test('the request flow happens in order: DNS, TCP, TLS, HTTP, close', () => {
    const unit = content.units['networking.http-exchange.request-flow'];
    if (unit?.kind !== 'visualization') throw new Error('visualization missing');
    const traces: Trace[] = unit.scenarios.map((scenario) => scenario.build());
    for (const trace of traces) expect(validateTrace(trace)).toEqual([]);
    const [secure, plain] = traces;
    const phases = (trace?: Trace) => [...new Set(trace?.steps.map((step) => step.phase?.en ?? ''))];
    expect(phases(secure)).toEqual(['DNS lookup', 'TCP handshake', 'TLS 1.3 handshake', 'HTTP', 'Close']);
    expect(phases(plain)).toEqual(['DNS lookup', 'TCP handshake', 'HTTP', 'Close']);
    expect(secure?.outcome.code).toBe('200');
    expect(plain?.outcome.code).toBe('301');
  });

  test('the lab fails by default and passes for a predicted POST /orders over HTTPS', () => {
    const unit = content.units['networking.http-exchange.request-builder'];
    if (unit?.kind !== 'lab') throw new Error('lab missing');
    const defaults = { scheme: 'https', method: 'GET', path: '/products/42', auth: 'none', body: 'none', predict: '200' };
    const failing = unit.lab.simulate(defaults);
    expect(unit.lab.evaluate(failing, defaults).every((check) => check.passed)).toBe(false);
    const order = { ...defaults, method: 'POST', path: '/orders', auth: 'customer', body: 'json', predict: '201' };
    const passing = unit.lab.simulate(order);
    expect(unit.lab.evaluate(passing, order).every((check) => check.passed)).toBe(true);
    expect(passing.facts?.location).toBe('/orders/1001');
    expect(unit.lab.simulate({ ...order, scheme: 'http' }).facts?.status).toBe(301);
    expect(unit.lab.simulate({ ...order, body: 'form', predict: '415' }).facts?.status).toBe(415);
    for (const trace of [failing, passing]) expect(validateTrace(trace)).toEqual([]);
  });
});
