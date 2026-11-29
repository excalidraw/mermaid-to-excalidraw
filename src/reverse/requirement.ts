import {
  arrowEnd,
  bbox,
  centerX,
  centerY,
  flat,
  identFrom,
  indexScene,
  insideBox,
  leftoverNotes,
  readOf,
  liveElements,
  mermaidTag,
  textOf,
  type GraphEdge,
  type GraphNode,
  type ReverseGraph,
  type SceneElement,
} from "./common.js";

// Stereotypes as Pele shows them -> the keyword declaring them
const KINDS: Record<string, string> = {
  requirement: "requirement",
  "functional requirement": "functionalRequirement",
  "interface requirement": "interfaceRequirement",
  "performance requirement": "performanceRequirement",
  "physical requirement": "physicalRequirement",
  "design constraint": "designConstraint",
  element: "element",
};

// Fields as Pele shows them -> their keys in a definition
const FIELDS: Record<string, string> = {
  id: "id",
  text: "text",
  risk: "risk",
  verification: "verifymethod",
  type: "type",
  "doc ref": "docref",
};

const STEREOTYPE = /^«\s*(.*?)\s*»$/;

/**
 * A requirement diagram: a box holding a «stereotype», a name and field rows
 * (name, value) is a requirement or an element; an arrow between two boxes is a
 * relationship, its «type» its label.
 */
export const readRequirement = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { byId, bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const texts = live.filter((e) => e.type === "text" && !e.containerId);
  const boxes = live.filter(
    (e) =>
      e.type === "rectangle" &&
      (typeof mermaidTag(e).id === "string" ||
        e.customData?.mermaid?.kind ||
        texts.some(
          (t) => STEREOTYPE.test(textOf(t)) && insideBox(bbox(t), bbox(e))
        ))
  );
  const nodeOf = new Map<SceneElement, GraphNode>();
  for (const box of boxes) {
    // A text belongs to the box it was drawn in (its tag), else to the box it's in
    const boxTag = box.customData?.mermaid?.id;
    const inside = texts
      .filter((t) => {
        const owner = t.customData?.mermaid?.box;
        return owner !== undefined
          ? owner === boxTag
          : insideBox(bbox(t), bbox(box));
      })
      .sort((a, b) => centerY(a) - centerY(b));
    inside.forEach((t) => used.add(t.id));
    const stereotype = inside.find((t) => STEREOTYPE.test(textOf(t)));
    const kind =
      KINDS[(STEREOTYPE.exec(textOf(stereotype))?.[1] ?? "").toLowerCase()] ??
      box.customData?.mermaid?.kind ??
      "requirement";
    const role = (t: SceneElement) => t.customData?.mermaid?.role;
    const name =
      inside.find((t) => role(t) === "name") ??
      inside.find((t) => t !== stereotype && !role(t));
    // Field rows: texts beside each other, the field's name the left one
    // A tagged field text and its values share their key: a row however they
    // were moved. Untagged texts (drawn, pasted) are rowed by position.
    const keyOf = (t: SceneElement) => {
      const tag = t.customData?.mermaid;
      return (role(t) === "field" || role(t) === "value") &&
        typeof tag?.key === "string" &&
        typeof tag?.box === "string"
        ? tag.key
        : undefined;
    };
    const keyed = new Map<string, SceneElement[]>();
    const rows: SceneElement[][] = [];
    for (const t of inside.filter((t) => t !== stereotype && t !== name)) {
      const key = keyOf(t);
      if (key !== undefined) {
        const row = keyed.get(key) ?? [];
        if (!keyed.has(key)) {
          keyed.set(key, row);
          rows.push(row);
        }
        if (role(t) === "field") {
          row.unshift(t);
        } else {
          row.push(t);
        }
        continue;
      }
      // (rows share their top: a long value wraps below it)
      const row = rows.find(
        (r) => !keyOf(r[0]) && Math.abs(bbox(r[0])[1] - bbox(t)[1]) < 6
      );
      if (row) {
        row.push(t);
      } else {
        rows.push([t]);
      }
    }
    rows.sort((a, b) => bbox(a[0])[1] - bbox(b[0])[1]);
    const members = rows.flatMap((row) => {
      const [field, ...values] = keyOf(row[0])
        ? [row[0], ...row.slice(1).sort((a, b) => centerX(a) - centerX(b))]
        : row.sort((a, b) => centerX(a) - centerX(b));
      const key = FIELDS[flat(textOf(field)).toLowerCase()];
      if (!key) {
        return [];
      }
      let value = values.map((v) => flat(textOf(v))).join(" ");
      if (key === "risk" || key === "verifymethod") {
        value = value.toLowerCase();
      }
      return [
        `${key}: ${
          key === "text" || key === "docref" || /[^\w.-]/.test(value)
            ? `"${value.replace(/"/g, "'")}"`
            : value
        }`,
      ];
    });
    const label =
      flat(textOf(name)) ||
      (typeof mermaidTag(box).id === "string" ? mermaidTag(box).id! : "");
    const id =
      taken.has(label) || !label ? identFrom(label, taken, "R") : label;
    taken.add(id);
    nodeOf.set(box, { id, shape: kind, label, element: box, members });
  }
  for (const line of live) {
    if (
      line.type === "line" &&
      boxes.some((b) => insideBox(bbox(line), bbox(b), 3))
    ) {
      used.add(line.id);
    }
  }
  const edges: GraphEdge[] = [];
  const notes: string[] = [];
  const targets = [...nodeOf.keys()];
  for (const arrow of live) {
    if (arrow.type !== "arrow") {
      continue;
    }
    const from = arrowEnd(arrow, "start", targets, byId);
    const to = arrowEnd(arrow, "end", targets, byId);
    const labelText = bound.get(arrow.id);
    if (labelText) {
      used.add(labelText.id);
    }
    const relation =
      STEREOTYPE.exec(textOf(labelText))?.[1] ||
      flat(textOf(labelText)) ||
      arrow.customData?.mermaid?.relation ||
      "traces";
    if (from && to && from !== to) {
      const f = nodeOf.get(from)!.id;
      const t = nodeOf.get(to)!.id;
      edges.push({
        from: f,
        to: t,
        label: relation,
        style: "dashed",
        head: true,
        line: `${ref(f)} - ${relation} -> ${ref(t)}`,
      });
    } else {
      notes.push("relationship arrow not joining two boxes");
    }
  }
  return {
    kind: "requirement",
    header,
    nodes: [...nodeOf.values()].sort((a, b) => a.id.localeCompare(b.id)),
    edges: edges.sort((a, b) => a.line!.localeCompare(b.line!)),
    groups: [],
    notes: [
      ...notes,
      ...leftoverNotes(live, used, readOf(live, nodeOf.keys())),
    ],
  };
};

const ref = (name: string) => (/^[\w-]+$/.test(name) ? name : `"${name}"`);

export const writeRequirement = (graph: ReverseGraph) => {
  const lines = [graph.header];
  for (const node of graph.nodes) {
    lines.push(`  ${node.shape} ${ref(node.id)} {`);
    for (const member of node.members) {
      lines.push(`    ${member}`);
    }
    lines.push("  }");
  }
  for (const edge of graph.edges) {
    lines.push(`  ${edge.line}`);
  }
  return `${lines.join("\n")}\n`;
};
