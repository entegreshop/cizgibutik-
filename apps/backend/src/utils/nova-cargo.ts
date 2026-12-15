import { readConfig } from "../api/admin/shipping-settings/route"

const BASE_URL = "https://webpostman.novakargo.com/restapi/client"
const TRACKING_BASE_URL = "https://webpostman.novakargo.com/tracking"

// Nova Kargo (Webpostman) firewall blocks requests without a browser-like User-Agent (API Doc p.39)
const NOVA_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

export const NOVA_STATUS_LABELS: Record<string, string> = {
  "00": "Kabul Bekliyor",
  "01": "Kabul Edildi",
  "10": "Teslim Edildi",
  "20": "İade - İade Süreci Başlatıldı",
  "21": "İade - Göndericiye İade Edildi",
  "22": "İade - Kurye İade Sürecini Başlattı",
  "23": "İade - İade Çıkış Şubesine Ulaştı",
  "24": "İade - Şubeden İade Süreci Başlatıldı",
  "30": "Teslim Edilemedi - Tekrar Dağıtım Planlamasında",
  "40": "Transfer Sürecinde",
  "41": "Teslimat Şubesinde",
  "42": "Kurye Dağıtımda",
  "50": "Teslim Edilemedi",
  "60": "Teslim Edilemedi - Teslimat Şubesinde",
}

export type NovaCargoPhase = "kargoda" | "dagitimda" | "teslim" | "sorunlu" | "iade"

export function classifyNovaStatus(
  statuNo?: string | number | null,
  durum?: string | number | null,
  sonuc?: string | null
): {
  delivery_status: "kargolanan" | "teslim_edilen" | "iade_edilen" | "sorunlu"
  phase: NovaCargoPhase
  label: string
  statusCode: string
} {
  const code = String(statuNo ?? "").trim().padStart(2, "0")
  const durumStr = String(durum ?? "").trim()
  const sonucUpper = String(sonuc ?? "").toLocaleUpperCase("tr-TR")

  // 10 => Teslim Edildi
  if (code === "10" || durumStr === "1" || sonucUpper === "TESLİM" || sonucUpper === "TESLIM") {
    return {
      delivery_status: "teslim_edilen",
      phase: "teslim",
      label: NOVA_STATUS_LABELS[code] || "Teslim Edildi",
      statusCode: code || "10",
    }
  }

  // 20-24 => İade
  if (["20", "21", "22", "23", "24"].includes(code) || durumStr === "2" || sonucUpper.includes("İADE") || sonucUpper.includes("IADE")) {
    return {
      delivery_status: "iade_edilen",
      phase: "iade",
      label: NOVA_STATUS_LABELS[code] || "İade Sürecinde",
      statusCode: code || "20",
    }
  }

  // 30, 50, 60 => Sorunlu / Teslim Edilemedi
  if (["30", "50", "60"].includes(code) || ["3", "5", "6"].includes(durumStr) || sonucUpper.includes("EDİLEMEDİ") || sonucUpper.includes("EDILEMEDI")) {
    return {
      delivery_status: "sorunlu",
      phase: "sorunlu",
      label: NOVA_STATUS_LABELS[code] || "Sorunlu / Teslim Edilemedi",
      statusCode: code || "50",
    }
  }

  // 42 => Kurye Dağıtımda
  if (code === "42") {
    return {
      delivery_status: "kargolanan",
      phase: "dagitimda",
      label: "Kurye Dağıtımda",
      statusCode: "42",
    }
  }

  // 00, 01, 40, 41 => Kargoda / Transfer / Şubede
  return {
    delivery_status: "kargolanan",
    phase: "kargoda",
    label: NOVA_STATUS_LABELS[code] || (sonuc ? String(sonuc) : "Kargoda"),
    statusCode: code || "00",
  }
}

