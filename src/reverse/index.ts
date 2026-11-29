/**
 * Excalidraw -> Mermaid: the way back from what `parseMermaidToExcalidraw`
 * draws, and from what a user changes, pastes or adds to it.
 *
 * `excalidrawToMermaid(elements, { definition })` reads the scene as the
 * diagram type `definition` (the Mermaid it was made from) is, or as the type
 * given, and answers the Mermaid, the graph it read, and notes on what
 * Mermaid can't hold (freehand, loose text, arrows not connected at both
 * ends). `diffGraphs(before, after)` says what changed between two readings.
 */
import { readClass, readER, writeClass, writeER } from "./classer.js";
import {
  normalizeScene,
  type ReverseGraph,
  type ReverseKind,
  type SceneElement,
} from "./common.js";
import { readFlowchart, writeFlowchart } from "./flowchart.js";
import { readQuadrant, writeQuadrant } from "./quadrant.js";
import { readSequence, writeSequence } from "./sequence.js";
import { readState, writeState } from "./state.js";
import { readTimeline, writeTimeline } from "./timeline.js";
import { readMindMap, writeMindMap } from "./mindmap.js";
import { readRequirement, writeRequirement } from "./requirement.js";
import { readArchitecture, writeArchitecture } from "./architecture.js";
import { readKanban, writeKanban } from "./kanban.js";
import { readC4, writeC4 } from "./c4.js";
import {
  attachSources,
  frontMatterStep,
  indexFlowchart,
} from "./flowchartSource.js";

export type {
  GraphEdge,
  GraphNode,
  ReverseGraph,
  ReverseKind,
  SceneElement,
  SequenceEvent,
  SourceRef,
} from "./common.js";
export { normalizeScene } from "./common.js";
export {
  diffDiagrams,
  diffGraphs,
  formatChange,
  type DiagramChange,
} from "./diff.js";
export { patchMermaid, verifyPatch, type PatchResult } from "./patch.js";
export {
  readMermaidMetadata,
  tagMermaidElements,
  MERMAID_METADATA_VERSION,
  type MermaidMetadata,
  type TagOptions,
} from "../metadata.js";

const HEADERS: [RegExp, ReverseKind, string][] = [
  [/^(flowchart|graph)\b/, "flowchart", "flowchart TD"],
  [/^stateDiagram/, "state", "stateDiagram-v2"],
  [/^classDiagram/, "class", "classDiagram"],
  [/^erDiagram/, "er", "erDiagram"],
  [/^sequenceDiagram/, "sequence", "sequenceDiagram"],
  [/^quadrantChart/, "quadrant", "quadrantChart"],
  [/^timeline\b/, "timeline", "timeline"],
  [/^mindmap\b/, "mindmap", "mindmap"],
  [/^requirementDiagram\b/, "requirement", "requirementDiagram"],
  [/^architecture-beta\b/, "architecture", "architecture-beta"],
  [/^kanban\b/, "kanban", "kanban"],
  [/^C4(Context|Container|Component|Dynamic|Deployment)\b/, "c4", "C4Context"],
];

/**
 * The front matter (`---` config `---`) and `%%{init}%%` directives before the
 * header: kept, so a diagram comes back with its own config.
 */
export const preamble = (definition: string) => {
  const lines: string[] = [];
  let fence: string | null = null;
  let inDirective = false;
  for (const raw of definition.split("\n")) {
    const line = raw.trim();
    const was = fence;
    fence = inDirective ? fence : frontMatterStep(raw, fence, true);
    if (was !== null || fence !== null) {
      lines.push(raw);
      continue;
    }
    if (inDirective || line.startsWith("%%{")) {
      inDirective = !line.includes("}%%");
      // (`%%{init: {}}%% flowchart TD`: the header is not kept)
      const end = inDirective ? -1 : raw.indexOf("}%%") + 3;
      if (end > 0 && raw.slice(end).trim()) {
        lines.push(raw.slice(0, end));
        break;
      }
      lines.push(raw);
      continue;
    }
    if (line && !line.startsWith("%%")) {
      break;
    }
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
};

/** The first line of a definition that isn't blank, a comment or front matter */
export const headerLine = (definition: string) => {
  let fence: string | null = null;
  let inDirective = false;
  for (const raw of definition.split("\n")) {
    let line = raw.trim();
    // (front matter's own text is no directive: `title: |\n  %%{a`, and
    // only a `---` at its own indent ends it)
    const was = fence;
    fence = inDirective ? fence : frontMatterStep(raw, fence, true);
    if (was !== null || fence !== null) {
      continue;
    }
    // %%{ ... }%% directives may span lines; Mermaid reads what follows
    // each (`%%{a}%% %%{b}%% flowchart TD`, `}%% flowchart TD`)
    if (inDirective) {
      const close = line.indexOf("}%%");
      if (close < 0) {
        continue;
      }
      inDirective = false;
      line = line.slice(close + 3).trim();
    }
    while (line.startsWith("%%{")) {
      const close = line.indexOf("}%%");
      if (close < 0) {
        inDirective = true;
        break;
      }
      line = line.slice(close + 3).trim();
    }
    if (inDirective) {
      continue;
    }
    // `flowchart TD; A --> B`: the header is the first statement only
    if (line && !line.startsWith("%%")) {
      return line.split(";")[0].trim();
    }
  }
  return "";
};

export const reverseKindOf = (definition: string): ReverseKind | null => {
  const header = headerLine(definition);
  return HEADERS.find(([re]) => re.test(header))?.[1] ?? null;
};

const READERS: Record<
  string,
  [
    (els: readonly SceneElement[], header: string) => ReverseGraph,
    (g: ReverseGraph) => string
  ]
> = {
  flowchart: [readFlowchart, writeFlowchart],
  state: [readState, writeState],
  class: [readClass, writeClass],
  er: [readER, writeER],
  sequence: [readSequence, writeSequence],
  quadrant: [readQuadrant, writeQuadrant],
  timeline: [readTimeline, writeTimeline],
  mindmap: [readMindMap, writeMindMap],
  requirement: [readRequirement, writeRequirement],
  architecture: [readArchitecture, writeArchitecture],
  kanban: [readKanban, writeKanban],
  c4: [readC4, writeC4],
};

export interface ExcalidrawToMermaidOptions {
  /** The Mermaid the scene was made from: gives the diagram type and its header line */
  definition?: string;
  /** The diagram type, when there is no definition */
  type?: ReverseKind;
}

export interface ExcalidrawToMermaidResult {
  /** null when the diagram type can't be converted back */
  mermaid: string | null;
  type: ReverseKind | null;
  graph: ReverseGraph | null;
  notes: string[];
}

export const excalidrawToMermaid = (
  elements: readonly SceneElement[],
  options: ExcalidrawToMermaidOptions = {}
): ExcalidrawToMermaidResult => {
  const type =
    options.type ??
    (options.definition ? reverseKindOf(options.definition) : "flowchart");
  const entry = type && READERS[type];
  if (!type || !entry) {
    return {
      mermaid: null,
      type,
      graph: null,
      notes: ["this diagram type does not convert back to Mermaid"],
    };
  }
  const definitionHeader = options.definition
    ? headerLine(options.definition)
    : "";
  const header =
    definitionHeader || HEADERS.find(([, kind]) => kind === type)![2];
  const [read, write] = entry;
  const graph = read(normalizeScene(elements), header);
  if (type === "flowchart" && options.definition) {
    attachSources(graph, indexFlowchart(options.definition));
  }
  const kept = options.definition ? preamble(options.definition) : "";
  return { mermaid: kept + write(graph), type, graph, notes: graph.notes };
};
