import { createServer } from 'vite';

// Own the server in this process so teardown closes the listener and SSE sessions
// directly, without having to terminate an intermediate shell and package manager.
export default async function startTestServer() {
  const server = await createServer({
    root: import.meta.dirname,
    server: { host: '127.0.0.1', port: 4173, strictPort: true },
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }
  return async () => { await server.close(); };
}
