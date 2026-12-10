import { AbstractAuthModuleProvider, ModuleProvider, Modules } from "@medusajs/framework/utils"

// Load the separately built, versioned connector. No network call during startup.
const connectorPath = process.env.AW_AUTH_CONNECTOR_PATH
if (!connectorPath) throw new Error("AW_AUTH_CONNECTOR_PATH is required when the customer bridge is enabled")
const { createProvider } = require(connectorPath)
export default ModuleProvider(Modules.AUTH, { services: [createProvider(AbstractAuthModuleProvider)] })
