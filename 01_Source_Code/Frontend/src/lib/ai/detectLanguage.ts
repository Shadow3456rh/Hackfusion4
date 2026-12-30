export interface DetectedLanguage {
  code: string;
  name: string;
  nativeName: string;
  speechLang: string;
  confidence?: number;
  script?: string;
}

export interface SupportedLanguageOption {
  code: string;
  name: string;
  nativeName: string;
  speechLang: string;
}

export const ALL_INDIAN_LANGUAGES: SupportedLanguageOption[] = [
  {
    code: "auto",
    name: "Auto-Detect",
    nativeName: "All Indian Languages",
    speechLang: "auto",
  },
  {
    code: "hi",
    name: "Hindi",
    nativeName: "हिन्दी",
    speechLang: "hi-IN",
  },
  {
    code: "mr",
    name: "Marathi",
    nativeName: "मराठी",
    speechLang: "mr-IN",
  },
  {
    code: "en",
    name: "English (India)",
    nativeName: "English",
    speechLang: "en-IN",
  },
  {
    code: "ta",
    name: "Tamil",
    nativeName: "தமிழ்",
    speechLang: "ta-IN",
  },
  {
    code: "te",
    name: "Telugu",
    nativeName: "తెలుగు",
    speechLang: "te-IN",
  },
  {
    code: "kn",
    name: "Kannada",
    nativeName: "ಕನ್ನಡ",
    speechLang: "kn-IN",
  },
  {
    code: "ml",
    name: "Malayalam",
    nativeName: "മലയാളം",
    speechLang: "ml-IN",
  },
  {
    code: "bn",
    name: "Bengali",
    nativeName: "বাংলা",
    speechLang: "bn-IN",
  },
  {
    code: "gu",
    name: "Gujarati",
    nativeName: "ગુજરાતી",
    speechLang: "gu-IN",
  },
  {
    code: "pa",
    name: "Punjabi",
    nativeName: "ਪੰਜਾਬੀ",
    speechLang: "pa-IN",
  },
  {
    code: "or",
    name: "Odia",
    nativeName: "ଓଡ଼ିଆ",
    speechLang: "or-IN",
  },
  {
    code: "ur",
    name: "Urdu",
    nativeName: "اردو",
    speechLang: "ur-IN",
  },
  {
    code: "mixed",
    name: "Hinglish / Code-Mixed",
    nativeName: "हिंग्लिश / Code-Mixed",
    speechLang: "hi-IN",
  },
];

export const INDIAN_LOCALE_BY_CODE: Record<string, DetectedLanguage> = {
  auto: {
    code: "auto",
    name: "Auto-Detect (All Indian Languages)",
    nativeName: "All Indian Languages",
    speechLang: "en-IN",
    confidence: 1.0,
    script: "Auto",
  },
  en: {
    code: "en",
    name: "English (India)",
    nativeName: "English",
    speechLang: "en-IN",
    confidence: 0.95,
    script: "Latin",
  },
  hi: {
    code: "hi",
    name: "Hindi",
    nativeName: "हिन्दी",
    speechLang: "hi-IN",
    confidence: 0.95,
    script: "Devanagari",
  },
  mr: {
    code: "mr",
    name: "Marathi",
    nativeName: "मराठी",
    speechLang: "mr-IN",
    confidence: 0.95,
    script: "Devanagari",
  },
  ta: {
    code: "ta",
    name: "Tamil",
    nativeName: "தமிழ்",
    speechLang: "ta-IN",
    confidence: 0.95,
    script: "Tamil",
  },
  te: {
    code: "te",
    name: "Telugu",
    nativeName: "తెలుగు",
    speechLang: "te-IN",
    confidence: 0.95,
    script: "Telugu",
  },
  kn: {
    code: "kn",
    name: "Kannada",
    nativeName: "ಕನ್ನಡ",
    speechLang: "kn-IN",
    confidence: 0.95,
    script: "Kannada",
  },
  ml: {
    code: "ml",
    name: "Malayalam",
    nativeName: "മലയാളം",
    speechLang: "ml-IN",
    confidence: 0.95,
    script: "Malayalam",
  },
  bn: {
    code: "bn",
    name: "Bengali",
    nativeName: "বাংলা",
    speechLang: "bn-IN",
    confidence: 0.95,
    script: "Bengali",
  },
  gu: {
    code: "gu",
    name: "Gujarati",
    nativeName: "ગુજરાતી",
    speechLang: "gu-IN",
    confidence: 0.95,
    script: "Gujarati",
  },
  pa: {
    code: "pa",
    name: "Punjabi",
    nativeName: "ਪੰਜਾਬੀ",
    speechLang: "pa-IN",
    confidence: 0.95,
    script: "Gurmukhi",
  },
  or: {
    code: "or",
    name: "Odia",
    nativeName: "ଓଡ଼ିଆ",
    speechLang: "or-IN",
    confidence: 0.95,
    script: "Odia",
  },
  ur: {
    code: "ur",
    name: "Urdu",
    nativeName: "اردو",
    speechLang: "ur-IN",
    confidence: 0.95,
    script: "Perso-Arabic",
  },
  mixed: {
    code: "mixed",
    name: "Indian Code-Mixed",
    nativeName: "Hinglish / Code-Mixed",
    speechLang: "hi-IN",
    confidence: 0.85,
    script: "Latin",
  },
};

