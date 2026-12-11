/** Browser origins allowed to call the API and open socket connections. */
export function getAllowedOrigins() {
  return [
    process.env.FRONTEND_URL,
    process.env.ADMIN_URL,
    ...(process.env.NODE_ENV === 'production'
      ? []
      : [
          'http://localhost:3000',
          'http://localhost:3001',
          'http://localhost:3002',
        ]),
  ].filter(Boolean) as string[];
}

/** CORS origin callback shared by HTTP and Socket.IO: unknown origins are refused without an error. */
export function corsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  callback(null, !origin || getAllowedOrigins().includes(origin));
}
