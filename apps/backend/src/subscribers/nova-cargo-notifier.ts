import {
  SubscriberArgs,
  SubscriberConfig,
} from "@medusajs/framework"
import { Modules } from "@medusajs/framework/utils"
import {
  createNovaConsignment,
  getNovaTrackingUrl,
  NovaConsignmentData,
} from "../utils/nova-cargo"

const TR_PROVINCES = [
  "Adana", "Adıyaman", "Afyonkarahisar", "Ağrı", "Aksaray", "Amasya", "Ankara", "Antalya",
  "Ardahan", "Artvin", "Aydın", "Balıkesir", "Bartın", "Batman", "Bayburt", "Bilecik",
  "Bingöl", "Bitlis", "Bolu", "Burdur", "Bursa", "Çanakkale", "Çankırı", "Çorum",
  "Denizli", "Diyarbakır", "Düzce", "Edirne", "Elazığ", "Erzincan", "Erzurum", "Eskişehir",
  "Gaziantep", "Giresun", "Gümüşhane", "Hakkari", "Hatay", "Iğdır", "Isparta", "İstanbul",
  "İzmir", "Kahramanmaraş", "Karabük", "Karaman", "Kars", "Kastamonu", "Kayseri", "Kırıkkale",
  "Kırklareli", "Kırşehir", "Kilis", "Kocaeli", "Konya", "Kütahya", "Malatya", "Manisa",
  "Mardin", "Mersin", "Muğla", "Muş", "Nevşehir", "Niğde", "Ordu", "Osmaniye", "Rize",
  "Sakarya", "Samsun", "Siirt", "Sinop", "Sivas", "Şanlıurfa", "Şırnak", "Tekirdağ", "Tokat",
  "Trabzon", "Tunceli", "Uşak", "Van", "Yalova", "Yozgat", "Zonguldak",
]

function normalizeAsciiTr(str: string): string {
  return String(str || "")
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .toLowerCase()
    .replace(/\u0307/g, "")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]/g, "")
}

const PROVINCE_LOOKUP = new Map<string, string>(
  TR_PROVINCES.map((p) => [normalizeAsciiTr(p), p])
)
PROVINCE_LOOKUP.set("afyon", "Afyonkarahisar")
PROVINCE_LOOKUP.set("icel", "Mersin")
PROVINCE_LOOKUP.set("maras", "Kahramanmaraş")
PROVINCE_LOOKUP.set("urfa", "Şanlıurfa")
PROVINCE_LOOKUP.set("antep", "Gaziantep")
PROVINCE_LOOKUP.set("izmit", "Kocaeli")
PROVINCE_LOOKUP.set("adapazari", "Sakarya")

function toTrTitleCase(str: string): string {
  return String(str || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toLocaleUpperCase("tr-TR") + w.slice(1).toLocaleLowerCase("tr-TR"))
    .join(" ")
}

function resolveProvinceAndCounty(addr: any): { provinceName: string; countyName: string } {
  const rawProvince = String(addr?.province || "").trim()
  const rawCity = String(addr?.city || "").trim()

  const provinceMatchFromProvinceField = PROVINCE_LOOKUP.get(normalizeAsciiTr(rawProvince))
  const provinceMatchFromCityField = PROVINCE_LOOKUP.get(normalizeAsciiTr(rawCity))

  // Case 1: `province` holds the actual Turkish İl (e.g. province="İstanbul", city="Güngören")
  if (provinceMatchFromProvinceField) {
    return {
      provinceName: provinceMatchFromProvinceField,
      countyName: rawCity ? toTrTitleCase(rawCity) : "Merkez",
    }
  }

  // Case 2: `city` holds the actual Turkish İl (e.g. city="İstanbul", province="Güngören")
  if (provinceMatchFromCityField) {
    return {
      provinceName: provinceMatchFromCityField,
      countyName: rawProvince ? toTrTitleCase(rawProvince) : "Merkez",
    }
  }

  // Fallback: default order (province = İl, city = İlçe)
  return {
    provinceName: rawProvince ? toTrTitleCase(rawProvince) : "İstanbul",
    countyName: rawCity ? toTrTitleCase(rawCity) : "Merkez",
  }
}

