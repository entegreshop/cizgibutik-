import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Pool } from "pg"
import { generateUniqueProductSeo } from "../../../utils/seo-generator"

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || "postgres://postgres@localhost:5432/medusa_v2_ikinci",
})

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body || {}) as { overwrite?: boolean; product_id?: string }
    const overwrite = body.overwrite !== false

    const whereClause = body.product_id
      ? `WHERE p.deleted_at IS NULL AND p.id = $1`
      : `WHERE p.deleted_at IS NULL`
    const params = body.product_id ? [body.product_id] : []

    const productsRes = await pool.query(
      `
      SELECT
        p.id,
        p.title,
        p.handle,
        p.metadata,
        (
          SELECT pc.name
          FROM product_category_product pcp
          JOIN product_category pc ON pc.id = pcp.product_category_id
          WHERE pcp.product_id = p.id AND pc.deleted_at IS NULL
          LIMIT 1
        ) as category_name,
        (
          SELECT COALESCE(array_agg(DISTINCT pov.value), ARRAY[]::text[])
          FROM product_option po
          JOIN product_option_value pov ON pov.option_id = po.id
          WHERE po.product_id = p.id
            AND po.deleted_at IS NULL
            AND pov.deleted_at IS NULL
            AND LOWER(po.title) IN ('renk', 'color', 'colour')
        ) as colors,
        (
          SELECT MIN(pr.amount)
          FROM product_variant pv
          JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id AND pvps.deleted_at IS NULL
          JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.deleted_at IS NULL
          WHERE pv.product_id = p.id AND pv.deleted_at IS NULL AND pr.currency_code = 'try'
        ) as min_price_cents
      FROM "product" p
      ${whereClause}
      ORDER BY p.created_at DESC
      `,
      params
    )

    const rows = productsRes.rows || []
    let updatedCount = 0

    for (const row of rows) {
      const meta = (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, any>
      const existingTitle = String(meta.seo_title || meta.seoTitle || "").trim()
      const hasGenericOrEmpty =
        !existingTitle ||
        existingTitle.includes("En Uygun Fiyatlar ve İndirimler") ||
        existingTitle.includes("Medusa Store")

      if (!overwrite && !hasGenericOrEmpty) {
        continue
      }

      const rawMinPrice = Number(row.min_price_cents || 0)
      const priceTl = rawMinPrice >= 10000 ? rawMinPrice / 100 : rawMinPrice

      const seo = generateUniqueProductSeo({
        id: row.id,
        title: row.title,
        handle: row.handle,
        category: row.category_name || undefined,
        colors: Array.isArray(row.colors) ? row.colors : [],
        priceTl: priceTl > 0 ? priceTl : undefined,
      })

      const nextMeta = {
        ...meta,
        seo_title: seo.seo_title,
        seo_description: seo.seo_description,
        seo_keywords: seo.seo_keywords,
        seoTitle: seo.seo_title,
        seoDescription: seo.seo_description,
        seoKeywords: seo.seo_keywords,
      }

      await pool.query(
        `UPDATE "product" SET metadata = $1::jsonb, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(nextMeta), row.id]
      )
      updatedCount++
    }

    return res.json({
      success: true,
      totalProducts: rows.length,
      updatedCount,
    })
  } catch (err: any) {
    console.error("POST /admin/seo-generate error:", err)
    return res.status(500).json({ success: false, error: err.message })
  }
}
