import type { Kanban, KanbanCard, KanbanColumn } from "../interfaces.js";
import { getShapeBounds } from "./svg.js";

export interface PeleKanbanOptions {
  fontSize: number;
}

interface ModelItem {
  id: string;
  label: string;
  ticket?: string;
  priority?: string;
  assigned?: string;
}

/**
 * Reads a kanban board from the SVG Pele rendered it to: its columns and their
 * cards where Pele placed them, with the cards' ticket, assignee and priority
 * from the model.
 */
export const parsePeleKanban = (
  model: { sections: (ModelItem & { items: ModelItem[] })[] },
  root: Element,
  options: PeleKanbanOptions
): Kanban => {
  const byId = new Map<string, Element[]>();
  root.querySelectorAll(".pele-column, .pele-card").forEach((g) => {
    const id = g.getAttribute("data-id") ?? "";
    byId.set(id, [...(byId.get(id) ?? []), g]);
  });
  const bounds = (id: string) => {
    const group = byId.get(id)?.shift();
    const rect = group?.querySelector(":scope > rect");
    return rect ? getShapeBounds(rect, root) : undefined;
  };
  const columns: KanbanColumn[] = [];
  const cards: KanbanCard[] = [];
  for (const section of model.sections) {
    const b = bounds(section.id);
    if (!b) {
      continue;
    }
    columns.push({ id: section.id, label: section.label, ...b });
    for (const item of section.items) {
      const c = bounds(item.id);
      if (c) {
        cards.push({
          id: item.id,
          label: item.label,
          column: section.id,
          ticket: item.ticket,
          priority: item.priority,
          assigned: item.assigned,
          ...c,
        });
      }
    }
  }
  return { type: "kanban", columns, cards, fontSize: options.fontSize };
};