export interface NovaConsignmentData {
  customer: string
  customer_code?: string
  province_name: string
  county_name: string
  district?: string
  address: string
  telephone: string
  branch_code?: string
  start_branch?: string
  quantity: number
  consignment_type_id: number // 1: Koli, 2: Paket, 3: Dosya, 4: A4 Zarf ...
  amount_type_id: number // 2: Alıcı Ödemeli, 3: Peşin Ödeme (amount varsa Kapıda Nakit), 6: Kapıda Kredi Kartı
  amount?: string // Kuruş değeri "#.00" olarak gönderilmelidir
  add_service_type_id?: number
  distribution_type_id: number // 1: Ertesi Gün Teslimat, 2: Aynı Gün Teslimat
  order_number: string
  output_number?: string
  seller?: string
  summary?: string
  sender_note?: string
  currency_name?: string
  weight?: number | string // "#.00" Kg
  total_weight?: number | string // "#.00" Kg
  total_bulk?: number | string // "#.00" Desi (Zorunlu - Hata 113)
  barcode?: string
  send_sms?: 0 | 1
}

export interface ResolvedNovaConfig {
  apiAuthorization: string
  apiFrom: string
  branchCode: string
  carrierKey: string
  carrierName: string
  active: boolean
}

function resolveNovaCarrierConfig(): ResolvedNovaConfig | null {
  const allSettings = readConfig()
  const carriers: any[] = Array.isArray(allSettings?.carriers) ? allSettings.carriers : []

  // Priority 1: Explicit "kargonova" carrier with credentials
  let carrier = carriers.find(
    (c) =>
      c?.key === "kargonova" &&
      c?.api?.apiAuthorization?.trim() &&
      c?.api?.apiFrom?.trim()
  )

  // Priority 2: Any carrier whose name mentions "nova" with credentials
  if (!carrier) {
    carrier = carriers.find(
      (c) =>
        String(c?.general?.name || "").toLowerCase().includes("nova") &&
        c?.api?.apiAuthorization?.trim() &&
        c?.api?.apiFrom?.trim()
    )
  }

  // Priority 3: "kargoist" (7 Nolu Kargo Firması - Nova Kargo IST branch) with credentials
  if (!carrier) {
    carrier = carriers.find(
      (c) =>
        (c?.key === "kargoist" || c?.id === "carrier_kargoist") &&
        c?.api?.apiAuthorization?.trim() &&
        c?.api?.apiFrom?.trim()
    )
  }

  // Priority 4: Default "kargonova" entry even if credentials missing (for clearer error message)
  if (!carrier) {
    carrier = carriers.find((c) => c?.key === "kargonova")
  }

  if (!carrier) return null

  const api = carrier.api || {}
  const general = carrier.general || {}

  return {
    apiAuthorization: String(api.apiAuthorization || "").trim(),
    apiFrom: String(api.apiFrom || "").trim(),
    branchCode: String(api.branchName || "").trim(),
    carrierKey: String(carrier.key || "kargonova"),
    carrierName: String(general.name || "KargoNOVA"),
    active: Boolean(general.active || api.apiActive || (api.apiAuthorization && api.apiFrom)),
  }
}

function buildNovaHeaders(
  cfg: ResolvedNovaConfig,
  includeFormContentType = false
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: cfg.apiAuthorization,
    From: cfg.apiFrom,
    "User-Agent": NOVA_USER_AGENT,
    Accept: "application/json",
  }
  if (includeFormContentType) {
    headers["Content-Type"] = "application/x-www-form-urlencoded"
  }
  return headers
}

function formatDecimal2(val: number | string | undefined, fallback = "1.00"): string {
  if (val === undefined || val === null || val === "") return fallback
  const num = Number(String(val).replace(",", "."))
  if (!Number.isFinite(num) || num <= 0) return fallback
  return num.toFixed(2)
}