export function calculateOrderGrandTotalTl(order: any): number {
  const metadata = order.metadata || {}
  const items = Array.isArray(order.items) ? order.items : []

  const regularItems = items.filter(
    (item: any) => !item?.title?.includes("Kapıda") && !item?.metadata?.is_cod_fee
  )

  const subtotalVal = regularItems.reduce(
    (acc: number, item: any) =>
      acc + (Number(item?.unit_price || 0) / 100) * Number(item?.quantity || 1),
    0
  )

  const metaOption = String(metadata.payment_option || "").toLowerCase()
  const payMethodLabel = String(metadata.secilen_odeme_yontemi || "")
  const isCodMethod =
    metaOption === "cash_on_delivery" ||
    metaOption === "card_on_delivery" ||
    metaOption === "cod_cash" ||
    metaOption === "cod_cc" ||
    metadata.is_cod === true ||
    payMethodLabel.includes("Kapıda")

  const couponCode = String(
    metadata.coupon_code || metadata.coupon || metadata.promo_code || ""
  ).trim()
  const hasRealCoupon = couponCode.length > 0

  const itemsDiscountVal = items.reduce(
    (acc: number, it: any) => acc + Number(it?.discount_total || 0) / 100,
    0
  )

  let discountVal = 0
  if (hasRealCoupon) {
    if (itemsDiscountVal > 0) {
      discountVal = itemsDiscountVal
    } else {
      const rawDiscount = Number(order.discount_total || 0) / 100
      if (rawDiscount > 0 && Math.abs(rawDiscount - 150) > 0.01) {
        discountVal = rawDiscount
      }
    }
  }

  const rawShipping =
    order.shipping_methods?.[0]?.amount !== undefined
      ? Number(order.shipping_methods[0].amount)
      : order.shipping_total !== undefined && Number(order.shipping_total) > 0
      ? Number(order.shipping_total)
      : null
  const metaShipping =
    metadata.shipping_fee !== undefined ? Number(metadata.shipping_fee) : null

  let shippingVal = 0
  if (rawShipping !== null && rawShipping > 0) {
    shippingVal = rawShipping / 100
  } else if (metaShipping !== null && metaShipping > 0) {
    shippingVal = metaShipping
  } else if (isCodMethod || subtotalVal - discountVal < 3000) {
    shippingVal = 150
  }

  const rawFee =
    metadata.payment_fee !== undefined
      ? Number(metadata.payment_fee)
      : metadata.cod_fee_amount !== undefined
      ? Number(metadata.cod_fee_amount) / 100
      : 0
  const paymentFeeVal = rawFee > 0 ? rawFee : isCodMethod ? 40 : 0

  if (subtotalVal > 0) {
    return Math.max(0, subtotalVal - discountVal) + shippingVal + paymentFeeVal
  }

  // Fallback if items were not loaded: Medusa stores totals in kuruş (cents)
  const fallbackKurus = Number(
    order.summary?.current_order_total ?? order.total ?? 0
  )
  return Number.isFinite(fallbackKurus) && fallbackKurus > 0
    ? fallbackKurus / 100
    : 0
}

