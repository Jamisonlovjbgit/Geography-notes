export type BackendPath = "/config.json" | "/play" | "/hub";

export function backendHttpUrl(path: BackendPath, backendOrigin: string | null, appOrigin: string): string {
  return new URL(path, backendOrigin ?? appOrigin).href;
}

export function backendSocketUrl(path: Exclude<BackendPath, "/config.json">, backendOrigin: string | null, appOrigin: string): string {
  const url = new URL(backendHttpUrl(path, backendOrigin, appOrigin));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}
