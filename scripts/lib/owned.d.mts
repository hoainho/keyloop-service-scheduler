export type DockerRun = (args: string[]) => string;
export type ResourceKind = 'container' | 'volume' | 'network';
export interface OwnedArgs {
  run: DockerRun;
  kind: ResourceKind;
  id: string;
  label: string;
  value: string;
}
export function removeOwned(args: OwnedArgs): 'removed' | 'skipped';
export function listOwned(args: Omit<OwnedArgs, 'id'>): string[];
export function verifiedOwned(args: Omit<OwnedArgs, 'id'>): string[];
export function sweepOwned(args: { run: DockerRun; label: string; value: string }): {
  containers: number;
  volumes: number;
  networks: number;
  skipped: number;
  leftovers: number;
};
