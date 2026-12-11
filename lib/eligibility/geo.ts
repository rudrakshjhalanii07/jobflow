// Geography for the eligibility classifier: countries (ISO 3166-1 alpha-2),
// the regions postings use, and the place names that point at a country.
// Pure data plus a matcher; no network, no dependencies.
//
// Deliberately conservative: a name that is ambiguous in job postings
// ("Georgia", "Cambridge", "Birmingham", bare "America") is left out, so an
// unknown place yields "unclear" rather than a wrong country.

export const REGIONS = [
  "europe",
  "eu",
  "emea",
  "apac",
  "asia",
  "south_asia",
  "southeast_asia",
  "middle_east",
  "mena",
  "africa",
  "latam",
  "north_america",
  "americas",
  "oceania",
  "nordics",
  "dach",
  "benelux",
] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_LABELS: Record<Region, string> = {
  europe: "Europe",
  eu: "the EU",
  emea: "EMEA",
  apac: "APAC",
  asia: "Asia",
  south_asia: "South Asia",
  southeast_asia: "Southeast Asia",
  middle_east: "the Middle East",
  mena: "MENA",
  africa: "Africa",
  latam: "Latin America",
  north_america: "North America",
  americas: "the Americas",
  oceania: "Oceania",
  nordics: "the Nordics",
  dach: "DACH",
  benelux: "Benelux",
};

type CountryDef = { code: string; name: string; aliases?: string[]; regions: Region[]; cities?: string[] };

const EU: Region[] = ["europe", "eu", "emea"];
const EUROPE: Region[] = ["europe", "emea"];
const ME: Region[] = ["middle_east", "mena", "emea", "asia"];
const AFRICA: Region[] = ["africa", "emea"];
const LATAM: Region[] = ["latam", "americas"];
const APAC_ASIA: Region[] = ["asia", "apac"];
const SEA: Region[] = ["asia", "apac", "southeast_asia"];

