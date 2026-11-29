import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules, QueryContext } from "@medusajs/framework/utils"
import { getXmlFeeds, XmlFeedConfig } from "../../admin/xml-export/route"
import { readCatalogState, BrandItem, ProductTagItem } from "../../admin/catalog-operations/route"

function toTurkishTitleCase(input: string): string {
  return String(input || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLocaleLowerCase("tr-TR")
      return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1)
    })
    .join(" ")
}

function inferBrandFromProduct(
  product: any,
  catalogBrands: BrandItem[],
  feedBrand?: string
): string {
  const placeholderSet = new Set([
    "",
    "tüm kaynaklar",
    "tum kaynaklar",
    "hiçbiri seçilmedi",
    "hicbiri secilmedi",
    "marka seçilmedi",
    "marka secilmedi",
    "varsayılan",
    "varsayilan",
    "tümü",
    "tumu",
    "xoox",
    "universal",
  ])

  if (product?.id && Array.isArray(catalogBrands)) {
    const matchedCatalogBrand = catalogBrands.find(
      (b) =>
        b.active !== false &&
        Array.isArray(b.product_ids) &&
        b.product_ids.includes(product.id) &&
        !placeholderSet.has(String(b.name || "").trim().toLocaleLowerCase("tr-TR"))
    )
    if (matchedCatalogBrand?.name) {
      return matchedCatalogBrand.name.trim()
    }
  }

  const metaBrand = String(product?.metadata?.brand || "").trim()
  if (
    metaBrand &&
    !placeholderSet.has(metaBrand.toLocaleLowerCase("tr-TR"))
  ) {
    return metaBrand
  }

  if (feedBrand && !placeholderSet.has(feedBrand.trim().toLocaleLowerCase("tr-TR"))) {
    return feedBrand.trim()
  }

  return "Çizgi Butik"
}

function generateValidEan13(seed: string): string {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const nineDigits = String(Math.abs(hash) % 1000000000).padStart(9, "0")
  const base12 = `869${nineDigits}`

  let sum = 0
  for (let i = 0; i < 12; i++) {
    const digit = Number(base12[i])
    sum += i % 2 === 0 ? digit : digit * 3
  }
  const checkDigit = (10 - (sum % 10)) % 10
  return `${base12}${checkDigit}`
}

function resolveGoogleProductCategory(catName: string, title: string): string {
  const text = `${catName || ""} ${title || ""}`.toLocaleLowerCase("tr-TR")
  if (text.includes("gözlük") || text.includes("gozluk")) {
    return "Apparel & Accessories > Clothing Accessories > Sunglasses"
  }
  if (text.includes("çanta") || text.includes("canta") || text.includes("cüzdan")) {
    return "Apparel & Accessories > Handbags, Wallets & Cases > Handbags"
  }
  if (
    text.includes("kaban") ||
    text.includes("mont") ||
    text.includes("kürk") ||
    text.includes("kurk") ||
    text.includes("trençkot") ||
    text.includes("trenckot") ||
    text.includes("ceket") ||
    text.includes("yelek")
  ) {
    return "Apparel & Accessories > Clothing > Outerwear > Coats & Jackets"
  }
  if (text.includes("şort etek") || text.includes("sort etek") || text.includes("etek")) {
    return "Apparel & Accessories > Clothing > Skirts"
  }
  if (text.includes("şort") || text.includes("sort") || text.includes("bermuda")) {
    return "Apparel & Accessories > Clothing > Shorts"
  }
  if (text.includes("tulum") || text.includes("salopet")) {
    return "Apparel & Accessories > Clothing > One-Pieces > Jumpsuits & Rompers"
  }
  if (text.includes("eşofman") || text.includes("esofman")) {
    return "Apparel & Accessories > Clothing > Activewear"
  }
  if (
    text.includes("jean") ||
    text.includes("kot") ||
    text.includes("pantolon") ||
    text.includes("tayt") ||
    text.includes("şalvar") ||
    text.includes("palazzo")
  ) {
    return "Apparel & Accessories > Clothing > Pants"
  }
  if (text.includes("elbise") || text.includes("abiye")) {
    return "Apparel & Accessories > Clothing > Dresses"
  }
  if (text.includes("takım") || text.includes("takim") || text.includes("kombin")) {
    return "Apparel & Accessories > Clothing > Outfits"
  }
  if (text.includes("triko") || text.includes("kazak") || text.includes("hırka") || text.includes("hirka") || text.includes("süveter")) {
    return "Apparel & Accessories > Clothing > Shirts & Tops"
  }
  if (
    text.includes("sweat") ||
    text.includes("t-shirt") ||
    text.includes("tshirt") ||
    text.includes("tişört") ||
    text.includes("bluz") ||
    text.includes("gömlek") ||
    text.includes("gomlek") ||
    text.includes("büstiyer") ||
    text.includes("crop")
  ) {
    return "Apparel & Accessories > Clothing > Shirts & Tops"
  }
  return "Apparel & Accessories > Clothing"
}

function resolveFacebookProductCategory(catName: string, title: string): string {
  const text = `${catName || ""} ${title || ""}`.toLocaleLowerCase("tr-TR")
  if (text.includes("gözlük") || text.includes("gozluk")) {
    return "clothing & accessories > clothing accessories > sunglasses"
  }
  if (text.includes("çanta") || text.includes("canta")) {
    return "clothing & accessories > handbags, wallets & cases > handbags"
  }
  if (
    text.includes("kaban") ||
    text.includes("mont") ||
    text.includes("kürk") ||
    text.includes("kurk") ||
    text.includes("trençkot") ||
    text.includes("ceket") ||
    text.includes("yelek")
  ) {
    return "clothing & accessories > clothing > women's clothing > outerwear > coats & jackets"
  }
  if (text.includes("tayt")) {
    return "clothing & accessories > clothing > women's clothing > leggings"
  }
  if (text.includes("jean") || text.includes("kot") || text.includes("pantolon") || text.includes("palazzo")) {
    return "clothing & accessories > clothing > women's clothing > pants & jeans"
  }
  if (text.includes("etek")) {
    return "clothing & accessories > clothing > women's clothing > skirts"
  }
  if (text.includes("şort") || text.includes("sort")) {
    return "clothing & accessories > clothing > women's clothing > shorts"
  }
  if (text.includes("elbise") || text.includes("abiye")) {
    return "clothing & accessories > clothing > women's clothing > dresses"
  }
  if (text.includes("triko") || text.includes("kazak") || text.includes("hırka") || text.includes("hirka")) {
    return "clothing & accessories > clothing > women's clothing > sweaters & cardigans"
  }
  if (text.includes("eşofman") || text.includes("esofman")) {
    return "clothing & accessories > clothing > women's clothing > activewear"
  }
  return "clothing & accessories > clothing > women's clothing"
}

