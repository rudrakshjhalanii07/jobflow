// Technology dictionary for rule-based matching.
//
// Each technology has one or more patterns. A pattern is a list of aliases
// plus rules that keep it from firing on ordinary English:
//   cs           match case-sensitively ("Go", "Swift", "React" as a word)
//   notBefore    regex source that must NOT follow the alias ("React Native")
//   notAfter     regex source that must NOT directly precede it ("Next JS")
//   lineContext  the line containing the alias must also match this
//   requiresAny  only count when one of these other technologies is present
//
// Aliases are matched with custom boundaries (not \b) so that "C++", "C#",
// ".NET" and "Node.js" work, and "SQL" does not fire inside "PostgreSQL".
//
// Bump RULE_VERSION whenever matching behaviour changes, so stored matches
// can be identified as stale and recomputed.

// 2 (2026-12-10): the job title gates relevance (non-engineering roles are
//   irrelevant; titles that name no role are at most Review).
// 3 (2026-12-11): German job titles: "Softwareentwickler" names an
//   engineering role, "Anlagenmechaniker" / "Vertrieb" another kind of role.
// 4 (2026-12-12): target roles count. Product management titles are their
//   own kind; when the owner targets product roles they are judged by title
//   (and founder-fit signals), not by the stack.
export const RULE_VERSION = 4;

export type TechGroup =
  | "language"
  | "frontend"
  | "backend"
  | "mobile"
  | "database"
  | "cloud"
  | "devops"
  | "testing"
  | "data"
  | "tooling";

export type TechPattern = {
  aliases: string[];
  cs?: boolean;
  notBefore?: string;
  notAfter?: string;
  lineContext?: RegExp;
  requiresAny?: string[];
};

export type TechDefinition = {
  slug: string;
  label: string;
  group: TechGroup;
  patterns: TechPattern[];
};

const PROGRAMMING_CONTEXT =
  /\b(golang|language|languages|backend|back-end|microservices?|services|python|java|rust|node|typescript|c\+\+|kotlin|scala|ruby|developer|engineer|engineering|stack|experience|proficien\w*|programming)\b/i;

