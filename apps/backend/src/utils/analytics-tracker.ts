import { Pool } from "pg"

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || "postgres://postgres@localhost:5432/medusa_v2_ikinci",
})

let tableInitialized = false

async function ensureAnalyticsTable() {
  if (tableInitialized) return
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS store_analytics_sessions (
        session_day TEXT NOT NULL,
        client_id TEXT NOT NULL,
        device TEXT NOT NULL DEFAULT 'desktop',
        source_key TEXT NOT NULL DEFAULT 'direct',
        referrer TEXT DEFAULT '',
        utm_source TEXT DEFAULT '',
        utm_medium TEXT DEFAULT '',
        utm_campaign TEXT DEFAULT '',
        last_path TEXT DEFAULT '/',
        has_cart BOOLEAN NOT NULL DEFAULT FALSE,
        has_checkout BOOLEAN NOT NULL DEFAULT FALSE,
        has_address BOOLEAN NOT NULL DEFAULT FALSE,
        has_purchase BOOLEAN NOT NULL DEFAULT FALSE,
        first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (session_day, client_id)
      );
    `)
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_store_analytics_last_seen
      ON store_analytics_sessions (last_seen_at DESC);
    `)
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_store_analytics_first_seen
      ON store_analytics_sessions (first_seen_at DESC);
    `)
    tableInitialized = true
  } catch (err) {
    console.error("[Analytics] Failed to ensure table:", err)
  }
}

export const TRAFFIC_CHANNELS = [
  { key: "instagram", label: "instagram.com (Reels / Story)" },
  { key: "facebook", label: "facebook.com (Meta Ads)" },
  { key: "google", label: "google.com (Arama / Ads)" },
  { key: "tiktok", label: "tiktok.com" },
  { key: "direct", label: "Doğrudan (cizgibutik.com)" },
] as const

export type TrafficSourceKey = (typeof TRAFFIC_CHANNELS)[number]["key"]

export function classifyTrafficSource(params: {
  referrer?: string
  utm_source?: string
  utm_medium?: string
  landing_url?: string
  traffic_source?: string
}): TrafficSourceKey {
  const combined = [
    params.utm_source,
    params.utm_medium,
    params.referrer,
    params.landing_url,
    params.traffic_source,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()

  if (!combined) return "direct"

  if (
    combined.includes("instagram") ||
    combined.includes("ig.me") ||
    combined.includes("l.instagram") ||
    combined.includes("utm_source=ig")
  ) {
    return "instagram"
  }
  if (
    combined.includes("facebook") ||
    combined.includes("fbclid") ||
    combined.includes("fb.com") ||
    combined.includes("m.facebook") ||
    combined.includes("l.facebook") ||
    combined.includes("meta")
  ) {
    return "facebook"
  }
  if (
    combined.includes("google") ||
    combined.includes("gclid") ||
    combined.includes("gbraid") ||
    combined.includes("wbraid")
  ) {
    return "google"
  }
  if (combined.includes("tiktok") || combined.includes("ttclid")) {
    return "tiktok"
  }

  return "direct"
}

function getTrDateKey(date = new Date()): string {
  const tr = new Date(date.getTime() + 3 * 60 * 60 * 1000)
  return tr.toISOString().slice(0, 10)
}

export interface StoreAnalyticsHitPayload {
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

export async function recordStoreAnalyticsHit(payload: StoreAnalyticsHitPayload) {
  try {
    const clientId = String(payload?.client_id || "").trim()
    if (!clientId || clientId === "GA4.anon") return

    await ensureAnalyticsTable()

    const sessionDay = getTrDateKey()
    const device =
      String(payload?.device || "").toLowerCase() === "mobile"
        ? "mobile"
        : "desktop"
    const sourceKey = classifyTrafficSource({
      referrer: payload?.referrer,
      utm_source: payload?.utm_source,
      utm_medium: payload?.utm_medium,
      landing_url: payload?.landing_url,
    })

    const ev = String(payload?.event || "pageview").toLowerCase()
    const pathLower = String(payload?.path || "").toLowerCase()

    const hasCart = ev === "add_to_cart" || ev === "view_cart" || pathLower.includes("/cart")
    const hasCheckout =
      ev === "begin_checkout" ||
      ev === "initiate_checkout" ||
      pathLower.includes("/checkout")
    const hasAddress = ev === "address_entered" || ev === "add_payment_info"
    const hasPurchase = ev === "purchase" || pathLower.includes("/order/confirmed")

    await pool.query(
      `
      INSERT INTO store_analytics_sessions (
        session_day, client_id, device, source_key, referrer,
        utm_source, utm_medium, utm_campaign, last_path,
        has_cart, has_checkout, has_address, has_purchase,
        first_seen_at, last_seen_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW())
      ON CONFLICT (session_day, client_id) DO UPDATE SET
        device = EXCLUDED.device,
        source_key = CASE
          WHEN store_analytics_sessions.source_key = 'direct' AND EXCLUDED.source_key != 'direct'
            THEN EXCLUDED.source_key
          ELSE store_analytics_sessions.source_key
        END,
        referrer = CASE
          WHEN (store_analytics_sessions.referrer IS NULL OR store_analytics_sessions.referrer = '') AND EXCLUDED.referrer != ''
            THEN EXCLUDED.referrer
          ELSE store_analytics_sessions.referrer
        END,
        utm_source = CASE
          WHEN (store_analytics_sessions.utm_source IS NULL OR store_analytics_sessions.utm_source = '') AND EXCLUDED.utm_source != ''
            THEN EXCLUDED.utm_source
          ELSE store_analytics_sessions.utm_source
        END,
        last_path = COALESCE(NULLIF(EXCLUDED.last_path, ''), store_analytics_sessions.last_path),
        has_cart = store_analytics_sessions.has_cart OR EXCLUDED.has_cart,
        has_checkout = store_analytics_sessions.has_checkout OR EXCLUDED.has_checkout,
        has_address = store_analytics_sessions.has_address OR EXCLUDED.has_address,
        has_purchase = store_analytics_sessions.has_purchase OR EXCLUDED.has_purchase,
        last_seen_at = NOW()
      `,
      [
        sessionDay,
        clientId.slice(0, 120),
        device,
        sourceKey,
        String(payload?.referrer || "").slice(0, 400),
        String(payload?.utm_source || "").slice(0, 120),
        String(payload?.utm_medium || "").slice(0, 120),
        String(payload?.utm_campaign || "").slice(0, 120),
        String(payload?.path || "/").slice(0, 300),
        hasCart,
        hasCheckout,
        hasAddress,
        hasPurchase,
      ]
    )
  } catch (err) {
    console.error("[Analytics] recordStoreAnalyticsHit error:", err)
  }
}

export async function queryStoreAnalytics(start: Date, end: Date) {
  await ensureAnalyticsTable()

  const funnel = {
    visitors: 0,
    carts: 0,
    checkouts: 0,
    addresses: 0,
    purchases: 0,
  }

  const trafficMap: Record<TrafficSourceKey, { sessions: number; purchases: number }> = {
    instagram: { sessions: 0, purchases: 0 },
    facebook: { sessions: 0, purchases: 0 },
    google: { sessions: 0, purchases: 0 },
    tiktok: { sessions: 0, purchases: 0 },
    direct: { sessions: 0, purchases: 0 },
  }

  let activeCount = 0
  let desktopCount = 0
  let mobileCount = 0

  try {
    const funnelRes = await pool.query(
      `
      SELECT
        COUNT(*) as visitors,
        COUNT(*) FILTER (WHERE has_cart) as carts,
        COUNT(*) FILTER (WHERE has_checkout) as checkouts,
        COUNT(*) FILTER (WHERE has_address) as addresses,
        COUNT(*) FILTER (WHERE has_purchase) as purchases
      FROM store_analytics_sessions
      WHERE first_seen_at >= $1 AND first_seen_at <= $2
      `,
      [start.toISOString(), end.toISOString()]
    )
    if (funnelRes.rows?.[0]) {
      funnel.visitors = parseInt(funnelRes.rows[0].visitors || "0", 10)
      funnel.carts = parseInt(funnelRes.rows[0].carts || "0", 10)
      funnel.checkouts = parseInt(funnelRes.rows[0].checkouts || "0", 10)
      funnel.addresses = parseInt(funnelRes.rows[0].addresses || "0", 10)
      funnel.purchases = parseInt(funnelRes.rows[0].purchases || "0", 10)
    }

    const srcRes = await pool.query(
      `
      SELECT
        source_key,
        COUNT(*) as sessions,
        COUNT(*) FILTER (WHERE has_purchase) as purchases
      FROM store_analytics_sessions
      WHERE first_seen_at >= $1 AND first_seen_at <= $2
      GROUP BY source_key
      `,
      [start.toISOString(), end.toISOString()]
    )
    for (const row of srcRes.rows || []) {
      const k = (row.source_key || "direct") as TrafficSourceKey
      if (trafficMap[k]) {
        trafficMap[k].sessions = parseInt(row.sessions || "0", 10)
        trafficMap[k].purchases = parseInt(row.purchases || "0", 10)
      }
    }

    const activeRes = await pool.query(`
      SELECT
        COUNT(*) as active_count,
        COUNT(*) FILTER (WHERE device = 'desktop') as desktop_count,
        COUNT(*) FILTER (WHERE device = 'mobile') as mobile_count
      FROM store_analytics_sessions
      WHERE last_seen_at >= NOW() - INTERVAL '10 minutes'
    `)
    if (activeRes.rows?.[0]) {
      activeCount = parseInt(activeRes.rows[0].active_count || "0", 10)
      desktopCount = parseInt(activeRes.rows[0].desktop_count || "0", 10)
      mobileCount = parseInt(activeRes.rows[0].mobile_count || "0", 10)
    }
  } catch (err) {
    console.error("[Analytics] queryStoreAnalytics error:", err)
  }

  const desktopPercent =
    activeCount > 0 ? Math.round((desktopCount / activeCount) * 100) : 0
  const mobilePercent = activeCount > 0 ? 100 - desktopPercent : 0

  return {
    funnel,
    trafficMap,
    activeRealtime: {
      count: activeCount,
      desktopPercent,
      mobilePercent,
    },
  }
}

export async function resetStoreAnalytics(): Promise<number> {
  await ensureAnalyticsTable()
  try {
    const res = await pool.query(`DELETE FROM store_analytics_sessions`)
    return res.rowCount || 0
  } catch (err) {
    console.error("[Analytics] resetStoreAnalytics error:", err)
    return 0
  }
}
