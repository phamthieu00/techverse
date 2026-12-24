import { blindScaler, nowhereToRun, quota, throttled } from './capacity';
import { configTypo, halfRotation, nginxConfig, staleConfig } from './config';
import { dnsEgress, expiredCertificate, ingressPort, policyLabel, selector, targetPort } from './network';
import { diskPressure, forgottenCordon, kubeletConfig, stuckDrain } from './nodes';
import { brokenDns, deadScheduler, lockedPipeline, stuckNamespace } from './platform';
import { imageTypo, livenessPath, memoryLeak, missingEnv, pullSecret, readinessPath } from './release';
import { failedBackup, lostOrders, storageClass, volumeFull } from './storage';
import type { Incident } from './types';

export * from './types';

/** Everything that can go wrong in this production, from the gentle to the nasty within each area. */
export const INCIDENTS: readonly Incident[] = [
  missingEnv, imageTypo, readinessPath, pullSecret, livenessPath, memoryLeak,
  staleConfig, configTypo, nginxConfig, halfRotation,
  selector, targetPort, ingressPort, policyLabel, dnsEgress, expiredCertificate,
  nowhereToRun, throttled, quota, blindScaler,
  storageClass, failedBackup, volumeFull, lostOrders,
  forgottenCordon, diskPressure, stuckDrain, kubeletConfig,
  lockedPipeline, stuckNamespace, brokenDns, deadScheduler,
];
