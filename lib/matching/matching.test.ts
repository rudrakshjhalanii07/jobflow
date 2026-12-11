import { describe, expect, it } from "vitest";
import { TECHNOLOGIES } from "./dictionary";
import { detectTechnologies } from "./extract";
import { buildDictionary, classify, DEFAULT_MATCH_SETTINGS, matchJob, roleFamilies, titleKind, type ProfileTech } from "./classify";

const detect = (title: string, description = "") =>
  detectTechnologies({ title, description }, TECHNOLOGIES).map((d) => d.slug).sort();

const PROFILE: ProfileTech[] = [
  ...["react", "nextjs", "javascript", "typescript", "nodejs", "python", "flask", "postgresql", "sql"].map(
    (slug) => ({ slug, category: "core" as const }),
  ),
  ...["angular", "java", "kotlin", "mongodb", "android", "react_native", "firebase"].map((slug) => ({
    slug,
    category: "secondary" as const,
  })),
  { slug: "php", category: "excluded" },
];

describe("aliases", () => {
  it("normalises common aliases", () => {
    expect(detect("", "Strong JS and TS skills with ReactJS")).toEqual(["javascript", "react", "typescript"]);
    expect(detect("", "We run Postgre and Mongo")).toEqual(["mongodb", "postgresql"]);
    expect(detect("", "Backend in Node, NodeJS or node.js")).toEqual(["nodejs"]);
    expect(detect("", "Next.js, NextJS, Next JS")).toEqual(["nextjs"]);
  });

  it("handles symbol-bearing names", () => {
    expect(detect("", "C++ and C# on .NET")).toEqual(["cpp", "csharp", "dotnet"]);
  });

  it("handles slash-separated stacks", () => {
    expect(detect("", "React/Node.js/PostgreSQL")).toEqual(["nodejs", "postgresql", "react"]);
  });
});

describe("false positives", () => {
  it("does not count Java inside JavaScript", () => {
    expect(detect("", "Expert in JavaScript and Java Script")).toEqual(["javascript"]);
  });

  it("does not count SQL inside PostgreSQL, MySQL or NoSQL", () => {
    expect(detect("", "PostgreSQL, MySQL and NoSQL stores")).toEqual(["mysql", "nosql", "postgresql"]);
  });

  it("does not count React inside React Native", () => {
    expect(detect("", "Build apps in React Native")).toEqual(["react_native"]);
    expect(detect("", "React Native and React for web")).toEqual(["react", "react_native"]);
  });

  it("does not read the verb 'react' as React", () => {
    expect(detect("", "You will react quickly to incidents")).toEqual([]);
  });

  it("does not read ordinary 'Go' as Golang", () => {
    expect(detect("", "Go live with our customers. Go ahead and apply!")).toEqual([]);
    expect(detect("", "Our backend services are written in Go and Python.")).toEqual(["go", "python"]);
    expect(detect("", "Golang microservices")).toEqual(["go"]);
  });

  it("requires Node context for Express", () => {
    expect(detect("", "Express your ideas freely")).toEqual([]);
    expect(detect("", "APIs in Node.js with Express")).toEqual(["express", "nodejs"]);
  });

  it("does not read 'node pools' as Node.js", () => {
    expect(detect("", "Node pools in Kubernetes")).toEqual(["kubernetes"]);
  });
});

describe("context", () => {
  it("marks nice-to-have sections as optional", () => {
    const desc = [
      "Requirements:",
      "- 3+ years with React and TypeScript",
      "Nice to have:",
      "- GraphQL",
      "- Docker",
    ].join("\n");
    const found = detectTechnologies({ title: "Frontend Engineer", description: desc }, TECHNOLOGIES);
    const bySlug = Object.fromEntries(found.map((d) => [d.slug, d]));
    expect(bySlug.react.optional).toBe(false);
    expect(bySlug.graphql.optional).toBe(true);
    expect(bySlug.docker.optional).toBe(true);
  });

  it("marks inline 'is a plus' as optional", () => {
    const found = detectTechnologies({ title: "Engineer", description: "Experience with Kafka is a plus." }, TECHNOLOGIES);
    expect(found[0]).toMatchObject({ slug: "kafka", optional: true });
  });

  it("records title mentions", () => {
    const found = detectTechnologies({ title: "Senior React Developer", description: "" }, TECHNOLOGIES);
    expect(found[0]).toMatchObject({ slug: "react", inTitle: true });
  });
});

