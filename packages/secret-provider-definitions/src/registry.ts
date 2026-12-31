import { makeSecretProviderDefinitionRegistry } from "@456code/secret-provider-core/shared/definition";
import * as OnePassword from "@456code/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
