export const canonicalOrigin: string;
export const iconLinks: string;
export function jsonLd(data: Record<string, unknown>): string;
export function siteSchema(base: string): Record<string, unknown>;
export function breadcrumbs(base: string, ...items: [name: string, route: string][]): Record<string, unknown>;
export function freshness(date?: string | null): string;
export function sitemapXml(base: string, entries: [route: string, date?: string][]): string;
