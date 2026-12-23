// SPDX-License-Identifier: MIT
import type { JsonNode } from './types';

/**
 * What the last visit of a node saw. A new entry means the node or something
 * below it changed, so a parent compares entries instead of its whole subtree.
 */
interface CacheEntry {
  readonly node: JsonNode;
  /**
   * Null for `null` and booleans: completing one changes no value, so it must
   * not give the containers around it a new reference.
   */
  readonly status: JsonNode['status'] | null;
  /** The text or literal of a primitive. */
  readonly source: unknown;
  readonly keys: readonly string[];
  children: readonly CacheEntry[];
  readonly value: unknown;
}

const cache = new WeakMap<JsonNode, CacheEntry>();
const none: readonly never[] = [];

function sourceOf(node: JsonNode): unknown {
  switch (node.type) {
    case 'number':
      return node.raw;
    case 'string':
    case 'boolean':
      return node.value;
    default:
      return null;
  }
}

/** The same content under two different nodes, as a repeated key can produce. */
function equal(a: CacheEntry, b: CacheEntry): boolean {
  return (
    a === b ||
    (a.node.type === b.node.type &&
      a.status === b.status &&
      a.source === b.source &&
      a.children.length === b.children.length &&
      a.keys.every((key, i) => key === b.keys[i]) &&
      a.children.every((child, i) => equal(child, b.children[i])))
  );
}

/**
 * A new entry for the same node is always a change, so whole subtrees are
 * compared only when one node took the place of another.
 */
function unchanged(before: CacheEntry, after: CacheEntry): boolean {
  return (
    before === after || (before.node !== after.node && equal(before, after))
  );
}

function visit(node: JsonNode): CacheEntry {
  const previous = cache.get(node);
  const status =
    node.type === 'null' || node.type === 'boolean' ? null : node.status;
  const source = sourceOf(node);
  let keys: readonly string[] = none;
  let children: readonly CacheEntry[] = none;
  if (node.type === 'object') {
    keys = [...node.children.keys()];
    children = Array.from(node.children.values(), visit);
  } else if (node.type === 'array') children = node.children.map(visit);

  if (
    previous &&
    previous.status === status &&
    previous.source === source &&
    previous.children.length === children.length &&
    children.every((child, i) => unchanged(previous.children[i], child)) &&
    keys.every((key, i) => key === previous.keys[i])
  ) {
    // Keep the value and its reference. Remember which nodes hold it now.
    previous.children = children;
    return previous;
  }

  let value: unknown;
  switch (node.type) {
    case 'number':
      // Complete numbers have a parsed value; streaming ones get best-effort
      value = node.value !== null ? node.value : Number(node.raw);
      break;
    case 'array':
      value = children.map((child) => child.value);
      break;
    case 'object': {
      const result: Record<string, unknown> = {};
      keys.forEach((key, i) => {
        // Do not invoke inherited setters for valid JSON property names.
        Object.defineProperty(result, key, {
          value: children[i].value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      });
      value = result;
      break;
    }
    default:
      value = source;
  }
  const entry: CacheEntry = { node, status, source, keys, children, value };
  cache.set(node, entry);
  return entry;
}

/**
 * Convert a parse-tree node to a plain JS value.
 *
 * Structural sharing: unchanged subtrees return the exact same object
 * reference across consecutive calls, enabling cheap `===` checks
 * in downstream consumers (e.g. Angular signals, React memos).
 */
export function materialize(node: JsonNode): unknown {
  return visit(node).value;
}