const COUNTRY_DEFS: CountryDef[] = [
  {
    code: "IN",
    name: "India",
    aliases: ["bharat"],
    regions: ["asia", "south_asia", "apac"],
    cities: [
      "bangalore", "bengaluru", "mumbai", "bombay", "delhi", "new delhi", "delhi ncr", "ncr", "gurgaon", "gurugram",
      "noida", "greater noida", "hyderabad", "chennai", "madras", "pune", "kolkata", "calcutta", "ahmedabad", "jaipur",
      "kochi", "cochin", "chandigarh", "mohali", "indore", "coimbatore", "thiruvananthapuram", "trivandrum", "mysore",
      "mysuru", "nagpur", "lucknow", "bhubaneswar", "vadodara", "surat", "visakhapatnam", "vizag", "goa", "navi mumbai", "thane",
      "karnataka", "maharashtra", "tamil nadu", "telangana", "haryana", "uttar pradesh", "kerala", "gujarat", "west bengal",
      "rajasthan", "odisha", "andhra pradesh", "madhya pradesh",
    ],
  },
  {
    code: "US",
    name: "the United States",
    aliases: ["united states", "united states of america"],
    regions: ["north_america", "americas"],
    cities: [
      "new york", "new york city", "nyc", "san francisco", "sf bay area", "bay area", "silicon valley", "seattle", "austin",
      "boston", "chicago", "los angeles", "denver", "atlanta", "miami", "washington dc", "washington d c", "portland",
      "san diego", "san jose", "palo alto", "mountain view", "menlo park", "sunnyvale", "redwood city", "oakland",
      "pittsburgh", "philadelphia", "dallas", "houston", "salt lake city", "raleigh", "minneapolis", "detroit", "phoenix",
      "nashville", "boulder", "brooklyn", "cupertino", "santa clara", "san mateo", "irvine", "st louis", "columbus",
    ],
  },
  { code: "CA", name: "Canada", regions: ["north_america", "americas"], cities: ["toronto", "vancouver", "montreal", "ottawa", "calgary", "waterloo", "edmonton", "quebec city", "halifax", "winnipeg"] },
  { code: "MX", name: "Mexico", regions: ["latam", "americas", "north_america"], cities: ["mexico city", "guadalajara", "monterrey"] },
  { code: "BR", name: "Brazil", aliases: ["brasil"], regions: LATAM, cities: ["sao paulo", "rio de janeiro", "belo horizonte", "florianopolis", "curitiba"] },
  { code: "AR", name: "Argentina", regions: LATAM, cities: ["buenos aires", "cordoba"] },
  { code: "CO", name: "Colombia", regions: LATAM, cities: ["bogota", "medellin"] },
  { code: "CL", name: "Chile", regions: LATAM, cities: ["santiago"] },
  { code: "PE", name: "Peru", regions: LATAM, cities: ["lima"] },
  { code: "UY", name: "Uruguay", regions: LATAM, cities: ["montevideo"] },
  { code: "CR", name: "Costa Rica", regions: LATAM, cities: ["san jose costa rica"] },

  { code: "GB", name: "the United Kingdom", aliases: ["united kingdom", "great britain", "britain", "england", "scotland", "wales", "northern ireland", "vereinigtes konigreich"], regions: EUROPE, cities: ["london", "manchester", "edinburgh", "bristol", "leeds", "glasgow", "belfast", "oxford"] },
  { code: "IE", name: "Ireland", aliases: ["irland"], regions: EU, cities: ["dublin", "cork", "galway"] },
  { code: "DE", name: "Germany", aliases: ["deutschland"], regions: [...EU, "dach"],
    // Larger cities, as German job boards (Personio) list offices by city
    // alone. Left out on purpose: Munster (also an Irish province), Freiburg
    // (also Fribourg, Switzerland), Potsdam (also New York), Halle and Essen
    // (ordinary German words).
    cities: [
      "berlin", "munich", "munchen", "hamburg", "frankfurt", "frankfurt am main", "cologne", "koln", "stuttgart", "dusseldorf", "leipzig",
      "dortmund", "bremen", "dresden", "hannover", "hanover", "nuremberg", "nurnberg", "duisburg", "bochum", "wuppertal", "bielefeld",
      "bonn", "mannheim", "karlsruhe", "wiesbaden", "augsburg", "aachen", "monchengladbach", "gelsenkirchen", "braunschweig", "kiel",
      "chemnitz", "magdeburg", "krefeld", "oberhausen", "lubeck", "erfurt", "rostock", "mainz", "kassel", "hagen", "saarbrucken",
      "oldenburg", "osnabruck", "heidelberg", "darmstadt", "regensburg", "ingolstadt", "wurzburg", "gottingen", "ulm", "heilbronn",
      "wolfsburg", "bremerhaven", "jena", "rosenheim", "luneburg", "hildesheim", "landshut", "neubrandenburg", "flensburg",
    ] },
  { code: "AT", name: "Austria", aliases: ["osterreich"], regions: [...EU, "dach"], cities: ["vienna", "wien", "graz"] },
  { code: "CH", name: "Switzerland", aliases: ["schweiz"], regions: [...EUROPE, "dach"], cities: ["zurich", "geneva", "basel", "lausanne", "bern", "zug"] },
  { code: "FR", name: "France", aliases: ["frankreich"], regions: EU, cities: ["paris", "lyon", "toulouse", "marseille", "bordeaux", "lille"] },
  { code: "NL", name: "the Netherlands", aliases: ["netherlands", "holland", "niederlande"], regions: [...EU, "benelux"], cities: ["amsterdam", "rotterdam", "utrecht", "the hague", "eindhoven"] },
  { code: "BE", name: "Belgium", aliases: ["belgien"], regions: [...EU, "benelux"], cities: ["brussels", "antwerp", "ghent"] },
  { code: "LU", name: "Luxembourg", regions: [...EU, "benelux"] },
  { code: "ES", name: "Spain", aliases: ["spanien"], regions: EU, cities: ["madrid", "barcelona", "valencia", "seville", "malaga"] },
  { code: "PT", name: "Portugal", regions: EU, cities: ["lisbon", "lisboa", "porto"] },
  { code: "IT", name: "Italy", aliases: ["italien"], regions: EU, cities: ["milan", "milano", "rome", "turin", "bologna"] },
  { code: "SE", name: "Sweden", aliases: ["schweden"], regions: [...EU, "nordics"], cities: ["stockholm", "gothenburg", "malmo"] },
  { code: "DK", name: "Denmark", aliases: ["danemark"], regions: [...EU, "nordics"], cities: ["copenhagen", "aarhus"] },
  { code: "FI", name: "Finland", regions: [...EU, "nordics"], cities: ["helsinki", "espoo", "tampere"] },
  { code: "NO", name: "Norway", regions: [...EUROPE, "nordics"], cities: ["oslo", "bergen"] },
  { code: "IS", name: "Iceland", regions: [...EUROPE, "nordics"], cities: ["reykjavik"] },
  { code: "PL", name: "Poland", aliases: ["polen"], regions: EU, cities: ["warsaw", "krakow", "wroclaw", "gdansk", "poznan"] },
  { code: "CZ", name: "Czechia", aliases: ["czech republic"], regions: EU, cities: ["prague", "brno"] },
  { code: "SK", name: "Slovakia", regions: EU, cities: ["bratislava"] },
  { code: "HU", name: "Hungary", regions: EU, cities: ["budapest"] },
  { code: "RO", name: "Romania", regions: EU, cities: ["bucharest", "cluj napoca", "cluj"] },
  { code: "BG", name: "Bulgaria", regions: EU, cities: ["sofia"] },
  { code: "GR", name: "Greece", regions: EU, cities: ["athens", "thessaloniki"] },
  { code: "HR", name: "Croatia", regions: EU, cities: ["zagreb"] },
  { code: "SI", name: "Slovenia", regions: EU, cities: ["ljubljana"] },
  { code: "EE", name: "Estonia", regions: EU, cities: ["tallinn"] },
  { code: "LV", name: "Latvia", regions: EU, cities: ["riga"] },
  { code: "LT", name: "Lithuania", regions: EU, cities: ["vilnius"] },
  { code: "CY", name: "Cyprus", regions: EU, cities: ["limassol", "nicosia"] },
  { code: "MT", name: "Malta", regions: EU, cities: ["valletta"] },
  { code: "RS", name: "Serbia", regions: EUROPE, cities: ["belgrade", "novi sad"] },
  { code: "UA", name: "Ukraine", regions: EUROPE, cities: ["kyiv", "kiev", "lviv", "kharkiv"] },
  { code: "TR", name: "Turkey", aliases: ["turkiye"], regions: [...EUROPE, "middle_east", "asia"], cities: ["istanbul", "ankara"] },

  { code: "AE", name: "the United Arab Emirates", aliases: ["united arab emirates"], regions: ME, cities: ["dubai", "abu dhabi"] },
  { code: "SA", name: "Saudi Arabia", regions: ME, cities: ["riyadh", "jeddah"] },
  { code: "QA", name: "Qatar", regions: ME, cities: ["doha"] },
  { code: "IL", name: "Israel", regions: ME, cities: ["tel aviv", "jerusalem", "haifa"] },
  { code: "JO", name: "Jordan", regions: ME, cities: ["amman"] },
  { code: "EG", name: "Egypt", regions: ["africa", "mena", "emea", "middle_east"], cities: ["cairo", "alexandria"] },
  { code: "MA", name: "Morocco", regions: ["africa", "mena", "emea"], cities: ["casablanca", "rabat"] },
  { code: "TN", name: "Tunisia", regions: ["africa", "mena", "emea"], cities: ["tunis"] },
  { code: "ZA", name: "South Africa", regions: AFRICA, cities: ["cape town", "johannesburg", "durban"] },
  { code: "NG", name: "Nigeria", regions: AFRICA, cities: ["lagos", "abuja"] },
  { code: "KE", name: "Kenya", regions: AFRICA, cities: ["nairobi"] },
  { code: "GH", name: "Ghana", regions: AFRICA, cities: ["accra"] },
  { code: "RW", name: "Rwanda", regions: AFRICA, cities: ["kigali"] },
  { code: "UG", name: "Uganda", regions: AFRICA, cities: ["kampala"] },

  { code: "SG", name: "Singapore", regions: SEA },
  { code: "MY", name: "Malaysia", regions: SEA, cities: ["kuala lumpur"] },
  { code: "ID", name: "Indonesia", regions: SEA, cities: ["jakarta", "bali"] },
  { code: "PH", name: "the Philippines", aliases: ["philippines"], regions: SEA, cities: ["manila", "makati", "cebu"] },
  { code: "TH", name: "Thailand", regions: SEA, cities: ["bangkok"] },
  { code: "VN", name: "Vietnam", aliases: ["viet nam"], regions: SEA, cities: ["ho chi minh city", "hanoi", "saigon"] },
  { code: "JP", name: "Japan", regions: APAC_ASIA, cities: ["tokyo", "osaka", "kyoto"] },
  { code: "KR", name: "South Korea", aliases: ["korea", "republic of korea"], regions: APAC_ASIA, cities: ["seoul", "busan"] },
  { code: "CN", name: "China", regions: APAC_ASIA, cities: ["beijing", "shanghai", "shenzhen", "hangzhou", "guangzhou"] },
  { code: "HK", name: "Hong Kong", regions: APAC_ASIA },
  { code: "TW", name: "Taiwan", regions: APAC_ASIA, cities: ["taipei"] },
  { code: "PK", name: "Pakistan", regions: ["asia", "south_asia", "apac"], cities: ["karachi", "lahore", "islamabad"] },
  { code: "BD", name: "Bangladesh", regions: ["asia", "south_asia", "apac"], cities: ["dhaka"] },
  { code: "LK", name: "Sri Lanka", regions: ["asia", "south_asia", "apac"], cities: ["colombo"] },
  { code: "NP", name: "Nepal", regions: ["asia", "south_asia", "apac"], cities: ["kathmandu"] },
  { code: "AU", name: "Australia", regions: ["oceania", "apac"], cities: ["sydney", "melbourne", "brisbane", "perth", "adelaide", "canberra"] },
  { code: "NZ", name: "New Zealand", regions: ["oceania", "apac"], cities: ["auckland", "wellington", "christchurch"] },
];

