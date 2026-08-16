import { describe, expect, it } from 'vitest';
import { addSoftCapacity, MinCostFlow, toCost } from '../src/solver/mincostflow.js';

describe('MinCostFlow', () => {
  it('finds the optimal assignment rather than the greedy one', () => {
    // Greedy takes worker 0's best job (10), leaving worker 1 with 1, for a total of 11.
    // The optimum gives worker 0 the slightly worse job so worker 1 can take the good
    // one: 9 + 10 = 19.
    const values = [
      [10, 9],
      [10, 1],
    ];
    const source = 0;
    const workers = [1, 2];
    const jobs = [3, 4];
    const sink = 5;
    const net = new MinCostFlow(6);
    const edges: number[][] = [];

    for (let w = 0; w < 2; w += 1) {
      net.addEdge(source, workers[w]!, 1, 0);
      edges.push([]);
      for (let j = 0; j < 2; j += 1) {
        edges[w]!.push(net.addEdge(workers[w]!, jobs[j]!, 1, -toCost(values[w]![j]!)));
      }
    }
    for (const j of jobs) net.addEdge(j, sink, 1, 0);

    const { flow, cost } = net.run(source, sink);
    expect(flow).toBe(2);
    expect(-cost / 1000).toBeCloseTo(19, 6);
    expect(net.flowOn(edges[0]![1]!)).toBe(1); // worker 0 -> job 1
    expect(net.flowOn(edges[1]![0]!)).toBe(1); // worker 1 -> job 0
  });

  it('rejects a non-integer cost rather than silently rounding', () => {
    const net = new MinCostFlow(2);
    expect(() => net.addEdge(0, 1, 1, 1.5)).toThrow(/integer/);
  });

  it('pushes no flow when the sink is unreachable', () => {
    const net = new MinCostFlow(3);
    net.addEdge(0, 1, 5, 0);
    expect(net.run(0, 2)).toEqual({ flow: 0, cost: 0 });
  });
});

describe('addSoftCapacity', () => {
  /**
   * Two soft-capped destinations competing for the same units, where every unit would
   * rather go to A. This mirrors the real question: the cap never withholds a patient,
   * it only decides whether the next one goes to the intern who knows them or to
   * someone with room. Flow is always maximal — every patient gets assigned regardless.
   */
  function split(target: number, tiers: number[], demand: number, preferA: number): [number, number] {
    const [source, mid, a, b, sink] = [0, 1, 2, 3, 4];
    const net = new MinCostFlow(5);
    net.addEdge(source, mid, demand, 0);
    const toA = net.addEdge(mid, a, demand, -toCost(preferA));
    const toB = net.addEdge(mid, b, demand, 0);
    addSoftCapacity(net, a, sink, target, tiers, demand);
    addSoftCapacity(net, b, sink, target, tiers, demand);

    const { flow } = net.run(source, sink);
    expect(flow).toBe(demand); // nothing is ever left unplaced
    return [net.flowOn(toA), net.flowOn(toB)];
  }

  it('lets the preferred destination run past target when the surcharge is cheap', () => {
    expect(split(3, [0.1, 0.2, 0.4], 6, 5)).toEqual([6, 0]);
  });

  it('diverts past target once the surcharge outweighs the preference', () => {
    expect(split(3, [10, 20, 40], 6, 5)).toEqual([3, 3]);
  });

  it('goes exactly one over when that is what the preference is worth', () => {
    // Surcharges of 4 then 40: the fourth unit is worth its 4, the fifth is not.
    expect(split(3, [4, 40], 6, 5)).toEqual([4, 2]);
  });

  it('charges nothing up to the target', () => {
    const net = new MinCostFlow(3);
    net.addEdge(0, 1, 3, 0);
    addSoftCapacity(net, 1, 2, 3, [5], 3);
    expect(net.run(0, 2)).toEqual({ flow: 3, cost: 0 });
  });

  it('keeps the cost curve convex, so each extra unit costs at least as much', () => {
    const tiers = [1, 2, 4];
    const costs: number[] = [];
    for (let demand = 1; demand <= 6; demand += 1) {
      const net = new MinCostFlow(3);
      net.addEdge(0, 1, demand, 0);
      addSoftCapacity(net, 1, 2, 2, tiers, 6);
      costs.push(net.run(0, 2).cost);
    }
    const marginal = costs.slice(1).map((c, i) => c - costs[i]!);
    for (let i = 1; i < marginal.length; i += 1) {
      expect(marginal[i]!).toBeGreaterThanOrEqual(marginal[i - 1]!);
    }
  });
});
