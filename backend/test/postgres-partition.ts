import { once } from 'node:events';
import { createConnection, createServer, type Socket } from 'node:net';

type Drop = 'none' | 'to-database' | 'from-database' | 'both';

/** Drops traffic at a loopback TCP relay without sending either peer FIN or RST. */
export async function postgresPartition(databaseUrl: string) {
  const target = new URL(databaseUrl);
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
    !target.pathname.endsWith('_test')
  ) {
    throw new Error(
      'The fault relay requires a disposable loopback test database',
    );
  }
  const peers = new Set<Socket>();
  const dropped = { requests: 0, responses: 0 };
  let mode: Drop = 'none';
  const server = createServer((client) => {
    const upstream = createConnection({
      host: target.hostname.replace(/^\[|\]$/g, ''),
      port: Number(target.port || 5432),
    });
    peers.add(client);
    peers.add(upstream);
    const relay = (
      from: Socket,
      to: Socket,
      direction: 'to-database' | 'from-database',
    ) => {
      from.on('data', (data: Buffer) => {
        if (mode === direction || mode === 'both') {
          const counter =
            direction === 'to-database' ? 'requests' : 'responses';
          dropped[counter] += data.length;
        } else if (!to.destroyed) {
          to.write(data);
        }
      });
      from.on('error', () => from.destroy());
      from.on('close', () => {
        peers.delete(from);
        to.destroy();
      });
    };
    relay(client, upstream, 'to-database');
    relay(upstream, client, 'from-database');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected a TCP relay port');
  const upstreamUrl = new URL(target);
  upstreamUrl.hostname = '127.0.0.1';
  upstreamUrl.port = String(address.port);
  return {
    url: upstreamUrl.toString(),
    dropped,
    setMode: (value: Drop) => {
      mode = value;
    },
    connections: () => peers.size / 2,
    async close() {
      const closed = once(server, 'close');
      server.close();
      peers.forEach((socket) => socket.destroy());
      await closed;
    },
  };
}
