import { ModuleProvider, Modules } from "@medusajs/framework/utils";

import ZohoMailProviderService from "./service";

export default ModuleProvider(Modules.NOTIFICATION, {
  services: [ZohoMailProviderService],
});
