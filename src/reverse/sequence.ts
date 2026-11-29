import {
  bbox,
  brText,
  insideBox,
  centerX,
  centerY,
  ends,
  identFrom,
  indexScene,
  isDashed,
  leftoverNotes,
  readOf,
  liveElements,
  loopLabel,
  isAnonymous,
  isMermaidId,
  mermaidTag,
  spaces,
  textOf,
  type GraphNode,
  type GraphEdge,
  type ReverseGraph,
  type SequenceEvent,
  type SceneElement,
} from "./common.js";

const BLOCKS = ["alt", "loop", "opt", "par", "critical", "break", "rect"];

/** The Mermaid arrow of a message: its line (solid, dotted) and heads */
export const messageArrow = (
  dotted: boolean,
  start?: string | null,
  end?: string | null
) => {
  const dash = dotted ? "--" : "-";
  if (start && end) {
    return `<<${dash}>>`;
  }
  if (!end) {
    return `${dash}>`;
  }
  if (end === "bar") {
    return `${dash}x`;
  }
  if (end === "arrow") {
    return `${dash})`;
  }
  return `${dash}>>`;
};

interface Event {
  y: number;
  order: number;
  text: string;
  kind: "open" | "split" | "close" | "line";
  /** A message (activations snap to these) */
  message?: boolean;
  event: SequenceEvent;
}

/**
 * A sequence diagram: a participant is a box a solid vertical lifeline hangs
 * from (the box at its lower end is the same participant); a message an arrow
 * between lifelines, in order of height; a note another box with text, over
 * the lifelines it spans or beside one. A block (alt, loop, opt, par,
 * critical, break, rect) is a dotted frame with its keyword in a small filled
 * box at the top left; dotted lines across it split its sections, and a
 * `[condition]` text just below a top or split names it.
 */