export type Country = { code: string; name: string; regions: ReadonlySet<Region> };

export const COUNTRIES: ReadonlyMap<string, Country> = new Map(
  COUNTRY_DEFS.map((c) => [c.code, { code: c.code, name: c.name, regions: new Set(c.regions) }]),
);

/** Display name for a country code ("IN" -> "India"); the code itself when unknown. */
export function countryName(code: string): string {
  return COUNTRIES.get(code)?.name.replace(/^the /, "") ?? code;
}

/** Country name for running prose ("the United States"). */
export function countryProse(code: string): string {
  return COUNTRIES.get(code)?.name ?? code;
}

/** Countries for the Settings pickers, sorted by display name. */
export function countryOptions(): { code: string; name: string }[] {
  return [...COUNTRIES.values()]
    .map((c) => ({ code: c.code, name: countryName(c.code) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Does a region contain this country? */
export function regionContains(region: Region, code: string): boolean {
  return COUNTRIES.get(code)?.regions.has(region) ?? false;
}

// ---------------------------------------------------------------------------
// Matching place names in text
// ---------------------------------------------------------------------------

const US_STATES: Record<string, string> = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut",
  DE: "delaware", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa",
  KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan",
  MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada", NH: "new hampshire",
  NJ: "new jersey", NM: "new mexico", NY: "new york state", NC: "north carolina", ND: "north dakota", OH: "ohio",
  OK: "oklahoma", OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota",
  TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont", VA: "virginia", WA: "washington", WV: "west virginia",
  WI: "wisconsin", WY: "wyoming", DC: "district of columbia",
};
const CA_PROVINCES: Record<string, string> = {
  ON: "ontario", BC: "british columbia", QC: "quebec", AB: "alberta", MB: "manitoba", NS: "nova scotia",
  NB: "new brunswick", SK: "saskatchewan", NL: "newfoundland", PE: "prince edward island",
};

/** Lower-case place phrase -> country code. */
const PLACE_TO_COUNTRY = new Map<string, string>();
for (const c of COUNTRY_DEFS) {
  for (const n of [c.name.replace(/^the /, ""), ...(c.aliases ?? []), ...(c.cities ?? [])]) PLACE_TO_COUNTRY.set(fold(n), c.code);
}
for (const s of Object.values(US_STATES)) PLACE_TO_COUNTRY.set(s, "US");
for (const p of Object.values(CA_PROVINCES)) PLACE_TO_COUNTRY.set(p, "CA");
// "Georgia" (US state) is kept out: it is also a country. "Washington" alone
// is a US state here; "washington dc" is listed with the cities.
PLACE_TO_COUNTRY.delete("georgia");

/**
 * Upper-case abbreviations matched case-sensitively, so "us" in "join us" or
 * "in" in prose never counts as a country.
 */
const CODE_TO_COUNTRY: Record<string, string> = { US: "US", USA: "US", UK: "GB", UAE: "AE", KSA: "SA" };

/** Lower-case region phrase -> region; "worldwide" is a separate signal. */
const REGION_PHRASES: [string, Region][] = [
  ["europe", "europe"], ["european", "europe"], ["european union", "eu"], ["eea", "eu"], ["emea", "emea"],
  ["apac", "apac"], ["asia pacific", "apac"], ["apj", "apac"], ["asia", "asia"], ["south asia", "south_asia"],
  ["indian subcontinent", "south_asia"], ["southeast asia", "southeast_asia"], ["south east asia", "southeast_asia"],
  ["middle east", "middle_east"], ["gcc", "middle_east"], ["mena", "mena"], ["africa", "africa"], ["latam", "latam"],
  ["latin america", "latam"], ["south america", "latam"], ["central america", "latam"], ["north america", "north_america"],
  ["americas", "americas"], ["oceania", "oceania"], ["anz", "oceania"], ["nordics", "nordics"], ["nordic", "nordics"],
  ["scandinavia", "nordics"], ["dach", "dach"], ["benelux", "benelux"],
];
/** Case-sensitive region codes. */
const REGION_CODES: Record<string, Region> = {
  EU: "eu",
  EMEA: "emea",
  APAC: "apac",
  LATAM: "latam",
  ANZ: "oceania",
  AMER: "americas",
  AMERS: "americas",
  NAMER: "north_america",
  NORAM: "north_america",
};

const WORLDWIDE = [
  "worldwide", "world wide", "anywhere", "anywhere in the world", "global", "globally", "all countries", "any country",
  "any location", "fully distributed", "work from anywhere",
];

/** Lower case, no accents, dots dropped ("U.S." -> "us"), other punctuation as spaces. */
export function fold(s: string): string {
  return keepCase(s).toLowerCase();
}

/** Same as fold, keeping case (for the case-sensitive abbreviations). */
function keepCase(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\./g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim();
}

function containsPhrase(haystack: string, phrase: string): boolean {
  return ` ${haystack} `.includes(` ${phrase} `);
}

export type Places = {
  countries: Set<string>;
  regions: Set<Region>;
  worldwide: boolean;
  /** The place names that were recognised, for reasons. */
  matched: string[];
};

export function emptyPlaces(): Places {
  return { countries: new Set(), regions: new Set(), worldwide: false, matched: [] };
}

/**
 * Every place a piece of text names. City names map to their country;
 * "City, ST" counts as the US state or Canadian province only when nothing
 * else named a country (so "Bengaluru, Karnataka, IN" is India and
 * "Indianapolis, IN" the US).
 */
export function findPlaces(text: string | null | undefined): Places {
  const out = emptyPlaces();
  if (!text) return out;
  const lower = fold(text);
  const cased = keepCase(text);

  for (const [phrase, code] of PLACE_TO_COUNTRY) {
    if (containsPhrase(lower, phrase)) {
      out.countries.add(code);
      out.matched.push(phrase);
    }
  }
  for (const [abbr, code] of Object.entries(CODE_TO_COUNTRY)) {
    if (containsPhrase(cased, abbr)) {
      out.countries.add(code);
      out.matched.push(abbr);
    }
  }
  for (const [phrase, region] of REGION_PHRASES) {
    if (containsPhrase(lower, phrase)) {
      out.regions.add(region);
      out.matched.push(phrase);
    }
  }
  for (const [code, region] of Object.entries(REGION_CODES)) {
    if (containsPhrase(cased, code)) {
      out.regions.add(region);
      out.matched.push(code);
    }
  }
  for (const w of WORLDWIDE) {
    if (containsPhrase(lower, w)) {
      out.worldwide = true;
      out.matched.push(w);
      break;
    }
  }
  // "City, ST": a two-letter code right after a comma. Only when nothing
  // else named a country, so "Bengaluru, Karnataka, IN" stays India.
  if (out.countries.size === 0) {
    for (const m of text.matchAll(/([A-Za-z .'-]{2,40}),\s*([A-Z]{2})\b/g)) {
      if (US_STATES[m[2]]) {
        out.countries.add("US");
        out.matched.push(m[2]);
      } else if (CA_PROVINCES[m[2]]) {
        out.countries.add("CA");
        out.matched.push(m[2]);
      }
    }
  }
  // "Asia" also matches inside "South Asia", "Southeast Asia" and "Asia Pacific".
  if (out.regions.has("asia") && !containsPhrase(lower.replace(/south ?east asia|south asia|asia pacific/g, " "), "asia")) {
    out.regions.delete("asia");
  }
  return out;
}

export function hasPlaces(p: Places): boolean {
  return p.worldwide || p.countries.size > 0 || p.regions.size > 0;
}

/** Does this set of places include the country (directly or through a region)? */
export function placesInclude(p: Places, code: string): boolean {
  if (p.worldwide || p.countries.has(code)) return true;
  for (const r of p.regions) if (regionContains(r, code)) return true;
  return false;
}

/** Human description of a set of places: "the United States or Canada", "EMEA". */
export function describePlaces(p: Places): string {
  if (p.worldwide) return "anywhere";
  const names = [...[...p.countries].map((c) => COUNTRIES.get(c)?.name ?? c), ...[...p.regions].map((r) => REGION_LABELS[r])];
  if (names.length <= 1) return names[0] ?? "an unknown place";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/** Parse a country name or code typed in Settings ("India", "in", "IN"). */
export function parseCountry(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const upper = t.toUpperCase();
  if (COUNTRIES.has(upper)) return upper;
  if (CODE_TO_COUNTRY[upper]) return CODE_TO_COUNTRY[upper];
  const code = PLACE_TO_COUNTRY.get(fold(t));
  // Only country names and aliases, not cities, count as a country here.
  if (code && COUNTRY_DEFS.some((c) => c.code === code && [c.name.replace(/^the /, ""), ...(c.aliases ?? [])].some((n) => fold(n) === fold(t)))) {
    return code;
  }
  return null;
}
