export function turkishSlugify(text: string): string {
  return String(text || "")
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .replace(/ı/g, "i")
    .replace(/Ğ/g, "g")
    .replace(/ğ/g, "g")
    .replace(/Ü/g, "u")
    .replace(/ü/g, "u")
    .replace(/Ş/g, "s")
    .replace(/ş/g, "s")
    .replace(/Ö/g, "o")
    .replace(/ö/g, "o")
    .replace(/Ç/g, "c")
    .replace(/ç/g, "c")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
}

function stableHash(str: string): number {
  let hash = 2166136261
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

function detectCategoryLabel(title: string, explicitCategory?: string): string {
  if (explicitCategory && explicitCategory.trim().length > 1) {
    return explicitCategory.trim()
  }
  const t = title.toLowerCase()
  if (t.includes("kaban") || t.includes("palto")) return "Kadın Kaban"
  if (t.includes("mont") || t.includes("şişme")) return "Kadın Mont"
  if (t.includes("trençkot") || t.includes("trenckot")) return "Kadın Trençkot"
  if (t.includes("ceket") || t.includes("blazer")) return "Kadın Ceket"
  if (t.includes("takım") || t.includes("takim")) return "Kadın İkili Takım"
  if (t.includes("elbise")) return "Kadın Elbise"
  if (t.includes("jean") || t.includes("kot")) return "Kadın Jean Pantolon"
  if (t.includes("pantolon")) return "Kadın Pantolon"
  if (t.includes("etek")) return "Kadın Etek"
  if (t.includes("gömlek") || t.includes("gomlek")) return "Kadın Gömlek"
  if (t.includes("bluz") || t.includes("tişört") || t.includes("tisort")) return "Kadın Bluz"
  if (t.includes("kazak") || t.includes("triko") || t.includes("hırka")) return "Kadın Triko"
  if (t.includes("yelek")) return "Kadın Yelek"
  if (t.includes("sweat") || t.includes("eşofman")) return "Kadın Sweatshirt"
  if (t.includes("tulum")) return "Kadın Tulum"
  return "Kadın Giyim"
}

export interface ProductSeoInput {
  id?: string
  title: string
  handle?: string
  category?: string
  colors?: string[]
  priceTl?: number
  sku?: string
}

export interface GeneratedProductSeo {
  seo_title: string
  seo_description: string
  seo_keywords: string
}

export function generateUniqueProductSeo(input: ProductSeoInput): GeneratedProductSeo {
  const title = String(input.title || "Yeni Sezon Ürün").trim()
  const handle = String(input.handle || turkishSlugify(title)).trim()
  const category = detectCategoryLabel(title, input.category)
  const seed = stableHash(`${input.id || ""}:${handle}:${title}`)

  const cleanColors = Array.from(
    new Set(
      (input.colors || [])
        .map((c) => String(c || "").trim())
        .filter((c) => c.length > 1 && c.length <= 24)
    )
  ).slice(0, 4)

  const colorText =
    cleanColors.length > 0
      ? `${cleanColors.slice(0, 3).join(", ")} renk seçenekleriyle `
      : ""

  const priceText =
    typeof input.priceTl === "number" && input.priceTl > 0
      ? `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 }).format(input.priceTl)} TL fiyatla `
      : ""

  const titleSuffixes = [
    "Çizgi Butik",
    "Yeni Sezon | Çizgi Butik",
    "Fiyatı ve Modelleri | Çizgi Butik",
    "Kapıda Ödeme | Çizgi Butik",
    "Online Satın Al | Çizgi Butik",
  ]
  const chosenSuffix = titleSuffixes[seed % titleSuffixes.length]
  let seoTitle = `${title} | ${chosenSuffix}`
  if (seoTitle.length > 68) {
    seoTitle = `${title} | Çizgi Butik`
  }

  const descTemplates = [
    `${title}, ${colorText}${priceText}Çizgi Butik'te! ${category} koleksiyonunun öne çıkan parçasını kapıda ödeme, hızlı kargo ve kolay değişimle hemen sipariş verin.`,
    `Yeni sezon ${title} modelini ${colorText}keşfedin. ${priceText}Çizgi Butik güvencesi, kapıda nakit/kart ödeme ve aynı gün kargo fırsatıyla hemen satın alın!`,
    `${category} şıklığını tamamlayan ${title}, ${colorText}stoklarda! ${priceText}Güvenli alışveriş, hızlı teslimat ve kolay iade avantajıyla Çizgi Butik'te.`,
    `${title} ile tarzınızı yenileyin. ${colorText}${priceText}özel indirim, kapıda ödeme seçeneği ve hızlı kargo ayrıcalığıyla Çizgi Butik'te sizi bekliyor.`,
  ]
  let seoDescription = descTemplates[seed % descTemplates.length].replace(/\s+/g, " ").trim()
  if (seoDescription.length > 160) {
    seoDescription = seoDescription.slice(0, 157).replace(/\s+\S*$/, "") + "..."
  }

  const baseWords = title
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3)
  const keywordSet = new Set<string>([
    title.toLowerCase(),
    `${title.toLowerCase()} fiyatı`,
    `${title.toLowerCase()} modelleri`,
    category.toLowerCase(),
    `${category.toLowerCase()} yeni sezon`,
    ...cleanColors.slice(0, 3).map((c) => `${c.toLowerCase()} ${baseWords[baseWords.length - 1] || category.toLowerCase()}`),
    "çizgi butik",
    "kadın giyim",
    "kapıda ödeme kadın giyim",
    "online butik",
  ])

  const seoKeywords = Array.from(keywordSet)
    .filter(Boolean)
    .slice(0, 12)
    .join(", ")

  return {
    seo_title: seoTitle,
    seo_description: seoDescription,
    seo_keywords: seoKeywords,
  }
}
