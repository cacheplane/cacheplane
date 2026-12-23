import type {
  AstNode,
  ArrayNode,
  Draft,
  InternalState,
  JsonValue,
  ObjectNode,
  StreamError,
  StreamErrorCode,
  StringNode,
} from "./types";

// Number validation regex: matches a valid JSON number string
export const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

// Matches buffers that are not complete JSON numbers yet but can become valid
// by appending more input.
export const INCOMPLETE_NUMBER_RE =
  /^(?:-|-?(?:0|[1-9]\d*)\.|-?(?:0|[1-9]\d*)(?:\.\d+)?[eE][+-]?)$/;

// --- Node operations ---

/**
 * Run `work` with one shared copy of the node list and rebuild each changed
 * container once at the end, so the cost of a chunk does not multiply with
 * the number of nodes. The given state and its nodes are never modified.
 */
export function edit(
  state: InternalState,
  work: (state: InternalState) => InternalState,
): InternalState {
  const draft: Draft = { nodes: null, owned: new Set(), dirty: new Set() };
  const result = work({ ...state, draft });
  // A child always has a higher id than the container it was opened in, so
  // descending order rebuilds children before the containers around them.
  if (draft.nodes) {
    for (const id of [...draft.dirty].sort((a, b) => b - a))
      draft.nodes[id] = recomputeContainerValue(draft.nodes[id], draft.nodes);
  }
  delete result.draft;
  return result;
}

/** The node list this call may write to. */
function writable(state: InternalState): AstNode[] {
  const draft = state.draft as Draft;
  return (draft.nodes ??= state.nodes.slice());
}

/** Replace one node. The state must come from `edit`. */
export function replaceNode(
  state: InternalState,
  id: number,
  node: AstNode,
): InternalState {
  const nodes = writable(state);
  nodes[id] = node;
  return { ...state, nodes };
}

export function createStreamError(
  code: StreamErrorCode,
  message: string,
  index: number,
  line: number,
  column: number,
): StreamError {
  return { code, message, index, line, column };
}

export function toErrorState(
  state: InternalState,
  code: StreamErrorCode,
  message: string,
): InternalState {
  return {
    ...state,
    error: createStreamError(
      code,
      message,
      state.index,
      state.line,
      state.column,
    ),
    mode: "Error",
    complete: false,
  };
}

export function afterValue(stack: number[]): {
  mode: "Done" | "Separator";
  complete: boolean;
} {
  if (stack.length === 0) return { mode: "Done", complete: true };
  return { mode: "Separator", complete: false };
}

export function advancePosition(
  state: InternalState,
  ch: string,
): InternalState {
  return {
    ...state,
    index: state.index + 1,
    line: ch === "\n" ? state.line + 1 : state.line,
    column: ch === "\n" ? 1 : state.column + 1,
  };
}

// --- Identity preservation ---

export function preserveArrayValue(
  prev: JsonValue[] | undefined,
  next: JsonValue[],
): JsonValue[] {
  if (!prev || prev.length !== next.length) return next;
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) return next;
  }
  return prev;
}

export function preserveObjectValue(
  prev: Record<string, JsonValue> | undefined,
  keys: string[],
  next: Record<string, JsonValue>,
): Record<string, JsonValue> {
  if (!prev || Object.keys(prev).length !== keys.length) return next;
  for (const key of keys) {
    if (prev[key] !== next[key]) return next;
  }
  return prev;
}

