import { L, same, type LocalizedText } from '@techverse/i18n';
import { DEFAULT_NACL_RULES, type External, type Host, type NaclRule, type Route, type SgRule, type VpcNetwork } from './network';

/**
 * The two-tier VPC used by the lab and the challenge: a public subnet with a
 * web server (and, when it is placed correctly, the NAT gateway) and a private
 * app subnet whose instances need to download updates.
 */
export const ID = {
  vpc: 'vpc-0e4b7a19c2d35f816',
  igw: 'igw-0d3b6a9c2e5f81470',
  nat: 'nat-0b5e8d1c4a7f93620',
  natNew: 'nat-0c9e1a3b5d7f24680',
  publicSubnet: 'subnet-0a17c3e5b9d2f4061',
  appSubnet: 'subnet-08d2f4a6c1e3b5970',
  publicRtb: 'rtb-0c5a7e9b1d3f20486',
  appRtb: 'rtb-07e1c3a5f9b2d4068',
  publicAcl: 'acl-0f2b4d6a8c1e3a570',
  appAcl: 'acl-03c5e7a9b1d2f4860',
  webSg: 'sg-0a1f3c5e7b9d2f401',
  appSg: 'sg-04b2d6f8a1c3e5072',
  web: 'i-0a3c5e7f9b1d24680',
  app: 'i-06b8d0f2a4c6e8013',
} as const;

export const VPC_CIDR = '10.0.0.0/16';
export const PUBLIC_CIDR = '10.0.1.0/24';
export const APP_CIDR = '10.0.11.0/24';

export const WEB_IP = '10.0.1.10';
export const WEB_PUBLIC_IP = '198.51.100.20';
export const NAT_PUBLIC_IP = '198.51.100.30';
export const APP_IP = '10.0.11.20';
export const REPO_IP = '198.51.100.80';
export const REPO_HOST = 'packages.example.org';
export const CUSTOMER_A_IP = '192.0.2.44';
export const CUSTOMER_B_IP = '203.0.113.140';
export const SCANNER_IP = '203.0.113.66';

export type ExternalId = 'customer-a' | 'customer-b' | 'scanner' | 'repo';

const EXTERNALS: Record<ExternalId, External> = {
  'customer-a': { node: 'customer-a', ip: CUSTOMER_A_IP, listens: [], label: L('Customer A', 'Khách hàng A'), position: { x: 0, y: 0 } },
  'customer-b': { node: 'customer-b', ip: CUSTOMER_B_IP, listens: [], label: L('Customer B', 'Khách hàng B'), position: { x: 0, y: 110 } },
  scanner: { node: 'scanner', ip: SCANNER_IP, listens: [], label: L('Abusive scanner', 'Máy quét gây hại'), position: { x: 0, y: 220 } },
  repo: { node: 'repo', ip: REPO_IP, listens: [443], name: REPO_HOST, label: L('Package repository', 'Kho gói phần mềm'), position: { x: 0, y: 330 } },
};

export interface TopologyOptions {
  id: string;
  title: LocalizedText;
  publicRoutes: Route[];
  appRoutes: Route[];
  publicNacl?: NaclRule[];
  webSg: SgRule[];
  /** Where the NAT gateway lives, if there is one. */
  nat?: { subnet: 'public' | 'app'; id: string };
  appPublicIp?: string;
  externals: ExternalId[];
  lanes?: string[];
}

export const local = (): Route => ({ destination: VPC_CIDR, target: 'local' });

export function twoTierVpc(options: TopologyOptions): VpcNetwork {
  const hosts: Host[] = [
    {
      node: 'web',
      kind: 'instance',
      resource: ID.web,
      ip: WEB_IP,
      subnet: ID.publicSubnet,
      publicIp: WEB_PUBLIC_IP,
      sg: { id: ID.webSg, name: 'web-sg', inbound: options.webSg },
      listens: [443, 22],
      label: L('Web server', 'Máy chủ web'),
      position: { x: 680, y: 30 },
    },
    {
      node: 'app',
      kind: 'instance',
      resource: ID.app,
      ip: APP_IP,
      subnet: ID.appSubnet,
      ...(options.appPublicIp ? { publicIp: options.appPublicIp } : {}),
      sg: { id: ID.appSg, name: 'app-sg', inbound: [{ ports: { from: 8080, to: 8080 }, source: PUBLIC_CIDR }] },
      listens: [8080],
      label: L('App instance', 'Instance ứng dụng'),
      position: { x: 680, y: 320 },
    },
  ];
  if (options.nat) {
    const inPublic = options.nat.subnet === 'public';
    hosts.push({
      node: 'nat',
      kind: 'nat',
      resource: options.nat.id,
      ip: inPublic ? '10.0.1.30' : '10.0.11.200',
      subnet: inPublic ? ID.publicSubnet : ID.appSubnet,
      publicIp: NAT_PUBLIC_IP,
      listens: [],
      label: same('NAT gateway'),
      position: { x: 680, y: inPublic ? 150 : 220 },
    });
  }
  return {
    id: options.id,
    title: options.title,
    vpcId: ID.vpc,
    cidr: VPC_CIDR,
    igw: ID.igw,
    subnets: [
      { id: ID.publicSubnet, name: 'public', cidr: PUBLIC_CIDR, routeTable: ID.publicRtb, routes: options.publicRoutes, nacl: { id: ID.publicAcl, rules: options.publicNacl ?? DEFAULT_NACL_RULES } },
      { id: ID.appSubnet, name: 'app', cidr: APP_CIDR, routeTable: ID.appRtb, routes: options.appRoutes, nacl: { id: ID.appAcl, rules: DEFAULT_NACL_RULES } },
    ],
    hosts,
    externals: options.externals.map((id) => EXTERNALS[id]),
    ...(options.lanes ? { lanes: options.lanes } : {}),
  };
}
