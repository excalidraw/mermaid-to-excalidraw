/**
 * `customData.mermaid`: what an Excalidraw element is in the Mermaid it was
 * made from, version 1.
 *
 *   { v: 1, origin, id?, role?, kind?, box?, ...hints }
 *
 * - `id`: the Mermaid name of the node, participant, column, ... the element draws
 * - `role`: what a helper element is (`title`, `divider`, `head`, `note`, ...)
 * - `kind`: which of a diagram type's kinds of node it is (C4 `person`, kanban `card`)
 * - `box`: the Mermaid name of the node a helper element belongs to
 * - `origin`: the Excalidraw id of the element the tag was written on.
 *
 * The converters write the hints on the skeletons they return, so they
 * survive `convertToExcalidrawElements` with or without `regenerateIds`.
 * `tagMermaidElements` then records each element's own id as its `origin`.
 * Excalidraw copies `customData` verbatim when a user duplicates, pastes or
 * drags an element from a library, and gives the copy a fresh id: a tag whose
 * `origin` is not the element's own id was copied, and
 * `readMermaidMetadata` drops the names in it (`id`, `box`) and keeps what
 * the element is (`role`, `kind`), so a copy is read as a new element instead
 * of a second one with the original's name.
 */

// Elements and skeletons are read loosely: only the fields named here are used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Element = Record<string, any>;

export const MERMAID_METADATA_VERSION = 1;

export interface MermaidMetadata {
  v: typeof MERMAID_METADATA_VERSION;
  /** The Excalidraw id of the element the tag was written on */
  origin?: string;
  id?: string;
  role?: string;
  kind?: string;
  box?: string;
  [hint: string]: unknown;
}

/** The names in a tag: a copied element must not keep them */
const NAMES = ["id", "box"];