export function recomputeContainerValue(
  node: AstNode,
  nodes: AstNode[],
): AstNode {
  if (node.kind === "array") {
    const values = node.children.map(
      (childId) => nodes[childId].value as JsonValue,
    );
    const resolved = preserveArrayValue(node.value, values);
    if (resolved === node.value) return node;
    return { ...node, value: resolved } as ArrayNode;
  }
  if (node.kind === "object") {
    const values: Record<string, JsonValue> = {};
    for (let i = 0; i < node.keys.length; i += 1) {
      const key = node.keys[i];
      // JSON keys are data, including names inherited from Object.prototype.
      Object.defineProperty(values, key, {
        value: nodes[node.children[i]].value as JsonValue,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    const resolved = preserveObjectValue(node.value, node.keys, values);
    if (resolved === node.value) return node;
    return { ...node, value: resolved } as ObjectNode;
  }
  return node;
}

/** Mark a container and everything around it for one rebuild in `edit`. */
function markDirty(state: InternalState, startId: number | null): void {
  const { dirty } = state.draft as Draft;
  let id = startId;
  while (id !== null && !dirty.has(id)) {
    dirty.add(id);
    id = state.nodes[id].parentId;
  }
}

// --- Node lifecycle ---

export function openNode(
  state: InternalState,
  kind: AstNode["kind"],
): { state: InternalState; nodeId: number } {
  const id = state.nextId;
  const parentId = state.stack.length
    ? state.stack[state.stack.length - 1]
    : null;

  if (state.rootId !== null && parentId === null) {
    return {
      state: toErrorState(
        state,
        "TRAILING_CONTENT",
        "Unexpected value after root",
      ),
      nodeId: -1,
    };
  }

  if (
    parentId !== null &&
    state.nodes[parentId].kind === "object" &&
    (state.pendingKey === null || state.pendingKeyOwner !== parentId)
  ) {
    return {
      state: toErrorState(
        state,
        "INVALID_SYNTAX",
        "Missing key before value in object",
      ),
      nodeId: -1,
    };
  }

  let node: AstNode;
  switch (kind) {
    case "null":
      node = { id, kind, parentId, status: "incomplete", value: undefined };
      break;
    case "boolean":
      node = { id, kind, parentId, status: "incomplete", value: undefined };
      break;
    case "number":
      node = {
        id,
        kind,
        parentId,
        status: "incomplete",
        value: undefined,
        buffer: "",
      };
      break;
    case "string":
      node = {
        id,
        kind,
        parentId,
        status: "incomplete",
        value: undefined,
        buffer: "",
      };
      break;
    case "array":
      node = {
        id,
        kind,
        parentId,
        status: "incomplete",
        value: [],
        children: [],
      };
      break;
    case "object":
      node = {
        id,
        kind,
        parentId,
        status: "incomplete",
        value: {},
        children: [],
        keys: [],
      };
      break;
  }

  const nodes = writable(state);
  nodes[id] = node;
  let { stack, pendingKey, pendingKeyOwner } = state;

  if (parentId !== null) {
    const { owned } = state.draft as Draft;
    let parent = nodes[parentId] as ArrayNode | ObjectNode;
    if (!owned.has(parentId)) {
      parent =
        parent.kind === "object"
          ? {
              ...parent,
              keys: parent.keys.slice(),
              children: parent.children.slice(),
            }
          : { ...parent, children: parent.children.slice() };
      nodes[parentId] = parent;
      owned.add(parentId);
    }
    if (parent.kind === "object") {
      parent.keys.push(pendingKey as string);
      pendingKey = null;
      pendingKeyOwner = null;
    }
    parent.children.push(id);
    markDirty({ ...state, nodes }, parentId);
  }

  if (kind === "array" || kind === "object") {
    stack = stack.concat(id);
  }

  return {
    state: {
      ...state,
      nodes,
      stack,
      rootId: state.rootId === null ? id : state.rootId,
      nextId: state.nextId + 1,
      pendingKey,
      pendingKeyOwner,
    },
    nodeId: id,
  };
}

export function closePrimitive(
  state: InternalState,
  nodeId: number,
  value: null | boolean | number | string,
): InternalState {
  const node = state.nodes[nodeId];
  markDirty(state, node.parentId);
  return replaceNode(state, nodeId, {
    ...node,
    status: "complete",
    value,
  } as AstNode);
}

export function closeContainer(
  state: InternalState,
  nodeId: number,
): InternalState {
  return replaceNode(state, nodeId, {
    ...state.nodes[nodeId],
    status: "complete",
  });
}

// --- String helpers ---

export function appendStringFragment(
  state: InternalState,
  fragment: string,
): InternalState {
  if (state.stringContext === "value") {
    if (state.currentNodeId === null) return state;
    const node = state.nodes[state.currentNodeId] as StringNode;
    const nextBuffer = node.buffer + fragment;
    markDirty(state, node.parentId);
    return replaceNode(state, state.currentNodeId, {
      ...node,
      buffer: nextBuffer,
      value: nextBuffer,
    });
  }
  return { ...state, keyBuffer: state.keyBuffer + fragment };
}
