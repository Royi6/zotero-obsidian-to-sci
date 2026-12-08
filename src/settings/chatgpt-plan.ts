import type { ModelPreset } from "./types";

export const CHATGPT_PLAN_ID = "zotero-chatgpt-plan";
export const CHATGPT_API = "https://api.openai.com/v1";
const AUTH = "https://auth.openai.com";
const TOKEN = AUTH + "/api/accounts/oauth/token";
const SCOPE = "chatgpt.tokens.use.direct";
const REQUEST_SCOPE =
  "openid profile email offline_access resource.invoke " + SCOPE;
const HOST_PREF = "extensions.zotero-ai-sidebar.chatgptHostID";

interface Account {
  clientId: string;
  subject: string;
  email?: string;
}
interface Session {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expires: number;
  scope: string;
}
interface Model {
  slug: string;
  displayName: string;
}
interface Profile {
  account: Account;
  session?: Session;
  models: Model[];
  selectedModel?: string;
}
interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  expires_in?: number;
}
interface Discovery {
  issuer: string;
  jwks_uri: string;
  revocation_endpoint: string;
}
interface CallbackRequest {
  method: string;
  queryString: string;
}
interface CallbackResponse {
  setStatusLine(httpVersion: string, code: number, description: string): void;
  setHeader(name: string, value: string, merge: boolean): void;
  write(body: string): void;
}
interface LoopbackServer {
  identity: {
    primaryPort: number;
    add(scheme: string, host: string, port: number): void;
  };
  start(port: number): void;
  stop(): Promise<void>;
  registerPathHandler(
    path: string,
    handler: (request: CallbackRequest, response: CallbackResponse) => void,
  ): void;
}

let profile: Profile | null = null;
let refresh: Promise<string> | null = null;
let authorization: AbortController | null = null;
let disconnecting = false;
let saving: Promise<void> = Promise.resolve();

function credentialDirectory(): string {
  return PathUtils.join(PathUtils.profileDir, "zotero-ai-sidebar-private");
}

function credentialPath(): string {
  return PathUtils.join(credentialDirectory(), "chatgpt-plan.json");
}

function saveProfile(value: Profile): Promise<void> {
  saving = saving
    .catch(() => {})
    .then(async () => {
      const dir = credentialDirectory();
      await IOUtils.makeDirectory(dir, {
        permissions: 0o700,
        ignoreExisting: true,
      });
      await IOUtils.setPermissions(dir, 0o700);
      const path = credentialPath();
      await IOUtils.writeJSON(path, value, {
        tmpPath: path + ".tmp",
        flush: true,
      });
      await IOUtils.setPermissions(path, 0o600);
      profile = value;
    });
  return saving;
}

function hasPlanScope(scope: unknown): boolean {
  return typeof scope === "string" && scope.split(/\s+/).includes(SCOPE);
}

export async function hydrateChatGPTPlan(): Promise<void> {
  if (!(await IOUtils.exists(credentialPath()))) return;
  const saved = (await IOUtils.readJSON(credentialPath())) as Profile;
  if (
    !saved.account?.clientId ||
    !saved.account.subject ||
    !Array.isArray(saved.models)
  ) {
    throw new Error("ChatGPT saved connection is invalid.");
  }
  profile = saved;
}

export function chatGPTPlanStatus() {
  return {
    connected: Boolean(profile?.session && hasPlanScope(profile.session.scope)),
    email: profile?.account.email,
  };
}

export function chatGPTPlanPreset(): ModelPreset | null {
  if (
    !profile?.session ||
    !hasPlanScope(profile.session.scope) ||
    !profile.models.length
  )
    return null;
  return {
    id: CHATGPT_PLAN_ID,
    provider: "openai",
    label: "ChatGPT",
    // Existing UI uses apiKey for a readiness check. Only the provider fetches
    // the real credential, and this virtual preset never enters preset storage.
    apiKey: "chatgpt-plan-session",
    baseUrl: CHATGPT_API,
    model: profile.selectedModel ?? profile.models[0].slug,
    models: profile.models.map((model) => model.slug),
    maxTokens: 0,
    extras: { enableRelayPromptCache: false },
  };
}

export function chatGPTPlanModelLabel(slug: string): string {
  return (
    profile?.models.find((model) => model.slug === slug)?.displayName ?? slug
  );
}

export async function selectChatGPTPlanModel(slug: string): Promise<void> {
  if (refresh) await refresh;
  await saving.catch(() => {});
  if (
    profile?.session &&
    !disconnecting &&
    !authorization &&
    profile.models.some((model) => model.slug === slug)
  ) {
    await saveProfile({ ...profile, selectedModel: slug });
  }
}

function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(
    atob(value.replace(/-/g, "+").replace(/_/g, "/")),
    (char) => char.charCodeAt(0),
  );
}

function jwtPart<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBytes(value))) as T;
}

