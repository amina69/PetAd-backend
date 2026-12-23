export type ProcessRole = 'api' | 'worker' | 'all';

export function readProcessRole(value = process.env.ROLE): ProcessRole {
  if (value === undefined) return 'all';
  if (value === 'api' || value === 'worker' || value === 'all') return value;
  throw new Error('ROLE must be api, worker, or all.');
}
