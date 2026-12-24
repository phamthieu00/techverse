import { L, same } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';
import { apply, emptyState, lineageOf, newCloud, plan, type Attrs, type Cloud, type Config, type ResourceBlock, type StateFile } from './terraform';

/**
 * The shop's production root module, `envs/prod`, that every Terraform Hall
 * unit works on: one web server behind its security group, in eu-central-1,
 * with state in S3.
 */

export const VPC = 'vpc-0c3f9a7e21b4d5f60';
export const SUBNET = 'subnet-07e1d2c3b4a59f681';
export const STATE_BUCKET = 'shop-tfstate';
export const STATE_KEY = 'prod/terraform.tfstate';
export const PROVIDER = 'registry.terraform.io/hashicorp/aws v5.100.0';

/** Ubuntu 24.04 images: the one running today and November's refresh. */
export const AMI_OLD = 'ami-0a7d2f3c5e1b94d60';
export const AMI_NEW = 'ami-0e5b8c41f9d27a3b1';

export const WEB_SG: ResourceBlock = {
  address: 'aws_security_group.web',
  attrs: { name: 'shop-web', description: 'web tier', vpc_id: VPC },
};

export function webInstance(overrides: Attrs = {}): ResourceBlock {
  return {
    address: 'aws_instance.web',
    attrs: { ami: AMI_OLD, instance_type: 't3.medium', subnet_id: SUBNET, vpc_security_group_ids: ['${aws_security_group.web.id}'], ...overrides },
  };
}

export const WEB_CONFIG: Config = { resources: [WEB_SG, webInstance()] };

/** Applies a configuration to an empty account, then pretends `serial` writes have happened since. */
export function provision(config: Config, serial: number, seed: string): { cloud: Cloud; state: StateFile } {
  const cloud = newCloud();
  const result = apply(plan(config, emptyState(lineageOf(seed)), cloud), cloud);
  return { cloud, state: { ...result.state, serial } };
}

/** What the command printed, one row per line. */
export function terminalPanel(nodeId: string, command: string, lines: string[], id = 'terminal'): StatePanel {
  const rows = lines.length === 0 || lines.every((line) => line.trim() === '') ? ['(no output)'] : lines;
  return { id, nodeId, title: L('Terminal', 'Terminal'), columns: [`$ ${command}`], rows: rows.map((line) => [line === '' ? ' ' : line]) };
}

/** A file, one row per line. */
export function filePanel(nodeId: string, name: string, lines: string[], id = 'file'): StatePanel {
  return { id, nodeId, title: same(name), columns: [name], rows: lines.map((line) => [line === '' ? ' ' : line]) };
}

/** HCL for root-module resource blocks, the way `terraform fmt` aligns it. */
export function hcl(blocks: ResourceBlock[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    const parts = block.address.split('.');
    const type = parts[parts.length - 2] ?? '';
    const name = parts[parts.length - 1] ?? '';
    if (out.length > 0) out.push('');
    out.push(`resource "${type}" "${name}" {`);
    const width = Math.max(...Object.keys(block.attrs).map((key) => key.length));
    for (const [key, value] of Object.entries(block.attrs)) out.push(`  ${key.padEnd(width)} = ${hclValue(value)}`);
    const lifecycle: string[] = [];
    if (block.lifecycle?.createBeforeDestroy) lifecycle.push('    create_before_destroy = true');
    if (block.lifecycle?.preventDestroy) lifecycle.push('    prevent_destroy = true');
    if (lifecycle.length > 0) out.push('', '  lifecycle {', ...lifecycle, '  }');
    out.push('}');
  }
  return out;
}

export function hclValue(value: Attrs[string]): string {
  const one = (v: string | number | boolean) => {
    if (typeof v !== 'string') return String(v);
    const ref = /^\$\{(.+)\}$/.exec(v);
    return ref ? (ref[1] ?? '') : JSON.stringify(v);
  };
  return Array.isArray(value) ? `[${value.map(one).join(', ')}]` : one(value);
}

/** The `terraform.tfstate` an S3 backend stores, cut down to what the lessons look at. */
export function stateJson(state: StateFile): string[] {
  const lines = ['{', '  "version": 4,', `  "terraform_version": "${state.terraform_version}",`, `  "serial": ${state.serial},`, `  "lineage": "${state.lineage}",`, '  "resources": ['];
  state.resources.forEach((r, index) => {
    const parts = r.address.split('.');
    const module = parts[0] === 'module' ? `"module": "module.${parts[1] ?? ''}", ` : '';
    lines.push(`    { ${module}"type": "${r.type}", "name": "${parts[parts.length - 1] ?? ''}", "attributes": { "id": "${r.id}", … } }${index < state.resources.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]', '}');
  return lines;
}
