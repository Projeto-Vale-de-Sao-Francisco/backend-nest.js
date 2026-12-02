// Fixed, reviewed demonstration identity and scope. Never accept these from a request.
export const VISITOR_ID = 4;
export const VISITOR_EMAIL = 'teste.e7a.comum.20261012.r1@example.com';
export const VISITOR_PROPERTIES = [3, 4, 5] as const;
export const VISITOR_AUDIENCE = 'sivale:visitor';
export const VISITOR_TTL_SECONDS = 900;

// Explicit allowlist: GET is not intrinsically safe (ThingSpeak has mutating GETs).
export function visitorRouteAllowed(method: string, path: string): boolean {
  if (method !== 'GET') return false;
  return [
    /^\/auth\/me\/?$/,
    /^\/propriedades(?:\/\d+)?\/?$/,
    /^\/lotes(?:\/\d+)?\/?$/,
    /^\/devices(?:\/\d+)?\/?$/,
    /^\/dashboard\/(resumo|indicadores|historico)\/?$/,
    /^\/readings(?:\/(latest|historico))?\/?$/,
    /^\/predicoes\/(janelas|talhoes|risco|fatores|modelo)\/?$/,
    /^\/predicoes\/vigor\/[^/]+\/?$/,
    /^\/culturas(?:\/\d+)?\/?$/,
    /^\/mercado\/(analytics\/serie|referencias|previsao|modelo)\/?$/,
  ].some((pattern) => pattern.test(path));
}