// ============================================================================
// DEVANAGARI LEXICONS: Distinguish Marathi vs Hindi
// ============================================================================

const DEVANAGARI_MARATHI_MARKERS = new Set([
  "आहे", "आहेत", "नाही", "नाहीत", "येथे", "इथे", "तिथे", "माझ्या", "माझी", "माझे",
  "आमच्या", "आमची", "आमचे", "तुझ्या", "तुझी", "तुझे", "तुमच्या", "तुमची", "तुमचे",
  "रस्ता", "पाणी", "कुठे", "काय", "कसा", "कशी", "कसे", "करा", "करावे", "करावा",
  "झाले", "झाला", "झाली", "येत", "तक्रार", "कृपया", "आम्ही", "होते", "होता", "होती",
  "केले", "केला", "केली", "सांगा", "नसून", "पाहिजे", "द्या", "घ्या", "खूप", "मोठा",
  "मोठी", "मोठे", "खड्डा", "खड्डे", "कचरा", "लाईट", "दिवा", "नळ", "वीज", "दुरुस्त",
  "लवकर", "मदत", "समस्या", "नागरिक", "प्रभाग", "महापालिका", "गटार", "दुर्गंधी",
  "वाहतूक", "पाहणी", "रस्त्यावर", "कधी", "कशा", "कशासाठी", "झालेला", "झालेली"
]);

const DEVANAGARI_HINDI_MARKERS = new Set([
  "है", "हैं", "था", "थी", "थे", "नहीं", "मेरा", "मेरी", "मेरे", "हमारा", "हमारी",
  "हमारे", "सड़क", "गड्ढा", "गड्ढे", "कचरा", "पानी", "बिजली", "करो", "कीजिए",
  "होगा", "होगी", "होंगे", "रहा", "रही", "रहे", "बहुत", "किधर", "कहाँ", "यहाँ",
  "वहाँ", "समस्या", "शिकायत", "जल्दी", "कृपया", "नाली", "टूटा", "टूटी", "खराब",
  "साफ", "गंदगी", "मदद", "चाहिए", "लोग", "परेशानी", "नगर", "निगम", "रोड", "गली",
  "गाड़ी", "बच्चे", "बुजुर्ग", "गिर", "गया", "गई", "गए", "अस्पताल", "पाइप", "लीक"
]);

// ============================================================================
// ROMANIZED LEXICONS (Phonetic Transliteration)
// ============================================================================

const ROMAN_MARATHI_WORDS = new Set([
  "aahe", "aahet", "ahe", "ahet", "nahi", "nahit", "aamhi", "amhi", "aamcha",
  "aamchi", "aamchya", "amcha", "amchi", "amchya", "majha", "majhi", "majhe",
  "tujha", "tujhi", "kuthe", "kothe", "kay", "kaay", "kiti", "kasa", "kashi",
  "kase", "khup", "khoop", "motha", "mothi", "mothe", "khadda", "khadde",
  "jhala", "jhali", "jhalay", "zala", "zali", "zalay", "yethe", "ithe", "tithe",
  "takraar", "takrar", "karave", "karava", "dya", "ghya", "saheb", "bhavano",
  "nall", "diva", "pan", "ani", "aani", "tar", "gela", "geli", "gele", "yeun",
  "karun", "pahije", "sodva", "durust", "divas", "madat", "garaj", "aarogya",
  "gatar", "durgandhi", "vahtuk", "panyachi", "rastyaver", "rastyaache", "karan",
  "kela", "keli", "kiti", "lavkar", "nagarpalika", "mahanagarpalika", "samashya"
]);