export const TECHNOLOGIES: TechDefinition[] = [
  // Languages
  { slug: "javascript", label: "JavaScript", group: "language", patterns: [
    { aliases: ["javascript", "java script", "ecmascript", "es6", "es2015"] },
    { aliases: ["JS"], cs: true, notAfter: "(?:next|node|react|vue|nuxt|nest|express|angular|three|d3|p5|ember|backbone)[\\s.-]*" },
  ] },
  { slug: "typescript", label: "TypeScript", group: "language", patterns: [
    { aliases: ["typescript", "type script"] },
    { aliases: ["TS"], cs: true, lineContext: /\b(JS|javascript|react|node|angular|vue|frontend|front-end|typescript|language|stack)\b/i },
  ] },
  { slug: "python", label: "Python", group: "language", patterns: [{ aliases: ["python", "python3"] }] },
  { slug: "java", label: "Java", group: "language", patterns: [
    { aliases: ["java", "java ee", "jvm"], notBefore: "\\s*script" },
  ] },
  { slug: "kotlin", label: "Kotlin", group: "language", patterns: [{ aliases: ["kotlin"] }] },
  { slug: "swift", label: "Swift", group: "language", patterns: [
    { aliases: ["swiftui"] },
    { aliases: ["Swift"], cs: true, lineContext: /\b(ios|swiftui|xcode|apple|mobile|objective-c|kotlin|language|languages|developer|engineer)\b/i },
  ] },
  { slug: "go", label: "Go", group: "language", patterns: [
    { aliases: ["golang"] },
    { aliases: ["Go"], cs: true, notBefore: "[-\\s]+(?:live|ahead|beyond|above|to|through|back|further|over|from|deep|out|wrong|well|far|after|the extra|get them)\\b", lineContext: PROGRAMMING_CONTEXT },
  ] },
  { slug: "rust", label: "Rust", group: "language", patterns: [{ aliases: ["Rust"], cs: true }] },
  { slug: "ruby", label: "Ruby", group: "language", patterns: [{ aliases: ["Ruby"], cs: true, notBefore: "\\s+on\\s+rails" }] },
  { slug: "php", label: "PHP", group: "language", patterns: [{ aliases: ["php"] }] },
  { slug: "csharp", label: "C#", group: "language", patterns: [{ aliases: ["c#", "csharp", "c sharp"] }] },
  { slug: "cpp", label: "C++", group: "language", patterns: [{ aliases: ["c++", "cpp"] }] },
  { slug: "scala", label: "Scala", group: "language", patterns: [{ aliases: ["scala"] }] },
  { slug: "elixir", label: "Elixir", group: "language", patterns: [{ aliases: ["elixir"] }] },
  { slug: "dart", label: "Dart", group: "language", patterns: [{ aliases: ["Dart"], cs: true }] },
  { slug: "sql", label: "SQL", group: "database", patterns: [{ aliases: ["sql", "t-sql", "pl/sql"] }] },
  { slug: "html", label: "HTML", group: "frontend", patterns: [{ aliases: ["html", "html5"] }] },
  { slug: "css", label: "CSS", group: "frontend", patterns: [{ aliases: ["css", "css3", "scss", "sass"] }] },

  // Frontend
  { slug: "react", label: "React", group: "frontend", patterns: [
    { aliases: ["react.js", "reactjs", "react js"] },
    { aliases: ["React"], cs: true, notBefore: "[\\s-]*native" },
  ] },
  { slug: "nextjs", label: "Next.js", group: "frontend", patterns: [{ aliases: ["next.js", "nextjs", "next js"] }] },
  { slug: "angular", label: "Angular", group: "frontend", patterns: [{ aliases: ["angular", "angularjs", "angular.js"] }] },
  { slug: "vue", label: "Vue", group: "frontend", patterns: [{ aliases: ["vue", "vue.js", "vuejs", "vue js"] }] },
  { slug: "nuxt", label: "Nuxt", group: "frontend", patterns: [{ aliases: ["nuxt", "nuxt.js", "nuxtjs"] }] },
  { slug: "svelte", label: "Svelte", group: "frontend", patterns: [{ aliases: ["svelte", "sveltekit"] }] },
  { slug: "redux", label: "Redux", group: "frontend", patterns: [{ aliases: ["redux", "redux toolkit"] }] },
  { slug: "tailwind", label: "Tailwind CSS", group: "frontend", patterns: [{ aliases: ["tailwind", "tailwindcss", "tailwind css"] }] },
  { slug: "jquery", label: "jQuery", group: "frontend", patterns: [{ aliases: ["jquery"] }] },

  // Backend
  { slug: "nodejs", label: "Node.js", group: "backend", patterns: [
    { aliases: ["node.js", "nodejs", "node js"] },
    { aliases: ["Node"], cs: true, notBefore: "\\s*(?:pool|pools|cluster|clusters|group|groups|graph)\\b" },
  ] },
  { slug: "express", label: "Express", group: "backend", patterns: [
    { aliases: ["express.js", "expressjs"] },
    { aliases: ["Express"], cs: true, requiresAny: ["nodejs", "javascript", "typescript"] },
  ] },
  { slug: "nestjs", label: "NestJS", group: "backend", patterns: [{ aliases: ["nestjs", "nest.js"] }] },
  { slug: "flask", label: "Flask", group: "backend", patterns: [{ aliases: ["flask"] }] },
  { slug: "django", label: "Django", group: "backend", patterns: [{ aliases: ["django"] }] },
  { slug: "fastapi", label: "FastAPI", group: "backend", patterns: [{ aliases: ["fastapi", "fast api"] }] },
  { slug: "spring", label: "Spring", group: "backend", patterns: [
    { aliases: ["spring boot", "springboot", "spring framework"] },
    { aliases: ["Spring"], cs: true, requiresAny: ["java", "kotlin"] },
  ] },
  { slug: "rails", label: "Ruby on Rails", group: "backend", patterns: [
    { aliases: ["ruby on rails", "rubyonrails", "ror"] },
    { aliases: ["Rails"], cs: true, requiresAny: ["ruby"] },
  ] },
  { slug: "laravel", label: "Laravel", group: "backend", patterns: [{ aliases: ["laravel"] }] },
  { slug: "dotnet", label: ".NET", group: "backend", patterns: [{ aliases: [".net", "dotnet", "asp.net", ".net core"] }] },
  { slug: "graphql", label: "GraphQL", group: "backend", patterns: [{ aliases: ["graphql"] }] },
  { slug: "rest_api", label: "REST APIs", group: "backend", patterns: [{ aliases: ["rest api", "rest apis", "restful", "restful api", "restful apis"] }] },
  { slug: "kafka", label: "Kafka", group: "backend", patterns: [{ aliases: ["kafka"] }] },
  { slug: "rabbitmq", label: "RabbitMQ", group: "backend", patterns: [{ aliases: ["rabbitmq"] }] },

  // Mobile
  { slug: "android", label: "Android", group: "mobile", patterns: [{ aliases: ["android", "android sdk", "jetpack compose"] }] },
  { slug: "ios", label: "iOS", group: "mobile", patterns: [{ aliases: ["ios"] }] },
  { slug: "react_native", label: "React Native", group: "mobile", patterns: [{ aliases: ["react native", "react-native", "reactnative"] }] },
  { slug: "flutter", label: "Flutter", group: "mobile", patterns: [{ aliases: ["flutter"] }] },
  { slug: "expo", label: "Expo", group: "mobile", patterns: [{ aliases: ["Expo"], cs: true, requiresAny: ["react_native"] }] },

  // Databases and backends-as-a-service
  { slug: "postgresql", label: "PostgreSQL", group: "database", patterns: [{ aliases: ["postgresql", "postgres", "postgre", "postgre sql", "psql"] }] },
  { slug: "mysql", label: "MySQL", group: "database", patterns: [{ aliases: ["mysql", "mariadb"] }] },
  { slug: "mongodb", label: "MongoDB", group: "database", patterns: [{ aliases: ["mongodb", "mongo", "mongo db", "mongoose"] }] },
  { slug: "redis", label: "Redis", group: "database", patterns: [{ aliases: ["redis"] }] },
  { slug: "elasticsearch", label: "Elasticsearch", group: "database", patterns: [{ aliases: ["elasticsearch", "elastic search", "opensearch"] }] },
  { slug: "dynamodb", label: "DynamoDB", group: "database", patterns: [{ aliases: ["dynamodb"] }] },
  { slug: "sqlite", label: "SQLite", group: "database", patterns: [{ aliases: ["sqlite"] }] },
  { slug: "firebase", label: "Firebase", group: "database", patterns: [{ aliases: ["firebase", "firestore"] }] },
  { slug: "supabase", label: "Supabase", group: "database", patterns: [{ aliases: ["supabase"] }] },
  { slug: "prisma", label: "Prisma", group: "database", patterns: [{ aliases: ["prisma"] }] },
  { slug: "nosql", label: "NoSQL", group: "database", patterns: [{ aliases: ["nosql", "no-sql"] }] },

  // Cloud and DevOps
  { slug: "aws", label: "AWS", group: "cloud", patterns: [
    { aliases: ["amazon web services", "aws lambda", "ec2"] },
    { aliases: ["AWS"], cs: true },
  ] },
  { slug: "gcp", label: "Google Cloud", group: "cloud", patterns: [{ aliases: ["gcp", "google cloud", "google cloud platform"] }] },
  { slug: "azure", label: "Azure", group: "cloud", patterns: [{ aliases: ["Azure"], cs: true }] },
  { slug: "vercel", label: "Vercel", group: "cloud", patterns: [{ aliases: ["vercel"] }] },
  { slug: "docker", label: "Docker", group: "devops", patterns: [{ aliases: ["docker", "containerization", "containerisation"] }] },
  { slug: "kubernetes", label: "Kubernetes", group: "devops", patterns: [{ aliases: ["kubernetes", "k8s"] }] },
  { slug: "terraform", label: "Terraform", group: "devops", patterns: [{ aliases: ["terraform"] }] },
  { slug: "cicd", label: "CI/CD", group: "devops", patterns: [{ aliases: ["ci/cd", "cicd", "ci cd", "github actions", "gitlab ci", "jenkins"] }] },
  { slug: "linux", label: "Linux", group: "devops", patterns: [{ aliases: ["linux"] }] },
  { slug: "git", label: "Git", group: "tooling", patterns: [{ aliases: ["git"] }] },

  // Testing
  { slug: "jest", label: "Jest", group: "testing", patterns: [{ aliases: ["jest"] }] },
  { slug: "cypress", label: "Cypress", group: "testing", patterns: [{ aliases: ["cypress"] }] },
  { slug: "playwright", label: "Playwright", group: "testing", patterns: [{ aliases: ["playwright"] }] },
  { slug: "pytest", label: "pytest", group: "testing", patterns: [{ aliases: ["pytest"] }] },

  // Data
  { slug: "pandas", label: "pandas", group: "data", patterns: [{ aliases: ["pandas"] }] },
  { slug: "pytorch", label: "PyTorch", group: "data", patterns: [{ aliases: ["pytorch"] }] },
  { slug: "tensorflow", label: "TensorFlow", group: "data", patterns: [{ aliases: ["tensorflow"] }] },
];

const BY_SLUG = new Map(TECHNOLOGIES.map((t) => [t.slug, t]));

export function getTechnology(slug: string): TechDefinition | undefined {
  return BY_SLUG.get(slug);
}

export function techLabel(slug: string, customLabel?: string | null): string {
  return customLabel ?? BY_SLUG.get(slug)?.label ?? slug;
}

/** Turn a free-text technology name into a slug usable for custom entries. */
export function slugifyTechnology(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_.+#-]/g, "")
    .replace(/^[^a-z0-9]+/, "");
}

/** The default stack offered during onboarding. The user can change all of it. */
export const DEFAULT_PROFILE_STACK: Record<string, "core" | "secondary"> = {
  react: "core",
  nextjs: "core",
  javascript: "core",
  typescript: "core",
  nodejs: "core",
  python: "core",
  flask: "core",
  postgresql: "core",
  sql: "core",
  angular: "secondary",
  java: "secondary",
  kotlin: "secondary",
  mongodb: "secondary",
  android: "secondary",
  react_native: "secondary",
  firebase: "secondary",
};
