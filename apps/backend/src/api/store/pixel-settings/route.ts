import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { readPixelConfigWithFallback, recordGaRealtimeHit } from "../../admin/pixel-settings/route"
import { recordStoreAnalyticsHit } from "../../../utils/analytics-tracker"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const config = await readPixelConfigWithFallback(req.scope)
  res.json({ config })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body || {}) as {
      client_id?: string
      device?: string
      path?: string
      referrer?: string
      utm_source?: string
      utm_medium?: string
      utm_campaign?: string
      landing_url?: string
      event?: string
    }
    recordGaRealtimeHit(body)
    await recordStoreAnalyticsHit(body)
    res.json({ ok: true })
  } catch (err) {
    res.status(200).json({ ok: false })
  }
}