function inferSpecificSubType(catName: string, title: string): string {
  const t = `${title || ""}`.toLocaleLowerCase("tr-TR")
  if (t.includes("kaşe") && t.includes("kaban")) return "Kürklü / Kaşe Kadın Kaban"
  if (t.includes("kaban")) return "Kadın Kaban"
  if (t.includes("kürk") || t.includes("kurk") || t.includes("peluş")) return "Peluş & Suni Kürk Mont"
  if (t.includes("şişme") && t.includes("mont")) return "Şişme Kadın Mont"
  if (t.includes("mont")) return "Kadın Mont"
  if (t.includes("trençkot") || t.includes("trenckot")) return "Kadın Trençkot"
  if (t.includes("deri") && t.includes("ceket")) return "Suni Deri Kadın Ceket"
  if (t.includes("blazer") || t.includes("ceket")) return "Kadın Ceket"
  if (t.includes("yelek")) return "Kadın Yelek"
  if (t.includes("kot tayt") || (t.includes("kot") && t.includes("tayt"))) return "Yüksek Bel Likralı Kot Tayt"
  if (t.includes("tayt")) return "Toparlayıcı Kadın Tayt"
  if (t.includes("wide leg") && (t.includes("jean") || t.includes("pantolon"))) return "Wide Leg Jean Pantolon"
  if (t.includes("baggy") && (t.includes("jean") || t.includes("pantolon"))) return "Baggy Kesim Pantolon"
  if (t.includes("palazzo")) return "Palazzo Kadın Pantolon"
  if (t.includes("jean") || t.includes("kot pantolon")) return "Yüksek Bel Jean Pantolon"
  if (t.includes("pantolon")) return "Kadın Pantolon"
  if (t.includes("şort etek") || t.includes("sort etek")) return "Kadın Şort Etek"
  if (t.includes("etek")) return "Kadın Etek"
  if (t.includes("şort") || t.includes("sort")) return "Kadın Şort"
  if (t.includes("abiye")) return "Kadın Abiye Elbise"
  if (t.includes("uzun elbise") || t.includes("maksi")) return "Uzun Kadın Elbise"
  if (t.includes("mini elbise")) return "Mini Kadın Elbise"
  if (t.includes("elbise")) return "Kadın Elbise"
  if (t.includes("üçlü takım") || t.includes("3'lü takım") || t.includes("3 lü takım")) return "Kadın Üçlü Kombin Takım"
  if (t.includes("ikili takım") || t.includes("2'li takım") || t.includes("takım") || t.includes("takim")) return "Kadın İkili Kombin Takım"
  if (t.includes("eşofman") || t.includes("esofman")) return "Kadın Eşofman Takımı"
  if (t.includes("tulum")) return "Kadın Tulum"
  if (t.includes("hırka") || t.includes("hirka")) return "Kadın Triko Hırka"
  if (t.includes("kazak") || t.includes("triko")) return "Kadın Triko Kazak"
  if (t.includes("sweat")) return "Kadın Sweatshirt"
  if (t.includes("gömlek") || t.includes("gomlek")) return "Kadın Gömlek"
  if (t.includes("bluz")) return "Kadın Bluz"
  if (t.includes("tişört") || t.includes("t-shirt") || t.includes("tshirt")) return "Kadın Tişört"
  if (catName && catName !== "Kadın Giyim & Yeni Sezon Kombin") return toTurkishTitleCase(catName)
  return "Yeni Sezon Kadın Giyim"
}

function buildRichProductType(product: any, catLabel: string, subType: string): string {
  const segments: string[] = ["Kadın Giyim"]
  const parentCatName = product?.categories?.[0]?.parent_category?.name
  if (parentCatName && !segments.some((s) => s.toLocaleLowerCase("tr-TR") === String(parentCatName).toLocaleLowerCase("tr-TR"))) {
    segments.push(toTurkishTitleCase(parentCatName))
  }
  if (
    catLabel &&
    catLabel !== "Kadın Giyim & Yeni Sezon Kombin" &&
    !segments.some((s) => s.toLocaleLowerCase("tr-TR") === catLabel.toLocaleLowerCase("tr-TR"))
  ) {
    segments.push(toTurkishTitleCase(catLabel))
  }
  if (
    subType &&
    !segments.some((s) => s.toLocaleLowerCase("tr-TR") === subType.toLocaleLowerCase("tr-TR"))
  ) {
    segments.push(subType)
  }
  return segments.join(" > ")
}

