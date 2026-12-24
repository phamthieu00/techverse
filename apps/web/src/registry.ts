import { createRegistry, type DomainManifest } from '@techverse/domain-contracts';
import { manifest as ai } from '@techverse/domain-ai';
import { manifest as backend } from '@techverse/domain-backend';
import { manifest as cloud } from '@techverse/domain-cloud';
import { manifest as data } from '@techverse/domain-data';
import { manifest as devops } from '@techverse/domain-devops';
import { manifest as hacking } from '@techverse/domain-hacking';
import { manifest as linux } from '@techverse/domain-linux';
import { manifest as networking } from '@techverse/domain-networking';
import { manifest as security } from '@techverse/domain-security';
import { createLabDriverRegistry } from '@techverse/lab-engine';
import { missions } from '@techverse/missions';

/**
 * The only place in the platform that names specific domains. Adding a
 * territory means adding its manifest here; nothing else changes.
 */
export const DOMAINS: readonly DomainManifest[] = [networking, linux, cloud, devops, security, backend, ai, data, hacking];

/** Throws at start-up if a manifest or mission breaks the contract. */
export const registry = createRegistry(DOMAINS, missions);

/** Only the in-browser simulation driver exists today; the others are declared in lab-engine. */
export const drivers = createLabDriverRegistry();