function extractErrorMessage(result: any, httpStatus: number): string {
  if (!result) return `Nova Kargo HTTP ${httpStatus} hatası`
  if (typeof result === "string") return result
  const codePrefix = result.code ? `[Kod ${result.code}] ` : ""
  if (Array.isArray(result.result) && result.result.length > 0) {
    return `${codePrefix}${result.result.join(" | ")}`
  }
  if (result.message && typeof result.message === "string") {
    return `${codePrefix}${result.message}`
  }
  if (typeof result.result === "string" && result.result.trim()) {
    return `${codePrefix}${result.result}`
  }
  return `${codePrefix}Bilinmeyen Nova Kargo API Hatası (HTTP ${httpStatus})`
}

export function getNovaTrackingUrl(barcode: string): string {
  return `${TRACKING_BASE_URL}?har_kod=${encodeURIComponent(barcode)}`
}

export async function createNovaConsignment(data: NovaConsignmentData) {
  const cfg = resolveNovaCarrierConfig()

  if (!cfg) {
    return {
      success: false,
      error: "KargoNOVA ayarı bulunamadı. Araçlar > Kargo ve Teslimat ekranından KargoNOVA API bilgilerini kaydedin.",
    }
  }

  if (!cfg.apiAuthorization || !cfg.apiFrom) {
    return {
      success: false,
      error: "Nova Kargo API ayarları eksik (API Yetki Anahtarı veya Gönderici E-Posta/From boş).",
    }
  }

  const branchCode = (data.branch_code || cfg.branchCode || "").trim()
  if (!branchCode) {
    return {
      success: false,
      error: "Nova Kargo Şube Kodu (branch_code) eksik. Örn: IST, 101 veya 160.",
    }
  }

  const formData = new URLSearchParams()
  formData.append("customer", data.customer.trim())
  if (data.customer_code) formData.append("customer_code", data.customer_code)
  formData.append("province_name", data.province_name.trim())
  formData.append("county_name", data.county_name.trim())
  if (data.district) formData.append("district", data.district.trim())
  formData.append("address", data.address.trim())
  formData.append("telephone", (data.telephone || "").replace(/\s+/g, "").trim())
  formData.append("branch_code", branchCode)
  if (data.start_branch) formData.append("start_branch", data.start_branch)

  formData.append("quantity", String(Math.max(1, Math.round(data.quantity || 1))))
  formData.append("consignment_type_id", String(data.consignment_type_id || 2))
  formData.append("amount_type_id", String(data.amount_type_id || 3))
  formData.append("distribution_type_id", String(data.distribution_type_id || 1))

  if (data.amount && Number(data.amount) > 0) {
    formData.append("amount", formatDecimal2(data.amount, "0.00"))
  }

  if (data.add_service_type_id) {
    formData.append("add_service_type_id", String(data.add_service_type_id))
  }

  formData.append("currency_name", data.currency_name || "TL")
  formData.append("order_number", String(data.order_number))
  formData.append("output_number", String(data.output_number || data.order_number))
  formData.append("seller", data.seller || "Çizgi Butik")
  formData.append("summary", data.summary || `Sipariş #${data.order_number}`)
  if (data.sender_note) formData.append("sender_note", data.sender_note)

  const weightStr = formatDecimal2(data.weight, "1.00")
  const totalBulkStr = formatDecimal2(data.total_bulk, "1.00")
  formData.append("weight", weightStr)
  formData.append("total_weight", formatDecimal2(data.total_weight, weightStr))
  formData.append("total_bulk", totalBulkStr)

  if (data.barcode) formData.append("barcode", data.barcode)
  if (data.send_sms !== undefined) formData.append("send_sms", String(data.send_sms))

  try {
    const response = await fetch(`${BASE_URL}/consignment/add`, {
      method: "POST",
      headers: buildNovaHeaders(cfg, true),
      body: formData.toString(),
      signal: AbortSignal.timeout(15000),
    })

    const rawText = await response.text()
    let result: any = null
    try {
      result = JSON.parse(rawText)
    } catch {
      return {
        success: false,
        error: `Nova Kargo geçersiz yanıt döndü (HTTP ${response.status}): ${rawText.slice(0, 200)}`,
      }
    }

    const isSuccess =
      (result?.error === false || result?.error === "false" || result?.code === "200") &&
      (response.status === 200 || response.status === 201)

    if (isSuccess) {
      const barcode = String(result?.barcode || result?.data?.barcode || "")
      const recordId = result?.record_id ?? result?.data?.record_id
      return {
        success: true,
        barcode,
        record_id: recordId,
        tracking_url: barcode ? getNovaTrackingUrl(barcode) : undefined,
        raw: result,
      }
    }

    return {
      success: false,
      error: extractErrorMessage(result, response.status),
      code: result?.code,
      raw: result,
    }
  } catch (error: any) {
    console.error("[Nova Cargo] API Error:", error)
    return {
      success: false,
      error: error?.message || "Nova Kargo bağlantı hatası",
    }
  }
}

