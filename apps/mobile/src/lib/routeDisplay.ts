/** What a route is called and how fast it was. A phone without a certificate sees the old names. */
import { t } from '../i18n/index.ts';
import { rt } from '../i18n/relay.ts';
import { isTailscaleUrl, type ActiveRoute } from './endpointRouter.ts';

export interface RouteDisplayInput {
  activeRoute: ActiveRoute;
  relay: { enrolled: boolean };
  remoteUrl: string;
  latencyMs: number | null;
  lanLatencyMs: number | null;
  remoteLatencyMs: number | null;
}

export function remoteName(remoteUrl: string): string {
  return remoteUrl === '' || isTailscaleUrl(remoteUrl) ? 'Tailscale' : rt('remoteAddress');
}

export function routeName({
  activeRoute,
  relay,
  remoteUrl,
}: Pick<RouteDisplayInput, 'activeRoute' | 'relay' | 'remoteUrl'>): string {
  if (!relay.enrolled) {
    return activeRoute === 'lan' ? t('mobile.connRouteLan') : t('mobile.connRouteRemote');
  }
  if (activeRoute === 'relay') return rt('relay');
  return activeRoute === 'lan' ? rt('home') : remoteName(remoteUrl);
}

export function routeSymbol(activeRoute: ActiveRoute): 'wifi' | 'location' | 'network' {
  return ({ lan: 'wifi', relay: 'location', remote: 'network' } as const)[activeRoute];
}

/** The relay is measured by the regular check; the others also by their own probes. */
export function routeLatency(input: RouteDisplayInput): number | null {
  const probed = { lan: input.lanLatencyMs, relay: null, remote: input.remoteLatencyMs };
  return probed[input.activeRoute] ?? input.latencyMs;
}

/** 2028/1/16 */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('/');
}
