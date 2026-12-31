import { makeSourceControlDefinitionRegistry } from "@456code/source-control-core/shared/definition";
import * as GitHub from "@456code/source-control-github/shared/definition";

export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry([
  GitHub.definition,
]);