const LONG = " We are a product company building tools for teams around the world.".repeat(5);

describe("classification", () => {
  it("is highly relevant with two core matches", () => {
    const r = matchJob({ title: "Full Stack Developer", description: `React, Node.js and PostgreSQL.${LONG}` }, PROFILE);
    expect(r.relevance).toBe("highly_relevant");
    expect(r.matchedCore.sort()).toEqual(["nodejs", "postgresql", "react"]);
  });

  it("is relevant with one core match", () => {
    expect(matchJob({ title: "Backend Engineer", description: `Python and AWS.${LONG}` }, PROFILE).relevance).toBe(
      "relevant",
    );
  });

  it("is relevant with two secondary matches", () => {
    expect(matchJob({ title: "Android Engineer", description: `Kotlin and Firebase.${LONG}` }, PROFILE).relevance).toBe(
      "relevant",
    );
  });

  it("is review with one secondary match", () => {
    expect(matchJob({ title: "Engineer", description: `Java and Spring Boot.${LONG}` }, PROFILE).relevance).toBe("review");
  });

  it("is review when a developer role names no technologies", () => {
    const r = matchJob({ title: "Software Engineer", description: `Join us.${LONG}` }, PROFILE);
    expect(r.relevance).toBe("review");
  });

  it("is review when the description is too short", () => {
    expect(matchJob({ title: "Engineer", description: "Apply now" }, PROFILE).relevance).toBe("review");
  });

  it("is irrelevant for a non-engineering role, whatever the stack", () => {
    const text = `We build with React, Node.js and PostgreSQL.${LONG}`;
    for (const title of ["Enterprise Account Executive", "Sales Development Representative", "VP of Product", "Data Analyst - Investments", "Lead, Technology Strategy & Execution", "Founding Customer Success Manager"]) {
      const r = matchJob({ title, description: text }, PROFILE);
      expect(r.relevance, title).toBe("irrelevant");
      expect(r.reasons[0]).toMatch(/Not an engineering role|not one of your target roles/);
    }
  });

  it("keeps engineering titles that also name another field", () => {
    const text = `React, Node.js and PostgreSQL.${LONG}`;
    for (const title of ["Solutions Engineer", "Design Engineer", "Engineering Manager", "Product Engineer", "Forward Deployed Engineer", "Data Engineer"]) {
      expect(matchJob({ title, description: text }, PROFILE).relevance, title).toBe("highly_relevant");
    }
  });

  it("caps a title that names no role at Review, and leaves multi-role posts alone", () => {
    const text = `React, Node.js and PostgreSQL.${LONG}`;
    expect(matchJob({ title: "Founding team member", description: text }, PROFILE).relevance).toBe("review");
    expect(matchJob({ title: "Multiple roles", description: text }, PROFILE).relevance).toBe("highly_relevant");
  });

  it("is irrelevant with no overlap", () => {
    const r = matchJob({ title: "Data Scientist", description: `Scala, Spark-free pandas and PyTorch.${LONG}` }, PROFILE);
    expect(r.relevance).toBe("irrelevant");
  });

  it("lists missing required technologies but not optional ones", () => {
    const r = matchJob(
      { title: "Engineer", description: `Requirements:\n- React\n- Docker\nNice to have:\n- Kubernetes${LONG}` },
      PROFILE,
    );
    expect(r.missing).toEqual(["docker"]);
  });

  it("downgrades for a required excluded technology", () => {
    const r = matchJob({ title: "Developer", description: `React, Node.js and PHP.${LONG}` }, PROFILE);
    expect(r.excludedHits).toEqual(["php"]);
    expect(r.relevance).toBe("relevant");
  });

  it("honours configurable thresholds", () => {
    const input = { title: "Dev", description: `React and TypeScript.${LONG}` };
    const r = matchJob(input, PROFILE, {
      highlyRelevantMinCore: 3,
      relevantMinCore: 1,
      relevantMinSecondary: 2,
      minDescriptionLength: 200,
      excludedPolicy: "ignore",
      countOptionalMatches: true,
    });
    expect(r.relevance).toBe("relevant");
  });

  it("does not require every profile skill to appear", () => {
    const detected = detectTechnologies({ title: "", description: "React and Next.js" }, TECHNOLOGIES);
    expect(classify({ title: "", description: `React and Next.js${LONG}` }, detected, PROFILE).relevance).toBe(
      "highly_relevant",
    );
  });
});

