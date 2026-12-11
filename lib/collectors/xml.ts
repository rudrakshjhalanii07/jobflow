// A small XML reader for the job feeds JobFlow reads (Recruitee, Personio).
// Both are plain element trees: no namespaces or DTDs that matter, text in
// CDATA or escaped. Attributes are read but feeds don't need them. Pure.

export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Decode the XML entities in some text (`&amp;`, `&#039;`, `&#x2F;`). */
export function decodeXmlEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[e.toLowerCase()] ?? whole;
  });
}

export class XmlError extends Error {
  override name = "XmlError";
}

/** Parse an XML document into its root element. Throws `XmlError` on a broken document. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  let i = 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf("<", i);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      top.text += decodeXmlEntities(xml.slice(i));
      break;
    }
    if (lt > i) top.text += decodeXmlEntities(xml.slice(i, lt));
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) throw new XmlError("Unclosed CDATA section");
      top.text += xml.slice(lt + 9, end);
      i = end + 3;
    } else if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) throw new XmlError("Unclosed comment");
      i = end + 3;
    } else if (xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) {
      const end = xml.indexOf(">", lt);
      if (end < 0) throw new XmlError("Unclosed declaration");
      i = end + 1;
    } else if (xml[lt + 1] === "/") {
      const end = xml.indexOf(">", lt);
      if (end < 0) throw new XmlError("Unclosed end tag");
      const name = xml.slice(lt + 2, end).trim();
      if (stack.length < 2 || top.name !== name) throw new XmlError(`Unexpected </${name}>`);
      stack.pop();
      i = end + 1;
    } else {
      // Start tag: find its end outside quoted attribute values.
      let j = lt + 1;
      let quote: string | null = null;
      for (; j < n; j++) {
        const c = xml[j];
        if (quote) {
          if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      if (j >= n) throw new XmlError("Unclosed start tag");
      let body = xml.slice(lt + 1, j);
      const selfClosing = body.endsWith("/");
      if (selfClosing) body = body.slice(0, -1);
      const name = body.match(/^[^\s/>]+/)?.[0];
      if (!name) throw new XmlError("Tag without a name");
      const attrs: Record<string, string> = {};
      for (const m of body.slice(name.length).matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? "");
      const node: XmlNode = { name, attrs, children: [], text: "" };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw new XmlError(`<${stack[stack.length - 1].name}> is never closed`);
  const element = root.children[0];
  if (!element) throw new XmlError("No root element");
  return element;
}

/** The first child element with this name. */
export function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return node?.children.find((c) => c.name === name);
}

/** Every child element with this name. */
export function children(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((c) => c.name === name) : [];
}

/** A child element's text, trimmed; undefined when missing or empty. */
export function textOf(node: XmlNode | undefined, name: string): string | undefined {
  const t = child(node, name)?.text.trim();
  return t ? t : undefined;
}

/** An element as a plain object (for `raw`): leaf children become strings, repeated ones arrays. */
export function toPlain(node: XmlNode): unknown {
  if (node.children.length === 0) return node.text.trim();
  const grouped = new Map<string, unknown[]>();
  for (const c of node.children) grouped.set(c.name, [...(grouped.get(c.name) ?? []), toPlain(c)]);
  return Object.fromEntries([...grouped].map(([name, values]) => [name, values.length === 1 ? values[0] : values]));
}