export const readSequence = (
  elements: readonly SceneElement[],
  header: string
): ReverseGraph => {
  const live = liveElements(elements);
  const { bound } = indexScene(live);
  const used = new Set<string>();
  const taken = new Set<string>();
  const labelled = live.filter(
    (e) => ["rectangle", "ellipse"].includes(e.type) && bound.has(e.id)
  );
  const keyword = (e: SceneElement) => textOf(bound.get(e.id)).toLowerCase();
  const blockLabels = labelled.filter((e) => BLOCKS.includes(keyword(e)));
  const lifelines = live.filter(
    (e) =>
      e.type === "line" &&
      e.strokeStyle !== "dotted" &&
      Math.abs(e.width ?? 0) < 1 &&
      Math.abs(e.height ?? 0) > 40
  );
  const hangs = (
    box: SceneElement,
    line: SceneElement,
    end: "top" | "bottom"
  ) => {
    const [lx, ly, , ly2] = ends(line);
    const [a, b, c, d] = bbox(box);
    return (
      a <= lx &&
      lx <= c &&
      (end === "top"
        ? Math.abs(d - Math.min(ly, ly2)) < 8
        : Math.abs(b - Math.max(ly, ly2)) < 8)
    );
  };
  // An actor is a stick figure: its name is a loose text the lifeline hangs from
  const looseText = live.filter((e) => e.type === "text" && !e.containerId);
  let heads = lifelines.length
    ? [...labelled, ...looseText].filter((e) =>
        lifelines.some((l) => hangs(e, l, "top"))
      )
    : labelled.filter(
        (e) => !blockLabels.includes(e) && e.strokeStyle !== "dashed"
      );
  // The figures' circles and limbs, and the actors' names at the foot of their lifelines
  for (const l of lifelines) {
    used.add(l.id);
    const [lx, ly, , ly2] = ends(l);
    const top = Math.min(ly, ly2);
    const bottom = Math.max(ly, ly2);
    for (const e of live) {
      if (
        (e.type === "ellipse" || e.type === "line" || e.type === "text") &&
        e !== l &&
        !e.containerId &&
        !labelled.includes(e)
      ) {
        const [a, b, c, d] = bbox(e);
        if (
          a <= lx + 30 &&
          c >= lx - 30 &&
          (d <= top + 2 || b >= bottom - 2) &&
          (e.type !== "text" || b >= bottom - 2 || heads.includes(e))
        ) {
          used.add(e.id);
        }
      }
    }
  }
  if (!lifelines.length && heads.length) {
    const top = Math.min(...heads.map((h) => h.y ?? 0));
    heads = heads.filter((h) => (h.y ?? 0) - top < 30);
  }
  const feet = labelled.filter((e) =>
    lifelines.some((l) => hangs(e, l, "bottom"))
  );
  const noteBoxes = labelled.filter(
    (e) => !heads.includes(e) && !feet.includes(e) && !blockLabels.includes(e)
  );
  const free = live.filter((e) => e.type === "text" && !e.containerId);
  const headText = (e: SceneElement) =>
    e.type === "text" ? e : bound.get(e.id)!;
  [...heads, ...feet].forEach((e) => used.add(headText(e).id));
  // A participant box: a rectangle without text of its own around participants, its
  // label the loose text at its top left
  const boxes = live.filter(
    (e) =>
      e.type === "rectangle" &&
      !bound.has(e.id) &&
      heads.some((h) => insideBox(bbox(h), bbox(e)))
  );
  const boxGroups = boxes
    .sort((a, b) => (a.x ?? 0) - (b.x ?? 0))
    .map((box, i) => {
      const [a, b] = bbox(box);
      const title = free.find(
        (t) =>
          !used.has(t.id) &&
          insideBox(bbox(t), bbox(box)) &&
          (t.y ?? 0) - b < 30 &&
          (t.x ?? 0) - a < 30
      );
      if (title) {
        used.add(title.id);
      }
      const color = String(box.backgroundColor ?? "transparent");
      return {
        id: `box${i + 1}`,
        shape: "box",
        label: title ? brText(textOf(title)) : "",
        element: box,
        members: [],
        ...(color !== "transparent" ? { fill: color } : {}),
      } as GraphNode;
    });
  for (const head of heads) {
    // (an anonymous head's element id names nothing)
    const id =
      mermaidTag(head).id ??
      (isAnonymous(head)
        ? undefined
        : /^(.+)-top(-\d+)?$/.exec(String(head.id))?.[1]);
    if (id) {
      taken.add(id);
    }
  }
  const participants: GraphNode[] = [...heads]
    .sort((a, b) => centerX(a) - centerX(b))
    .map((head) => {
      const label = brText(textOf(headText(head)));
      const fromId = isAnonymous(head)
        ? undefined
        : /^(.+)-top(-\d+)?$/.exec(String(head.id))?.[1];
      const id =
        mermaidTag(head).id ??
        (fromId && isMermaidId(fromId) ? fromId : identFrom(label, taken, "P"));
      const box = boxGroups.find((g) =>
        insideBox(bbox(head), bbox(g.element!))
      );
      return {
        id,
        shape: head.type === "text" ? "actor" : "participant",
        label,
        element: head,
        members: [],
        parent: box?.id ?? null,
      };
    });
  const lane = (x: number) => {
    let best: GraphNode | undefined;
    let distance = Infinity;
    for (const p of participants) {
      const d = Math.abs(centerX(p.element!) - x);
      if (d < distance) {
        distance = d;
        best = p;
      }
    }
    return best;
  };
  const condition = (x0: number, x1: number, y0: number) => {
    const text = free.find(
      (t) =>
        !used.has(t.id) &&
        centerX(t) >= x0 &&
        centerX(t) <= x1 &&
        (t.y ?? 0) - y0 > -2 &&
        (t.y ?? 0) - y0 < 30 &&
        /^\[[\s\S]*\]$/.test(textOf(t))
    );
    if (!text) {
      return "";
    }
    used.add(text.id);
    return ` ${brText(textOf(text).slice(1, -1))}`;
  };
  const events: Event[] = [];
  const notes: string[] = [];
  for (const arrow of live) {
    if (arrow.type !== "arrow") {
      continue;
    }
    const [x0, y0, x1] = ends(arrow);
    const from = lane(x0);
    const to = lane(x1);
    // A message to itself has its text beside its loop
    const labelText =
      bound.get(arrow.id) ??
      (from && from === to
        ? loopLabel(
            arrow,
            free.filter((t) => !/^\[[\s\S]*\]$/.test(textOf(t))),
            used
          )
        : undefined);
    if (labelText) {
      used.add(labelText.id);
    }
    if (from && to) {
      const op = messageArrow(
        isDashed(arrow),
        arrow.startArrowhead,
        arrow.endArrowhead
      );
      events.push({
        y: y0,
        order: 1,
        kind: "line",
        message: true,
        text: `${from.id}${op}${to.id}: ${brText(textOf(labelText))}`,
        event: {
          type: "message",
          from: from.id,
          to: to.id,
          arrow: op,
          text: brText(textOf(labelText)),
        },
      });
    } else {
      notes.push("message arrow with no lifeline");
    }
  }
  // A participant whose lifeline starts below the others' was created by the
  // first message to or from it; an X on a lifeline destroys its participant
  // with the message there
  const lifelineOf = (p: GraphNode) =>
    lifelines.find((l) => Math.abs(ends(l)[0] - centerX(p.element!)) < 12);
  const tops = participants
    .map((p) => lifelineOf(p))
    .filter(Boolean)
    .map((l) => Math.min(ends(l!)[1], ends(l!)[3]));
  const firstTop = tops.length ? Math.min(...tops) : 0;
  const messages = events.filter((e) => e.event.type === "message");
  const touching = (p: GraphNode) =>
    messages.filter(
      (m) =>
        m.event.type === "message" &&
        (m.event.from === p.id || m.event.to === p.id)
    );
  for (const p of participants) {
    const l = lifelineOf(p);
    if (!l || Math.min(ends(l)[1], ends(l)[3]) < firstTop + 10) {
      continue;
    }
    const first = touching(p).sort((a, b) => a.y - b.y)[0];
    const as = p.shape === "actor" ? "actor" : "participant";
    events.push({
      y: first ? first.y : bbox(p.element!)[1],
      order: 0.9,
      kind: "line",
      text: `create ${as} ${p.id}${p.label !== p.id ? ` as ${p.label}` : ""}`,
      event: { type: "create", actor: p.id, as, label: p.label },
    });
  }
  const crosses = live.filter(
    (e) =>
      e.type === "line" &&
      !used.has(e.id) &&
      Math.abs(Math.abs(e.width ?? 0) - 12) < 3 &&
      Math.abs(Math.abs(e.height ?? 0) - 12) < 3
  );
  for (const a of crosses) {
    if (used.has(a.id)) {
      continue;
    }
    const b = crosses.find(
      (c) =>
        c !== a &&
        !used.has(c.id) &&
        Math.abs(centerX(c) - centerX(a)) < 3 &&
        Math.abs(centerY(c) - centerY(a)) < 3
    );
    const p = b && lane(centerX(a));
    if (!b || !p || Math.abs(centerX(p.element!) - centerX(a)) > 12) {
      continue;
    }
    used.add(a.id);
    used.add(b.id);
    const y = centerY(a);
    // The message that destroys it: the last one to or from it before the X
    const near = touching(p)
      .filter((m) => m.y <= y + 12)
      .sort((m, n) => n.y - m.y)[0];
    events.push({
      y: near ? near.y : y,
      order: 0.9,
      kind: "line",
      text: `destroy ${p.id}`,
      event: { type: "destroy", actor: p.id },
    });
  }
  for (const box of noteBoxes) {
    used.add(bound.get(box.id)!.id);
    const [a, b, c] = bbox(box);
    const over = participants.filter(
      (p) => centerX(p.element!) >= a && centerX(p.element!) <= c
    );
    const text = brText(textOf(bound.get(box.id)));
    let event: SequenceEvent;
    if (over.length) {
      event = {
        type: "note",
        placement: "over",
        actors:
          over.length > 1
            ? [over[0].id, over[over.length - 1].id]
            : [over[0].id],
        text,
      };
    } else {
      const p = lane((a + c) / 2)!;
      event = {
        type: "note",
        placement: a > centerX(p.element!) ? "right of" : "left of",
        actors: [p.id],
        text,
      };
    }
    const line = `Note ${event.placement} ${event.actors.join(",")}: ${text}`;
    events.push({ y: b, order: 1, kind: "line", text: line, event });
  }
  const dotted = live.filter(
    (e) => e.type === "line" && e.strokeStyle === "dotted"
  );
  for (const label of blockLabels) {
    used.add(bound.get(label.id)!.id);
    const kind = keyword(label);
    const x0 = label.x ?? 0;
    const y0 = label.y ?? 0;
    const vertical = dotted.find((l) => {
      const [lx, ly, , ly2] = ends(l);
      return (
        Math.abs(l.width ?? 0) < 1 &&
        Math.abs(lx - x0) < 3 &&
        Math.abs(Math.min(ly, ly2) - y0) < 3
      );
    });
    if (!vertical) {
      notes.push(`${kind} block without its frame`);
      continue;
    }
    const [, vy, , vy2] = ends(vertical);
    const bottom = Math.max(vy, vy2);
    const top = dotted.find((l) => {
      const [lx, ly, lx2] = ends(l);
      return (
        Math.abs(l.height ?? 0) < 1 &&
        Math.abs(Math.min(lx, lx2) - x0) < 3 &&
        Math.abs(ly - y0) < 3
      );
    });
    const x1 = top ? Math.max(ends(top)[0], ends(top)[2]) : x0 + 200;
    // The frame's lines are read with it
    for (const l of dotted) {
      if (insideBox(bbox(l), [x0, y0, x1, bottom], 4)) {
        used.add(l.id);
      }
    }
    const opening = condition(x0, x1, y0);
    events.push({
      y: y0,
      order: 0,
      kind: "open",
      text: `${kind}${opening}`,
      event: { type: "block", keyword: kind, condition: opening.trim() },
    });
    const splits = dotted
      .filter((l) => {
        const [lx, ly, lx2] = ends(l);
        return (
          Math.abs(l.height ?? 0) < 1 &&
          Math.abs(Math.min(lx, lx2) - x0) < 3 &&
          ly > y0 + 3 &&
          ly < bottom - 3
        );
      })
      .sort((p, q) => ends(p)[1] - ends(q)[1]);
    for (const split of splits) {
      const sy = ends(split)[1];
      const word =
        kind === "par" ? "and" : kind === "critical" ? "option" : "else";
      const branch = condition(x0, x1, sy);
      events.push({
        y: sy,
        order: 0,
        kind: "split",
        text: `${word}${branch}`,
        event: { type: "branch", keyword: word, condition: branch.trim() },
      });
    }
    events.push({
      y: bottom,
      order: 2,
      kind: "close",
      text: "end",
      event: { type: "end" },
    });
  }
  // Highlights (rect <color> ... end): a filled box without text over the messages;
  // activations: a narrow box on a lifeline
  const activations: Event[] = [];
  for (const e of live) {
    if (
      e.type !== "rectangle" ||
      bound.has(e.id) ||
      boxes.includes(e) ||
      used.has(e.id)
    ) {
      continue;
    }
    const [a, b, c, d] = bbox(e);
    const lifeline = lifelines.find((l) => {
      const lx = ends(l)[0];
      return a <= lx && lx <= c;
    });
    if (c - a <= 16 && lifeline) {
      const p = lane((a + c) / 2);
      if (p) {
        used.add(e.id);
        activations.push({
          y: b,
          order: 1,
          kind: "line",
          text: `activate ${p.id}`,
          event: { type: "activate", actor: p.id },
        });
        activations.push({
          y: d,
          order: 1,
          kind: "line",
          text: `deactivate ${p.id}`,
          event: { type: "deactivate", actor: p.id },
        });
      }
    } else if (
      String(e.backgroundColor ?? "transparent") !== "transparent" &&
      !heads.some((h) => insideBox(bbox(h), bbox(e)))
    ) {
      used.add(e.id);
      events.push({
        y: b,
        order: 0,
        kind: "open",
        text: `rect ${e.backgroundColor}`,
        event: {
          type: "block",
          keyword: "rect",
          condition: String(e.backgroundColor),
        },
      });
      events.push({
        y: d,
        order: 2,
        kind: "close",
        text: "end",
        event: { type: "end" },
      });
    }
  }
  // An activation box starts at the message that activates and ends at the last
  // one in it: put each edge right after the last message at or above it, so small
  // layout shifts don't move it across one
  const messageYs = events.filter((e) => e.message).map((e) => e.y);
  for (const a of activations) {
    const above = messageYs.filter((y) => y <= a.y + 8);
    events.push(above.length ? { ...a, y: Math.max(...above), order: 1.5 } : a);
  }
  events.sort(
    (a, b) =>
      a.y - b.y ||
      a.order - b.order ||
      // activations after one message: in a fixed order
      (a.order === 1.5 ? a.text.localeCompare(b.text) : 0)
  );
  let depth = 1;
  const edges: GraphEdge[] = [];
  for (const event of events) {
    let line: string;
    if (event.kind === "open") {
      line = `${spaces(2 * depth)}${event.text}`;
      depth++;
    } else if (event.kind === "split") {
      line = `${spaces(2 * (depth - 1))}${event.text}`;
    } else if (event.kind === "close") {
      depth = Math.max(1, depth - 1);
      line = `${spaces(2 * depth)}end`;
    } else {
      line = `${spaces(2 * depth)}${event.text}`;
    }
    const ev = event.event;
    edges.push({
      from: ev.type === "message" ? ev.from : "",
      to: ev.type === "message" ? ev.to : "",
      label: ev.type === "message" ? ev.text : null,
      style: "solid",
      head: true,
      line,
      event: ev,
    });
  }
  return {
    kind: "sequence",
    header,
    nodes: participants,
    groups: boxGroups,
    edges,
    notes: [
      ...notes,
      ...leftoverNotes(
        live,
        used,
        readOf(live, participants, boxGroups, feet, noteBoxes, blockLabels)
      ),
    ],
  };
};

export const writeSequence = (graph: ReverseGraph) => {
  const lines = [graph.header];
  const declare = (p: GraphNode, pad: string) =>
    lines.push(
      `${pad}${p.shape === "actor" ? "actor" : "participant"} ${p.id}${
        p.label !== p.id ? ` as ${p.label}` : ""
      }`
    );
  // Participants in order, boxes around the runs that belong to them; a
  // participant a message creates is declared where it is created
  const created = new Set(
    graph.edges.flatMap((e) =>
      e.event?.type === "create" ? [e.event.actor] : []
    )
  );
  let open: string | null = null;
  for (const p of graph.nodes.filter((n) => !created.has(n.id))) {
    const box = p.parent ?? null;
    if (box !== open) {
      if (open) {
        lines.push("  end");
      }
      if (box) {
        const g = graph.groups.find((x) => x.id === box)!;
        lines.push(
          `  box${g.fill ? ` ${g.fill}` : ""}${g.label ? ` ${g.label}` : ""}`
        );
      }
      open = box;
    }
    declare(p, open ? "    " : "  ");
  }
  if (open) {
    lines.push("  end");
  }
  for (const edge of graph.edges) {
    lines.push(edge.line!);
  }
  return `${lines.join("\n")}\n`;
};