function inferColorsFromProduct(product: any, rawTitle: string, rawDesc?: string): {
  feedColor: string
  colorCount: number
  colorList: string[]
} {
  const colorSet: string[] = []
  const pushUnique = (val: string) => {
    const cleaned = toTurkishTitleCase(val.replace(/[_-]+/g, " "))
    if (!cleaned || cleaned.toLocaleLowerCase("tr-TR") === "standart") return
    if (!colorSet.some((x) => x.toLocaleLowerCase("tr-TR") === cleaned.toLocaleLowerCase("tr-TR"))) {
      colorSet.push(cleaned)
    }
  }

  const colorOpt = (product?.options || []).find((o: any) =>
    /^(renk|color|colour)$/i.test(String(o?.title || "").trim())
  )
  if (colorOpt) {
    if (Array.isArray(colorOpt.values) && colorOpt.values.length > 0) {
      for (const v of colorOpt.values) {
        pushUnique(String(v?.value ?? v ?? ""))
      }
    }
    if (Array.isArray(product?.variants)) {
      for (const variant of product.variants) {
        const optMatch = (variant?.options || []).find(
          (vo: any) => vo?.option_id === colorOpt.id
        )
        if (optMatch?.value) pushUnique(String(optMatch.value))
      }
    }
  }

  if (colorSet.length === 0) {
    const t = rawTitle.toLocaleLowerCase("tr-TR")
    const knownColors: Array<[string, string]> = [
      ["acı kahve", "Acı Kahve"],
      ["buz mavi", "Buz Mavi"],
      ["taş rengi", "Taş"],
      ["siyah", "Siyah"],
      ["kahve", "Kahve"],
      ["bej", "Bej"],
      ["ekru", "Ekru"],
      ["beyaz", "Beyaz"],
      ["lacivert", "Lacivert"],
      ["mavi", "Mavi"],
      ["gri", "Gri"],
      ["antrasit", "Antrasit"],
      ["pembe", "Pembe"],
      ["kırmızı", "Kırmızı"],
      ["bordo", "Bordo"],
      ["yeşil", "Yeşil"],
      ["haki", "Haki"],
      ["krem", "Krem"],
      ["vizon", "Vizon"],
      ["camel", "Camel"],
      ["taba", "Taba"],
      ["lila", "Lila"],
      ["mor", "Mor"],
      ["sarı", "Sarı"],
      ["turuncu", "Turuncu"],
      ["mint", "Mint"],
    ]
    for (const [kw, label] of knownColors) {
      if (t.includes(kw)) pushUnique(label)
    }
    if (colorSet.length === 0 && rawDesc) {
      const descLead = rawDesc.slice(0, 120).toLocaleLowerCase("tr-TR")
      for (const [kw, label] of knownColors) {
        if (descLead.includes(kw)) {
          pushUnique(label)
          break
        }
      }
    }
    if (colorSet.length === 0 && (t.includes("jean") || t.includes("denim") || t.includes("kot"))) {
      pushUnique("Mavi")
    }
  }

  if (colorSet.length === 0) {
    return { feedColor: "Çok Renkli", colorCount: 1, colorList: ["Çok Renkli"] }
  }

  // Keep under Google Merchant 100-char limit while preserving all variant colors (e.g. Siyah / Ekru / Haki / Bordo)
  const joined = colorSet.join(" / ").slice(0, 95).replace(/\s*\/\s*$/, "")
  return { feedColor: joined, colorCount: colorSet.length, colorList: colorSet }
}

const SIZE_ORDER: Record<string, number> = {
  XXS: 1,
  XS: 2,
  S: 3,
  M: 4,
  L: 5,
  XL: 6,
  XXL: 7,
  "2XL": 7,
  "3XL": 8,
  "4XL": 9,
  "32": 10,
  "34": 11,
  "36": 12,
  "38": 13,
  "40": 14,
  "42": 15,
  "44": 16,
  "46": 17,
  "48": 18,
  "50": 19,
  STANDART: 50,
}

function inferSizesFromProduct(product: any): {
  sizeString: string
  sizeSummary: string
  sizeType: string
} {
  const sizeSet: string[] = []
  const pushSize = (raw: string) => {
    const val = String(raw || "").trim().toUpperCase()
    if (!val) return
    if (!sizeSet.includes(val)) sizeSet.push(val)
  }

  const sizeOpt = (product?.options || []).find((o: any) =>
    /^(beden|size|numara|ölçü|olcu)$/i.test(String(o?.title || "").trim())
  )
  if (sizeOpt) {
    if (Array.isArray(sizeOpt.values)) {
      for (const v of sizeOpt.values) {
        pushSize(String(v?.value ?? v ?? ""))
      }
    }
    if (Array.isArray(product?.variants)) {
      for (const variant of product.variants) {
        const optMatch = (variant?.options || []).find(
          (vo: any) => vo?.option_id === sizeOpt.id
        )
        if (optMatch?.value) pushSize(String(optMatch.value))
      }
    }
  }

  sizeSet.sort((a, b) => (SIZE_ORDER[a] ?? 99) - (SIZE_ORDER[b] ?? 99))

  const text = `${product?.title || ""} ${product?.description || ""}`.toLocaleLowerCase("tr-TR")
  const sizeType =
    text.includes("büyük beden") || sizeSet.some((s) => ["3XL", "4XL", "46", "48", "50"].includes(s))
      ? "plus"
      : "regular"

  if (sizeSet.length === 0) {
    return { sizeString: "Standart", sizeSummary: "Standart Beden", sizeType }
  }
  if (sizeSet.length === 1 && sizeSet[0] === "STANDART") {
    return { sizeString: "Standart", sizeSummary: "Standart Beden", sizeType }
  }

  const sizeString = sizeSet.join(" / ")
  const sizeSummary =
    sizeSet.length > 1 ? `${sizeSet[0]}-${sizeSet[sizeSet.length - 1]} Beden` : `${sizeSet[0]} Beden`

  return { sizeString, sizeSummary, sizeType }
}

