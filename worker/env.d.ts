declare module '*/dist/server/server.mjs' {
  const server: {
    fetch(request: Request, requestContext?: unknown): Promise<Response> | Response;
  };
  export default server;
}
