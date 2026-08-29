// 三个 Durable Object 骨架（B1：仅回声占位，逻辑在 B5/B7/B10 实现）

function echo(name) {
  return (request) => new Response(
    JSON.stringify({ ok: true, do: name, path: new URL(request.url).pathname, ts: Date.now() }),
    { headers: { 'content-type': 'application/json; charset=utf-8' } }
  );
}

export class RegistryDO {
  fetch(request) { return echo('registry')(request); }
}

export class SignalDO {
  fetch(request) { return echo('signal')(request); }
}

export class RelayDO {
  fetch(request) { return echo('relay')(request); }
}