const ROMAN_HINDI_WORDS = new Set([
  "hai", "hain", "ho", "hoon", "hun", "tha", "thi", "the", "nahi", "nahin",
  "mat", "kya", "kahan", "kaha", "kidhar", "idhar", "udhar", "yahan", "wahan",
  "kaun", "kab", "kaise", "kyun", "kyu", "bahut", "bohot", "bada", "badi",
  "bade", "chota", "choti", "pani", "paani", "sadak", "rasta", "gaddha",
  "gaddhe", "kachra", "ganda", "gandagi", "kharab", "toota", "tooti", "bhi",
  "se", "mein", "me", "ko", "ka", "ki", "ke", "karo", "kijiye", "kare",
  "karna", "karein", "raha", "rahi", "rahe", "hoga", "hogi", "hoge", "bhai",
  "bhaiya", "jaldi", "nalla", "nalli", "bijli", "batti", "shikayat", "samasya",
  "madad", "dekho", "dekh", "bolo", "sun", "chahiye", "zarurat", "pareshani",
  "gaadi", "gir", "gaya", "gayi", "gaye", "aaya", "aayi", "aaye", "aur",
  "lekin", "par", "logon", "humara", "humari", "mera", "meri", "mere", "apna",
  "apni", "thik", "theek", "roko", "bachao", "aage", "piche", "andar", "bahar"
]);

const ROMAN_TAMIL_WORDS = new Set([
  "vanakkam", "romba", "periya", "chinna", "thanni", "thani", "varala", "varudhu",
  "varuthu", "illa", "illai", "irukku", "iruku", "irukkanga", "enge", "engada",
  "enna", "epdi", "eppadi", "eppo", "ippo", "kooda", "theruvu", "saalai",
  "salai", "roatu", "kuppai", "kudineer", "panna", "pannunga", "seiyavum",
  "mudiyala", "kashtam", "kashtama", "seekiram", "pathu", "paarunga", "nalla",
  "illada", "solunga", "engalukku", "thondaravu", "prachanai"
]);

const ROMAN_TELUGU_WORDS = new Set([
  "namaskaram", "chala", "chaala", "pedda", "chinna", "neellu", "neeru", "undi",
  "ledu", "ravadam", "ekkada", "emi", "enti", "ela", "eppudu", "ippudu",
  "roaddhu", "guntalu", "chettu", "chetha", "cheechi", "cheyandi", "cheyali",
  "kavali", "kastam", "kastamga", "tvaraga", "chudandi", "samasyalu", "manchi",
  "raavatam", "chesaru", "baga", "maaku", "ibbandi", "chudandi"
]);

const ROMAN_BENGALI_WORDS = new Set([
  "nomoshkar", "khub", "boro", "choto", "jol", "asche", "na", "ache", "nei",
  "kothay", "ki", "kemon", "kokhon", "ekhon", "rasta", "gorto", "norbhoje",
  "nodoma", "moyla", "korun", "korte", "hobe", "lagbe", "oshubidha", "taratari",
  "dekhun", "shomosya", "manush", "amader", "doya", "kore", "thik"
]);

const ROMAN_KANNADA_WORDS = new Set([
  "namaskara", "thumba", "thumbaane", "dodda", "chikka", "neeru", "baralla",
  "ide", "illa", "elli", "yelli", "enu", "hege", "yaavaga", "ega", "rasthe",
  "guddi", "kachada", "maadi", "maadbeku", "beku", "kashta", "bega", "nodi",
  "samassye", "namage", "dayavittu", "thondare"
]);

const ROMAN_MALAYALAM_WORDS = new Set([
  "namaskaram", "valare", "valiya", "cheriya", "vellam", "varunnilla", "undu",
  "illa", "evide", "entha", "engane", "eppol", "ippol", "roddil", "kuzhi",
  "maalinyam", "cheyyuka", "cheyyanam", "venam", "buddhimuttu", "vegam",
  "nokkoo", "njangal", "prashnam"
]);

