export function buildWebSocketUrl(locationLike: Pick<Location, 'protocol'|'hostname'|'port'>): string {
  const protocol = locationLike.protocol === 'https:' ? 'wss:' : 'ws:';
  if (locationLike.port === '5173') return `${protocol}//${locationLike.hostname}:8080/ws`;
  return `${protocol}//${locationLike.hostname}${locationLike.port ? `:${locationLike.port}`:''}/ws`;
}
