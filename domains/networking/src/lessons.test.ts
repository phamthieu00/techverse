import { lessonShape, type Lesson } from '@techverse/domain-contracts';
import { describe, expect, test } from 'vitest';
import { lesson as fiveWaysEn } from './buildings/console-hall/lessons/five-ways-to-say-it.en';
import { lesson as fiveWaysVi } from './buildings/console-hall/lessons/five-ways-to-say-it.vi';
import { lesson as disagreeEn } from './buildings/console-hall/lessons/where-vendors-disagree.en';
import { lesson as disagreeVi } from './buildings/console-hall/lessons/where-vendors-disagree.vi';
import { lesson as dnsRecordsEn } from './buildings/dns-harbor/lessons/dns-records.en';
import { lesson as dnsRecordsVi } from './buildings/dns-harbor/lessons/dns-records.vi';
import { lesson as dnsTrustEn } from './buildings/dns-harbor/lessons/dns-trust-and-moves.en';
import { lesson as dnsTrustVi } from './buildings/dns-harbor/lessons/dns-trust-and-moves.vi';
import { lesson as firewallRulesEn } from './buildings/firewall-bastion/lessons/firewall-rules.en';
import { lesson as firewallRulesVi } from './buildings/firewall-bastion/lessons/firewall-rules.vi';
import { lesson as wireguardEn } from './buildings/firewall-bastion/lessons/wireguard-tunnels.en';
import { lesson as wireguardVi } from './buildings/firewall-bastion/lessons/wireguard-tunnels.vi';
import { lesson as httpCachingEn } from './buildings/http-exchange/lessons/http-caching.en';
import { lesson as httpCachingVi } from './buildings/http-exchange/lessons/http-caching.vi';
import { lesson as httpAndHttpsEn } from './buildings/http-exchange/lessons/http-and-https.en';
import { lesson as httpAndHttpsVi } from './buildings/http-exchange/lessons/http-and-https.vi';
import { lesson as ipv6En } from './buildings/ipv6-lookout/lessons/ipv6-essentials.en';
import { lesson as ipv6Vi } from './buildings/ipv6-lookout/lessons/ipv6-essentials.vi';
import { lesson as workshopEn } from './buildings/linux-networking-workshop/lessons/namespaces-bridges-and-hooks.en';
import { lesson as workshopVi } from './buildings/linux-networking-workshop/lessons/namespaces-bridges-and-hooks.vi';
import { lesson as overlayEn } from './buildings/linux-networking-workshop/lessons/overlay-networks.en';
import { lesson as overlayVi } from './buildings/linux-networking-workshop/lessons/overlay-networks.vi';
import { lesson as balancingEn } from './buildings/load-balancer-plaza/lessons/balancing-fundamentals.en';
import { lesson as balancingVi } from './buildings/load-balancer-plaza/lessons/balancing-fundamentals.vi';
import { lesson as steeringEn } from './buildings/load-balancer-plaza/lessons/steering-between-sites.en';
import { lesson as steeringVi } from './buildings/load-balancer-plaza/lessons/steering-between-sites.vi';
import { lesson as roomToCompanyEn } from './buildings/network-studio/lessons/from-room-to-company.en';
import { lesson as roomToCompanyVi } from './buildings/network-studio/lessons/from-room-to-company.vi';
import { lesson as layersEn } from './buildings/osi-gatehouse/lessons/layers-and-encapsulation.en';
import { lesson as layersVi } from './buildings/osi-gatehouse/lessons/layers-and-encapsulation.vi';
import { lesson as latencyEn } from './buildings/osi-gatehouse/lessons/where-latency-comes-from.en';
import { lesson as latencyVi } from './buildings/osi-gatehouse/lessons/where-latency-comes-from.vi';
import { lesson as insideTheRackEn } from './buildings/rack-room/lessons/inside-the-rack.en';
import { lesson as insideTheRackVi } from './buildings/rack-room/lessons/inside-the-rack.vi';
import { lesson as whatIsAnIpEn } from './buildings/rack-room/lessons/what-is-an-ip.en';
import { lesson as whatIsAnIpVi } from './buildings/rack-room/lessons/what-is-an-ip.vi';
import { lesson as ospfAndBgpEn } from './buildings/routing-mountain/lessons/ospf-and-bgp.en';
import { lesson as ospfAndBgpVi } from './buildings/routing-mountain/lessons/ospf-and-bgp.vi';
import { lesson as routingTablesEn } from './buildings/routing-mountain/lessons/routing-tables.en';
import { lesson as routingTablesVi } from './buildings/routing-mountain/lessons/routing-tables.vi';
import { lesson as subnettingEn } from './buildings/routing-mountain/lessons/subnetting.en';
import { lesson as subnettingVi } from './buildings/routing-mountain/lessons/subnetting.vi';
import { lesson as certificatesEn } from './buildings/tls-lighthouse/lessons/certificates.en';
import { lesson as certificatesVi } from './buildings/tls-lighthouse/lessons/certificates.vi';
import { lesson as keysAndSessionsEn } from './buildings/tls-lighthouse/lessons/keys-and-sessions.en';
import { lesson as keysAndSessionsVi } from './buildings/tls-lighthouse/lessons/keys-and-sessions.vi';
import { lesson as flowControlEn } from './buildings/tcp-castle/lessons/flow-and-congestion-control.en';
import { lesson as flowControlVi } from './buildings/tcp-castle/lessons/flow-and-congestion-control.vi';
import { lesson as tcpFundamentalsEn } from './buildings/tcp-castle/lessons/tcp-fundamentals.en';
import { lesson as tcpFundamentalsVi } from './buildings/tcp-castle/lessons/tcp-fundamentals.vi';
import { lesson as quicEn } from './buildings/udp-outpost/lessons/quic-and-http3.en';
import { lesson as quicVi } from './buildings/udp-outpost/lessons/quic-and-http3.vi';
import { lesson as udpDatagramsEn } from './buildings/udp-outpost/lessons/udp-datagrams.en';
import { lesson as udpDatagramsVi } from './buildings/udp-outpost/lessons/udp-datagrams.vi';

