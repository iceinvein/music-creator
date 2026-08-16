const conversationEventPath = /^\/api\/conversations\/[^/]+\/events$/;

export function shouldDisableRequestTimeout(
  method: string,
  path: string,
): boolean {
  if (method === "GET" && conversationEventPath.test(path)) return true;

  return (
    method === "POST" &&
    (path.endsWith("/install") ||
      path.endsWith("/start") ||
      path === "/api/setup/benchmark")
  );
}