async function openAIRequest<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  init.signal?.addEventListener("abort", abort, { once: true });
  if (init.signal?.aborted) abort();
  const timer = setTimeout(abort, 25_000);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(`OpenAI 请求失败（HTTP ${response.status}）。`);
    const text = await response.text();
    try {
      return (text ? JSON.parse(text) : undefined) as T;
    } catch {
      throw new Error("OpenAI 返回了无法读取的响应。");
    }
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", abort);
  }
}

async function discovery(signal?: AbortSignal): Promise<Discovery> {
  const data = await openAIRequest<Discovery>(
    AUTH + "/.well-known/openid-configuration",
    { signal },
  );
  if (
    data.issuer !== AUTH ||
    new URL(data.jwks_uri).origin !== AUTH ||
    new URL(data.revocation_endpoint).origin !== AUTH
  ) {
    throw new Error("OpenAI authorization metadata is invalid.");
  }
  return data;
}

async function verifyIDToken(
  token: string,
  clientId: string,
  nonce: string,
  signal: AbortSignal,
): Promise<Account> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("ChatGPT ID token is invalid.");
  const [header, payload, signature] = parts;
  const { alg, kid } = jwtPart<{ alg: string; kid: string }>(header);
  if (alg !== "RS256" || !kid)
    throw new Error("ChatGPT ID token algorithm is invalid.");
  const issuer = await discovery(signal);
  const { keys } = await openAIRequest<{
    keys: Array<{ kid?: string; kty?: string; alg?: string; use?: string }>;
  }>(issuer.jwks_uri, { signal });
  const jwk = keys.find(
    (key) =>
      key.kid === kid &&
      key.kty === "RSA" &&
      (!key.alg || key.alg === alg) &&
      (!key.use || key.use === "sig"),
  );
  if (!jwk)
    throw new Error("ChatGPT ID token verification key is unavailable.");
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeBytes(signature),
    new TextEncoder().encode(header + "." + payload),
  );
  const claims = jwtPart<{
    iss: string;
    aud: string | string[];
    azp?: string;
    exp: number;
    nonce: string;
    sub: string;
    email?: string;
  }>(payload);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !verified ||
    claims.iss !== AUTH ||
    !audience.includes(clientId) ||
    ((audience.length > 1 || claims.azp) && claims.azp !== clientId) ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= Date.now() / 1000 ||
    claims.nonce !== nonce ||
    typeof claims.sub !== "string" ||
    !claims.sub
  ) {
    throw new Error("ChatGPT ID token validation failed.");
  }
  return {
    clientId,
    subject: claims.sub,
    email: typeof claims.email === "string" ? claims.email : undefined,
  };
}

function sessionFromToken(value: TokenResponse, old?: Session): Session {
  const scope = value.scope ?? old?.scope ?? "";
  const refreshToken = value.refresh_token ?? old?.refreshToken;
  const idToken = old?.idToken ?? value.id_token;
  if (!hasPlanScope(scope)) throw new Error("尚未批准使用你的 ChatGPT 套餐。");
  if (
    !value.access_token ||
    !refreshToken ||
    !idToken ||
    !Number.isFinite(value.expires_in) ||
    value.expires_in! <= 0
  ) {
    throw new Error("OpenAI 未返回完整的授权凭据。");
  }
  return {
    accessToken: value.access_token,
    refreshToken,
    idToken,
    scope,
    expires: Date.now() + value.expires_in! * 1000,
  };
}

function formPost<T>(
  url: string,
  form: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  return openAIRequest<T>(url, {
    method: "POST",
    body: new URLSearchParams(form).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal,
  });
}

async function availableModels(
  accessToken: string,
  signal?: AbortSignal,
): Promise<Model[]> {
  const data = await openAIRequest<{
    models: Array<{ slug: string; display_name?: string; visibility?: string }>;
  }>(CHATGPT_API + "/models", {
    headers: { Authorization: "Bearer " + accessToken },
    signal,
  });
  return (data.models ?? [])
    .filter((model) => model.visibility === "list" && !!model.slug)
    .map((model) => ({
      slug: model.slug,
      displayName: model.display_name || model.slug,
    }));
}

function callbackListener(state: string, signal: AbortSignal) {
  const { HttpServer } = ChromeUtils.importESModule(
    "chrome://remote/content/server/httpd.sys.mjs",
  ) as unknown as { HttpServer: new () => LoopbackServer };
  const server = new HttpServer();
  server.start(-1);
  const port = server.identity.primaryPort;
  server.identity.add("http", "127.0.0.1", port);
  const redirect = `http://127.0.0.1:${port}/auth/callback`;
  let settled = false;
  const result = new Promise<URLSearchParams>((resolve, reject) => {
    signal.addEventListener(
      "abort",
      () => reject(new Error("ChatGPT 登录已取消或超时。")),
      { once: true },
    );
    server.registerPathHandler("/auth/callback", (req, res) => {
      const params = new URLSearchParams(req.queryString);
      const valid =
        !settled &&
        !signal.aborted &&
        req.method === "GET" &&
        params.get("state") === state;
      res.setStatusLine("1.1", valid ? 200 : 400, valid ? "OK" : "Bad Request");
      res.setHeader("Content-Type", "text/plain; charset=utf-8", false);
      res.setHeader("Cache-Control", "no-store", false);
      res.setHeader("Referrer-Policy", "no-referrer", false);
      res.write(
        valid
          ? "Return to Zotero to check the authorization result."
          : "Invalid authorization callback.",
      );
      if (!valid) return;
      settled = true;
      resolve(params);
    });
  });
  void result.catch(() => {});
  return { redirect, result, close: () => server.stop() };
}

