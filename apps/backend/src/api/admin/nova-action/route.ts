import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import {
  classifyNovaStatus,
  createNovaConsignment,
  deleteNovaConsignment,
  getNovaBarcode,
  getNovaMovements,
  getNovaTrackingUrl,
  syncNovaOrdersStatus,
  testNovaConnection,
} from "../../../utils/nova-cargo"
import { buildNovaConsignmentFromOrder } from "../../../subscribers/nova-cargo-notifier"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (req.query.test === "1" || req.query.test === "true") {
    const testResult = await testNovaConnection()
    return res.status(testResult.success ? 200 : 400).json(testResult)
  }

  // Bulk live sync for all active Nova Kargo orders
  if (req.query.sync === "1" || req.query.sync === "true") {
    try {
      const syncRes = await syncNovaOrdersStatus(req.scope)
      return res.json(syncRes)
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || "Kargo senkronizasyon hatası",
      })
    }
  }

  // Single order live movement sync + timeline return
  const syncOrderId = req.query.sync_order_id as string
  if (syncOrderId) {
    try {
      const query = req.scope.resolve("query")
      const orderModuleService = req.scope.resolve(Modules.ORDER)
      const { data: orders } = await query.graph({
        entity: "order",
        fields: ["id", "display_id", "metadata"],
        filters: { id: syncOrderId },
      })
      const order = orders?.[0]
      if (!order) {
        return res.status(404).json({ success: false, error: "Sipariş bulunamadı" })
      }
      const m = order.metadata || {}
      const bc = String(m.nova_barcode || m.carrier_barcode || "").trim()
      if (!bc) {
        return res.status(400).json({ success: false, error: "Bu siparişe ait Nova Kargo barkodu yok." })
      }

      const movRes = await getNovaMovements(bc)
      if (!movRes.success || !movRes.data) {
        return res.json({
          success: true,
          pending: true,
          message: movRes.error || "Gönderi henüz kargo şubesi tarafından fiziki kabul edilmedi.",
          movements: Array.isArray(m.nova_movements) ? m.nova_movements : [],
        })
      }

      const d = movRes.data
      const classified = classifyNovaStatus(
        d.statu_no,
        d.durum,
        d.sonuc_durum || d.sonuc_aciklama
      )

      const nextMeta: Record<string, any> = {
        ...m,
        delivery_status: classified.delivery_status,
        nova_status_code: classified.statusCode,
        nova_status_label: classified.label,
        nova_cargo_phase: classified.phase,
        nova_sonuc: d.sonuc_durum || d.sonuc_aciklama || "",
        nova_sube: d.varis_subesi || "",
        nova_last_movement_at: d.sonuc_tarihi || d.kabul_tarihi || "",
        nova_tracking_url: d.url || getNovaTrackingUrl(bc),
        nova_movements: Array.isArray(d.hareketler) ? d.hareketler : [],
        nova_last_sync: new Date().toISOString(),
      }

      await orderModuleService.updateOrders(syncOrderId, { metadata: nextMeta })

      return res.json({
        success: true,
        delivery_status: classified.delivery_status,
        phase: classified.phase,
        status_code: classified.statusCode,
        status_label: classified.label,
        sube: d.varis_subesi || "",
        sonuc: d.sonuc_durum || d.sonuc_aciklama || "",
        tracking_url: nextMeta.nova_tracking_url,
        movements: nextMeta.nova_movements,
      })
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Hareket sorgulama hatası" })
    }
  }

  const trackBarcode = req.query.track as string
  if (trackBarcode) {
    const movRes = await getNovaMovements(trackBarcode)
    return res.status(movRes.success ? 200 : 400).json(movRes)
  }

  const barcode = req.query.barcode as string
  if (!barcode) {
    return res.status(400).json({ success: false, error: "barcode veya track parametresi zorunludur" })
  }

  const extParam = String(req.query.ext || "pdf").toLowerCase()
  const ext = (extParam === "png" || extParam === "zpl" ? extParam : "pdf") as "pdf" | "png" | "zpl"

  const barcodeData = await getNovaBarcode(barcode, ext)
  if (barcodeData?.barcode) {
    return res.json({
      success: true,
      base64: barcodeData.barcode,
      ext: barcodeData.ext,
      code: barcodeData.code,
      barcode_type: barcodeData.barcode_type,
    })
  }

  return res.status(404).json({
    success: false,
    error: "Barkod çıktısı alınamadı veya API hatası oluştu.",
  })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { order_id, branch_code } = (req.body || {}) as {
    order_id?: string
    branch_code?: string
  }
  if (!order_id) {
    return res.status(400).json({ success: false, error: "order_id zorunludur" })
  }

  const query = req.scope.resolve("query")
  const orderModuleService = req.scope.resolve(Modules.ORDER)

  try {
    const { data: orders } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "display_id",
        "total",
        "shipping_total",
        "discount_total",
        "summary.*",
        "metadata",
        "shipping_address.*",
        "shipping_methods.*",
        "customer.*",
        "items.title",
        "items.quantity",
        "items.unit_price",
        "items.discount_total",
        "items.metadata",
      ],
      filters: { id: order_id },
    })

    const order = orders?.[0]
    if (!order) {
      return res.status(404).json({ success: false, error: "Sipariş bulunamadı" })
    }

    const metadata = order.metadata || {}
    if (metadata.nova_barcode) {
      return res.json({
        success: true,
        already_sent: true,
        barcode: metadata.nova_barcode,
        record_id: metadata.nova_record_id,
        tracking_url:
          metadata.nova_tracking_url ||
          getNovaTrackingUrl(String(metadata.nova_barcode)),
      })
    }

    const consignmentData = buildNovaConsignmentFromOrder(order)
    if (branch_code) {
      consignmentData.branch_code = branch_code
    }

    const result = await createNovaConsignment(consignmentData)

    if (result.success && result.barcode) {
      const trackingUrl = result.tracking_url || getNovaTrackingUrl(result.barcode)
      await orderModuleService.updateOrders(order_id, {
        metadata: {
          ...metadata,
          selected_carrier: "kargonova",
          delivery_status: "kargolanan",
          nova_barcode: result.barcode,
          nova_record_id: result.record_id,
          nova_tracking_url: trackingUrl,
          nova_error: null,
          carrier_barcode: result.barcode,
          carrier_name: "Nova Kargo",
        },
      })

      return res.json({
        success: true,
        barcode: result.barcode,
        record_id: result.record_id,
        tracking_url: trackingUrl,
      })
    }

    await orderModuleService.updateOrders(order_id, {
      metadata: {
        ...metadata,
        nova_error: result.error || "Nova Kargo API hatası",
      },
    })

    return res.status(400).json({
      success: false,
      error: result.error || "Nova Kargo gönderisi oluşturulamadı",
      code: result.code,
    })
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Beklenmeyen sunucu hatası",
    })
  }
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const barcode = (req.query.barcode || (req.body as any)?.barcode) as string
  if (!barcode) {
    return res.status(400).json({ success: false, error: "barcode parametresi zorunludur" })
  }

  const result = await deleteNovaConsignment(barcode)
  return res.status(result.success ? 200 : 400).json(result)
}
