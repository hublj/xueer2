import { toolResultPayload } from "./tool-presentation";

export type GeneratedImageEntry = {
  path: string;
  mimeType?: string;
  index: number;
};

/**
 * Successful images from one GenerateImages tool result. The payload may be
 * the raw `{ kind, results }` object or a `{ content, details }` envelope.
 */
export function generatedImagesFromResult(result: unknown): GeneratedImageEntry[] {
  const payload = toolResultPayload({ content: "", toolResult: result });
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (record.kind !== "generated-images" || !Array.isArray(record.results)) return [];
  return record.results.flatMap((raw, index) => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    return item.status === "succeeded" && typeof item.path === "string"
      ? [{ path: item.path, mimeType: typeof item.mimeType === "string" ? item.mimeType : undefined, index }]
      : [];
  });
}