function inferMaterialFromProduct(product: any, title: string, desc: string): string {
  const explicit = String(product?.material || product?.metadata?.material || "").trim()
  if (explicit) return explicit

  const text = `${title || ""} ${desc || ""}`.toLocaleLowerCase("tr-TR")
  if (text.includes("kaşe") || text.includes("kase")) {
    return text.includes("astarlı") || text.includes("astarli")
      ? "1. Sınıf Astarlı Kaşe Kumaş"
      : "1. Sınıf Kaşe Kumaş"
  }
  if (text.includes("kot tayt") || (text.includes("kot") && text.includes("likra"))) {
    return "Yüksek Likralı Esnek Denim / Kot Kumaş"
  }
  if (text.includes("jean") || text.includes("denim") || text.includes("kot")) {
    return text.includes("likra") ? "Likralı Denim / Kot Kumaş" : "1. Sınıf %100 Pamuk Denim Kumaş"
  }
  if (text.includes("triko") || text.includes("örgü") || text.includes("orgu")) {
    return "Yumuşak Dokulu 1. Sınıf Triko Kumaş"
  }
  if (text.includes("suni deri") || text.includes("deri")) {
    return "1. Sınıf Yumuşak Dokulu Suni Deri"
  }
  if (text.includes("kürk") || text.includes("kurk") || text.includes("peluş") || text.includes("pelus")) {
    return "1. Sınıf Yumuşak Peluş / Suni Kürk"
  }
  if (text.includes("saten")) {
    return "1. Sınıf İpeksi Saten Kumaş"
  }
  if (text.includes("keten")) {
    return "Doğal Dokulu Keten Karışımlı Kumaş"
  }
  if (text.includes("krep")) {
    return "1. Sınıf Dökümlü Krep Kumaş"
  }
  if (text.includes("scuba") || text.includes("dalgıç")) {
    return "Esnek Toparlayıcı Scuba / Likralı Kumaş"
  }
  if (text.includes("kadife") || text.includes("fitilli kadife")) {
    return "1. Sınıf Yumuşak Kadife Kumaş"
  }
  if (text.includes("şifon") || text.includes("sifon") || text.includes("tül")) {
    return "Astarlı Şifon / Tül Kumaş"
  }
  if (text.includes("pike")) {
    return "1. Sınıf Pamuklu Pike Kumaş"
  }
  if (text.includes("üç iplik") || text.includes("3 iplik") || text.includes("iki iplik") || text.includes("şardonlu")) {
    return "1. Sınıf Pamuklu Örme Kumaş"
  }
  if (text.includes("paraşüt") || text.includes("şişme")) {
    return "Su İtici Dokuma / Elyaf Dolgulu Kumaş"
  }
  if (text.includes("modal")) {
    return "1. Sınıf Modal / Pamuklu Kumaş"
  }
  if (text.includes("viskon")) {
    return "Nefes Alan Viskon / Pamuklu Kumaş"
  }
  return "1. Sınıf Dokuma / Pamuklu Kumaş"
}

function inferPatternFromProduct(title: string, desc: string): string {
  const text = `${title || ""} ${desc || ""}`.toLocaleLowerCase("tr-TR")
  if (text.includes("çizgili") || text.includes("cizgili")) return "Çizgili"
  if (text.includes("ekose") || text.includes("kareli")) return "Ekose / Kareli"
  if (text.includes("leopar") || text.includes("zebra")) return "Hayvan Desenli"
  if (text.includes("çiçek") || text.includes("cicek") || text.includes("floral")) return "Çiçek Desenli"
  if (text.includes("puantiye") || text.includes("benekli")) return "Puantiyeli"
  if (text.includes("kazayağı") || text.includes("kazayagi")) return "Kazayağı"
  if (text.includes("çift renk") || text.includes("iki renk") || text.includes("renk bloklu")) return "Çift Renk / Bloklu"
  if (text.includes("taşlı") || text.includes("payet") || text.includes("simli")) return "Taş & Işıltı Detaylı"
  if (text.includes("nakış") || text.includes("baskılı") || text.includes("baskili")) return "Baskı / Nakış Detaylı"
  return "Düz / Sade"
}

function inferSeasonLabel(title: string, desc: string): string {
  const text = `${title || ""} ${desc || ""}`.toLocaleLowerCase("tr-TR")
  if (
    text.includes("kaban") ||
    text.includes("mont") ||
    text.includes("kaşe") ||
    text.includes("kürk") ||
    text.includes("peluş") ||
    text.includes("triko") ||
    text.includes("kazak") ||
    text.includes("hırka") ||
    text.includes("şardonlu") ||
    text.includes("kadife") ||
    text.includes("boğazlı")
  ) {
    return "Sonbahar / Kış Koleksiyonu"
  }
  if (
    text.includes("ip askılı") ||
    text.includes("askılı") ||
    text.includes("şort") ||
    text.includes("keten") ||
    text.includes("kısa kollu") ||
    text.includes("straplez") ||
    text.includes("yazlık")
  ) {
    return "İlkbahar / Yaz Koleksiyonu"
  }
  return "4 Mevsim Yeni Sezon"
}

function inferFeatureLabel(title: string, desc: string): string {
  const text = `${title || ""} ${desc || ""}`.toLocaleLowerCase("tr-TR")
  const features: string[] = []
  if (text.includes("kürklü yaka") || text.includes("kürk yaka")) features.push("Kürklü Yaka")
  if (text.includes("kuşaklı") || text.includes("kemerli")) features.push("Kuşaklı / Kemerli")
  if (text.includes("astarlı")) features.push("İçi Astarlı")
  if (text.includes("yüksek bel") || text.includes("yuksel bel")) features.push("Yüksek Bel")
  if (text.includes("toparlayıcı") || text.includes("korse")) features.push("Toparlayıcı Kalıp")
  if (text.includes("en boy likra") || text.includes("likralı")) features.push("Esnek Likralı")
  if (text.includes("wide leg") || text.includes("bol paça")) features.push("Wide Leg Bol Paça")
  if (text.includes("baggy")) features.push("Baggy Rahat Kalıp")
  if (text.includes("oversize")) features.push("Oversize Rahat Kalıp")
  if (text.includes("yırtmaç")) features.push("Yırtmaç Detaylı")
  if (text.includes("polo yaka") || text.includes("polo")) features.push("Polo Yaka")
  if (text.includes("fularlı")) features.push("Fular Aksesuarlı")
  if (text.includes("kapüşonlu") || text.includes("kapşonlu")) features.push("Kapüşonlu")
  if (text.includes("çift renk")) features.push("Çift Renk Tasarım")

  if (features.length >= 2) {
    return `${features[0]} & ${features[1]}`
  }
  if (features.length === 1) {
    return `${features[0]} Özel Tasarım`
  }
  return "Tam Kalıp & Özenli İşçilik"
}