export function cancelChatGPTSignIn(): void {
  authorization?.abort();
}

export async function connectChatGPTPlan(): Promise<void> {
  if (authorization || disconnecting)
    throw new Error("已有 ChatGPT 账号操作正在进行。");
  const controller = new AbortController();
  authorization = controller;
  const timer = setTimeout(() => controller.abort(), 180_000);
  let listener: ReturnType<typeof callbackListener> | undefined;
  try {
    if (refresh) await refresh.catch(() => {});
    await saving.catch(() => {});
    const prior = profile;
    const signal = controller.signal;
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const hostId = String(
      Zotero.Prefs.get(HOST_PREF, true) || "urn:uuid:" + crypto.randomUUID(),
    );
    Zotero.Prefs.set(HOST_PREF, hostId, true);
    listener = callbackListener(state, signal);
    const params = new URLSearchParams({
      client_id: prior?.account.clientId ?? "dynamic_agent_client",
      ...(!prior
        ? { agent_name_hint: "Zotero AI Sidebar" }
        : { prompt: "consent" }),
      ext_agent_host_id: hostId,
      redirect_uri: listener.redirect,
      response_type: "code",
      scope: REQUEST_SCOPE,
      resource: CHATGPT_API,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: base64url(new Uint8Array(digest)),
    });
    Zotero.launchURL(AUTH + "/api/accounts/authorize?" + params.toString());
    const callback = await listener.result;
    if (callback.has("error"))
      throw new Error("ChatGPT 登录或套餐授权未完成。");
    const code = callback.get("code");
    const clientId = callback.get("client_id") ?? prior?.account.clientId;
    if (
      !code ||
      !clientId ||
      clientId === "dynamic_agent_client" ||
      (prior && clientId !== prior.account.clientId)
    ) {
      throw new Error("OpenAI 返回的授权信息不完整或账号不匹配。");
    }
    const data = await formPost<TokenResponse>(
      TOKEN,
      {
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: listener.redirect,
        resource: CHATGPT_API,
      },
      signal,
    );
    const session = sessionFromToken(data);
    const account = await verifyIDToken(
      session.idToken,
      clientId,
      nonce,
      signal,
    );
    if (prior && account.subject !== prior.account.subject)
      throw new Error("请使用已连接的 ChatGPT 账号重新授权。");
    const models = await availableModels(session.accessToken, signal);
    if (!models.length) throw new Error("此 ChatGPT 账号没有可用的套餐模型。");
    signal.throwIfAborted();
    const selectedModel = models.some(
      (model) => model.slug === prior?.selectedModel,
    )
      ? prior?.selectedModel
      : models[0].slug;
    await saveProfile({ account, session, models, selectedModel });
  } finally {
    clearTimeout(timer);
    await listener?.close().catch(() => {});
    authorization = null;
  }
}

export async function getChatGPTPlanToken(): Promise<string> {
  if (
    !profile?.session ||
    !hasPlanScope(profile.session.scope) ||
    disconnecting
  )
    throw new Error("请先在 Zotero 设置中连接 ChatGPT。");
  if (profile.session.expires > Date.now() + 90_000)
    return profile.session.accessToken;
  if (refresh) return refresh;
  if (authorization) throw new Error("请先完成 ChatGPT 授权。");
  const current = profile;
  const old = profile.session;
  refresh = (async () => {
    const data = await formPost<TokenResponse>(TOKEN, {
      grant_type: "refresh_token",
      client_id: current.account.clientId,
      refresh_token: old.refreshToken,
      resource: CHATGPT_API,
    });
    const session = sessionFromToken(data, old);
    await saveProfile({ ...current, session });
    return session.accessToken;
  })();
  try {
    return await refresh;
  } finally {
    refresh = null;
  }
}

export async function disconnectChatGPTPlan(): Promise<void> {
  if (authorization || disconnecting)
    throw new Error("已有 ChatGPT 账号操作正在进行。");
  disconnecting = true;
  try {
    if (refresh) await refresh.catch(() => {});
    await saving.catch(() => {});
    const current = profile;
    if (!current?.session) return;
    let revoked = false;
    for (let attempt = 0; attempt < 2 && !revoked; attempt++) {
      try {
        const metadata = await discovery();
        await formPost(metadata.revocation_endpoint, {
          token: current.session.refreshToken,
          token_type_hint: "refresh_token",
          client_id: current.account.clientId,
        });
        revoked = true;
      } catch {
        if (attempt === 0)
          await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
    await saveProfile({
      account: current.account,
      models: [],
      selectedModel: current.selectedModel,
    });
    if (!revoked)
      throw new Error("已断开本机连接。请前往 ChatGPT 设置确认撤销授权。");
  } finally {
    disconnecting = false;
  }
}