export async function getNovaBarcode(
  barcode: string,
  ext: "pdf" | "png" | "zpl" = "pdf"
) {
  try {
    const cfg = resolveNovaCarrierConfig()
    if (!cfg || !cfg.apiAuthorization || !cfg.apiFrom) return null

    const url = new URL(`${BASE_URL}/consignment/get_barcode`)
    url.searchParams.append("barcode", barcode)
    url.searchParams.append("ext", ext)

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: buildNovaHeaders(cfg, false),
      signal: AbortSignal.timeout(15000),
    })

    const result: any = await response.json()
    if (result?.return && Array.isArray(result.return) && result.return.length > 0) {
      const first = result.return[0]
      if (first && first.error === false && first.barcode) {
        return {
          barcode: first.barcode as string,
          ext: result.ext || ext,
          code: result.code || "base64encode",
          barcode_type: result.barcode_type,
        }
      }
    }
    return null
  } catch (error) {
    console.error("[Nova Cargo] Get Barcode Error:", error)
    return null
  }
}

export async function getNovaMovements(barcode: string) {
  try {
    const cfg = resolveNovaCarrierConfig()
    if (!cfg || !cfg.apiAuthorization || !cfg.apiFrom) {
      return { success: false, error: "Nova Kargo API ayarları eksik." }
    }

    const response = await fetch(
      `${BASE_URL}/movements/${encodeURIComponent(barcode)}`,
      {
        method: "GET",
        headers: buildNovaHeaders(cfg, false),
        signal: AbortSignal.timeout(15000),
      }
    )

    const result: any = await response.json()
    if (result && result.error === false) {
      const statuNo = String(result.statu_no || "")
      return {
        success: true,
        status_code: statuNo,
        status_label: NOVA_STATUS_LABELS[statuNo] || result.durum || "Bilinmiyor",
        tracking_url: result.url || getNovaTrackingUrl(barcode),
        data: result,
      }
    }

    return {
      success: false,
      error: extractErrorMessage(result, response.status),
    }
  } catch (error: any) {
    return { success: false, error: error?.message || "Hareket sorgulama hatası" }
  }
}

export async function deleteNovaConsignment(barcode: string) {
  try {
    const cfg = resolveNovaCarrierConfig()
    if (!cfg || !cfg.apiAuthorization || !cfg.apiFrom) {
      return { success: false, error: "Nova Kargo API ayarları eksik." }
    }

    const response = await fetch(
      `${BASE_URL}/consignment/delete/${encodeURIComponent(barcode)}`,
      {
        method: "DELETE",
        headers: buildNovaHeaders(cfg, false),
        signal: AbortSignal.timeout(15000),
      }
    )

    const result: any = await response.json()
    if (result && result.error === false) {
      return { success: true, message: result.message || "Kayıt silindi" }
    }

    return {
      success: false,
      error: extractErrorMessage(result, response.status),
    }
  } catch (error: any) {
    return { success: false, error: error?.message || "Gönderi silme hatası" }
  }
}

