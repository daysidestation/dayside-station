// A guard can refuse access, but successful requests still need an endpoint.
export function routerHandoff(_req, _res, next) {
  return next('router');
}
