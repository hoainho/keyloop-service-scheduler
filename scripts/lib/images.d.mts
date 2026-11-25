export interface ResolvedImage {
  mode: 'official' | 'alternate-pg16';
  image: string;
  ryukDisabled: boolean;
}
export const ALTERNATE_HEADER: string;
export const OFFICIAL_HEADER: string;
export function resolveImage(env: Record<string, string | undefined>): ResolvedImage;
export function describeImageMode(env: Record<string, string | undefined>): string;
