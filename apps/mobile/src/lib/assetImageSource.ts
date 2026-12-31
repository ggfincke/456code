import { assetImageCacheKey } from "@456code/client-runtime/state/asset-image-cache-key";
import type { AssetResource } from "@456code/contracts/assets";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import type { ImageSource } from "expo-image";

export function assetImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  const cacheKey = assetImageCacheKey(environmentId, resource, fileRevision);
  return cacheKey === undefined ? { uri } : { uri, cacheKey };
}