describe("custom technologies", () => {
  it("matches user-defined technologies and aliases", () => {
    const profile: ProfileTech[] = [
      { slug: "htmx", category: "learning", customLabel: "htmx" },
      { slug: "react", category: "core", customAliases: ["RJS"] },
    ];
    const dict = buildDictionary(profile);
    expect(detectTechnologies({ title: "", description: "htmx and RJS" }, dict).map((d) => d.slug).sort()).toEqual([
      "htmx",
      "react",
    ]);
  });
});

describe("target roles (rules v4)", () => {
  const OWNER_ROLES = ["Full-stack engineer", "Backend engineer", "Product engineer", "Founding engineer", "Contract / freelance", "Early-stage startup"];

  it("reads role families from target roles", () => {
    expect(roleFamilies(OWNER_ROLES)).toEqual(["engineering"]);
    expect(roleFamilies([...OWNER_ROLES, "Product manager"])).toEqual(["engineering", "product"]);
    expect(roleFamilies(["Product manager"])).toEqual(["product"]);
    // Nothing that names a role: engineering, as before target roles counted.
    expect(roleFamilies([])).toEqual(["engineering"]);
    expect(roleFamilies(["Contract / freelance"])).toEqual(["engineering"]);
  });

  it("tells product management from product engineering, design and marketing", () => {
    for (const t of ["Product Manager", "Senior Product Manager", "Group Product Manager", "Associate Product Manager", "Product Owner - Website", "Head of Product", "VP of Product", "Founding Product Manager", "Product Manager, Engineering Platform", "Technical Product Manager"]) {
      expect(titleKind(t), t).toBe("product");
    }
    expect(titleKind("Product Engineer")).toBe("engineering");
    expect(titleKind("Product Designer")).toBe("other");
    expect(titleKind("Product Marketing Manager")).toBe("other");
    expect(titleKind("VP, Product Design")).toBe("other");
    expect(titleKind("APM Engineer")).toBe("engineering");
  });

  it("judges a targeted product role by its title, not the stack, even with no description", () => {
    const both = ["engineering", "product"] as const;
    const alert = matchJob({ title: "Product Manager", description: null }, PROFILE, DEFAULT_MATCH_SETTINGS, both);
    expect(alert.relevance).toBe("relevant");
    expect(alert.reasons[0]).toMatch(/one of your target roles/);
    const founding = matchJob({ title: "Founding Product Manager", description: `Own the product 0 to 1.${LONG}` }, PROFILE, DEFAULT_MATCH_SETTINGS, both);
    expect(founding.relevance).toBe("highly_relevant");
    const technical = matchJob({ title: "Product Manager", description: `Our platform is built on React and Node.js.${LONG}` }, PROFILE, DEFAULT_MATCH_SETTINGS, both);
    expect(technical.relevance).toBe("highly_relevant");
  });

  it("keeps untargeted kinds irrelevant, and engineering unchanged", () => {
    const text = `React, Node.js and PostgreSQL.${LONG}`;
    expect(matchJob({ title: "Product Manager", description: text }, PROFILE).relevance).toBe("irrelevant");
    expect(matchJob({ title: "Account Executive", description: text }, PROFILE, DEFAULT_MATCH_SETTINGS, ["engineering", "product"]).relevance).toBe("irrelevant");
    expect(matchJob({ title: "Senior Software Engineer", description: text }, PROFILE, DEFAULT_MATCH_SETTINGS, ["product"]).relevance).toBe("irrelevant");
    expect(matchJob({ title: "Senior Software Engineer", description: text }, PROFILE, DEFAULT_MATCH_SETTINGS, ["engineering", "product"]).relevance).toBe("highly_relevant");
  });
});
