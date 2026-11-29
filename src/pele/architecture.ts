import type {
  Architecture,
  ArchitectureBox,
  ArchitectureEdge,
  Position,
} from "../interfaces.js";
import {
  getOffset,
  getPathRoute,
  getShapeBounds,
  simplifyRoute,
} from "./svg.js";

export interface PeleArchitectureOptions {
  fontSize: number;
}

/** Pele's parsed architecture model (the fields read here) */
interface Model {
  nodes:
    | Record<
        string,
        { id: string; type: string; icon?: string; title?: string; in?: string }
      >
    | Map<string, never>;
  groups:
    | Record<string, { id: string; icon?: string; title?: string; in?: string }>
    | Map<string, never>;
  edges: {
    lhsId: string;
    lhsDir: string;
    lhsInto: boolean;
    lhsGroup: boolean;
    rhsId: string;
    rhsDir: string;
    rhsInto: boolean;
    rhsGroup: boolean;
    title?: string;
  }[];
}

const entries = <T>(collection: Record<string, T> | Map<string, T>): T[] =>
  collection instanceof Map
    ? [...collection.values()]
    : Object.values(collection ?? {});

/** An icon Pele drew, as a standalone SVG drawn in `color` */
const iconSvg = (icon: Element | null, color: string) => {
  if (!icon) {
    return undefined;
  }
  const clone = icon.cloneNode(true) as Element;
  ["x", "y", "class"].forEach((name) => clone.removeAttribute(name));
  const svg = clone.outerHTML.replace(/var\(--_fg\)|currentColor/g, color);
  // (as a file of its own it needs its namespace)
  return svg.includes("xmlns=")
    ? svg
    : svg.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
};

/**
 * Reads an architecture diagram from the SVG Pele rendered it to: groups (with
 * their icon and title), services (an icon box, the title under it) and
 * junctions where Pele placed them, and edges along Pele's routes; the model
 * says which sides edges join and which ends have arrows.
 */
export const parsePeleArchitecture = (
  model: Model,
  root: Element,
  options: PeleArchitectureOptions
): Architecture => {
  const groupOf = new Map<string, Element>();
  root.querySelectorAll(".pele-cluster, .pele-node").forEach((g) => {
    groupOf.set(g.getAttribute("data-id") ?? "", g);
  });
  const boxes: ArchitectureBox[] = [];
  const read = (
    id: string,
    kind: ArchitectureBox["kind"],
    item: { icon?: string; title?: string; in?: string }
  ) => {
    const group = groupOf.get(id);
    const shape =
      group?.querySelector(":scope > rect, :scope > circle") ?? group;
    const bounds = shape && getShapeBounds(shape, root);
    if (!group || !bounds) {
      return;
    }
    const icon = group.querySelector(":scope > .pele-icon");
    const iconBounds = icon && {
      ...getOffset(icon, root),
      x: getOffset(icon, root).x + Number(icon.getAttribute("x") ?? 0),
      y: getOffset(icon, root).y + Number(icon.getAttribute("y") ?? 0),
      width: Number(icon.getAttribute("width") ?? 0),
      height: Number(icon.getAttribute("height") ?? 0),
    };
    const label = group.querySelector(".pele-label, .pele-cluster-label");
    const labelOffset = label && getOffset(label, root);
    const labelBounds = label &&
      labelOffset && {
        x: labelOffset.x + Number(label.getAttribute("x") ?? 0),
        y:
          labelOffset.y +
          Number(label.getAttribute("y") ?? 0) -
          options.fontSize * 0.8,
        width: 0,
        height: 0,
      };
    boxes.push({
      id,
      kind,
      icon: item.icon,
      title: item.title,
      parent: item.in,
      ...bounds,
      iconSvg: iconSvg(icon, "#1e1e1e"),
      iconBounds: iconBounds || undefined,
      labelPosition: labelBounds
        ? { x: labelBounds.x + labelBounds.width / 2, y: labelBounds.y }
        : undefined,
    });
  };
  entries(model.groups).forEach((g) => read(g.id, "group", g));
  entries(model.nodes).forEach((n) =>
    read(n.id, n.type === "junction" ? "junction" : "service", n)
  );
  const routes = new Map<string, Position[][]>();
  root.querySelectorAll(".pele-edge").forEach((g) => {
    const path = g.querySelector("path:not(.pele-marker)");
    if (path) {
      const id = g.getAttribute("data-id") ?? "";
      routes.set(id, [
        ...(routes.get(id) ?? []),
        simplifyRoute(getPathRoute(path, root)),
      ]);
    }
  });
  const edges: ArchitectureEdge[] = model.edges.map((e) => {
    const route = routes.get(`${e.lhsId}-${e.rhsId}`)?.shift() ?? [];
    return {
      from: e.lhsId,
      fromSide: e.lhsDir,
      fromArrow: e.lhsInto,
      fromGroup: e.lhsGroup,
      to: e.rhsId,
      toSide: e.rhsDir,
      toArrow: e.rhsInto,
      toGroup: e.rhsGroup,
      title: e.title,
      route,
    };
  });
  return { type: "architecture", boxes, edges, fontSize: options.fontSize };
};