const isObject = (value: unknown): value is Element =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * The hints the ids of the converters of the first diagram types carry
 * (they don't write `customData`): `S__title` is the title of subgraph `S`,
 * `A-top` the head of participant `A`, `entity-A-0` entity `A`.
 */
export const hintFromConverterId = (
  id: unknown,
  type?: string,
  /** The Excalidraw type of the element: of a stick figure's parts, only its text names the actor */
  elementType?: string
): Omit<MermaidMetadata, "v"> | null => {
  if (typeof id !== "string") {
    return null;
  }
  const match = (re: RegExp) => id.match(re)?.[1];
  let name: string | undefined;
  if ((name = match(/^(.+)__title$/))) {
    return { role: "title", box: name };
  }
  if ((name = match(/^(.+)__namespace_title$/))) {
    return { role: "title", box: name };
  }
  if ((name = match(/^(.+)__divider$/))) {
    return { role: "divider", box: name };
  }
  if ((name = match(/^(.+)__inner$/))) {
    return { role: "inner", box: name };
  }
  if (/----note-/.test(id)) {
    return { role: "note" };
  }
  if (type === "sequence") {
    // `A-top`, and `A-top-0`, `A-top-1-2`, ... for the parts of a stick figure
    const end = /^(.+)-(top|bottom)(-[\d-]+)?$/.exec(id);
    if (!end) {
      return null;
    }
    if (end[3] && elementType !== undefined && elementType !== "text") {
      return { role: "figure", box: end[1] };
    }
    return { role: end[2] === "top" ? "head" : "foot", id: end[1] };
  }
  if ((name = match(/^entity-(.+)-\d+$/))) {
    return { role: "entity", id: name };
  }
  if (type === "state") {
    if ((name = match(/^(.+)_start$/))) {
      return { role: "start", box: name };
    }
    if ((name = match(/^(.+)_end$/))) {
      return { role: "end", box: name };
    }
  }
  return null;
};

const SHAPES = ["rectangle", "diamond", "ellipse"];

/**
 * Hints on the skeletons of the diagram types whose converters name their
 * elements but write no `customData` (flowchart, class, ER, state, sequence):
 * a shape whose id is a Mermaid name draws that node. Skeletons that have a
 * tag keep it.
 */
export const addMermaidHints = <T extends Element>(
  skeletons: T[],
  type?: string
): T[] =>
  skeletons.map((skeleton) => {
    const own = skeleton.customData?.mermaid;
    if (isObject(own)) {
      // A converter's own tag: versioned, and a mindmap node's place among
      // its siblings, which its id carries only until ids are regenerated
      const order = /^mindmap-(\d+)$/.exec(String(skeleton.id))?.[1];
      return {
        ...skeleton,
        customData: {
          ...skeleton.customData,
          mermaid: {
            ...own,
            v: MERMAID_METADATA_VERSION,
            ...(type === "mindmap" && order ? { order: Number(order) } : {}),
          },
        },
      };
    }
    const hint =
      hintFromConverterId(skeleton.id, type, skeleton.type) ??
      (SHAPES.includes(skeleton.type) &&
      typeof skeleton.id === "string" &&
      /^[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*$/.test(skeleton.id)
        ? { id: skeleton.id }
        : null);
    if (!hint) {
      return skeleton;
    }
    return {
      ...skeleton,
      customData: {
        ...(skeleton.customData ?? {}),
        mermaid: { v: MERMAID_METADATA_VERSION, ...hint },
      },
    };
  });

/** A converter's result with the hints of `addMermaidHints` on its elements */
export const withMermaidHints = <R extends { elements: readonly unknown[] }>(
  result: R,
  type?: string
): R => ({
  ...result,
  elements: addMermaidHints(result.elements as Element[], type),
});

/** The tag of an element as written, folding in the flat `mermaidId`/`role` keys of earlier tags */
const rawTag = (element: Element): Element | null => {
  const data = element?.customData;
  if (!isObject(data)) {
    return null;
  }
  if (isObject(data.mermaid)) {
    return data.mermaid;
  }
  if (typeof data.mermaidId === "string" || typeof data.role === "string") {
    return {
      ...(typeof data.mermaidId === "string" ? { id: data.mermaidId } : {}),
      ...(typeof data.role === "string" ? { role: data.role } : {}),
    };
  }
  return null;
};

export interface TagOptions {
  /**
   * Keep the names (default true). Off for elements that go into a library:
   * a piece dragged into a scene is a new node, never one already there.
   */
  ids?: boolean;
  // (`anonymous: true` in the tag says so to the readers)
  /** The diagram type, for converter ids whose meaning depends on it (`A-top` in sequence diagrams) */
  type?: string;
}

/**
 * Converted elements with `customData.mermaid` complete: every element with
 * a tag, or whose converter id carries one, gets version 1 and its own id as
 * `origin`. Call it on what `convertToExcalidrawElements` returns.
 */
export const tagMermaidElements = <T extends Element>(
  elements: readonly T[],
  options: TagOptions = {}
): T[] => {
  const ids = options.ids ?? true;
  return elements.map((element) => {
    // A copied tag stays without names: tagging again doesn't make a copy the original
    const tag = rawTag(element)
      ? readMermaidMetadata(element)
      : hintFromConverterId(element.id, options.type, element.type);
    if (!tag) {
      return element;
    }
    const mermaid: MermaidMetadata = {
      ...tag,
      v: MERMAID_METADATA_VERSION,
      origin: element.id,
    };
    if (!ids) {
      for (const name of NAMES) {
        delete mermaid[name];
      }
      // Nor is its Excalidraw id a name, when the ids weren't regenerated
      mermaid.anonymous = true;
    }
    delete mermaid.copied;
    const rest = { ...(element.customData ?? {}) };
    delete rest.mermaidId;
    delete rest.role;
    return { ...element, customData: { ...rest, mermaid } };
  });
};

/**
 * What an element's tag says it is, `{}` for none. A tag copied onto another
 * element (its `origin` is not this element's id) keeps no names.
 */
export const readMermaidMetadata = (
  element: Element
): Partial<MermaidMetadata> & { copied?: boolean } => {
  const tag = rawTag(element);
  if (!tag) {
    return {};
  }
  const copied = typeof tag.origin === "string" && tag.origin !== element.id;
  if (!copied) {
    return { ...tag };
  }
  const kept: Element = { ...tag, copied: true };
  for (const name of NAMES) {
    delete kept[name];
  }
  return kept;
};