export async function trackNovaBulk(barcodes: string[]) {
  try {
    const cfg = resolveNovaCarrierConfig()
    if (!cfg || !cfg.apiAuthorization || !cfg.apiFrom) {
      return { success: false, error: "Nova Kargo API ayarları eksik.", data: [] as any[] }
    }

    const cleanBarcodes = barcodes.map((b) => String(b || "").trim()).filter(Boolean)
    if (cleanBarcodes.length === 0) {
      return { success: true, data: [] as any[] }
    }

    const formData = new URLSearchParams()
    formData.append("gonderino", cleanBarcodes.join(","))
    formData.append("durums", "-1")

    const response = await fetch(`${BASE_URL}/tracking`, {
      method: "POST",
      headers: buildNovaHeaders(cfg, true),
      body: formData.toString(),
      signal: AbortSignal.timeout(20000),
    })

    const rawText = await response.text()
    let result: any = null
    try {
      result = JSON.parse(rawText)
    } catch {
      return {
        success: false,
        error: `Nova Kargo tracking geçersiz yanıt (HTTP ${response.status})`,
        data: [] as any[],
      }
    }

    if (result && result.error === false && Array.isArray(result.data)) {
      return { success: true, data: result.data as any[] }
    }

    // Fallback: try `barkod` parameter if `gonderino` returned empty
    const formDataAlt = new URLSearchParams()
    formDataAlt.append("barkod", cleanBarcodes.join(","))
    formDataAlt.append("durums", "-1")

    const resAlt = await fetch(`${BASE_URL}/tracking`, {
      method: "POST",
      headers: buildNovaHeaders(cfg, true),
      body: formDataAlt.toString(),
      signal: AbortSignal.timeout(20000),
    })
    const altResult: any = await resAlt.json().catch(() => null)
    if (altResult && altResult.error === false && Array.isArray(altResult.data)) {
      return { success: true, data: altResult.data as any[] }
    }

    return {
      success: false,
      error: extractErrorMessage(result, response.status),
      data: [] as any[],
    }
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Toplu kargo hareket sorgulama hatası",
      data: [] as any[],
    }
  }
}

