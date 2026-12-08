import { api } from './client';
import type { HealthDepsOut, HealthOut } from '../types';

export function getHealth(): Promise<HealthOut> {
  return api<HealthOut>('/health');
}

export function getHealthDeps(): Promise<HealthDepsOut> {
  return api<HealthDepsOut>('/health/deps');
}
