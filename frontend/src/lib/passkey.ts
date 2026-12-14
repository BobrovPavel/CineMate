/** Passkey (WebAuthn) helpers: the server speaks base64url JSON, the browser wants buffers. */

type Json = Record<string, unknown>;

/** Whether the browser can create and use passkeys; the buttons stay hidden otherwise. */
export function supportsPasskeys(scope: { PublicKeyCredential?: unknown } | undefined): boolean {
  return !!scope && typeof scope.PublicKeyCredential === "function";
}

export function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type Descriptor = { id: string } & Json;

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return (list as Descriptor[]).map((item) => ({
    ...item,
    id: base64UrlToBytes(item.id),
  })) as unknown as PublicKeyCredentialDescriptor[];
}

/** Options from `/api/passkey/register/options` as `navigator.credentials.create` wants them. */
export function creationOptions(json: Json): PublicKeyCredentialCreationOptions {
  const user = json.user as { id: string } & Json;
  return {
    ...json,
    challenge: base64UrlToBytes(json.challenge as string),
    user: { ...user, id: base64UrlToBytes(user.id) },
    excludeCredentials: descriptors(json.excludeCredentials),
  } as unknown as PublicKeyCredentialCreationOptions;
}

/** Options from `/api/passkey/login/options` as `navigator.credentials.get` wants them. */
export function requestOptions(json: Json): PublicKeyCredentialRequestOptions {
  return {
    ...json,
    challenge: base64UrlToBytes(json.challenge as string),
    allowCredentials: descriptors(json.allowCredentials),
  } as unknown as PublicKeyCredentialRequestOptions;
}

type Created = {
  id: string;
  rawId: ArrayBuffer;
  type: string;
  response: { clientDataJSON: ArrayBuffer; attestationObject: ArrayBuffer };
};

type Asserted = {
  id: string;
  rawId: ArrayBuffer;
  type: string;
  response: {
    clientDataJSON: ArrayBuffer;
    authenticatorData: ArrayBuffer;
    signature: ArrayBuffer;
    userHandle: ArrayBuffer | null;
  };
};

/** The new passkey as the JSON the server checks. */
export function registrationToJson(credential: Created): Json {
  return {
    id: credential.id,
    rawId: bytesToBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bytesToBase64Url(credential.response.clientDataJSON),
      attestationObject: bytesToBase64Url(credential.response.attestationObject),
    },
  };
}

/** The signed answer as the JSON the server checks. */
export function authenticationToJson(credential: Asserted): Json {
  const { response } = credential;
  return {
    id: credential.id,
    rawId: bytesToBase64Url(credential.rawId),
    type: credential.type,
    response: {
      clientDataJSON: bytesToBase64Url(response.clientDataJSON),
      authenticatorData: bytesToBase64Url(response.authenticatorData),
      signature: bytesToBase64Url(response.signature),
      ...(response.userHandle ? { userHandle: bytesToBase64Url(response.userHandle) } : {}),
    },
  };
}

export type PasskeyFailure = "cancelled" | "rejected" | "error";

/** What to tell the person: they closed the system prompt, the server refused, or other. */
export function passkeyFailure(error: unknown, status?: number | null): PasskeyFailure {
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError")) {
    return "cancelled";
  }
  if (status === 400 || status === 401) return "rejected";
  return "error";
}