export function buildNovaConsignmentFromOrder(order: any): NovaConsignmentData {
  const metadata = order.metadata || {}
  const addr = order.shipping_address || {}

  const firstName = addr.first_name || order.customer?.first_name || "Müşteri"
  const lastName = addr.last_name || order.customer?.last_name || ""
  const fullName = `${firstName} ${lastName}`.trim()

  const { provinceName, countyName } = resolveProvinceAndCounty(addr)

  const addressParts = [addr.address_1, addr.address_2]
    .map((p) => String(p || "").trim())
    .filter(Boolean)
  const fullAddress = addressParts.join(" ") || "Adres belirtilmemiş"

  const rawPhone = String(addr.phone || order.customer?.phone || "").replace(/\s+/g, "").trim()
  const phone = rawPhone || "05000000000"

  const weight = metadata.weight ? Number(metadata.weight) : 1
  const totalBulk = metadata.desi ? Number(metadata.desi) : 1

  const paymentOption = String(metadata.payment_option || "").toLowerCase()
  const isCodCash =
    paymentOption === "cash_on_delivery" ||
    paymentOption === "cod_cash" ||
    paymentOption === "kapida_nakit"
  const isCodCard =
    paymentOption === "card_on_delivery" ||
    paymentOption === "cod_cc" ||
    paymentOption === "kapida_kart"

  const regularItems = Array.isArray(order.items)
    ? order.items.filter(
        (i: any) => !i?.title?.includes("Kapıda") && !i?.metadata?.is_cod_fee
      )
    : []

  const itemsSummary =
    regularItems.length > 0
      ? regularItems
          .map((i: any) => `${i.quantity || 1}x ${i.title || "Ürün"}`)
          .join(", ")
          .slice(0, 180)
      : `Sipariş #${order.display_id || order.id}`

  const orderNumber = order.display_id ? String(order.display_id) : String(order.id)

  const consignmentData: NovaConsignmentData = {
    customer: fullName,
    province_name: provinceName,
    county_name: countyName,
    address: fullAddress,
    telephone: phone,
    quantity: 1,
    consignment_type_id: 2, // 2: Paket
    amount_type_id: isCodCard ? 6 : 3, // 3: Peşin Ödeme / Kapıda Nakit, 6: Kapıda Kredi Kartı
    distribution_type_id: 1, // 1: Ertesi Gün Teslimat
    order_number: orderNumber,
    output_number: orderNumber,
    seller: "Çizgi Butik",
    summary: itemsSummary,
    currency_name: "TL",
    weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
    total_bulk: Number.isFinite(totalBulk) && totalBulk > 0 ? totalBulk : 1,
    send_sms: 1,
  }

  // Send exact Grand Total in TL (matching admin order modal: subtotal - discount + shipping + COD fee)
  if (isCodCash || isCodCard) {
    const grandTotalTl = calculateOrderGrandTotalTl(order)
    if (Number.isFinite(grandTotalTl) && grandTotalTl > 0) {
      consignmentData.amount = grandTotalTl.toFixed(2)
    }
  }

  return consignmentData
}

export default async function novaCargoNotifierHandler({
  event,
  container,
}: SubscriberArgs<any>) {
  if (event.name !== "order.updated") return

  const orderId = event.data?.id
  if (!orderId) return

  const query = container.resolve("query")
  const orderModuleService = container.resolve(Modules.ORDER)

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
      filters: { id: orderId },
    })

    const order = orders?.[0]
    if (!order) return

    const metadata = order.metadata || {}
    const deliveryStatus = metadata.delivery_status

    if (
      deliveryStatus === "kargolanan" &&
      metadata.selected_carrier === "kargonova" &&
      !metadata.nova_barcode
    ) {
      console.log(
        `[Nova Cargo] Order #${order.display_id} marked as kargolanan. Sending to Nova Kargo...`
      )

      const consignmentData = buildNovaConsignmentFromOrder(order)
      const res = await createNovaConsignment(consignmentData)

      if (res.success && res.barcode) {
        console.log(
          `[Nova Cargo] Consignment created for Order #${order.display_id}. Barcode: ${res.barcode}`
        )

        await orderModuleService.updateOrders(orderId, {
          metadata: {
            ...metadata,
            nova_barcode: res.barcode,
            nova_record_id: res.record_id,
            nova_tracking_url: res.tracking_url || getNovaTrackingUrl(res.barcode),
            nova_error: null,
            carrier_barcode: res.barcode,
            carrier_name: "Nova Kargo",
          },
        })
      } else {
        console.error(
          `[Nova Cargo] Failed for Order #${order.display_id}: ${res.error}`
        )
        await orderModuleService.updateOrders(orderId, {
          metadata: {
            ...metadata,
            nova_error: res.error || "Nova Kargo API hatası",
          },
        })
      }
    }
  } catch (error) {
    console.error(`[Nova Cargo] Error in subscriber handler:`, error)
  }
}

export const config: SubscriberConfig = {
  event: ["order.updated"],
}
