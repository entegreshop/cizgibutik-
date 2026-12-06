import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import {
  createNovaConsignment,
  deleteNovaConsignment,
  getNovaBarcode,
  getNovaMovements,
  getNovaTrackingUrl,
  testNovaConnection,
} from "../../../utils/nova-cargo"
import { buildNovaConsignmentFromOrder } from "../../../subscribers/nova-cargo-notifier"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (req.query.test === "1" || req.query.test === "true") {
    const testResult = await testNovaConnection()
    return res.status(testResult.success ? 200 : 400).json(testResult)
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
        "summary.*",
        "metadata",
        "shipping_address.*",
        "customer.*",
        "items.title",
        "items.quantity",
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