function cleanProductDescription(raw: string, fallbackTitle: string): string {
  const base = String(raw || "")
    .replace(/src="data:image\/[^"]+"/gi, "")
    .replace(/<br\s*\/?>/gi, " | ")
    .replace(/<\/p>|<\/li>|<\/div>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/={2,}/g, " : ")
    .replace(/-{3,}/g, " - ")
    .replace(/:{2,}/g, ": ")
    .replace(/([a-zçğıöşü)])([A-ZÇĞİÖŞÜ])/g, "$1. $2")
    .replace(/\s*\|\s*(\|\s*)+/g, " | ")
    .replace(/\s+/g, " ")
    .trim()

  if (!base || base.length < 25) {
    return `${fallbackTitle} - Çizgi Butik yeni sezon kadın giyim koleksiyonu. 1. sınıf kumaş kalitesi, tam kalıp kesim, güvenli ödeme ve Türkiye'nin her yerine hızlı kargo avantajıyla.`
  }
  return base.slice(0, 4800)
}

function buildRichHtmlDescription(
  title: string,
  cleanDesc: string,
  material: string,
  colorStr: string,
  sizeStr: string,
  freeShipping: boolean
): string {
  const shippingLine = freeShipping
    ? "Ücretsiz Kargo &amp; Aynı Gün Sevkiyat (Saat 14:00'e kadar verilen siparişlerde)"
    : "Aynı Gün Hızlı Kargo (3.000 TL ve üzeri siparişlerde Ücretsiz Kargo)"
  return (
    `<p><strong>${escapeXml(title)}</strong></p>` +
    `<p>${escapeXml(cleanDesc)}</p>` +
    `<ul>` +
    `<li><strong>Kumaş / Materyal:</strong> ${escapeXml(material)}</li>` +
    `<li><strong>Renk Seçenekleri:</strong> ${escapeXml(colorStr)}</li>` +
    `<li><strong>Beden Aralığı:</strong> ${escapeXml(sizeStr)}</li>` +
    `<li><strong>Teslimat &amp; İade:</strong> ${shippingLine} - 14 Gün Kolay İade &amp; Değişim</li>` +
    `</ul>`
  )
}

function buildProductHighlights(
  subType: string,
  material: string,
  featureLabel: string,
  colorStr: string,
  sizeSummary: string,
  freeShipping: boolean
): string[] {
  const highlights = [
    `${subType} - ${featureLabel}`,
    `Kumaş Kalitesi: ${material}`,
    `Mevcut Renkler: ${colorStr} | Bedenler: ${sizeSummary}`,
    freeShipping
      ? "Ücretsiz Kargo ve Sigortalı Hızlı Teslimat Avantajı"
      : "Saat 14:00'e Kadar Verilen Siparişlerde Aynı Gün Kargo (3.000 TL Üzeri Ücretsiz Kargo)",
    "14 Gün İçerisinde Koşulsuz Kolay İade ve Birebir Değişim Güvencesi",
  ]
  return highlights.map((h) => h.slice(0, 150))
}

function normalizeTryAmount(rawAmount: number): number {
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0
  return rawAmount >= 1000 ? rawAmount / 100 : rawAmount
}

function resolveExactProductPricing(
  product: any,
  isoCurrency: string,
  profitMarginPct: number
): {
  regularPrice: number
  effectivePrice: number
  hasDiscount: boolean
  discountPct: number
  saleEffectiveDate: string
} {
  const now = Date.now()
  const currUpper = isoCurrency.toUpperCase()
  const candidates: Array<{
    regular: number
    effective: number
    startsAt?: string | null
    endsAt?: string | null
  }> = []

  for (const variant of product?.variants || []) {
    // 1. Primary: Official Medusa V2 calculated_price (100% identical to Storefront getProductPrice)
    const cp = variant?.calculated_price
    if (cp && Number(cp.calculated_amount) > 0) {
      const calcVal = normalizeTryAmount(Number(cp.calculated_amount))
      const origRaw = Number(cp.original_amount ?? cp.calculated_amount)
      const origVal = Math.max(calcVal, normalizeTryAmount(origRaw))

      let startsAt: string | null = null
      let endsAt: string | null = null
      if (Array.isArray(variant?.prices)) {
        for (const p of variant.prices) {
          if (p?.price_list?.type === "sale" || p?.price_list_id) {
            if (p?.price_list?.starts_at) startsAt = String(p.price_list.starts_at)
            if (p?.price_list?.ends_at) endsAt = String(p.price_list.ends_at)
          }
        }
      }

      if (calcVal > 0) {
        candidates.push({ regular: origVal, effective: calcVal, startsAt, endsAt })
        continue
      }
    }

    // 2. Fallback: Inspect variant.prices + active Sale PriceList directly
    if (Array.isArray(variant?.prices) && variant.prices.length > 0) {
      const matchingPrices = variant.prices.filter((p: any) => {
        const c = String(p?.currency_code || "").toUpperCase()
        return Number(p?.amount) > 0 && (c === currUpper || c === "TRY")
      })
      const pool =
        matchingPrices.length > 0
          ? matchingPrices
          : variant.prices.filter((p: any) => Number(p?.amount) > 0)

      if (pool.length > 0) {
        const basePrices: number[] = []
        const salePrices: Array<{ amount: number; startsAt?: string; endsAt?: string }> = []

        for (const p of pool) {
          const val = normalizeTryAmount(Number(p.amount))
          if (val <= 0) continue
          const pl = p.price_list
          const hasPriceList = Boolean(p.price_list_id || pl)
          if (!hasPriceList) {
            basePrices.push(val)
          } else {
            const statusOk = !pl?.status || pl.status === "active"
            const startOk = !pl?.starts_at || new Date(pl.starts_at).getTime() <= now
            const endOk = !pl?.ends_at || new Date(pl.ends_at).getTime() >= now
            if (statusOk && startOk && endOk) {
              salePrices.push({
                amount: val,
                startsAt: pl?.starts_at ? String(pl.starts_at) : undefined,
                endsAt: pl?.ends_at ? String(pl.ends_at) : undefined,
              })
            }
          }
        }

        const allAmounts = pool.map((p: any) => normalizeTryAmount(Number(p.amount))).filter((v: number) => v > 0)
        const regular =
          basePrices.length > 0
            ? Math.min(...basePrices)
            : Math.max(...allAmounts)
        salePrices.sort((a, b) => a.amount - b.amount)
        const bestSale = salePrices.find((s) => s.amount < regular)

        if (bestSale) {
          candidates.push({
            regular,
            effective: bestSale.amount,
            startsAt: bestSale.startsAt,
            endsAt: bestSale.endsAt,
          })
        } else if (regular > 0) {
          candidates.push({ regular, effective: regular })
        }
      }
    }
  }

  // Sort by effective (selling) price ascending — matches Storefront's cheapestPrice()
  candidates.sort((a, b) => a.effective - b.effective)
  const chosen = candidates[0]

  let regularPrice = chosen?.regular || 0
  let effectivePrice = chosen?.effective || 0

  if (profitMarginPct && Number.isFinite(profitMarginPct) && profitMarginPct !== 0) {
    const mult = 1 + profitMarginPct / 100
    regularPrice = Math.round(regularPrice * mult * 100) / 100
    effectivePrice = Math.round(effectivePrice * mult * 100) / 100
  }

  const hasDiscount = regularPrice > 0 && effectivePrice > 0 && regularPrice > effectivePrice + 0.009
  const discountPct = hasDiscount
    ? Math.max(1, Math.round(((regularPrice - effectivePrice) / regularPrice) * 100))
    : 0

  const startIso = chosen?.startsAt
    ? new Date(chosen.startsAt).toISOString()
    : "2026-01-01T00:00:00+03:00"
  const endIso = chosen?.endsAt
    ? new Date(chosen.endsAt).toISOString()
    : "2027-12-31T23:59:59+03:00"

  return {
    regularPrice,
    effectivePrice,
    hasDiscount,
    discountPct,
    saleEffectiveDate: `${startIso}/${endIso}`,
  }
}

