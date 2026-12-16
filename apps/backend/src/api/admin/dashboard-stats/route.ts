import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Pool } from "pg"
import { getGaRealtimeStats } from "../pixel-settings/route"
import {
  classifyTrafficSource,
  queryStoreAnalytics,
  resetStoreAnalytics,
  TRAFFIC_CHANNELS,
  TrafficSourceKey,
} from "../../../utils/analytics-tracker"

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://postgres@localhost:5432/medusa_v2_ikinci"
})

function getDateRange(period: string) {
  const now = new Date()
  let start = new Date()
  let end = new Date()

  switch (period) {
    case "Bugün":
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
      break
    case "Dün":
      start.setDate(now.getDate() - 1)
      start.setHours(0, 0, 0, 0)
      end.setDate(now.getDate() - 1)
      end.setHours(23, 59, 59, 999)
      break
    case "Bu Hafta": {
      const day = now.getDay()
      const diff = now.getDate() - day + (day === 0 ? -6 : 1) // Monday
      start.setDate(diff)
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
      break
    }
    case "Geçen Hafta": {
      const day = now.getDay()
      const diff = now.getDate() - day + (day === 0 ? -6 : 1) - 7
      start.setDate(diff)
      start.setHours(0, 0, 0, 0)
      end.setDate(diff + 6)
      end.setHours(23, 59, 59, 999)
      break
    }
    case "Bu Ay":
      start.setDate(1)
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
      break
    case "Geçen Ay":
      start.setMonth(now.getMonth() - 1)
      start.setDate(1)
      start.setHours(0, 0, 0, 0)
      
      const lastDayOfPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0)
      end = new Date(now.getFullYear(), now.getMonth() - 1, lastDayOfPrevMonth.getDate(), 23, 59, 59, 999)
      break
    case "Bu Yıl":
      start.setMonth(0, 1)
      start.setHours(0, 0, 0, 0)
      end.setHours(23, 59, 59, 999)
      break
    case "Tüm Zamanlar":
    default:
      start = new Date(2020, 0, 1)
      end.setHours(23, 59, 59, 999)
      break
  }
  return { start, end }
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const period = (req.query.period as string) || "Bugün"
    const { start, end } = getDateRange(period)

    // 1. Get real orders count and total sales from DB for this period
    let realOrderCount = 0
    let realTotalRevenue = 0
    let realPendingCount = 0
    let realPreparingCount = 0

    let dbOnayBekleyenCount = 0
    let dbHazirlananCount = 0
    let dbKargolananCount = 0
    let dbTeslimEdilenCount = 0
    let dbIadeEdilenCount = 0
    let dbIptalEdilenCount = 0

    let ordersRes: any
    let validOrdersRows: any[] = []
    try {
      ordersRes = await pool.query(`
        SELECT o.id, o.display_id, o.status, o.metadata, o.created_at, 
               os.totals->>'current_order_total' as total,
               f.packed_at, f.shipped_at, f.delivered_at
        FROM "order" o
        LEFT JOIN "order_summary" os ON os.order_id = o.id
        LEFT JOIN (
           SELECT DISTINCT ON (order_id) order_id, fulfillment_id
           FROM order_fulfillment
           WHERE deleted_at IS NULL
           ORDER BY order_id, created_at DESC
        ) ofo ON ofo.order_id = o.id
        LEFT JOIN "fulfillment" f ON f.id = ofo.fulfillment_id AND f.deleted_at IS NULL
        WHERE o.deleted_at IS NULL AND o.status != 'draft'
          AND o.created_at >= $1 
          AND o.created_at <= $2
      `, [start.toISOString(), end.toISOString()])

      if (ordersRes && ordersRes.rows) {
        ordersRes.rows.forEach((row: any) => {
          let orderStatus = "onay_bekleyen"
          if (row.metadata?.delivery_status) {
            orderStatus = row.metadata.delivery_status
          } else if (row.status === "canceled") {
            orderStatus = "iptal_edilen"
          } else if (row.shipped_at) {
            orderStatus = "kargolanan"
          } else if (row.status === "completed" || row.delivered_at) {
            orderStatus = "teslim_edilen"
          } else if (row.packed_at) {
            orderStatus = "hazirlanan"
          }

          if (orderStatus === "onay_bekleyen") {
            dbOnayBekleyenCount++
            realPendingCount++
          } else if (orderStatus === "hazirlanan") {
            dbHazirlananCount++
            realPreparingCount++
          } else if (orderStatus === "kargolanan") {
            dbKargolananCount++
          } else if (orderStatus === "teslim_edilen") {
            dbTeslimEdilenCount++
          } else if (orderStatus === "iade_edilen") {
            dbIadeEdilenCount++
          } else if (orderStatus === "iptal_edilen") {
            dbIptalEdilenCount++
          }

          // Exclude canceled orders from active revenue & sales averages
          if (orderStatus !== "iptal_edilen" && row.status !== "canceled") {
            validOrdersRows.push(row)
            realOrderCount++
            const totalCents = parseInt(row.total || "0", 10)
            realTotalRevenue += totalCents / 100
          }
        })
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (orders):", dbErr)
    }

    // 1b. Get real item quantities and unit prices from DB for this period
    let realItemQuantitySum = 0
    let realUniqueItemsCount = 0
    let realUnitPriceSum = 0
    try {
      const itemsRes = await pool.query(`
        SELECT oi.quantity, oli.unit_price
        FROM order_item oi
        JOIN order_line_item oli ON oli.id = oi.item_id
        JOIN "order" o ON o.id = oi.order_id
        WHERE o.deleted_at IS NULL AND oi.deleted_at IS NULL AND oli.deleted_at IS NULL
          AND o.status != 'draft' AND o.status != 'canceled'
          AND o.created_at >= $1 AND o.created_at <= $2
      `, [start.toISOString(), end.toISOString()])
      
      if (itemsRes && itemsRes.rows) {
        realUniqueItemsCount = itemsRes.rows.length
        itemsRes.rows.forEach((row: any) => {
          const qty = parseInt(row.quantity || "0", 10)
          const price = parseFloat(row.unit_price || "0") / 100
          realItemQuantitySum += qty
          realUnitPriceSum += price * qty
        })
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (cart summary items):", dbErr)
    }
    // 1c. Get real cart stats from DB for this period
    let realCartsCount = 0
    let realCartsWithEmailCount = 0
    let realCartsWithAddressCount = 0
    try {
      const cartStatsRes = await pool.query(`
        SELECT 
          COUNT(id) as total_carts,
          COUNT(CASE WHEN email IS NOT NULL THEN 1 END) as carts_with_email,
          COUNT(CASE WHEN shipping_address_id IS NOT NULL THEN 1 END) as carts_with_address
        FROM "cart"
        WHERE deleted_at IS NULL
          AND created_at >= $1 AND created_at <= $2
      `, [start.toISOString(), end.toISOString()])

      if (cartStatsRes && cartStatsRes.rows && cartStatsRes.rows[0]) {
        realCartsCount = parseInt(cartStatsRes.rows[0].total_carts || "0", 10)
        realCartsWithEmailCount = parseInt(cartStatsRes.rows[0].carts_with_email || "0", 10)
        realCartsWithAddressCount = parseInt(cartStatsRes.rows[0].carts_with_address || "0", 10)
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (carts count):", dbErr)
    }

    // 2. Get real best sellers from DB
    let bestSellers: any[] = []
    try {
      const bestSellersRes = await pool.query(`
        SELECT 
          oli.product_title, 
          oli.variant_title, 
          COALESCE(NULLIF(oli.thumbnail, ''), p.thumbnail) as thumbnail, 
          oli.variant_sku as sku, 
          SUM(CAST(oi.quantity AS integer)) as quantity,
          AVG(CAST(oli.unit_price AS numeric)) / 100 as price,
          pv.metadata->>'cost_price' as cost_price
        FROM order_item oi
        JOIN order_line_item oli ON oli.id = oi.item_id
        JOIN "order" o ON o.id = oi.order_id
        LEFT JOIN "product_variant" pv ON pv.id = oli.variant_id
        LEFT JOIN "product" p ON p.id = pv.product_id
        WHERE o.deleted_at IS NULL AND oi.deleted_at IS NULL AND oli.deleted_at IS NULL
          AND o.status != 'draft' AND o.status != 'canceled'
          AND o.created_at >= $1 AND o.created_at <= $2
        GROUP BY oli.product_title, oli.variant_title, oli.thumbnail, p.thumbnail, oli.variant_sku, pv.metadata
        ORDER BY quantity DESC
        LIMIT 10
      `, [start.toISOString(), end.toISOString()])
      if (bestSellersRes && bestSellersRes.rows) {
        bestSellers = bestSellersRes.rows.map((row: any) => {
          const price = parseFloat(row.price || "0")
          const costPrice = parseFloat(row.cost_price || (price * 0.4).toFixed(2))
          return {
            title: row.product_title,
            subtitle: row.variant_title,
            thumbnail: row.thumbnail || "",
            sku: row.sku || "",
            quantity: parseInt(row.quantity, 10),
            price,
            costPrice,
            totalSales: parseInt(row.quantity, 10) * price
          }
        })
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (best sellers):", dbErr)
    }

    // 3. Get real critical stock levels from DB
    let criticalStocks: any[] = []
    try {
      const stockRes = await pool.query(`
        SELECT 
          pv.title as variant_title,
          p.title as product_title,
          pv.sku,
          p.thumbnail,
          COALESCE(il.stocked_quantity, 0) as stock_quantity
        FROM product_variant pv
        JOIN product p ON p.id = pv.product_id
        LEFT JOIN product_variant_inventory_item pvii ON pvii.variant_id = pv.id
        LEFT JOIN inventory_level il ON il.inventory_item_id = pvii.inventory_item_id AND il.deleted_at IS NULL
        WHERE pv.deleted_at IS NULL AND p.deleted_at IS NULL
        ORDER BY stock_quantity ASC
        LIMIT 5
      `)
      if (stockRes && stockRes.rows) {
        criticalStocks = stockRes.rows
          .map((row: any) => ({
            product_title: row.product_title,
            variant_title: row.variant_title,
            sku: row.sku || "",
            thumbnail: row.thumbnail || "",
            stock: parseInt(row.stock_quantity, 10)
          }))
          .filter((item: any) => item.stock <= 5)
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (critical stock):", dbErr)
    }

    // 4. Period dynamic chart data and counts
    let mockOffsetRevenue = 0
    let mockOffsetOrders = 0
    let chartLabels: string[] = []
    let chartOrders: number[] = []
    let chartRevenue: number[] = []

    const getOrderTimeInfo = (date: Date) => {
      const trDate = new Date(date.getTime() + (3 * 60 * 60 * 1000))
      return {
        hour: trDate.getUTCHours(),
        day: trDate.getUTCDay(),
        date: trDate.getUTCDate(),
        month: trDate.getUTCMonth() + 1,
        year: trDate.getUTCFullYear()
      }
    }

    if (validOrdersRows.length > 0) {
      if (period === "Bugün" || period === "Dün") {
        chartLabels = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"]
        chartOrders = [0, 0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0, 0]
        
        validOrdersRows.forEach((row: any) => {
          const { hour } = getOrderTimeInfo(new Date(row.created_at))
          const idx = Math.floor(hour / 4)
          if (idx >= 0 && idx < 6) {
            chartOrders[idx]++
            chartRevenue[idx] += parseInt(row.total || "0", 10) / 100
          }
        })
      } else if (period === "Bu Hafta" || period === "Geçen Hafta") {
        chartLabels = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
        chartOrders = [0, 0, 0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0, 0, 0]
        
        validOrdersRows.forEach((row: any) => {
          const { day } = getOrderTimeInfo(new Date(row.created_at))
          const idx = day === 0 ? 6 : day - 1
          if (idx >= 0 && idx < 7) {
            chartOrders[idx]++
            chartRevenue[idx] += parseInt(row.total || "0", 10) / 100
          }
        })
      } else if (period === "Bu Ay" || period === "Geçen Ay") {
        chartLabels = ["1. Hafta", "2. Hafta", "3. Hafta", "4. Hafta"]
        chartOrders = [0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0]
        
        validOrdersRows.forEach((row: any) => {
          const { date } = getOrderTimeInfo(new Date(row.created_at))
          let idx = 3
          if (date <= 7) idx = 0
          else if (date <= 14) idx = 1
          else if (date <= 21) idx = 2
          
          chartOrders[idx]++
          chartRevenue[idx] += parseInt(row.total || "0", 10) / 100
        })
      } else if (period === "Bu Yıl") {
        chartLabels = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]
        chartOrders = Array(12).fill(0)
        chartRevenue = Array(12).fill(0)
        
        validOrdersRows.forEach((row: any) => {
          const { month } = getOrderTimeInfo(new Date(row.created_at))
          const idx = month - 1
          if (idx >= 0 && idx < 12) {
            chartOrders[idx]++
            chartRevenue[idx] += parseInt(row.total || "0", 10) / 100
          }
        })
        
        const currentMonth = new Date().getMonth() + 1
        chartLabels = chartLabels.slice(0, currentMonth).map(m => `${m}.2026`)
        chartOrders = chartOrders.slice(0, currentMonth)
        chartRevenue = chartRevenue.slice(0, currentMonth)
      } else {
        chartLabels = ["2022", "2023", "2024", "2025", "2026"]
        chartOrders = [0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0]
        
        validOrdersRows.forEach((row: any) => {
          const { year } = getOrderTimeInfo(new Date(row.created_at))
          const idx = chartLabels.indexOf(year.toString())
          if (idx !== -1) {
            chartOrders[idx]++
            chartRevenue[idx] += parseInt(row.total || "0", 10) / 100
          }
        })
      }
    } else {
      if (period === "Bugün" || period === "Dün") {
        chartLabels = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"]
        chartOrders = [0, 0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0, 0]
      } else if (period === "Bu Hafta" || period === "Geçen Hafta") {
        chartLabels = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
        chartOrders = [0, 0, 0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0, 0, 0]
      } else if (period === "Bu Ay" || period === "Geçen Ay") {
        chartLabels = ["1. Hafta", "2. Hafta", "3. Hafta", "4. Hafta"]
        chartOrders = [0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0]
      } else if (period === "Bu Yıl") {
        const currentMonth = new Date().getMonth() + 1
        chartLabels = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].slice(0, currentMonth).map(m => `${m}.2026`)
        chartOrders = Array(currentMonth).fill(0)
        chartRevenue = Array(currentMonth).fill(0)
      } else {
        chartLabels = ["2022", "2023", "2024", "2025", "2026"]
        chartOrders = [0, 0, 0, 0, 0]
        chartRevenue = [0, 0, 0, 0, 0]
      }
    }

    const onayBekleyenCount = dbOnayBekleyenCount
    const hazirlananCount = dbHazirlananCount
    const kargolananCount = dbKargolananCount
    const teslimEdilenCount = dbTeslimEdilenCount
    const iadeEdilenCount = dbIadeEdilenCount

    const totalRevenue = realTotalRevenue
    const totalOrders = realOrderCount

    // Fetch all-time non-draft orders total and count from DB
    let dbAllTimeCount = 0
    let dbAllTimeRevenue = 0
    let daysActive = 1
    try {
      const allTimeRes = await pool.query(`
        SELECT COUNT(o.id) as count, SUM(CAST(os.totals->>'current_order_total' AS numeric)) as total, MIN(o.created_at) as first_order
        FROM "order" o
        LEFT JOIN "order_summary" os ON os.order_id = o.id
        WHERE o.deleted_at IS NULL AND o.status != 'draft'
      `)
      if (allTimeRes && allTimeRes.rows && allTimeRes.rows[0]) {
        dbAllTimeCount = parseInt(allTimeRes.rows[0].count || "0", 10)
        dbAllTimeRevenue = parseFloat(allTimeRes.rows[0].total || "0") / 100
        if (allTimeRes.rows[0].first_order) {
          const firstDate = new Date(allTimeRes.rows[0].first_order)
          const diffTime = Math.abs(Date.now() - firstDate.getTime())
          daysActive = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
          if (daysActive < 1) daysActive = 1
        }
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (all-time):", dbErr)
    }

    // Fetch current month real revenue & order count for Satış Performansı card
    let monthOrders = 0
    let monthRevenue = 0
    const nowTr = new Date(Date.now() + 3 * 60 * 60 * 1000)
    const monthStart = new Date(Date.UTC(nowTr.getUTCFullYear(), nowTr.getUTCMonth(), 1, -3, 0, 0))
    const daysElapsedInMonth = Math.max(1, nowTr.getUTCDate())
    const totalDaysInMonth = new Date(nowTr.getUTCFullYear(), nowTr.getUTCMonth() + 1, 0).getDate()
    try {
      const monthRes = await pool.query(
        `
        SELECT COUNT(o.id) as count, COALESCE(SUM(CAST(os.totals->>'current_order_total' AS numeric)), 0) as total
        FROM "order" o
        LEFT JOIN "order_summary" os ON os.order_id = o.id
        WHERE o.deleted_at IS NULL AND o.status != 'draft' AND o.status != 'canceled'
          AND o.created_at >= $1
        `,
        [monthStart.toISOString()]
      )
      if (monthRes.rows?.[0]) {
        monthOrders = parseInt(monthRes.rows[0].count || "0", 10)
        monthRevenue = parseFloat(monthRes.rows[0].total || "0") / 100
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (month):", dbErr)
    }

    // Compute real period-aware daily/weekly/projected averages from real DB orders
    let avgBaseRevenue = monthRevenue
    let avgBaseOrders = monthOrders
    let avgDivisorDays = daysElapsedInMonth
    let projectionMultiplierDays = totalDaysInMonth

    if (period === "Dün") {
      avgBaseRevenue = totalRevenue
      avgBaseOrders = totalOrders
      avgDivisorDays = 1
    } else if (period === "Geçen Hafta") {
      avgBaseRevenue = totalRevenue
      avgBaseOrders = totalOrders
      avgDivisorDays = 7
    } else if (period === "Geçen Ay") {
      const prevMonthDays = new Date(nowTr.getUTCFullYear(), nowTr.getUTCMonth(), 0).getDate()
      avgBaseRevenue = totalRevenue
      avgBaseOrders = totalOrders
      avgDivisorDays = Math.max(1, prevMonthDays)
      projectionMultiplierDays = prevMonthDays
    } else if (period === "Bu Yıl") {
      const startOfYear = new Date(Date.UTC(nowTr.getUTCFullYear(), 0, 1))
      const daysInYearElapsed = Math.max(1, Math.ceil((nowTr.getTime() - startOfYear.getTime()) / (1000 * 60 * 60 * 24)))
      avgBaseRevenue = totalRevenue
      avgBaseOrders = totalOrders
      avgDivisorDays = daysInYearElapsed
      projectionMultiplierDays = 30
    } else if (period === "Tüm Zamanlar") {
      avgBaseRevenue = totalRevenue
      avgBaseOrders = totalOrders
      avgDivisorDays = Math.max(1, daysActive)
      projectionMultiplierDays = 30
    }

    const dailyAvgRevenue = parseFloat((avgBaseRevenue / Math.max(1, avgDivisorDays)).toFixed(2))
    const dailyAvgOrders = parseFloat((avgBaseOrders / Math.max(1, avgDivisorDays)).toFixed(1))
    const weeklyAvgRevenue = parseFloat((dailyAvgRevenue * 7).toFixed(2))
    const weeklyAvgOrders = parseFloat((dailyAvgOrders * 7).toFixed(1))
    const projectedMonthRevenue = parseFloat((dailyAvgRevenue * projectionMultiplierDays).toFixed(2))
    const projectedMonthOrders = Math.round(dailyAvgOrders * projectionMultiplierDays)
    const monthlyAvgRevenue = projectedMonthRevenue
    const monthlyAvgOrders = projectedMonthOrders

    // Real Payment Methods breakdown from DB orders in this period
    const paymentDefs: Array<{ key: string; name: string; color: string }> = [
      { key: "cod_cash", name: "Kapıda Nakit Ödeme", color: "#1570ef" },
      { key: "cod_card", name: "Kapıda Kredi Kartı ile Ödeme", color: "#6950e8" },
      { key: "bank_transfer", name: "Havale / EFT", color: "#00ba7c" },
      { key: "paytr", name: "PayTR / Online Kart", color: "#f5a623" },
      { key: "other", name: "Diğer Ödeme", color: "#94a3b8" },
    ]
    const paymentCounts: Record<string, number> = {
      cod_cash: 0,
      cod_card: 0,
      bank_transfer: 0,
      paytr: 0,
      other: 0,
    }
    for (const row of validOrdersRows) {
      const m = row.metadata || {}
      const rawPay = String(
        m.payment_option ||
          m.secilen_odeme_yontemi ||
          m.payment_method ||
          m.odeme_yontemi ||
          ""
      ).toLowerCase()
      if (rawPay.includes("havale") || rawPay.includes("eft") || rawPay.includes("bank")) {
        paymentCounts.bank_transfer++
      } else if (rawPay.includes("paytr") || rawPay.includes("online") || rawPay.includes("iyzico") || rawPay.includes("sanal")) {
        paymentCounts.paytr++
      } else if (rawPay.includes("kart") || rawPay.includes("card") || rawPay.includes("pos")) {
        paymentCounts.cod_card++
      } else if (rawPay.includes("nakit") || rawPay.includes("cash") || rawPay.includes("kapida") || rawPay.includes("kapıda") || rawPay === "") {
        paymentCounts.cod_cash++
      } else {
        paymentCounts.other++
      }
    }
    const paymentTotal = validOrdersRows.length
    const paymentMethods = paymentDefs
      .map((def) => {
        const count = paymentCounts[def.key] || 0
        const percentage = paymentTotal > 0 ? parseFloat(((count / paymentTotal) * 100).toFixed(1)) : 0
        return { key: def.key, name: def.name, color: def.color, count, percentage }
      })
      .filter((item) => item.count > 0 || item.key !== "other")

    // Real Cargo Companies breakdown from DB orders in this period
    const cargoDefs: Array<{ key: string; name: string; color: string }> = [
      { key: "nova", name: "KargoNOVA", color: "#1570ef" },
      { key: "kargoist", name: "Kargoist", color: "#00ba7c" },
      { key: "yurtici", name: "Yurtiçi Kargo", color: "#6950e8" },
      { key: "aras", name: "Aras Kargo", color: "#f5a623" },
      { key: "ptt", name: "PTT Kargo", color: "#f43f5e" },
      { key: "unassigned", name: "Standart / Atanmamış", color: "#94a3b8" },
    ]
    const cargoCounts: Record<string, number> = {
      nova: 0,
      kargoist: 0,
      yurtici: 0,
      aras: 0,
      ptt: 0,
      unassigned: 0,
    }
    for (const row of validOrdersRows) {
      const m = row.metadata || {}
      const rawCargo = [
        m.selected_carrier,
        m.carrier_name,
        m.cargo_company,
        m.kargo_firmasi,
        m.shipping_provider,
        m.nova_barcode ? "novakargo" : "",
        m.interline_barcode ? "novakargo" : "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()

      if (rawCargo.includes("nova") || rawCargo.includes("interline")) {
        cargoCounts.nova++
      } else if (rawCargo.includes("kargoist")) {
        cargoCounts.kargoist++
      } else if (rawCargo.includes("yurtici") || rawCargo.includes("yurtiçi")) {
        cargoCounts.yurtici++
      } else if (rawCargo.includes("aras")) {
        cargoCounts.aras++
      } else if (rawCargo.includes("ptt")) {
        cargoCounts.ptt++
      } else {
        cargoCounts.unassigned++
      }
    }
    const cargoTotal = validOrdersRows.length
    const cargoCompanies = cargoDefs
      .map((def) => {
        const count = cargoCounts[def.key] || 0
        const percentage = cargoTotal > 0 ? parseFloat(((count / cargoTotal) * 100).toFixed(1)) : 0
        return { key: def.key, name: def.name, color: def.color, count, percentage }
      })
      .filter((item) => item.count > 0 || item.key === "nova" || item.key === "yurtici" || item.key === "aras")

    // Calculate cart summary dynamically
    const averageCart = realOrderCount > 0 ? parseFloat((realTotalRevenue / realOrderCount).toFixed(2)) : 0
    const averageQuantityCount = realOrderCount > 0 ? parseFloat((realItemQuantitySum / realOrderCount).toFixed(1)) : 0
    const averageProductCount = realOrderCount > 0 ? parseFloat((realUniqueItemsCount / realOrderCount).toFixed(1)) : 0
    const averagePrice = realItemQuantitySum > 0 ? parseFloat((realUnitPriceSum / realItemQuantitySum).toFixed(2)) : 0

    // Real analytics from PostgreSQL store_analytics_sessions
    const storeAnalytics = await queryStoreAnalytics(start, end)

    // Fetch number of active carts in the last 30 minutes
    let activeCartsCount = 0
    try {
      const cartsRes = await pool.query(`
        SELECT COUNT(id) as count 
        FROM "cart" 
        WHERE updated_at >= NOW() - INTERVAL '30 minutes'
      `)
      if (cartsRes && cartsRes.rows && cartsRes.rows[0]) {
        activeCartsCount = parseInt(cartsRes.rows[0].count || "0", 10)
      }
    } catch (dbErr) {
      console.error("Dashboard stats query error (active carts):", dbErr)
    }

    const gaRealtime = await getGaRealtimeStats(activeCartsCount)
    const useDbRealtime = storeAnalytics.activeRealtime.count > 0
    const activeVisitorsCount = useDbRealtime
      ? storeAnalytics.activeRealtime.count
      : gaRealtime.count
    const desktopPercent = useDbRealtime
      ? storeAnalytics.activeRealtime.desktopPercent
      : gaRealtime.desktopPercent
    const mobilePercent = useDbRealtime
      ? storeAnalytics.activeRealtime.mobilePercent
      : gaRealtime.mobilePercent

    // Real Conversion Funnel (Canlı Huni)
    const conversionCarts = Math.max(storeAnalytics.funnel.carts, realCartsCount)
    const conversionCheckout = Math.max(storeAnalytics.funnel.checkouts, realCartsWithEmailCount)
    const conversionAddress = Math.max(storeAnalytics.funnel.addresses, realCartsWithAddressCount)
    const conversionVisitors = Math.max(
      storeAnalytics.funnel.visitors,
      conversionCarts,
      totalOrders
    )

    const pct = (part: number, whole: number) =>
      whole > 0 ? parseFloat(((part / whole) * 100).toFixed(2)) : 0

    const conversionOverallRate = pct(totalOrders, conversionVisitors)
    const cartsCreatedPercent = pct(conversionCarts, conversionVisitors)
    const checkoutInitiatedPercent = pct(conversionCheckout, conversionVisitors)
    const addressEnteredPercent = pct(conversionAddress, conversionVisitors)

    // Real Traffic Sources (5 channels: Instagram, Facebook, Google, TikTok, Direct)
    const orderSalesByChannel: Record<TrafficSourceKey, number> = {
      instagram: 0,
      facebook: 0,
      google: 0,
      tiktok: 0,
      direct: 0,
    }
    if (validOrdersRows.length > 0) {
      for (const row of validOrdersRows) {
        const m = row.metadata || {}
        const srcKey = classifyTrafficSource({
          traffic_source: m.traffic_source,
          utm_source: m.utm_source,
          utm_medium: m.utm_medium,
          referrer: m.referrer || m.traffic_referrer,
        })
        orderSalesByChannel[srcKey] += 1
      }
    }

    const trafficSources = TRAFFIC_CHANNELS.map((ch) => {
      const dbSess = storeAnalytics.trafficMap[ch.key]?.sessions || 0
      const dbPurch = storeAnalytics.trafficMap[ch.key]?.purchases || 0
      const sales = Math.max(orderSalesByChannel[ch.key] || 0, dbPurch)
      const sessions = Math.max(dbSess, sales)
      const rate = sessions > 0 ? parseFloat(((sales / sessions) * 100).toFixed(2)) : 0
      return {
        key: ch.key,
        source: ch.label,
        sessions,
        orders: sales,
        conversionRate: rate,
      }
    })

    const activeOrdersCount = Math.max(
      0,
      realOrderCount - dbIptalEdilenCount - dbIadeEdilenCount
    )

    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate")
    res.setHeader("Pragma", "no-cache")
    res.setHeader("Expires", "0")
    res.json({
      success: true,
      stats: {
        orders: {
          new: realPendingCount,
          preparing: realPreparingCount,
          onayBekleyen: onayBekleyenCount,
          hazirlanan: hazirlananCount,
          kargolanan: kargolananCount,
          teslimEdilen: teslimEdilenCount,
          iadeEdilen: iadeEdilenCount,
          circleCount: onayBekleyenCount + iadeEdilenCount,
          channels: [
            { name: "EntegreShop Mağaza", count: realOrderCount },
            { name: "Trendyol", count: 0 },
            { name: "N11", count: 0 },
            { name: "Hepsiburada", count: 0 }
          ]
        },
        salesPerformance: {
          totalRevenue: parseFloat(totalRevenue.toFixed(2)),
          totalOrders,
          monthRevenue: parseFloat(monthRevenue.toFixed(2)),
          monthOrders,
          dailyAvgRevenue,
          dailyAvgOrders,
          projectedMonthRevenue,
          projectedMonthOrders,
          weeklyAvgRevenue,
          weeklyAvgOrders,
          monthlyAvgRevenue,
          monthlyAvgOrders
        },
        cartSummary: {
          averageCart,
          averagePrice,
          averageProductCount,
          averageQuantityCount,
          totalSoldItems: realItemQuantitySum,
          activeOrdersCount
        },
        activeVisitors: {
          count: activeVisitorsCount,
          desktopPercent,
          mobilePercent,
          source: useDbRealtime ? "postgres_realtime" : gaRealtime.source,
          sessions: gaRealtime.sessions,
          minuteHistory: gaRealtime.minuteHistory,
        },
        conversionRates: {
          overallRate: conversionOverallRate,
          visitors: conversionVisitors,
          cartsCreated: conversionCarts,
          cartsCreatedPercent: cartsCreatedPercent,
          checkoutInitiated: conversionCheckout,
          checkoutInitiatedPercent: checkoutInitiatedPercent,
          addressEntered: conversionAddress,
          addressEnteredPercent: addressEnteredPercent,
          sales: totalOrders,
          salesPercent: conversionOverallRate
        },
        bestSellers,
        criticalStocks,
        trafficSources,
        paymentMethods,
        cargoCompanies,
        chartData: {
          labels: chartLabels,
          orders: chartOrders,
          revenue: chartRevenue
        }
      }
    })
  } catch (err: any) {
    console.error("Dashboard stats endpoint error:", err)
    res.status(500).json({ success: false, error: err.message })
  }
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body || {}) as {
      action?: string
      keep_display_id?: number
    }

    if (body.action === "reset_test_data") {
      const keepDisplayId =
        typeof body.keep_display_id === "number" && Number.isFinite(body.keep_display_id)
          ? Math.floor(body.keep_display_id)
          : 9

      const delOrdersRes = await pool.query(
        `
        UPDATE "order"
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE deleted_at IS NULL
          AND display_id != $1
        `,
        [keepDisplayId]
      )

      const delCartsRes = await pool.query(
        `
        UPDATE "cart"
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE deleted_at IS NULL
        `
      )

      const deletedSessions = await resetStoreAnalytics()

      return res.json({
        success: true,
        keptDisplayId: keepDisplayId,
        deletedOrders: delOrdersRes.rowCount || 0,
        deletedCarts: delCartsRes.rowCount || 0,
        deletedAnalyticsSessions: deletedSessions,
      })
    }

    return res.status(400).json({ success: false, error: "Geçersiz işlem." })
  } catch (err: any) {
    console.error("Dashboard stats POST error:", err)
    return res.status(500).json({ success: false, error: err.message })
  }
}