export async function syncNovaOrdersStatus(container: any) {
  const { Modules } = await import("@medusajs/framework/utils")
  const query = container.resolve("query")
  const orderModuleService = container.resolve(Modules.ORDER)

  const { data: allOrders } = await query.graph({
    entity: "order",
    fields: ["id", "display_id", "metadata"],
  })

  // Filter orders that have a Nova barcode and are not finally canceled
  const novaOrders = (allOrders || []).filter((o: any) => {
    const m = o?.metadata || {}
    const barcode = String(m.nova_barcode || "").trim()
    if (!barcode) return false
    if (m.delivery_status === "iptal_edilen") return false
    // Skip orders already delivered > 7 days ago to keep sync fast
    if (m.delivery_status === "teslim_edilen" && m.nova_status_code === "10") {
      return false
    }
    return true
  })

  if (novaOrders.length === 0) {
    return {
      success: true,
      checked: 0,
      updated: 0,
      summary: { teslim: 0, iade: 0, sorunlu: 0, dagitimda: 0, kargoda: 0 },
    }
  }

  // Map barcode -> order
  const barcodeToOrder = new Map<string, any>()
  for (const order of novaOrders) {
    const bc = String(order.metadata.nova_barcode).trim()
    barcodeToOrder.set(bc, order)
  }

  const allBarcodes = Array.from(barcodeToOrder.keys())
  const trackedItemsByBarcode = new Map<string, any>()

  // Query Nova bulk tracking in chunks of 50
  for (let i = 0; i < allBarcodes.length; i += 50) {
    const chunk = allBarcodes.slice(i, i + 50)
    const bulkRes = await trackNovaBulk(chunk)
    if (bulkRes.success && bulkRes.data.length > 0) {
      for (const item of bulkRes.data) {
        const keys = [item.gonderino, item.musteribarkod, item.cikisno]
          .map((k) => String(k || "").trim())
          .filter(Boolean)
        for (const k of keys) {
          if (barcodeToOrder.has(k)) {
            trackedItemsByBarcode.set(k, item)
          }
        }
      }
    }
  }

  let updated = 0
  const summary = { teslim: 0, iade: 0, sorunlu: 0, dagitimda: 0, kargoda: 0 }
  const nowIso = new Date().toISOString()

  for (const [barcode, order] of barcodeToOrder.entries()) {
    const m = order.metadata || {}
    let item = trackedItemsByBarcode.get(barcode)

    // If bulk didn't return it (e.g. newly accepted), try single movements endpoint for up to 15 orders
    if (!item && novaOrders.length <= 15) {
      const mov = await getNovaMovements(barcode)
      if (mov.success && mov.data) {
        item = {
          statu_no: mov.data.statu_no,
          durum: mov.data.durum,
          sonuc: mov.data.sonuc_durum || mov.data.sonuc_aciklama,
          sube: mov.data.varis_subesi,
          degisimTarih: mov.data.sonuc_tarihi || mov.data.kabul_tarihi,
          url: mov.data.url,
          hareketler: mov.data.hareketler,
        }
      }
    }

    if (!item) continue

    const classified = classifyNovaStatus(item.statu_no, item.durum, item.sonuc)
    summary[classified.phase] += 1

    const changed =
      m.delivery_status !== classified.delivery_status ||
      m.nova_status_code !== classified.statusCode ||
      m.nova_cargo_phase !== classified.phase ||
      m.nova_status_label !== classified.label

    if (changed || !m.nova_last_sync) {
      const nextMeta: Record<string, any> = {
        ...m,
        delivery_status: classified.delivery_status,
        nova_status_code: classified.statusCode,
        nova_status_label: classified.label,
        nova_cargo_phase: classified.phase,
        nova_sonuc: item.sonuc || m.nova_sonuc || "",
        nova_sube: item.sube || m.nova_sube || "",
        nova_last_movement_at: item.degisimTarih || m.nova_last_movement_at || "",
        nova_tracking_url: item.url || m.nova_tracking_url || getNovaTrackingUrl(barcode),
        nova_last_sync: nowIso,
      }
      if (Array.isArray(item.hareketler)) {
        nextMeta.nova_movements = item.hareketler
      }
      await orderModuleService.updateOrders(order.id, { metadata: nextMeta })
      if (changed) updated += 1
    }
  }

  return {
    success: true,
    checked: novaOrders.length,
    updated,
    summary,
  }
}

export async function testNovaConnection() {
  try {
    const cfg = resolveNovaCarrierConfig()
    if (!cfg || !cfg.apiAuthorization || !cfg.apiFrom) {
      return {
        success: false,
        error: "Nova Kargo API Yetki Anahtarı veya Gönderici E-Posta (From) eksik.",
      }
    }

    const url = new URL(`${BASE_URL}/consignments`)
    url.searchParams.append("show_page", "1")
    url.searchParams.append("p", "0")

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: buildNovaHeaders(cfg, false),
      signal: AbortSignal.timeout(15000),
    })

    const rawText = await response.text()
    let result: any = null
    try {
      result = JSON.parse(rawText)
    } catch {
      return {
        success: false,
        httpStatus: response.status,
        error: `Geçersiz yanıt (HTTP ${response.status}): ${rawText.slice(0, 160)}`,
      }
    }

    if (response.status === 401) {
      return {
        success: false,
        httpStatus: 401,
        error: "Kimlik doğrulama hatası (401). API Yetki Anahtarı veya From e-posta adresini kontrol edin.",
      }
    }

    if (response.ok && result?.error !== true) {
      return {
        success: true,
        httpStatus: response.status,
        carrierKey: cfg.carrierKey,
        branchCode: cfg.branchCode,
        message: "Nova Kargo API bağlantısı başarılı.",
      }
    }

    return {
      success: false,
      httpStatus: response.status,
      error: extractErrorMessage(result, response.status),
    }
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Nova Kargo sunucusuna bağlanılamadı.",
    }
  }
}