function resolveCanonicalStorefrontUrl(): string {
  const raw =
    process.env.STOREFRONT_URL ||
    process.env.NEXT_PUBLIC_STOREFRONT_URL ||
    "https://cizgibutik.com"
  if (
    !raw ||
    raw.includes("localhost") ||
    raw.includes("127.0.0.1") ||
    raw.includes("0.0.0.0") ||
    raw.includes("api.cizgibutik.com")
  ) {
    return "https://cizgibutik.com"
  }
  return raw.replace(/\/+$/, "").replace(/^https?:\/\/www\./, "https://")
}

function escapeXml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function safeCdata(str: string): string {
  const stripped = String(str || "")
    .replace(/\]\]>/g, "]]&gt;")
    .trim()
  return `<![CDATA[${stripped}]]>`
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const id = req.params.id
    if (!id) {
      return res.status(400).json({ error: "Feed ID is required" })
    }

    let feeds = getXmlFeeds()
    if (!feeds.some((f) => f.id === id)) {
      try {
        const storeModule = req.scope.resolve(Modules.STORE)
        const stores = await storeModule.listStores({}, { select: ["id", "metadata"] })
        const dbFeeds = stores[0]?.metadata?.xml_feeds as XmlFeedConfig[] | undefined
        if (Array.isArray(dbFeeds) && dbFeeds.length > 0) {
          feeds = [...dbFeeds, ...feeds]
        }
      } catch {}
    }

    const feed: XmlFeedConfig = feeds.find((f) => f.id === id) || {
      id,
      name: "Çizgi Butik Meta & Google Katalog",
      format: "Facebook - Instagram Katalog",
      currency: "TRY",
      language: "Varsayılan",
      product_source: "Çizgi Butik",
      categories: [],
      brands: "Marka Seçilmedi",
      price_type: "Varsayılan Satış Fiyatı",
      status: "Aktif Olanlar",
      stock_status: "Tümü",
      min_stock: -9999,
      add_barcode: "Eklensin",
      profit_margin: 0,
      hide_no_image: true,
    }

    const rawCurr = (feed.currency || "TRY").trim().toUpperCase()
    const isoCurrency = rawCurr === "TL" || rawCurr === "₺" || !rawCurr ? "TRY" : rawCurr

    // Resolve Region ID so Medusa V2 QueryContext computes exact Sale Price List calculated_price
    let targetRegionId: string | undefined
    try {
      const regionModule = req.scope.resolve(Modules.REGION)
      const regions = await regionModule.listRegions({}, { select: ["id", "currency_code"] })
      const matchedRegion =
        regions.find((r: any) => String(r.currency_code || "").toUpperCase() === isoCurrency) ||
        regions.find((r: any) => String(r.currency_code || "").toUpperCase() === "TRY") ||
        regions[0]
      targetRegionId = matchedRegion?.id
    } catch {}

    const catalogState = readCatalogState()
    const catalogBrands: BrandItem[] = catalogState?.brands || []
    const catalogTags: ProductTagItem[] = catalogState?.tags || []

    const query = req.scope.resolve("query")
    const { data: products } = await query.graph({
      entity: "product",
      fields: [
        "id",
        "title",
        "subtitle",
        "description",
        "handle",
        "thumbnail",
        "status",
        "material",
        "metadata",
        "tags.*",
        "categories.*",
        "categories.parent_category.*",
        "images.*",
        "options.*",
        "options.values.*",
        "variants.*",
        "variants.options.*",
        "variants.calculated_price.*",
        "variants.prices.*",
        "variants.prices.price_list.*",
      ],
      context: {
        variants: {
          calculated_price: QueryContext({
            currency_code: isoCurrency.toLowerCase(),
            ...(targetRegionId ? { region_id: targetRegionId } : {}),
          }),
        },
      },
      pagination: { skip: 0, take: 9999 },
    })

    let filteredProducts = products || []

    if (feed.status === "Aktif Olanlar") {
      filteredProducts = filteredProducts.filter((p: any) => p.status === "published")
    }

    if (feed.hide_no_image) {
      filteredProducts = filteredProducts.filter(
        (p: any) => p.thumbnail || (p.images && p.images.length > 0)
      )
    }

    if (
      Array.isArray(feed.categories) &&
      feed.categories.length > 0 &&
      !feed.categories.includes("all")
    ) {
      filteredProducts = filteredProducts.filter((p: any) => {
        if (!p.categories) return false
        return p.categories.some((cat: any) => feed.categories.includes(cat.id))
      })
    }

    const storefrontUrl = resolveCanonicalStorefrontUrl()

    const normalizeFeedImageUrl = (url?: string | null): string => {
      if (!url) return ""
      let u = url.trim()
      if (u.startsWith("data:")) return ""
      if (u.includes("cdn.qukasoft.com") || u.includes("fametarz.com")) {
        const filename = u.split("/").pop()
        u = `${storefrontUrl}/uploads/${filename}`
      } else if (u.startsWith("/")) {
        u = `${storefrontUrl}${u}`
      }
      if (u.includes("cdn.dsmcdn.com/mnresize/")) {
        u = u.replace(/\/mnresize\/\d+\/-\//, "/")
      }
      return u
    }

    const profitMarginPct = Number(feed.profit_margin || 0)

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`
    xml += `<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">\n`
    xml += `  <channel>\n`
    xml += `    <title>${escapeXml(feed.name || "Çizgi Butik")}</title>\n`
    xml += `    <link>${escapeXml(storefrontUrl)}</link>\n`
    xml += `    <description>${escapeXml(feed.name || "Çizgi Butik")} Resmi Ürün Kataloğu</description>\n`

    filteredProducts.forEach((product: any) => {
      if (!product || !product.handle) return

      const pricing = resolveExactProductPricing(product, isoCurrency, profitMarginPct)
      // Skip products without any valid positive price rather than inventing fake prices
      if (!pricing.effectivePrice || pricing.effectivePrice <= 0) return

      const link = `${storefrontUrl}/tr/products/${encodeURIComponent(product.handle)}`

      const allCandidateUrls: string[] = []
      if (product.thumbnail) allCandidateUrls.push(product.thumbnail)
      if (Array.isArray(product.images)) {
        for (const img of product.images) {
          if (img?.url && !allCandidateUrls.includes(img.url)) {
            allCandidateUrls.push(img.url)
          }
        }
      }

      const finalUrls = allCandidateUrls.map(normalizeFeedImageUrl).filter(Boolean)
      if (finalUrls.length === 0) return

      const primaryImage = finalUrls[0]
      const additionalImages = finalUrls.slice(1, 11)

      const rawTitle = String(product.title || "").trim()
      const cleanDesc = cleanProductDescription(product.description || "", rawTitle)

      const firstVariant = product.variants?.[0]
      const itemId = String(product.id)
      const rawSku =
        String(product.metadata?.sku || firstVariant?.sku || "").trim() ||
        `CB-${String(product.id).slice(-8).toUpperCase()}`
      const itemGroupId = String(product.handle || product.metadata?.sku || product.id).slice(0, 50)

      const existingBarcode = String(
        firstVariant?.barcode || firstVariant?.ean || firstVariant?.upc || ""
      ).replace(/[^0-9]/g, "")
      const gtin =
        existingBarcode.length === 12 || existingBarcode.length === 13
          ? existingBarcode
          : generateValidEan13(String(product.id || product.handle))

      let catLabel = "Kadın Giyim & Yeni Sezon Kombin"
      if (Array.isArray(product.categories) && product.categories.length > 0) {
        catLabel = product.categories[0].name || catLabel
      }

      const subType = inferSpecificSubType(catLabel, rawTitle)
      const richProductType = buildRichProductType(product, catLabel, subType)
      const googleCategory = resolveGoogleProductCategory(catLabel, rawTitle)
      const fbCategory = resolveFacebookProductCategory(catLabel, rawTitle)
      const brand = inferBrandFromProduct(product, catalogBrands, feed.product_source)
      const { feedColor, colorCount } = inferColorsFromProduct(product, rawTitle, cleanDesc)
      const { sizeString, sizeSummary, sizeType } = inferSizesFromProduct(product)
      const material = inferMaterialFromProduct(product, rawTitle, cleanDesc)
      const pattern = inferPatternFromProduct(rawTitle, cleanDesc)
      const seasonLabel = inferSeasonLabel(rawTitle, cleanDesc)
      const featureLabel = inferFeatureLabel(rawTitle, cleanDesc)

      const isFreeShipping = pricing.effectivePrice >= 3000
      const shippingCost = isFreeShipping ? "0.00" : "60.00"

      // Product-specific custom labels (0..4) — zero duplicate labels, tailored for Shopping & Meta ad segmentation
      const customLabel0 = subType
      const customLabel1 = seasonLabel
      const customLabel2 = pricing.hasDiscount
        ? isFreeShipping
          ? `İndirimli (%${pricing.discountPct}) | Ücretsiz Kargo`
          : `İndirimli Fırsat (%${pricing.discountPct})`
        : isFreeShipping
          ? "Ücretsiz Kargo Avantajı"
          : "Aynı Gün Hızlı Kargo"
      const customLabel3 = featureLabel

      const assignedCatalogTags = catalogTags
        .filter(
          (t) =>
            t.active !== false &&
            Array.isArray(t.product_ids) &&
            t.product_ids.includes(product.id)
        )
        .map((t) => t.name.trim())
        .filter(Boolean)
      const medusaTags = Array.isArray(product.tags)
        ? product.tags.map((t: any) => String(t?.value || "").trim()).filter(Boolean)
        : []
      const mergedProductTags = Array.from(new Set([...assignedCatalogTags, ...medusaTags]))
      const customLabel4 =
        mergedProductTags.length > 0
          ? mergedProductTags.slice(0, 2).join(" | ")
          : colorCount > 1
            ? `${colorCount} Renk Seçeneği | ${sizeSummary}`
            : sizeSummary

      const richHtmlDesc = buildRichHtmlDescription(
        rawTitle,
        cleanDesc,
        material,
        feedColor,
        sizeString,
        isFreeShipping
      )
      const highlights = buildProductHighlights(
        subType,
        material,
        featureLabel,
        feedColor,
        sizeSummary,
        isFreeShipping
      )

      const priceString = `${pricing.regularPrice.toFixed(2)} ${isoCurrency}`
      const salePriceString = `${pricing.effectivePrice.toFixed(2)} ${isoCurrency}`

      const videoUrl = String(product.metadata?.video_url || product.metadata?.video || "").trim()

      xml += `    <item>\n`
      xml += `      <g:id>${escapeXml(itemId)}</g:id>\n`
      xml += `      <g:item_group_id>${escapeXml(itemGroupId)}</g:item_group_id>\n`
      xml += `      <title>${safeCdata(rawTitle)}</title>\n`
      xml += `      <description>${safeCdata(cleanDesc)}</description>\n`
      xml += `      <g:rich_text_description>${safeCdata(richHtmlDesc)}</g:rich_text_description>\n`
      xml += `      <link>${escapeXml(link)}</link>\n`
      xml += `      <g:image_link>${escapeXml(primaryImage)}</g:image_link>\n`
      for (const addImg of additionalImages) {
        xml += `      <g:additional_image_link>${escapeXml(addImg)}</g:additional_image_link>\n`
      }
      if (videoUrl && /^https?:\/\//i.test(videoUrl)) {
        xml += `      <g:video_link>${escapeXml(videoUrl)}</g:video_link>\n`
      }
      xml += `      <g:availability>in stock</g:availability>\n`
      xml += `      <g:condition>new</g:condition>\n`
      xml += `      <g:price>${priceString}</g:price>\n`
      if (pricing.hasDiscount) {
        xml += `      <g:sale_price>${salePriceString}</g:sale_price>\n`
        xml += `      <g:sale_price_effective_date>${escapeXml(pricing.saleEffectiveDate)}</g:sale_price_effective_date>\n`
      }
      xml += `      <g:brand>${escapeXml(brand)}</g:brand>\n`
      xml += `      <g:gtin>${escapeXml(gtin)}</g:gtin>\n`
      xml += `      <g:mpn>${escapeXml(rawSku)}</g:mpn>\n`
      xml += `      <g:identifier_exists>yes</g:identifier_exists>\n`
      xml += `      <g:google_product_category>${escapeXml(googleCategory)}</g:google_product_category>\n`
      xml += `      <g:fb_product_category>${escapeXml(fbCategory)}</g:fb_product_category>\n`
      xml += `      <g:product_type>${escapeXml(richProductType)}</g:product_type>\n`
      xml += `      <g:gender>female</g:gender>\n`
      xml += `      <g:age_group>adult</g:age_group>\n`
      xml += `      <g:color>${escapeXml(feedColor)}</g:color>\n`
      xml += `      <g:size>${escapeXml(sizeString)}</g:size>\n`
      xml += `      <g:size_system>EU</g:size_system>\n`
      xml += `      <g:size_type>${escapeXml(sizeType)}</g:size_type>\n`
      xml += `      <g:material>${escapeXml(material)}</g:material>\n`
      xml += `      <g:pattern>${escapeXml(pattern)}</g:pattern>\n`
      xml += `      <g:custom_label_0>${escapeXml(customLabel0)}</g:custom_label_0>\n`
      xml += `      <g:custom_label_1>${escapeXml(customLabel1)}</g:custom_label_1>\n`
      xml += `      <g:custom_label_2>${escapeXml(customLabel2)}</g:custom_label_2>\n`
      xml += `      <g:custom_label_3>${escapeXml(customLabel3)}</g:custom_label_3>\n`
      xml += `      <g:custom_label_4>${escapeXml(customLabel4)}</g:custom_label_4>\n`
      for (const hl of highlights) {
        xml += `      <g:product_highlight>${escapeXml(hl)}</g:product_highlight>\n`
      }
      xml += `      <g:product_detail>\n`
      xml += `        <g:section_name>Ürün Özellikleri</g:section_name>\n`
      xml += `        <g:attribute_name>Kumaş / Materyal</g:attribute_name>\n`
      xml += `        <g:attribute_value>${escapeXml(material)}</g:attribute_value>\n`
      xml += `      </g:product_detail>\n`
      xml += `      <g:product_detail>\n`
      xml += `        <g:section_name>Ürün Özellikleri</g:section_name>\n`
      xml += `        <g:attribute_name>Model / Tasarım</g:attribute_name>\n`
      xml += `        <g:attribute_value>${escapeXml(`${subType} (${featureLabel})`)}</g:attribute_value>\n`
      xml += `      </g:product_detail>\n`
      xml += `      <g:product_detail>\n`
      xml += `        <g:section_name>Ürün Özellikleri</g:section_name>\n`
      xml += `        <g:attribute_name>Sezon</g:attribute_name>\n`
      xml += `        <g:attribute_value>${escapeXml(seasonLabel)}</g:attribute_value>\n`
      xml += `      </g:product_detail>\n`
      xml += `      <g:shipping>\n`
      xml += `        <g:country>TR</g:country>\n`
      xml += `        <g:service>Standart Kargo</g:service>\n`
      xml += `        <g:price>${shippingCost} ${isoCurrency}</g:price>\n`
      xml += `        <g:min_handling_time>0</g:min_handling_time>\n`
      xml += `        <g:max_handling_time>1</g:max_handling_time>\n`
      xml += `        <g:min_transit_time>0</g:min_transit_time>\n`
      xml += `        <g:max_transit_time>3</g:max_transit_time>\n`
      xml += `      </g:shipping>\n`
      xml += `    </item>\n`
    })

    xml += `  </channel>\n`
    xml += `</rss>`

    res.setHeader("Content-Type", "application/xml; charset=utf-8")
    res.setHeader("Cache-Control", "no-store, max-age=0")
    res.send(xml)
  } catch (error) {
    console.error("Error generating XML feed:", error)
    res.status(500).json({ error: "Internal server error" })
  }
}
