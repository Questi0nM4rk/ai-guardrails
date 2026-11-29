// The order init's actions run in: an action runs after everything it depends on.

/** What the runner needs of an action: its id and the ids it must run after. */
export interface Ordered {
  readonly id: string;
  readonly dependsOn?: readonly string[];
}

/**
 * `items` in dependency order (Kahn's algorithm), stable for items that do not depend on each
 * other. A dependency on an id that is not in `items`, and a cycle, are defects of the plan and
 * throw, naming the ids.
 */
export function inDependencyOrder<T extends Ordered>(items: readonly T[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const waitingOn = new Map(items.map((item) => [item.id, 0]));
  const dependents = new Map<string, string[]>(items.map((item) => [item.id, []]));
  for (const item of items) {
    for (const dep of item.dependsOn ?? []) {
      const list = dependents.get(dep);
      if (list === undefined) {
        throw new Error(`action ${item.id} depends on ${dep}, which is not in the plan`);
      }
      list.push(item.id);
      waitingOn.set(item.id, (waitingOn.get(item.id) ?? 0) + 1);
    }
  }
  const ready = items.filter((item) => waitingOn.get(item.id) === 0).map((item) => item.id);
  const sorted: T[] = [];
  for (let id = ready.shift(); id !== undefined; id = ready.shift()) {
    const item = byId.get(id);
    if (item !== undefined) {
      sorted.push(item);
    }
    for (const dependent of dependents.get(id) ?? []) {
      const left = (waitingOn.get(dependent) ?? 1) - 1;
      waitingOn.set(dependent, left);
      if (left === 0) {
        ready.push(dependent);
      }
    }
  }
  if (sorted.length !== items.length) {
    const cycle = items.filter((item) => !sorted.includes(item)).map((item) => item.id);
    throw new Error(`actions depend on each other in a cycle: ${cycle.join(", ")}`);
  }
  return sorted;
}
