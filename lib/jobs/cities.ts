// Cities for Discover's City filter. A job's location is free text from many
// boards ("Mumbai Metropolitan Region", "Bangalore, India, ONSITE",
// "Bengaluru, Karnataka, India"), so each city lists the names it goes by,
// and a metro takes in its satellite towns (Navi Mumbai and Thane are
// Mumbai; Gurugram and Noida are Delhi NCR). Names match as whole words
// only: "Goa" never matches "Chicago".

export type City = { slug: string; name: string; india: boolean; aliases: readonly string[] };

export const CITIES: readonly City[] = [
  // India
  { slug: "mumbai", name: "Mumbai", india: true, aliases: ["mumbai", "bombay", "navi mumbai", "thane", "panvel", "mmr"] },
  { slug: "delhi-ncr", name: "Delhi NCR", india: true, aliases: ["delhi", "new delhi", "ncr", "gurugram", "gurgaon", "noida", "greater noida", "faridabad", "ghaziabad"] },
  { slug: "bengaluru", name: "Bengaluru", india: true, aliases: ["bengaluru", "bangalore"] },
  { slug: "hyderabad", name: "Hyderabad", india: true, aliases: ["hyderabad", "secunderabad"] },
  { slug: "pune", name: "Pune", india: true, aliases: ["pune", "pimpri", "chinchwad"] },
  { slug: "chennai", name: "Chennai", india: true, aliases: ["chennai", "madras"] },
  { slug: "kolkata", name: "Kolkata", india: true, aliases: ["kolkata", "calcutta"] },
  { slug: "ahmedabad", name: "Ahmedabad", india: true, aliases: ["ahmedabad", "gandhinagar"] },
  { slug: "jaipur", name: "Jaipur", india: true, aliases: ["jaipur"] },
  { slug: "chandigarh", name: "Chandigarh tricity", india: true, aliases: ["chandigarh", "mohali", "panchkula", "zirakpur"] },
  { slug: "kochi", name: "Kochi", india: true, aliases: ["kochi", "cochin"] },
  { slug: "thiruvananthapuram", name: "Thiruvananthapuram", india: true, aliases: ["thiruvananthapuram", "trivandrum"] },
  { slug: "coimbatore", name: "Coimbatore", india: true, aliases: ["coimbatore"] },
  { slug: "indore", name: "Indore", india: true, aliases: ["indore"] },
  { slug: "lucknow", name: "Lucknow", india: true, aliases: ["lucknow"] },
  { slug: "nagpur", name: "Nagpur", india: true, aliases: ["nagpur"] },
  { slug: "bhubaneswar", name: "Bhubaneswar", india: true, aliases: ["bhubaneswar"] },
  { slug: "vadodara", name: "Vadodara", india: true, aliases: ["vadodara", "baroda"] },
  { slug: "surat", name: "Surat", india: true, aliases: ["surat"] },
  { slug: "visakhapatnam", name: "Visakhapatnam", india: true, aliases: ["visakhapatnam", "vizag"] },
  { slug: "mysuru", name: "Mysuru", india: true, aliases: ["mysuru", "mysore"] },
  { slug: "goa", name: "Goa", india: true, aliases: ["goa", "panaji"] },
  // Elsewhere
  { slug: "bangkok", name: "Bangkok", india: false, aliases: ["bangkok"] },
  { slug: "singapore", name: "Singapore", india: false, aliases: ["singapore"] },
  { slug: "kuala-lumpur", name: "Kuala Lumpur", india: false, aliases: ["kuala lumpur"] },
  { slug: "dubai", name: "Dubai", india: false, aliases: ["dubai"] },
  { slug: "tokyo", name: "Tokyo", india: false, aliases: ["tokyo"] },
  { slug: "taipei", name: "Taipei", india: false, aliases: ["taipei"] },
  { slug: "sydney", name: "Sydney", india: false, aliases: ["sydney"] },
  { slug: "melbourne", name: "Melbourne", india: false, aliases: ["melbourne"] },
  { slug: "london", name: "London", india: false, aliases: ["london"] },
  { slug: "dublin", name: "Dublin", india: false, aliases: ["dublin"] },
  { slug: "amsterdam", name: "Amsterdam", india: false, aliases: ["amsterdam"] },
  { slug: "berlin", name: "Berlin", india: false, aliases: ["berlin"] },
  { slug: "munich", name: "Munich", india: false, aliases: ["munich", "münchen", "muenchen"] },
  { slug: "paris", name: "Paris", india: false, aliases: ["paris"] },
  { slug: "toronto", name: "Toronto", india: false, aliases: ["toronto"] },
  { slug: "san-francisco", name: "San Francisco Bay Area", india: false, aliases: ["san francisco", "sf", "bay area", "palo alto", "mountain view", "san jose", "san carlos", "menlo park", "oakland"] },
  { slug: "new-york", name: "New York", india: false, aliases: ["new york", "nyc", "brooklyn", "manhattan"] },
  { slug: "seattle", name: "Seattle", india: false, aliases: ["seattle", "bellevue", "redmond"] },
  { slug: "los-angeles", name: "Los Angeles", india: false, aliases: ["los angeles", "el segundo", "marina del rey", "long beach", "santa monica", "santa clarita"] },
  { slug: "chicago", name: "Chicago", india: false, aliases: ["chicago"] },
  { slug: "austin", name: "Austin", india: false, aliases: ["austin"] },
  { slug: "boston", name: "Boston", india: false, aliases: ["boston"] },
];

const BY_SLUG = new Map(CITIES.map((c) => [c.slug, c]));
export const CITY_SLUGS = CITIES.map((c) => c.slug) as [string, ...string[]];

export function cityBySlug(slug: string | null | undefined): City | null {
  return (slug && BY_SLUG.get(slug)) || null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MATCHERS = new Map(
  CITIES.map((c) => [c.slug, new RegExp(`(?<![\\p{L}\\p{N}])(?:${c.aliases.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "iu")]),
);

/** The cities a location names, in list order. "Bangkok, Kuala Lumpur" names two. */
export function citiesIn(location: string | null | undefined): City[] {
  if (!location?.trim()) return [];
  return CITIES.filter((c) => MATCHERS.get(c.slug)!.test(location));
}

/**
 * The PostgREST `or` filter for a city: a case-insensitive whole-word regex
 * (Postgres `\m` and `\M`) per name. Each value is double-quoted for
 * PostgREST, which reads a backslash inside quotes as an escape: the regex's
 * backslashes are doubled, or `\m` arrives as a plain `m` and nothing
 * matches (checked against the live API). Aliases hold no quotes, commas or
 * regex characters.
 */
export function cityOrFilter(slug: string): string | null {
  const city = BY_SLUG.get(slug);
  if (!city) return null;
  return city.aliases.map((a) => `location.imatch."\\\\m${a}\\\\M"`).join(",");
}

/** The filter's options: cities your jobs name, India first, then by how many jobs name them. */
export function cityOptions(locations: readonly (string | null)[]): { india: City[]; elsewhere: City[] } {
  const counts = new Map<string, number>();
  for (const l of locations) for (const c of citiesIn(l)) counts.set(c.slug, (counts.get(c.slug) ?? 0) + 1);
  const seen = CITIES.filter((c) => counts.has(c.slug)).sort((a, b) => counts.get(b.slug)! - counts.get(a.slug)! || a.name.localeCompare(b.name));
  return { india: seen.filter((c) => c.india), elsewhere: seen.filter((c) => !c.india) };
}