const ROMAN_GUJARATI_WORDS = new Set([
  "namaste", "kem", "cho", "bahu", "moto", "moti", "paani", "aavtu", "nathi",
  "che", "kya", "kare", "hove", "rasto", "khaado", "kachro", "karo", "karvanu",
  "joie", "takleef", "jaldi", "juo", "amone", "muskeli"
]);

const ROMAN_PUNJABI_WORDS = new Set([
  "sat", "sri", "akal", "bahut", "vadda", "chota", "paani", "aaunda", "nahi",
  "hega", "kithe", "kivein", "kadon", "hunn", "sadak", "khadda", "kuda",
  "karo", "karna", "chahida", "pareshani", "chheti", "vekho", "tussi", "saada"
]);

const ROMAN_URDU_WORDS = new Set([
  "aadab", "assalam", "alaikum", "janaab", "masla", "kharabi", "tamir",
  "intezamia", "shikayat", "zaroorat", "tameer", "huzoor", "badbu", "tashweesh"
]);

const ENGLISH_WORDS = new Set([
  "the", "is", "are", "was", "were", "this", "that", "there", "here", "it",
  "in", "on", "at", "to", "for", "with", "from", "by", "of", "and", "or",
  "civic", "service", "issue", "problem", "broken", "damaged", "delay",
  "complaint", "accident", "danger", "dangerous", "urgent", "public",
  "please", "fix", "repair", "clean", "help", "area", "near", "square",
  "junction", "ward", "colony", "citizen", "people", "days", "weeks"
]);

/**
 * Automatically detects the Indian language (or English / code-mixed) from input text.
 * Runs instantly on complete sentences as well as interim 1-word speech tokens.
 */
