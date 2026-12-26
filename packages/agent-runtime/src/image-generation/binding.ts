import type { ImageApi, ImageModel, Models } from "@earendil-works/pi-ai";
import * as openrouterChatImages from "@earendil-works/pi-ai/api/openrouter-chat-images";
import * as openrouterImages from "@earendil-works/pi-ai/api/openrouter-images";
import { createAccountModels, type RuntimeProviderConfig } from "../provider-binding.js";
import { CODEX_IMAGE_VENDOR_KEY, type ImageProviderProtocol } from "@xueer/shared";
import {
  OPENAI_IMAGES_API,
  codexImagesBaseUrl,
  openAIImagesAdapter,
  type ImageRequestTransport,
} from "./openai-images.js";
import { imageError, type ImageDownloadOptions } from "./download.js";

export type ImageEndpoint = {
  baseUrl: string;
  modelId: string;
  apiKey?: string;
  headers?: Record<string, string>;
  providerId?: string;
  vendorKey?: string;
  authKind?: string;
  /** Wire protocol of a standalone image provider; absent keeps the legacy chat-provider rules. */
  protocol?: ImageProviderProtocol;
  resolveAuth?: RuntimeProviderConfig["resolveAuth"];
  /** Effective typed model from the host's shared Pi account registry. */
  nativeModel?: ImageModel<ImageApi>;
};
export type ImageBinding = { models: Models; model: ImageModel<ImageApi>; accountId?: string };

/** Map a standalone image provider protocol to the adapter transport it speaks. */
function imageTransport(
  protocol: ImageProviderProtocol | undefined,
  codexImages: boolean,
): ImageRequestTransport {
  if (codexImages) return "codex-json";
  if (protocol === "openai-images-json") return "json-refs";
  if (protocol === "siliconflow-images") return "siliconflow";
  return "multipart";
}

/**
 * Whether this endpoint is a signed-in Codex (ChatGPT) account.
 *
 * Such an account serves image generation and editing on the vendor's Codex
 * routes with the same OAuth access token its chat traffic uses. Its image
 * models live outside the shared model catalog, so the catalog is not consulted
 * and the OpenAI Images wire format is used on both routes.
 */
function isCodexImageEndpoint(endpoint: ImageEndpoint): boolean {
  return endpoint.authKind === "oauth" &&
    endpoint.vendorKey?.trim() === CODEX_IMAGE_VENDOR_KEY;
}

const OPENROUTER_IMAGES_API = "openrouter-images";
const OPENROUTER_CHAT_IMAGES_API = "openrouter-chat-images";

function isOpenRouterImageApi(api: string | undefined): api is typeof OPENROUTER_IMAGES_API | typeof OPENROUTER_CHAT_IMAGES_API {
  return api === OPENROUTER_IMAGES_API || api === OPENROUTER_CHAT_IMAGES_API;
}

/** An explicitly marked legacy image binding is an operation override, not chat capability inference. */
export function createImageBinding(endpoint: ImageEndpoint, downloads: ImageDownloadOptions = {}): ImageBinding {
  const providerId = endpoint.vendorKey?.trim() || endpoint.providerId || "xueer-images";
  const codexImages = isCodexImageEndpoint(endpoint);
  // A standalone image provider names its own wire protocol; the shared chat
  // catalog only describes the legacy chat-provider binding.
  const protocol = endpoint.protocol;
  const known = codexImages || protocol ? undefined : endpoint.nativeModel;
  if (
    known &&
    (known.type !== "image" ||
      known.id !== endpoint.modelId ||
      (!isOpenRouterImageApi(known.api) && known.api !== OPENAI_IMAGES_API))
  )
    throw imageError("IMAGE_MODEL_UNAVAILABLE");
  // Pi 1.12 split OpenRouter image models into the chat-completions API
  // (`openrouter-chat-images`) and the newer `POST /images` API
  // (`openrouter-images`). Preserve the catalog model's own API; custom
  // OpenRouter models without a catalog entry keep the legacy chat wire shape.
  const nativeApi = protocol
    ? undefined
    : known
      ? (isOpenRouterImageApi(known.api) ? known.api : undefined)
      : providerId === "openrouter"
        ? OPENROUTER_CHAT_IMAGES_API
        : undefined;
  // OAuth must have an actual image operation, not an invented entitlement:
  // OpenRouter's native ones, or the Codex routes behind the account's token.
  const oauthImageApi = codexImages
    ? !!endpoint.resolveAuth
    : known !== undefined && isOpenRouterImageApi(known.api) && !!endpoint.resolveAuth;
  if (endpoint.authKind === "oauth" && !oauthImageApi)
    throw imageError("IMAGE_AUTH_UNSUPPORTED");
  const modelApi = nativeApi ?? OPENAI_IMAGES_API;
  const model: ImageModel<ImageApi> = {
    ...(known ?? {
      type: "image", name: endpoint.modelId, input: ["text", "image"], output: ["image", "text"],
      // NaN denotes unavailable prices; never expose a fabricated zero cost.
      cost: { input: NaN, output: NaN, cacheRead: NaN, cacheWrite: NaN },
    }),
    id: endpoint.modelId, provider: providerId,
    api: modelApi,
    baseUrl: codexImages ? codexImagesBaseUrl(endpoint.baseUrl) : endpoint.baseUrl,
    headers: endpoint.headers,
  };
  const models = createAccountModels({
    id: endpoint.providerId ?? providerId, vendorKey: endpoint.vendorKey,
    name: providerId, modelId: model.id, baseUrl: model.baseUrl,
    apiKey: endpoint.apiKey ?? "", authKind: endpoint.authKind ?? (endpoint.apiKey ? "api_key" : "none"),
    resolveAuth: endpoint.resolveAuth, supportsReasoning: false, supportedThinkingLevels: [],
  }, {
    models: [model],
    images: {
      [model.api]: nativeApi === OPENROUTER_IMAGES_API
        ? openrouterImages
        : nativeApi === OPENROUTER_CHAT_IMAGES_API
          ? openrouterChatImages
          : openAIImagesAdapter(downloads, imageTransport(protocol, codexImages)),
    },
  });
  return { models, model, accountId: endpoint.providerId };
}
