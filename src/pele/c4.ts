import type { C4, C4Boundary, C4Rel, C4Shape } from "../interfaces.js";
import { getPathRoute, getShapeBounds, simplifyRoute } from "./svg.js";

export interface PeleC4Options {
  fontSize: number;
}

interface ModelParent {
  alias: string;
  type?: string;
}

interface Model {
  c4Type: string;
  title?: string;
  shapes: {
    alias: string;
    label: string;
    descr?: string;
    techn?: string;
    kind: string;
    parent?: ModelParent;
  }[];
  boundaries: {
    alias: string;
    label: string;
    type: string;
    parent?: ModelParent;
  }[];
  rels: {
    type: string;
    from: string;
    to: string;
    label?: string;
    techn?: string;
    descr?: string;
  }[];
}

const parentOf = (p?: ModelParent) =>
  p && p.alias !== "global" ? p.alias : undefined;

/**
 * Reads a C4 diagram from the SVG Pele rendered it to: its people, systems,
 * containers and components and its boundaries where Pele placed them, and its
 * relationships along Pele's routes, with their names, descriptions and
 * technologies from the model.
 */
export const parsePeleC4 = (
  model: Model,
  root: Element,
  options: PeleC4Options
): C4 => {
  const groupOf = new Map<string, Element>();
  root.querySelectorAll(".pele-node, .pele-cluster").forEach((g) => {
    groupOf.set(g.getAttribute("data-id") ?? "", g);
  });
  const shapes: C4Shape[] = model.shapes.flatMap((s) => {
    const group = groupOf.get(s.alias);
    const rect = group?.querySelector(
      ":scope > rect, :scope > path, :scope > ellipse"
    );
    const bounds = rect && getShapeBounds(rect, root);
    if (!bounds) {
      return [];
    }
    const stereotype = group
      ?.querySelector(".pele-c4-type")
      ?.textContent?.trim();
    return [
      {
        id: s.alias,
        kind: s.kind,
        label: s.label,
        descr: s.descr || undefined,
        techn: s.techn || undefined,
        stereotype,
        parent: parentOf(s.parent),
        ...bounds,
      },
    ];
  });
  const boundaries: C4Boundary[] = model.boundaries.flatMap((b) => {
    const rect = groupOf.get(b.alias)?.querySelector(":scope > rect");
    const bounds = rect && getShapeBounds(rect, root);
    return bounds && b.alias !== "global"
      ? [
          {
            id: b.alias,
            label: b.label,
            type: b.type,
            parent: parentOf(b.parent),
            ...bounds,
          },
        ]
      : [];
  });
  const routes = new Map<string, Element[]>();
  root.querySelectorAll(".pele-edge").forEach((g) => {
    const id = g.getAttribute("data-id") ?? "";
    routes.set(id, [...(routes.get(id) ?? []), g]);
  });
  const rels: C4Rel[] = model.rels.map((r) => {
    const group = routes.get(`${r.from}-${r.to}`)?.shift();
    const path = group?.querySelector("path:not(.pele-marker)");
    return {
      type: r.type,
      from: r.from,
      to: r.to,
      label: r.label || undefined,
      techn: r.techn || undefined,
      descr: r.descr || undefined,
      route: path ? simplifyRoute(getPathRoute(path, root)) : [],
    };
  });
  return {
    type: "c4",
    c4Type: model.c4Type,
    title: model.title,
    shapes,
    boundaries,
    rels,
    fontSize: options.fontSize,
  };
};
