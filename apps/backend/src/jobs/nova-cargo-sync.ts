import { MedusaContainer } from "@medusajs/framework/types"
import { syncNovaOrdersStatus } from "../utils/nova-cargo"

export default async function novaCargoSyncJob(container: MedusaContainer) {
  const logger = container.resolve("logger")
  try {
    const res = await syncNovaOrdersStatus(container)
    if (res.checked > 0) {
      logger.info(
        `[Nova Cargo Sync] Checked ${res.checked} orders, updated ${res.updated} (Teslim: ${res.summary.teslim}, Dağıtımda: ${res.summary.dagitimda}, Sorunlu: ${res.summary.sorunlu}, İade: ${res.summary.iade})`
      )
    }
  } catch (err: any) {
    logger.error(`[Nova Cargo Sync] Cron error: ${err?.message || err}`)
  }
}

export const config = {
  name: "nova-cargo-status-sync",
  schedule: "*/10 * * * *", // Her 10 dakikada bir otomatik kargo hareketi senkronizasyonu
}
