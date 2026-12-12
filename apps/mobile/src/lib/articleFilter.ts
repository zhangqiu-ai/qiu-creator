type ArticleRequest = { projectId: string | null };

let pending: ArticleRequest | undefined;
let listener: ((request: ArticleRequest) => void) | undefined;

/** Send before navigating. Only the latest request matters while the list is absent. */
export function requestArticles(projectId?: string): void {
  const request = { projectId: projectId ?? null };
  if (listener) listener(request);
  else pending = request;
}

export function subscribeArticles(receive: (request: ArticleRequest) => void): () => void {
  listener = receive;
  if (pending) {
    const request = pending;
    pending = undefined;
    receive(request);
  }
  return () => {
    if (listener === receive) listener = undefined;
  };
}
