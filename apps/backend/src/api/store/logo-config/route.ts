import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import fs from "fs"
import path from "path"
import { defaultLogoConfig, readLogoConfig } from "../../admin/logo-config/route"

const configFilePath = path.join(process.cwd(), "uploads", "logo-config.json")

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    let config: Record<string, any> = readLogoConfig()
    if (!fs.existsSync(configFilePath) && req.scope) {
      try {
        const storeModule = req.scope.resolve(Modules.STORE)
        const stores = await storeModule.listStores({}, { select: ["id", "metadata"] })
        const saved = stores[0]?.metadata?.logo_config
        if (saved && typeof saved === "object") {
          config = { ...defaultLogoConfig, ...saved }
          const uploadsDir = path.dirname(configFilePath)
          if (!fs.existsSync(uploadsDir)) {
            fs.mkdirSync(uploadsDir, { recursive: true })
          }
          fs.writeFileSync(configFilePath, JSON.stringify(config, null, 2))
        }
      } catch {}
    }
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate")
    res.json({ config })
  } catch (error: any) {
    res.status(500).json({ message: "Failed to read logo config", error: error.message })
  }
}