const pairs: [name: string, en: Lesson, vi: Lesson][] = [
  ['tcp-fundamentals', tcpFundamentalsEn, tcpFundamentalsVi],
  ['flow-and-congestion-control', flowControlEn, flowControlVi],
  ['dns-records', dnsRecordsEn, dnsRecordsVi],
  ['dns-trust-and-moves', dnsTrustEn, dnsTrustVi],
  ['http-and-https', httpAndHttpsEn, httpAndHttpsVi],
  ['http-caching', httpCachingEn, httpCachingVi],
  ['subnetting', subnettingEn, subnettingVi],
  ['routing-tables', routingTablesEn, routingTablesVi],
  ['ospf-and-bgp', ospfAndBgpEn, ospfAndBgpVi],
  ['certificates', certificatesEn, certificatesVi],
  ['keys-and-sessions', keysAndSessionsEn, keysAndSessionsVi],
  ['firewall-rules', firewallRulesEn, firewallRulesVi],
  ['wireguard-tunnels', wireguardEn, wireguardVi],
  ['layers-and-encapsulation', layersEn, layersVi],
  ['where-latency-comes-from', latencyEn, latencyVi],
  ['udp-datagrams', udpDatagramsEn, udpDatagramsVi],
  ['quic-and-http3', quicEn, quicVi],
  ['balancing-fundamentals', balancingEn, balancingVi],
  ['steering-between-sites', steeringEn, steeringVi],
  ['namespaces-bridges-and-hooks', workshopEn, workshopVi],
  ['overlay-networks', overlayEn, overlayVi],
  ['ipv6-essentials', ipv6En, ipv6Vi],
  ['inside-the-rack', insideTheRackEn, insideTheRackVi],
  ['what-is-an-ip', whatIsAnIpEn, whatIsAnIpVi],
  ['from-room-to-company', roomToCompanyEn, roomToCompanyVi],
  ['five-ways-to-say-it', fiveWaysEn, fiveWaysVi],
  ['where-vendors-disagree', disagreeEn, disagreeVi],
];

describe.each(pairs)('lesson %s', (_name, en, vi) => {
  test('has the same structure in both locales', () => {
    expect(lessonShape(vi)).toBe(lessonShape(en));
  });

  test.each([
    ['en', en],
    ['vi', vi],
  ] as const)('[%s] has at least 10 blocks and exactly 4 check questions', (_locale, lesson) => {
    expect(lesson.blocks.length).toBeGreaterThanOrEqual(10);
    expect(lesson.check).toHaveLength(4);
  });

  test.each([
    ['en', en],
    ['vi', vi],
  ] as const)('[%s] every answer index points at an option', (_locale, lesson) => {
    for (const question of lesson.check) {
      expect(Number.isInteger(question.answer)).toBe(true);
      expect(question.answer).toBeGreaterThanOrEqual(0);
      expect(question.answer).toBeLessThan(question.options.length);
    }
  });

  // The same block checks the domain audit applies, so a malformed diagram fails here first.
  test.each([
    ['en', en],
    ['vi', vi],
  ] as const)('[%s] diagrams and tables are well formed', (_locale, lesson) => {
    for (const block of lesson.blocks) {
      if (block.type === 'bitfield') {
        expect(block.fields.reduce((sum, field) => sum + field.bits, 0) % block.width).toBe(0);
      }
      if (block.type === 'sequence') {
        for (const message of block.messages) {
          expect(block.actors[message.from]).toBeDefined();
          expect(block.actors[message.to]).toBeDefined();
        }
      }
      if (block.type === 'table') {
        for (const row of block.rows) expect(row).toHaveLength(block.head.length);
      }
    }
  });
});