export function detectIndianLanguage(text: string): DetectedLanguage {
  const trimmed = (text || "").trim();
  if (!trimmed) return INDIAN_LOCALE_BY_CODE.auto;

  // 1. Script-based Unicode detection across Indian scripts
  if (/[\u0B80-\u0BFF]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.ta, confidence: 0.99, script: "Tamil" };
  }
  if (/[\u0C00-\u0C7F]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.te, confidence: 0.99, script: "Telugu" };
  }
  if (/[\u0C80-\u0CFF]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.kn, confidence: 0.99, script: "Kannada" };
  }
  if (/[\u0D00-\u0D7F]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.ml, confidence: 0.99, script: "Malayalam" };
  }
  if (/[\u0980-\u09FF]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.bn, confidence: 0.99, script: "Bengali" };
  }
  if (/[\u0A80-\u0AFF]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.gu, confidence: 0.99, script: "Gujarati" };
  }
  if (/[\u0A00-\u0A7F]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.pa, confidence: 0.99, script: "Gurmukhi" };
  }
  if (/[\u0B00-\u0B7F]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.or, confidence: 0.99, script: "Odia" };
  }
  if (/[\u0600-\u06FF]/.test(trimmed)) {
    return { ...INDIAN_LOCALE_BY_CODE.ur, confidence: 0.99, script: "Perso-Arabic" };
  }

  // 2. Devanagari: Differentiate Marathi vs Hindi
  if (/[\u0900-\u097F]/.test(trimmed)) {
    // ळ (\u0933) is exclusively Marathi in Devanagari civic text
    if (/[\u0933]/.test(trimmed)) {
      return { ...INDIAN_LOCALE_BY_CODE.mr, confidence: 0.98, script: "Devanagari" };
    }

    const devanagariTokens = trimmed.split(/[\s,।!?.]+/).filter(Boolean);
    let mrScore = 0;
    let hiScore = 0;

    for (const token of devanagariTokens) {
      if (DEVANAGARI_MARATHI_MARKERS.has(token)) mrScore += 2;
      if (DEVANAGARI_HINDI_MARKERS.has(token)) hiScore += 2;
    }

    if (mrScore > hiScore) {
      return { ...INDIAN_LOCALE_BY_CODE.mr, confidence: 0.95, script: "Devanagari" };
    }
    if (hiScore > mrScore) {
      return { ...INDIAN_LOCALE_BY_CODE.hi, confidence: 0.95, script: "Devanagari" };
    }

    // Default Devanagari preference if neutral
    return { ...INDIAN_LOCALE_BY_CODE.hi, confidence: 0.85, script: "Devanagari" };
  }

  // 3. Romanized / Latin script detection with multi-lingual token scoring
  const cleanTokens = trimmed
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);

  if (cleanTokens.length === 0) {
    return INDIAN_LOCALE_BY_CODE.auto;
  }

  let hindiScore = 0;
  let marathiScore = 0;
  let tamilScore = 0;
  let teluguScore = 0;
  let bengaliScore = 0;
  let kannadaScore = 0;
  let malayalamScore = 0;
  let gujaratiScore = 0;
  let punjabiScore = 0;
  let urduScore = 0;
  let englishScore = 0;

  for (const word of cleanTokens) {
    // High-weight specific markers
    if (word === "aahe" || word === "aahet" || word === "ahe" || word === "ahet") {
      marathiScore += 5;
    } else if (word === "hai" || word === "hain") {
      hindiScore += 4;
    } else if (word === "thanni" || word === "irukku" || word === "varala") {
      tamilScore += 5;
    } else if (word === "neellu" || word === "undi" || word === "ledu") {
      teluguScore += 5;
    } else if (word === "jol" || word === "ache" || word === "nei") {
      bengaliScore += 5;
    }

    if (ROMAN_MARATHI_WORDS.has(word)) marathiScore += 2;
    if (ROMAN_HINDI_WORDS.has(word)) hindiScore += 2;
    if (ROMAN_TAMIL_WORDS.has(word)) tamilScore += 2;
    if (ROMAN_TELUGU_WORDS.has(word)) teluguScore += 2;
    if (ROMAN_BENGALI_WORDS.has(word)) bengaliScore += 2;
    if (ROMAN_KANNADA_WORDS.has(word)) kannadaScore += 2;
    if (ROMAN_MALAYALAM_WORDS.has(word)) malayalamScore += 2;
    if (ROMAN_GUJARATI_WORDS.has(word)) gujaratiScore += 2;
    if (ROMAN_PUNJABI_WORDS.has(word)) punjabiScore += 2;
    if (ROMAN_URDU_WORDS.has(word)) urduScore += 2;
    if (ENGLISH_WORDS.has(word)) englishScore += 1.5;
  }

  const scores: [string, number][] = [
    ["mr", marathiScore],
    ["hi", hindiScore],
    ["ta", tamilScore],
    ["te", teluguScore],
    ["bn", bengaliScore],
    ["kn", kannadaScore],
    ["ml", malayalamScore],
    ["gu", gujaratiScore],
    ["pa", punjabiScore],
    ["ur", urduScore],
    ["en", englishScore],
  ];

  scores.sort((a, b) => b[1] - a[1]);
  const [topCode, topScore] = scores[0];

  // If Indian code-mixed with both English and Hindi/Marathi
  if (topScore > 0) {
    if (
      (topCode === "hi" || topCode === "mr") &&
      englishScore >= 2 &&
      topScore >= 2
    ) {
      return {
        ...INDIAN_LOCALE_BY_CODE.mixed,
        confidence: 0.9,
        script: "Latin (Code-Mixed)",
      };
    }

    if (topScore >= 2 || (cleanTokens.length <= 3 && topScore >= 1)) {
      const match = INDIAN_LOCALE_BY_CODE[topCode] || INDIAN_LOCALE_BY_CODE.en;
      return {
        ...match,
        confidence: Math.min(0.98, 0.6 + topScore * 0.1),
        script: "Latin",
      };
    }
  }

  // Default to English if predominantly Latin civic vocabulary
  if (englishScore > 0) {
    return { ...INDIAN_LOCALE_BY_CODE.en, confidence: 0.85, script: "Latin" };
  }

  return { ...INDIAN_LOCALE_BY_CODE.en, confidence: 0.7, script: "Latin" };
}

export function getDetectedLanguageByCode(code?: string | null): DetectedLanguage {
  if (!code || code === "auto") return INDIAN_LOCALE_BY_CODE.auto;
  const normalized = code.toLowerCase().split("-")[0];
  return (
    INDIAN_LOCALE_BY_CODE[normalized] || {
      code: normalized,
      name: normalized.toUpperCase(),
      nativeName: normalized.toUpperCase(),
      speechLang: `${normalized}-IN`,
      confidence: 1.0,
      script: "Unknown",
    }
  );
}
